import { describe, expect, it } from 'vitest';
import type {
  ReadingV2DerivedProjection,
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedOptionSet,
  ReadingV2ProjectedTaskGroup,
} from '../../../services/reading-v2/readingV2Projection.service';
import {
  buildReadingV2SubmitPayload,
  deriveProjectedSummaryListSegments,
  formatRuntimeSeconds,
  getAnchoredInteraction,
  getInteractionQuestionLabel,
  getParagraphDisplayLabel,
  getSectionRange,
  getSubmissionAnswerValue,
  getTaskGroupRange,
  isInteractionComplete,
  noteCompletionSections,
  parseProjectedNoteCompletionLayout,
  parseProjectedSummaryListLayout,
  parseProjectedSummaryTextLayout,
  splitProjectedSummaryPrompt,
} from './readingV2RuntimeHelpers';

const makeInteraction = (
  overrides: Partial<ReadingV2ProjectedInteraction> & Pick<ReadingV2ProjectedInteraction, 'interactionId' | 'displayNumber'>,
): ReadingV2ProjectedInteraction => ({
  taskGroupId: 'tg-1',
  primaryAnchorId: undefined,
  contextAnchorIds: [],
  promptText: `Prompt ${overrides.displayNumber}`,
  responseShape: { kind: 'free-text', wordLimit: 2 },
  ...overrides,
});

const makeTaskGroup = (
  overrides: Partial<ReadingV2ProjectedTaskGroup> = {},
): ReadingV2ProjectedTaskGroup => ({
  taskGroupId: 'tg-1',
  officialTaskType: 'sentence-completion',
  engineeringFamily: 'completion',
  groupTitle: 'Group 1',
  instructionBlocks: [{ id: 'inst-1', text: 'Write ONE WORD ONLY.' }],
  stimulusRefs: [],
  interactions: [],
  ...overrides,
});

describe('readingV2RuntimeHelpers', () => {
  it('resolves task-group, section, and interaction question numbering ranges', () => {
    const single = makeTaskGroup({
      interactions: [makeInteraction({ interactionId: 'i-1', displayNumber: 4 })],
    });
    const span = makeTaskGroup({
      taskGroupId: 'tg-2',
      interactions: [
        makeInteraction({ interactionId: 'i-2', displayNumber: 5 }),
        makeInteraction({ interactionId: 'i-3', displayNumber: 6, displayNumberEnd: 8 }),
      ],
    });

    expect(getTaskGroupRange(makeTaskGroup())).toBe('Questions');
    expect(getTaskGroupRange(single)).toBe('Question 4');
    expect(getTaskGroupRange(span)).toBe('Questions 5-8');
    expect(getSectionRange([single, span])).toBe('Q4-8');
    expect(getSectionRange([single])).toBe('Q4');
    expect(getInteractionQuestionLabel(span.interactions[0])).toBe('Question 5');
    expect(getInteractionQuestionLabel(span.interactions[1])).toBe('Questions 6-8');
  });

  it('normalizes paragraph labels for letters, numeric indices, and custom headings', () => {
    expect(getParagraphDisplayLabel(undefined)).toBeNull();
    expect(getParagraphDisplayLabel('   ')).toBeNull();
    expect(getParagraphDisplayLabel('Paragraph b')).toBe('B');
    expect(getParagraphDisplayLabel('C')).toBe('C');
    expect(getParagraphDisplayLabel('Paragraph 2')).toBeNull();
    expect(getParagraphDisplayLabel('12')).toBeNull();
    expect(getParagraphDisplayLabel('Section Intro')).toBe('Section Intro');
  });

  it('resolves anchored interactions across primary and context anchor IDs', () => {
    const tg = makeTaskGroup({
      interactions: [
        makeInteraction({
          interactionId: 'i-1',
          displayNumber: 1,
          primaryAnchorId: 'anchor-primary',
          contextAnchorIds: ['anchor-ctx-1'],
        }),
      ],
    });

    expect(getAnchoredInteraction(tg, 'anchor-primary')?.interactionId).toBe('i-1');
    expect(getAnchoredInteraction(tg, 'anchor-ctx-1')?.interactionId).toBe('i-1');
    expect(getAnchoredInteraction(tg, 'missing')).toBeUndefined();
    expect(getAnchoredInteraction(tg, undefined)).toBeUndefined();
  });

  it('splits summary prompts and parses summary/note layout hints with safe fallback on malformed JSON', () => {
    expect(splitProjectedSummaryPrompt('Before ___ after')).toEqual({ before: 'Before', after: 'after' });
    expect(splitProjectedSummaryPrompt('Before [blank] after')).toEqual({ before: 'Before', after: 'after' });
    expect(splitProjectedSummaryPrompt('No blank here')).toEqual({ before: 'No blank here', after: '' });

    const interactions = [
      makeInteraction({ interactionId: 'i-1', displayNumber: 1, promptText: 'Start ___ middle' }),
      makeInteraction({ interactionId: 'i-2', displayNumber: 2, promptText: 'next [blank] end.' }),
    ];
    expect(deriveProjectedSummaryListSegments(interactions)).toEqual(['Start', 'middle next', 'end.']);

    const malformedSummaryList = makeTaskGroup({
      officialTaskType: 'summary-completion-list',
      layoutHint: '{invalid json',
      interactions,
    });
    expect(parseProjectedSummaryListLayout(malformedSummaryList)).toEqual({
      kind: 'summary-list',
      segments: ['Start', 'middle next', 'end.'],
    });

    const validSummaryText = makeTaskGroup({
      officialTaskType: 'summary-completion-text',
      layoutHint: JSON.stringify({ kind: 'summary-text', segments: ['A', 'B', 'C'] }),
      interactions,
    });
    expect(parseProjectedSummaryTextLayout(validSummaryText)).toEqual({
      kind: 'summary-text',
      segments: ['A', 'B', 'C'],
    });

    const noteGroup = makeTaskGroup({
      officialTaskType: 'note-completion',
      layoutHint: JSON.stringify({
        kind: 'note-completion-layout',
        subheading: 'Key Notes',
        sections: [{ heading: 'Part A', questionNumbers: [1] }],
      }),
      interactions,
    });
    const parsedNote = parseProjectedNoteCompletionLayout(noteGroup);
    expect(parsedNote?.subheading).toBe('Key Notes');
    const groupedNotes = noteCompletionSections(noteGroup, parsedNote!);
    expect(groupedNotes).toHaveLength(2);
    expect(groupedNotes[0].heading).toBe('Part A');
    expect(groupedNotes[0].interactions.map((item) => item.interactionId)).toEqual(['i-1']);
    expect(groupedNotes[1].interactions.map((item) => item.interactionId)).toEqual(['i-2']);
  });

  it('builds submission payloads with option-label mapping and skips blank answers', () => {
    const optionSets: ReadingV2ProjectedOptionSet[] = [
      {
        optionSetId: 'os-1',
        options: [
          { optionId: 'opt-a', label: 'A', text: 'First choice' },
          { optionId: 'opt-b', label: 'B', text: 'Second choice' },
        ],
      },
    ];
    const singleChoice = makeInteraction({
      interactionId: 'i-sc',
      displayNumber: 1,
      responseShape: { kind: 'single-choice', optionSetId: 'os-1' },
    });
    const multiSelect = makeInteraction({
      interactionId: 'i-ms',
      displayNumber: 2,
      displayNumberEnd: 3,
      responseShape: { kind: 'multi-select', optionSetId: 'os-1', selectionLimit: 2 },
    });
    const freeText = makeInteraction({
      interactionId: 'i-ft',
      displayNumber: 4,
      responseShape: { kind: 'free-text', wordLimit: 2 },
    });

    expect(isInteractionComplete(multiSelect, ['opt-a'])).toBe(false);
    expect(isInteractionComplete(multiSelect, ['opt-a', 'opt-b'])).toBe(true);
    expect(getSubmissionAnswerValue(singleChoice, 'opt-a', optionSets)).toBe('A');
    expect(getSubmissionAnswerValue(multiSelect, ['opt-a', 'opt-b'], optionSets)).toEqual(['A', 'B']);

    const projection = {
      projectionId: 'proj-1',
      sourceSnapshotVersionId: 'snap-1',
      materialId: 'mat-1',
      content: {
        optionSets,
        sections: [],
        stimuli: [],
        taskGroups: [],
      },
    } as unknown as ReadingV2DerivedProjection;

    const payload = buildReadingV2SubmitPayload(
      projection,
      [singleChoice, multiSelect, freeText],
      {
        'i-sc': 'opt-b',
        'i-ms': ['opt-a', 'opt-b'],
        'i-ft': '   ',
      },
    );

    expect(payload).toEqual({
      projectionId: 'proj-1',
      sourceSnapshotVersionId: 'snap-1',
      materialId: 'mat-1',
      answers: [
        { interactionId: 'i-sc', taskGroupId: 'tg-1', visibleNumber: 1, value: 'B' },
        { interactionId: 'i-ms', taskGroupId: 'tg-1', visibleNumber: 2, value: ['A', 'B'] },
      ],
    });
  });

  it('formats timer seconds with zero-padded minutes and seconds', () => {
    expect(formatRuntimeSeconds(0)).toBe('0:00');
    expect(formatRuntimeSeconds(65)).toBe('1:05');
    expect(formatRuntimeSeconds(3600)).toBe('60:00');
  });
});

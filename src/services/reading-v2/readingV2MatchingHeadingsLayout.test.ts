import { describe, expect, it } from 'vitest';
import { createReadingV2CanonicalFixture } from './fixtures/readingV2CanonicalFixtures';
import {
  extractPassageLabelledParagraphs,
  extractPromptParagraphLabel,
  getMatchingHeadingsParagraphLabel,
  parseMatchingHeadingsLayout,
  reconcileMatchingHeadingsInlineAnchors,
  resolveDocumentMatchingHeadingsInlineLayout,
  resolveMatchingHeadingsInlineLayout,
  serializeMatchingHeadingsLayout,
} from './readingV2MatchingHeadingsLayout';
import type { ReadingV2AnchorId, ReadingV2Document } from '../../types/readingV2.types';

const createLabelledMatchingHeadingsDoc = (): ReadingV2Document => {
  const doc = createReadingV2CanonicalFixture('matching-headings');
  const sectionId = doc.sectionIds[0]!;
  const section = doc.sections[sectionId]!;
  const stimulusId = section.stimulusIds[0]!;
  const stimulus = doc.stimuli[stimulusId]!;
  const taskGroup = doc.taskGroups[section.taskGroupIds[0]!]!;

  if (stimulus.content.kind !== 'passage-content') {
    throw new Error('Expected passage stimulus');
  }

  const paragraphs = [
    { anchorId: 'p-a' as ReadingV2AnchorId, label: 'Paragraph A', text: 'First paragraph about tidal energy.' },
    { anchorId: 'p-b' as ReadingV2AnchorId, label: 'B', text: 'Second paragraph about turbine costs.' },
    { anchorId: 'p-c' as ReadingV2AnchorId, label: 'Paragraph C', text: 'Third paragraph about coastal ecosystems.' },
    { anchorId: 'p-unlabelled' as ReadingV2AnchorId, label: '4', text: 'Unlabelled numeric paragraph.' },
  ];

  const interactions = { ...doc.interactions };
  taskGroup.interactionIds.forEach((id, idx) => {
    const existing = interactions[id]!;
    interactions[id] = {
      ...existing,
      promptText: `Paragraph ${['A', 'B', 'C'][idx] ?? 'A'}`,
      primaryAnchorId: paragraphs[idx]?.anchorId,
    };
  });

  return {
    ...doc,
    stimuli: {
      ...doc.stimuli,
      [stimulusId]: {
        ...stimulus,
        anchorIds: paragraphs.map((p) => p.anchorId),
        content: { kind: 'passage-content', paragraphs },
      },
    },
    taskGroups: {
      ...doc.taskGroups,
      [taskGroup.taskGroupId]: {
        ...taskGroup,
        layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
      },
    },
    interactions,
  };
};

describe('readingV2MatchingHeadingsLayout', () => {
  it('defaults unset, empty, malformed, or unrecognized layoutHints to right-pane', () => {
    expect(parseMatchingHeadingsLayout(undefined)).toEqual({
      kind: 'matching-headings-layout',
      display: 'right-pane',
    });
    expect(parseMatchingHeadingsLayout('')).toEqual({
      kind: 'matching-headings-layout',
      display: 'right-pane',
    });
    expect(parseMatchingHeadingsLayout('{invalid json')).toEqual({
      kind: 'matching-headings-layout',
      display: 'right-pane',
    });
    expect(parseMatchingHeadingsLayout(JSON.stringify({ kind: 'summary-list', segments: [] }))).toEqual({
      kind: 'matching-headings-layout',
      display: 'right-pane',
    });
    expect(parseMatchingHeadingsLayout(JSON.stringify({ kind: 'matching-headings-layout', display: 'floating' }))).toEqual({
      kind: 'matching-headings-layout',
      display: 'right-pane',
    });
    // Non-string and extra-field hints (e.g. forbidden anchorIds) must fall back to right-pane without throwing
    expect(parseMatchingHeadingsLayout({ kind: 'matching-headings-layout', display: 'passage-inline' })).toEqual({
      kind: 'matching-headings-layout',
      display: 'right-pane',
    });
    expect(parseMatchingHeadingsLayout(JSON.stringify({
      kind: 'matching-headings-layout',
      display: 'passage-inline',
      anchorIds: ['p-a'],
    }))).toEqual({
      kind: 'matching-headings-layout',
      display: 'right-pane',
    });
    expect(parseMatchingHeadingsLayout(serializeMatchingHeadingsLayout('passage-inline'))).toEqual({
      kind: 'matching-headings-layout',
      display: 'passage-inline',
    });
    expect(parseMatchingHeadingsLayout(serializeMatchingHeadingsLayout('right-pane'))).toEqual({
      kind: 'matching-headings-layout',
      display: 'right-pane',
    });
  });

  it('normalizes visible paragraph labels and rejects empty or numeric-only labels', () => {
    expect(getMatchingHeadingsParagraphLabel('A')).toBe('A');
    expect(getMatchingHeadingsParagraphLabel('Paragraph b')).toBe('B');
    expect(getMatchingHeadingsParagraphLabel('Section I')).toBe('Section I');
    expect(getMatchingHeadingsParagraphLabel('')).toBeNull();
    expect(getMatchingHeadingsParagraphLabel('   ')).toBeNull();
    expect(getMatchingHeadingsParagraphLabel('1')).toBeNull();
    expect(getMatchingHeadingsParagraphLabel('Paragraph 2')).toBeNull();
  });

  it('resolves valid 1-to-1 passage-inline matching-headings layout', () => {
    const doc = createLabelledMatchingHeadingsDoc();
    const taskGroup = Object.values(doc.taskGroups)[0]!;
    const resolution = resolveDocumentMatchingHeadingsInlineLayout(doc, taskGroup);

    expect(resolution.requestedDisplay).toBe('passage-inline');
    expect(resolution.effectiveDisplay).toBe('passage-inline');
    expect(resolution.isInlineActive).toBe(true);
    expect(resolution.issues).toEqual([]);
    expect(resolution.availableParagraphs.map((p) => p.label)).toEqual(['A', 'B', 'C']);
    expect(resolution.anchorToInteractionId.size).toBe(taskGroup.interactionIds.length);
  });

  it('falls back to right-pane and reports issues for missing, duplicate, unlabelled, and cross-passage anchors', () => {
    const doc = createLabelledMatchingHeadingsDoc();
    const taskGroup = Object.values(doc.taskGroups)[0]!;
    const stimulus = Object.values(doc.stimuli)[0]!;

    const missingAnchor = resolveMatchingHeadingsInlineLayout({
      officialTaskType: 'matching-headings',
      layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
      interactions: [
        { interactionId: 'i1', primaryAnchorId: 'p-a' },
        { interactionId: 'i2', primaryAnchorId: undefined },
      ],
      passageStimulus: stimulus,
    });
    expect(missingAnchor.isInlineActive).toBe(false);
    expect(missingAnchor.effectiveDisplay).toBe('right-pane');
    expect(missingAnchor.issues.map((item) => item.reason)).toEqual(['missing-anchor']);

    const duplicateAnchor = resolveMatchingHeadingsInlineLayout({
      officialTaskType: 'matching-headings',
      layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
      interactions: [
        { interactionId: 'i1', primaryAnchorId: 'p-a' },
        { interactionId: 'i2', primaryAnchorId: 'p-a' },
      ],
      passageStimulus: stimulus,
    });
    expect(duplicateAnchor.isInlineActive).toBe(false);
    expect(duplicateAnchor.issues.map((item) => item.reason)).toEqual(['duplicate-anchor']);

    const unlabelledAnchor = resolveMatchingHeadingsInlineLayout({
      officialTaskType: 'matching-headings',
      layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
      interactions: [
        { interactionId: 'i1', primaryAnchorId: 'p-unlabelled' },
      ],
      passageStimulus: stimulus,
    });
    expect(unlabelledAnchor.isInlineActive).toBe(false);
    expect(unlabelledAnchor.issues.map((item) => item.reason)).toEqual(['unlabelled-paragraph']);

    const crossPassage = resolveMatchingHeadingsInlineLayout({
      officialTaskType: 'matching-headings',
      layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
      interactions: [
        { interactionId: 'i1', primaryAnchorId: 'other-passage-p-a' },
      ],
      passageStimulus: stimulus,
    });
    expect(crossPassage.isInlineActive).toBe(false);
    expect(crossPassage.issues.map((item) => item.reason)).toEqual(['anchor-not-in-passage']);

    const repeatedPassageAnchor = resolveMatchingHeadingsInlineLayout({
      officialTaskType: 'matching-headings',
      layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
      interactions: [
        { interactionId: 'i1', primaryAnchorId: 'dup-anchor' },
      ],
      passageStimulus: {
        stimulusId: 'stim-dup',
        content: {
          kind: 'passage-content',
          paragraphs: [
            { anchorId: 'dup-anchor' as ReadingV2AnchorId, label: 'A', text: 'First paragraph' },
            { anchorId: 'dup-anchor' as ReadingV2AnchorId, label: 'B', text: 'Second paragraph' },
          ],
        },
      },
    });
    expect(repeatedPassageAnchor.isInlineActive).toBe(false);
    expect(repeatedPassageAnchor.issues.map((item) => item.reason)).toEqual(['duplicate-passage-anchor']);
  });

  it('reconciles anchors without trusting mismatched legacy positional cycling or duplicates', () => {
    const doc = createLabelledMatchingHeadingsDoc();
    const stimulus = Object.values(doc.stimuli)[0]!;
    const available = extractPassageLabelledParagraphs(stimulus);

    expect(extractPromptParagraphLabel('Paragraph B')).toBe('B');
    expect(extractPromptParagraphLabel('Section C')).toBe('C');
    expect(extractPromptParagraphLabel('A')).toBe('A');
    expect(extractPromptParagraphLabel('Introduction section')).toBeNull();

    const reconciled = reconcileMatchingHeadingsInlineAnchors(
      [
        { interactionId: 'q1', promptText: 'Paragraph A', primaryAnchorId: 'p-a' },
        // Legacy positional cycling bug: prompt says Paragraph C, anchor points to p-b
        { interactionId: 'q2', promptText: 'Paragraph C', primaryAnchorId: 'p-b' },
        // Duplicate of p-a
        { interactionId: 'q3', promptText: 'Paragraph A', primaryAnchorId: 'p-a' },
        // Unlabelled paragraph
        { interactionId: 'q4', promptText: 'Paragraph D', primaryAnchorId: 'p-unlabelled' },
        // Prompt with no explicit paragraph letter must NOT silently trust positional anchor
        { interactionId: 'q5', promptText: 'Choose the best heading', primaryAnchorId: 'p-c' },
      ],
      available,
    );

    expect(reconciled.get('q1')).toBe('p-a');
    expect(reconciled.get('q2')).toBeUndefined();
    expect(reconciled.get('q3')).toBeUndefined();
    expect(reconciled.get('q4')).toBeUndefined();
    expect(reconciled.get('q5')).toBeUndefined();
  });

  it('rejects mixed option banks, non-matching rows, and duplicate interaction IDs', () => {
    const doc = createLabelledMatchingHeadingsDoc();
    const stimulus = Object.values(doc.stimuli)[0]!;

    const mixedBanks = resolveMatchingHeadingsInlineLayout({
      officialTaskType: 'matching-headings',
      layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
      interactions: [
        { interactionId: 'i1', primaryAnchorId: 'p-a', responseShapeKind: 'matching', optionSetId: 'bank-1' },
        { interactionId: 'i2', primaryAnchorId: 'p-b', responseShapeKind: 'matching', optionSetId: 'bank-2' },
      ],
      optionSets: [
        { optionSetId: 'bank-1', options: [{ optionId: 'o1' }] },
        { optionSetId: 'bank-2', options: [{ optionId: 'o2' }] },
      ],
      passageStimulus: stimulus,
    });
    expect(mixedBanks.isInlineActive).toBe(false);
    expect(mixedBanks.issues.map((item) => item.reason)).toEqual(['inconsistent-option-bank']);

    const freeTextRow = resolveMatchingHeadingsInlineLayout({
      officialTaskType: 'matching-headings',
      layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
      interactions: [
        { interactionId: 'i1', primaryAnchorId: 'p-a', responseShapeKind: 'matching', optionSetId: 'bank-1' },
        { interactionId: 'i2', primaryAnchorId: 'p-b', responseShapeKind: 'short-text' },
      ],
      optionSets: [{ optionSetId: 'bank-1', options: [{ optionId: 'o1' }] }],
      passageStimulus: stimulus,
    });
    expect(freeTextRow.isInlineActive).toBe(false);
    expect(freeTextRow.issues.map((item) => item.reason)).toEqual(['inconsistent-option-bank']);

    const duplicateInteraction = resolveMatchingHeadingsInlineLayout({
      officialTaskType: 'matching-headings',
      layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
      interactions: [
        { interactionId: 'i1', primaryAnchorId: 'p-a', responseShapeKind: 'matching', optionSetId: 'bank-1' },
        { interactionId: 'i1', primaryAnchorId: 'p-b', responseShapeKind: 'matching', optionSetId: 'bank-1' },
      ],
      optionSets: [{ optionSetId: 'bank-1', options: [{ optionId: 'o1' }] }],
      passageStimulus: stimulus,
    });
    expect(duplicateInteraction.isInlineActive).toBe(false);
    expect(duplicateInteraction.issues.map((item) => item.reason)).toEqual(['duplicate-interaction']);
  });
});

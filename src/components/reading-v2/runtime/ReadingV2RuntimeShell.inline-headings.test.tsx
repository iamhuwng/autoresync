import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createReadingV2CanonicalFixture } from '../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import { serializeMatchingHeadingsLayout } from '../../../services/reading-v2/readingV2MatchingHeadingsLayout';
import {
  createReadingV2AssignmentPayload,
  createReadingV2MasterHomeworkSet,
} from '../../../services/reading-v2/readingV2PassageHomework.service';
import {
  generateReadingV2PreviewProjection,
  generateReadingV2StudentSafeProjection,
} from '../../../services/reading-v2/readingV2Projection.service';
import { scoreReadingV2Attempt } from '../../../services/reading-v2/readingV2Scoring.service';
import {
  buildReadingV2TeacherSelectedPassageComposition,
  buildReadingV2TeacherSelectedPassageDocument,
} from '../../../services/reading-v2/readingV2TeacherComposition.service';
import {
  READING_V2_SCHEMA_VERSION,
  readingV2Ids,
  type ReadingV2AnchorId,
  type ReadingV2Document,
  type ReadingV2PublishedSnapshot,
} from '../../../types/readingV2.types';
import { ReadingV2RuntimeShell, type ReadingV2RuntimeSubmitPayload } from './ReadingV2RuntimeShell';

const mockScreenSize = vi.fn(() => ({
  isMobile: false,
  isTablet: false,
  isDesktop: true,
  width: 1280,
  height: 800,
}));

vi.mock('../../../core/platform/hooks/useScreenSize', () => ({
  useScreenSize: () => mockScreenSize(),
}));

const createValidInlineMatchingHeadingsDoc = (): ReadingV2Document => {
  const base = createReadingV2CanonicalFixture('matching-headings');
  const sectionId = base.sectionIds[0]!;
  const section = base.sections[sectionId]!;
  const stimulusId = section.stimulusIds[0]!;
  const stimulus = base.stimuli[stimulusId]!;
  const taskGroupId = section.taskGroupIds[0]!;
  const taskGroup = base.taskGroups[taskGroupId]!;

  if (stimulus.content.kind !== 'passage-content') {
    throw new Error('Expected passage stimulus');
  }

  const anchorA = readingV2Ids.anchorId('inline-p-a');
  const anchorB = readingV2Ids.anchorId('inline-p-b');
  const anchorC = readingV2Ids.anchorId('inline-p-c');
  const paragraphs = [
    { anchorId: anchorA, label: 'Paragraph A', text: 'Paragraph A discusses early maritime navigation.' },
    { anchorId: anchorB, label: 'Paragraph B', text: 'Paragraph B examines compass construction techniques.' },
    { anchorId: anchorC, label: 'Paragraph C', text: 'Paragraph C explains modern satellite positioning.' },
  ];

  const anchors: ReadingV2Document['anchors'] = {
    [anchorA]: { anchorId: anchorA, stimulusId, kind: 'paragraph', label: 'Paragraph A' },
    [anchorB]: { anchorId: anchorB, stimulusId, kind: 'paragraph', label: 'Paragraph B' },
    [anchorC]: { anchorId: anchorC, stimulusId, kind: 'paragraph', label: 'Paragraph C' },
  };

  const interactions = { ...base.interactions };
  taskGroup.interactionIds.forEach((interactionId, index) => {
    const existing = interactions[interactionId]!;
    interactions[interactionId] = {
      ...existing,
      promptText: `Paragraph ${['A', 'B', 'C'][index] ?? 'A'}`,
      primaryAnchorId: [anchorA, anchorB, anchorC][index],
    };
  });

  return {
    ...base,
    anchors,
    stimuli: {
      ...base.stimuli,
      [stimulusId]: {
        ...stimulus,
        title: 'Navigation Through History',
        anchorIds: [anchorA, anchorB, anchorC],
        content: { kind: 'passage-content', paragraphs },
      },
    },
    taskGroups: {
      ...base.taskGroups,
      [taskGroupId]: {
        ...taskGroup,
        stimulusRefs: [{ stimulusId, anchorIds: [anchorA, anchorB, anchorC] }],
        layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
      },
    },
    interactions,
  };
};

const createPublishedSnapshot = (
  document: ReadingV2Document,
  materialId = 'mat-inline-headings',
  snapshotVersionId = 'snap-inline-1',
): ReadingV2PublishedSnapshot => ({
  deliveryEngine: 'reading-v2',
  plane: 'published',
  schemaVersion: READING_V2_SCHEMA_VERSION,
  materialId: readingV2Ids.materialId(materialId),
  snapshotVersionId: readingV2Ids.snapshotVersionId(snapshotVersionId),
  ownerId: 'teacher-1',
  publishedAt: '2026-12-08T00:00:00.000Z',
  document,
});

const createMockDataTransfer = () => {
  const store = new Map<string, string>();
  return {
    effectAllowed: 'move',
    dropEffect: 'move',
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
    getData: (type: string) => store.get(type) ?? '',
  };
};

describe('ReadingV2RuntimeShell — Track C Matching Headings Inline Display', () => {
  beforeEach(() => {
    mockScreenSize.mockReturnValue({
      isMobile: false,
      isTablet: false,
      isDesktop: true,
      width: 1280,
      height: 800,
    });
  });

  it('supports desktop DnD, click-pick -> click-slot, swap, drag-back-to-bank clear, Backspace clear, x clear, and footer jump', () => {
    const doc = createValidInlineMatchingHeadingsDoc();
    const snapshot = createPublishedSnapshot(doc);
    const projection = generateReadingV2StudentSafeProjection(snapshot);
    const optionSet = projection.content.optionSets[0]!;
    const opt1 = optionSet.options[0]!;
    const opt2 = optionSet.options[1]!;

    render(<ReadingV2RuntimeShell projection={projection} />);

    // Right pane shows Heading Bank + concise hint, NOT duplicated question rows
    expect(screen.getByTestId('reading-v2-inline-headings-hint')).toBeInTheDocument();
    expect(screen.queryByTestId('reading-v2-matching-slot-1')).not.toBeInTheDocument();

    // Passage pane renders inline drop boxes above linked paragraphs, outside text anchors
    const slot1 = screen.getByTestId('reading-v2-inline-heading-slot-1');
    const slot2 = screen.getByTestId('reading-v2-inline-heading-slot-2');
    expect(slot1.closest('[data-reading-v2-text-anchor]')).toBeNull();
    expect(slot1).toHaveTextContent('Drop or select heading (Q1)');

    // 1. Desktop DnD from right-pane bank chip into passage inline box
    const bankChip1 = screen.getByRole('button', { name: new RegExp(`^${opt1.label}\\.`) });
    const dt1 = createMockDataTransfer();
    fireEvent.dragStart(bankChip1, { dataTransfer: dt1 });
    fireEvent.dragOver(slot1, { dataTransfer: dt1 });
    fireEvent.drop(slot1, { dataTransfer: dt1 });
    expect(slot1).toHaveAttribute('data-filled', 'true');
    expect(slot1).toHaveTextContent(opt1.label);

    // 2. Click-pick in right-pane bank -> click inline slot 2
    const bankChip2 = screen.getByRole('button', { name: new RegExp(`^${opt2.label}\\.`) });
    fireEvent.click(bankChip2);
    expect(bankChip2).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(slot2);
    expect(slot2).toHaveAttribute('data-filled', 'true');
    expect(slot2).toHaveTextContent(opt2.label);

    // 3. Slot-to-slot swap (drag slot1 onto slot2)
    const dtSwap = createMockDataTransfer();
    fireEvent.dragStart(slot1, { dataTransfer: dtSwap });
    fireEvent.drop(slot2, { dataTransfer: dtSwap });
    expect(slot1).toHaveTextContent(opt2.label);
    expect(slot2).toHaveTextContent(opt1.label);

    // 4. Drag-back-to-bank clear (drag slot1 onto reference bank)
    const bankSection = screen.getByLabelText('Matching headings reference list');
    const dtClear = createMockDataTransfer();
    fireEvent.dragStart(slot1, { dataTransfer: dtClear });
    fireEvent.dragOver(bankSection, { dataTransfer: dtClear });
    fireEvent.drop(bankSection, { dataTransfer: dtClear });
    expect(slot1).toHaveAttribute('data-filled', 'false');

    // 5. Backspace clear on slot2
    fireEvent.keyDown(slot2, { key: 'Backspace' });
    expect(slot2).toHaveAttribute('data-filled', 'false');

    // 6. Re-assign slot1 via click-pick and clear via x button
    fireEvent.click(bankChip1);
    fireEvent.click(slot1);
    expect(slot1).toHaveAttribute('data-filled', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Clear Question 1' }));
    expect(slot1).toHaveAttribute('data-filled', 'false');

    // 7. Footer pill jump focuses inline heading box in passage
    const footerPill2 = screen.getByTestId('reading-v2-pill-2');
    fireEvent.click(footerPill2);
    expect(document.getElementById('reading-v2-question-2')).toHaveClass('reading-v2-runtime__question-anchor--focused');
  });

  it('renders mobile 1-tap heading picker directly in the passage and shows Heading Bank in bottom sheet', () => {
    mockScreenSize.mockReturnValue({
      isMobile: true,
      isTablet: false,
      isDesktop: false,
      width: 390,
      height: 844,
    });

    const doc = createValidInlineMatchingHeadingsDoc();
    const projection = generateReadingV2StudentSafeProjection(createPublishedSnapshot(doc));
    const optionSet = projection.content.optionSets[0]!;
    const opt1 = optionSet.options[0]!;

    render(<ReadingV2RuntimeShell projection={projection} />);

    const picker1 = screen.getByTestId('reading-v2-inline-heading-slot-1') as HTMLSelectElement;
    const picker2 = screen.getByTestId('reading-v2-inline-heading-slot-2') as HTMLSelectElement;
    expect(picker1.tagName).toBe('SELECT');

    fireEvent.change(picker1, { target: { value: opt1.optionId } });
    expect(picker1.value).toBe(opt1.optionId);

    // Option reuse is disallowed -> opt1 should be disabled in picker2
    const opt1InPicker2 = Array.from(picker2.options).find((entry) => entry.value === opt1.optionId);
    expect(opt1InPicker2?.disabled).toBe(true);

    // Clear button works on mobile
    fireEvent.click(screen.getByRole('button', { name: 'Clear Question 1' }));
    expect(picker1.value).toBe('');

    // Opening Bottom-Sheet Question Surface still shows Heading Bank + hint cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Open Questions' }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByLabelText('Matching headings reference list')).toBeInTheDocument();
    expect(within(sheet).getByTestId('reading-v2-inline-headings-hint')).toBeInTheDocument();
  });

  it('falls back the ENTIRE group to right pane when any anchor is missing, unlabelled, or duplicate', () => {
    const doc = createValidInlineMatchingHeadingsDoc();
    const projection = generateReadingV2StudentSafeProjection(createPublishedSnapshot(doc));

    // Corrupt interaction 2 to duplicate interaction 1's primaryAnchorId
    const firstGroup = projection.content.taskGroups[0]!;
    const brokenProjection = {
      ...projection,
      content: {
        ...projection.content,
        taskGroups: [
          {
            ...firstGroup,
            interactions: firstGroup.interactions.map((interaction, idx) =>
              idx === 1
                ? { ...interaction, primaryAnchorId: firstGroup.interactions[0]!.primaryAnchorId }
                : interaction,
            ),
          },
        ],
      },
    };

    render(<ReadingV2RuntimeShell projection={brokenProjection} />);

    // Entire group must fall back cleanly to right pane — zero inline slots rendered
    expect(screen.queryByTestId('reading-v2-inline-heading-slot-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('reading-v2-inline-heading-slot-2')).not.toBeInTheDocument();
    expect(screen.getByTestId('reading-v2-matching-slot-1')).toBeInTheDocument();
    expect(screen.getByTestId('reading-v2-matching-slot-2')).toBeInTheDocument();
  });

  it('preserves passage-inline layout, interactionIds, and exact scoring across Publish, Preview, Master Composition, and Frozen Homework', async () => {
    const doc = createValidInlineMatchingHeadingsDoc();
    const snapshot = createPublishedSnapshot(doc);
    const directProjection = generateReadingV2StudentSafeProjection(snapshot);
    const previewProjection = generateReadingV2PreviewProjection({
      draftId: 'draft-inline-1',
      ownerId: 'teacher-1',
      document: doc,
    });

    // 1. Direct publish & Teacher Preview both keep identical interactionIds and inline slots
    expect(previewProjection.content.taskGroups[0]!.layoutHint).toBe(directProjection.content.taskGroups[0]!.layoutHint);
    expect(previewProjection.content.taskGroups[0]!.interactions.map((i) => i.interactionId))
      .toEqual(directProjection.content.taskGroups[0]!.interactions.map((i) => i.interactionId));

    // 2. Master composition (multi-passage ID prefixing) remaps primaryAnchorId while keeping JSON layoutHint valid
    const passage2Doc = createReadingV2CanonicalFixture('true-false-not-given');
    const passage2Snapshot = createPublishedSnapshot(passage2Doc, 'mat-tfng', 'snap-tfng-1');
    const composition = buildReadingV2TeacherSelectedPassageComposition({
      teacherId: 'teacher-1',
      passages: [
        {
          materialId: 'mat-inline-headings',
          publishedSnapshotVersionId: 'snap-inline-1',
          title: 'Navigation Through History',
          questionCount: Object.keys(doc.interactions).length,
          testTypeIds: ['ielts-reading'],
        },
        {
          materialId: 'mat-tfng',
          publishedSnapshotVersionId: 'snap-tfng-1',
          title: 'Passage 2',
          questionCount: Object.keys(passage2Doc.interactions).length,
          testTypeIds: ['ielts-reading'],
        },
      ],
    });
    const composedDoc = buildReadingV2TeacherSelectedPassageDocument({
      composition,
      snapshots: [snapshot, passage2Snapshot],
    });
    const composedSnapshot = createPublishedSnapshot(composedDoc, 'mat-master-1', 'snap-master-1');
    const composedProjection = generateReadingV2StudentSafeProjection(composedSnapshot);

    // Master composition prefixed anchors still resolve as passage-inline!
    const masterSubmitted: ReadingV2RuntimeSubmitPayload[] = [];
    const { unmount } = render(
      <ReadingV2RuntimeShell
        projection={composedProjection}
        onSubmit={(payload) => {
          masterSubmitted.push(payload);
        }}
      />,
    );

    const inlineSlot1 = screen.getByTestId('reading-v2-inline-heading-slot-1');
    const inlineSlot2 = screen.getByTestId('reading-v2-inline-heading-slot-2');
    expect(inlineSlot1).toBeInTheDocument();
    expect(inlineSlot2).toBeInTheDocument();

    // Answer Q1 & Q2 with their exact correct option labels via click-pick -> click-slot
    const composedGroup = composedDoc.taskGroups[composedDoc.sections[composedDoc.sectionIds[0]!]!.taskGroupIds[0]!]!;
    const composedOptionSet = composedProjection.content.optionSets.find(
      (set) => set.taskGroupId === composedGroup.taskGroupId,
    )!;
    composedGroup.interactionIds.forEach((interactionId, idx) => {
      const correctLabel = composedDoc.interactions[interactionId]!.scoringRule.acceptableAnswers![0]!;
      const option = composedOptionSet.options.find((opt) => opt.label === correctLabel)!;
      const chip = screen.getByRole('button', { name: new RegExp(`^${option.label}\\.`) });
      fireEvent.click(chip);
      fireEvent.click(screen.getByTestId(`reading-v2-inline-heading-slot-${idx + 1}`));
    });

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Submit' }));

    await waitFor(() => expect(masterSubmitted).toHaveLength(1));
    const submittedPayload = masterSubmitted[0]!;
    const scored = scoreReadingV2Attempt({
      resultId: readingV2Ids.resultId('res-inline-master-1'),
      testId: 'test-inline-master-1',
      studentId: 'student-1',
      ownerId: 'teacher-1',
      attempt: {
        deliveryEngine: 'reading-v2',
        plane: 'attempt',
        schemaVersion: READING_V2_SCHEMA_VERSION,
        attemptId: readingV2Ids.attemptId('att-inline-master-1'),
        studentId: 'student-1',
        materialId: composedSnapshot.materialId,
        sourceSnapshotVersionId: composedSnapshot.snapshotVersionId,
        status: 'submitted',
        startedAt: '2026-12-08T00:00:00.000Z',
        updatedAt: '2026-12-08T00:01:00.000Z',
        submittedAt: '2026-12-08T00:01:00.000Z',
        answers: Object.fromEntries(
          submittedPayload.answers.map((entry) => [
            entry.interactionId,
            {
              interactionId: entry.interactionId,
              taskGroupId: entry.taskGroupId,
              visibleNumber: entry.visibleNumber,
              value: entry.value,
            },
          ]),
        ),
      },
      snapshot: composedSnapshot,
      projection: composedProjection,
    });
    const correctCount = scored.interactions.filter(
      (entry) => composedGroup.interactionIds.includes(entry.interactionId)
        && entry.score === entry.maxScore
        && entry.maxScore > 0,
    ).length;
    expect(correctCount).toBe(composedGroup.interactionIds.length);
    unmount();

    // 3. Frozen homework snapshot payload preserves passage-inline layout
    const passage2Projection = generateReadingV2StudentSafeProjection(passage2Snapshot);
    const homeworkSet = createReadingV2MasterHomeworkSet({
      homeworkId: 'hw-inline-1',
      composition,
    });
    const homeworkPayload = createReadingV2AssignmentPayload({
      homeworkId: 'hw-inline-1',
      composition,
      homeworkSet,
      projections: [directProjection, passage2Projection],
    });

    render(<ReadingV2RuntimeShell projection={homeworkPayload.projection} />);
    expect(screen.getByTestId('reading-v2-inline-heading-slot-1')).toBeInTheDocument();
    expect(screen.getByTestId('reading-v2-inline-heading-slot-2')).toBeInTheDocument();
  });
});

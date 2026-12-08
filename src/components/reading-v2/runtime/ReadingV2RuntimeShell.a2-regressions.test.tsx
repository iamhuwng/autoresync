import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storage } from '../../../core/platform/storage';
import { createReadingV2CanonicalFixture } from '../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import {
  READING_V2_PROJECTION_FIXTURES,
  READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE,
} from '../../../services/reading-v2/fixtures/readingV2ProjectionFixtures';
import { generateReadingV2PreviewProjection } from '../../../services/reading-v2/readingV2Projection.service';
import type { ReadingV2RuntimeDraft } from '../../../services/reading-v2/readingV2RuntimeDraft.service';
import { ReadingV2RuntimeShell } from './ReadingV2RuntimeShell';

const setViewport = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  window.dispatchEvent(new Event('resize'));
};

describe('ReadingV2RuntimeShell Slice A2 Sol-Review Regressions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('replays pre-hydration note additions on top of saved v1 draft notes without erasing saved notes', async () => {
    setViewport(1366, 900);
    const persistenceKey = 'reading-v2:practice:stu-reg:mat-1:proj-hydration-notes';
    const savedDraft: ReadingV2RuntimeDraft = {
      schemaVersion: 1,
      projectionId: READING_V2_PROJECTION_FIXTURES.studentSafe.projectionId,
      sourceSnapshotVersionId: READING_V2_PROJECTION_FIXTURES.studentSafe.sourceSnapshotVersionId,
      answers: {},
      highlights: [],
      notes: [
        {
          id: 'saved-note-1',
          content: 'Existing saved note',
          stimulusId: READING_V2_PROJECTION_FIXTURES.studentSafe.content.stimuli[0]?.stimulusId,
          createdAt: 1000,
        },
      ],
      updatedAt: 1000,
    };

    let resolveGet!: (value: ReadingV2RuntimeDraft | null) => void;
    const delayedGet = new Promise<ReadingV2RuntimeDraft | null>((resolve) => {
      resolveGet = resolve;
    });
    const realGet = storage.get.bind(storage);
    vi.spyOn(storage, 'get').mockImplementation((key: string) =>
      key === persistenceKey ? (delayedGet as Promise<never>) : realGet(key),
    );

    render(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        persistenceKey={persistenceKey}
      />,
    );

    // Add a new note BEFORE hydration resolves
    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    const drawer = screen.getByTestId('reading-v2-notes-drawer');
    fireEvent.change(within(drawer).getByRole('textbox', { name: 'New note' }), {
      target: { value: 'Pre-hydration note' },
    });
    fireEvent.click(within(drawer).getByTestId('reading-v2-add-note-btn'));

    // Now resolve hydration with the existing saved note
    resolveGet(savedDraft);

    await waitFor(() => {
      expect(within(drawer).getByText('Pre-hydration note')).toBeInTheDocument();
      expect(within(drawer).getByText('Existing saved note')).toBeInTheDocument();
    });
  });

  it('clicking a highlighted mark inside an unselected MCQ option opens mark popover without selecting the radio', () => {
    setViewport(1366, 900);
    const mcqFixture = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['multiple-choice'].studentSafe;
    render(<ReadingV2RuntimeShell projection={mcqFixture} />);

    const optionTextAnchor = document.querySelector<HTMLElement>('.reading-v2-runtime__option-text [data-highlight-node-id]')!;
    const textNode = optionTextAnchor.firstChild as Text;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, Math.min(6, textNode.textContent!.length));
    range.getBoundingClientRect = () => ({ x: 100, y: 100, top: 100, bottom: 120, left: 100, right: 160, width: 60, height: 20, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
      anchorNode: textNode,
      rangeCount: 1,
      getRangeAt: () => range,
      toString: () => range.toString(),
      removeAllRanges: vi.fn(),
    } as unknown as Selection);

    const questionsSection = document.querySelector<HTMLElement>('.reading-v2-runtime__section-questions')!;
    fireEvent.mouseUp(questionsSection);
    fireEvent.click(within(screen.getByTestId('reading-v2-selection-popover')).getByRole('button', { name: 'Highlight' }));

    const firstRadio = screen.getAllByRole('radio')[0]!;
    expect(firstRadio).not.toBeChecked();

    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: true,
      rangeCount: 0,
      toString: () => '',
    } as unknown as Selection);

    const mark = optionTextAnchor.querySelector<HTMLElement>('mark[data-highlight-id]')!;
    fireEvent.click(mark);
    expect(screen.getByTestId('reading-v2-mark-popover')).toBeInTheDocument();
    expect(firstRadio).not.toBeChecked();
  });

  it('closes phone question sheet when changedTouches crosses 72px on touchend', () => {
    setViewport(390, 844);
    render(<ReadingV2RuntimeShell projection={READING_V2_PROJECTION_FIXTURES.studentSafe} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open Questions' }));
    const sheet = screen.getByRole('dialog', { name: 'Bottom-sheet question surface' });
    const dragZone = within(sheet).getByTestId('reading-v2-sheet-drag-zone');

    fireEvent.touchStart(dragZone, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(dragZone, { touches: [{ clientY: 150 }] });
    fireEvent.touchEnd(dragZone, { changedTouches: [{ clientY: 185 }] });

    expect(screen.queryByRole('dialog', { name: 'Bottom-sheet question surface' })).not.toBeInTheDocument();
  });

  it('preserves optionReuse: allowed in projection and allows Summary-from-List option reuse without clearing Q1', () => {
    setViewport(1366, 900);
    const doc = createReadingV2CanonicalFixture('summary-completion-list');
    const baseGroup = Object.values(doc.taskGroups)[0]!;
    const reusableDoc = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        [baseGroup.taskGroupId]: {
          ...baseGroup,
          answerRule: {
            ...baseGroup.answerRule,
            optionReuse: 'allowed' as const,
          },
        },
      },
    };
    const projection = generateReadingV2PreviewProjection({
      draftId: 'draft-reusable-summary',
      ownerId: 'teacher-1',
      document: reusableDoc,
    });
    expect(projection.content.taskGroups[0]?.optionReuse).toBe('allowed');

    render(<ReadingV2RuntimeShell projection={projection} />);
    const wordBank = screen.getByLabelText('Summary completion option list');
    const firstChip = within(wordBank).getAllByRole('button')[0]!;
    const slot1 = screen.getByTestId('reading-v2-summary-slot-1');
    const slot2 = screen.getByTestId('reading-v2-summary-slot-2');

    fireEvent.click(firstChip);
    fireEvent.click(slot1);
    expect(slot1).toHaveAttribute('data-filled', 'true');

    fireEvent.click(firstChip);
    fireEvent.click(slot2);
    expect(slot1).toHaveAttribute('data-filled', 'true');
    expect(slot2).toHaveAttribute('data-filled', 'true');
  });

  it('keeps note association after highlight merge and opens mark popover via Enter key', () => {
    setViewport(1366, 900);
    render(<ReadingV2RuntimeShell projection={READING_V2_PROJECTION_FIXTURES.studentSafe} />);

    const passage = screen.getByRole('article', { name: 'Reading passage' });
    const anchor = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor]')!;
    const mockRange = (node: Text, start: number, end: number) => {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      range.getBoundingClientRect = () => ({ x: 100, y: 120, top: 120, bottom: 140, left: 80, right: 140, width: 60, height: 20, toJSON: () => ({}) }) as DOMRect;
      vi.spyOn(window, 'getSelection').mockReturnValue({
        isCollapsed: false,
        anchorNode: node,
        rangeCount: 1,
        getRangeAt: () => range,
        toString: () => range.toString(),
        removeAllRanges: vi.fn(),
      } as unknown as Selection);
    };

    // 1) Create a note on [0..8]
    mockRange(anchor.firstChild as Text, 0, 8);
    fireEvent.mouseUp(passage);
    fireEvent.click(within(screen.getByTestId('reading-v2-selection-popover')).getByRole('button', { name: 'Note' }));
    fireEvent.click(within(screen.getByTestId('reading-v2-notes-drawer')).getByRole('button', { name: 'Close' }));

    // 2) Extend highlight adjacent/overlapping [4..16] so the highlights merge
    const walker = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT);
    const firstText = walker.nextNode() as Text;
    const secondText = walker.nextNode() as Text;
    const extendRange = document.createRange();
    extendRange.setStart(firstText, 4);
    extendRange.setEnd(secondText, Math.min(8, secondText.textContent!.length));
    extendRange.getBoundingClientRect = () => ({ x: 110, y: 120, top: 120, bottom: 140, left: 90, right: 160, width: 70, height: 20, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
      anchorNode: firstText,
      rangeCount: 1,
      getRangeAt: () => extendRange,
      toString: () => extendRange.toString(),
      removeAllRanges: vi.fn(),
    } as unknown as Selection);
    fireEvent.mouseUp(passage);
    fireEvent.click(within(screen.getByTestId('reading-v2-selection-popover')).getByRole('button', { name: 'Highlight' }));

    // 3) Activate merged mark via keyboard Enter -> still shows Edit Note!
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: true,
      rangeCount: 0,
      toString: () => '',
    } as unknown as Selection);
    const mergedMark = passage.querySelector<HTMLElement>('mark[data-highlight-id]')!;
    expect(mergedMark).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(mergedMark, { key: 'Enter' });
    expect(within(screen.getByTestId('reading-v2-mark-popover')).getByRole('button', { name: 'Edit Note' })).toBeInTheDocument();
  });

  it('does not expand or resurrect an overlapping highlight added and removed before delayed hydration resolves', async () => {
    setViewport(1366, 900);
    const persistenceKey = 'reading-v2:practice:stu-reg:mat-1:proj-hl-remove-race';
    const fixture = READING_V2_PROJECTION_FIXTURES.studentSafe;
    const stimulus = fixture.content.stimuli[0]!;
    const paragraphAnchorId = stimulus.anchorIds[0]!;

    const savedDraft: ReadingV2RuntimeDraft = {
      schemaVersion: 1,
      projectionId: fixture.projectionId,
      sourceSnapshotVersionId: fixture.sourceSnapshotVersionId,
      answers: {},
      highlights: [
        {
          id: 'saved-hl-1',
          text: 'Saved',
          color: '#fff59d',
          stimulusId: stimulus.stimulusId,
          paragraphAnchorId,
          nodeId: paragraphAnchorId,
          startOffset: 0,
          endOffset: 5,
        },
      ],
      updatedAt: 1000,
    };

    let resolveGet!: (value: ReadingV2RuntimeDraft | null) => void;
    const delayedGet = new Promise<ReadingV2RuntimeDraft | null>((resolve) => {
      resolveGet = resolve;
    });
    const realGet = storage.get.bind(storage);
    vi.spyOn(storage, 'get').mockImplementation((key: string) =>
      key === persistenceKey ? (delayedGet as Promise<never>) : realGet(key),
    );

    render(<ReadingV2RuntimeShell projection={fixture} persistenceKey={persistenceKey} />);

    // Add overlapping highlight [3..12] before hydration, then remove it
    const passage = screen.getByRole('article', { name: 'Reading passage' });
    const anchor = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor]')!;
    const textNode = anchor.firstChild as Text;
    const range = document.createRange();
    range.setStart(textNode, 3);
    range.setEnd(textNode, 12);
    range.getBoundingClientRect = () => ({ x: 100, y: 120, top: 120, bottom: 140, left: 80, right: 140, width: 60, height: 20, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
      anchorNode: textNode,
      rangeCount: 1,
      getRangeAt: () => range,
      toString: () => range.toString(),
      removeAllRanges: vi.fn(),
    } as unknown as Selection);
    fireEvent.mouseUp(passage);
    fireEvent.click(within(screen.getByTestId('reading-v2-selection-popover')).getByRole('button', { name: 'Highlight' }));

    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: true,
      rangeCount: 0,
      toString: () => '',
    } as unknown as Selection);
    const addedMark = passage.querySelector<HTMLElement>('mark[data-highlight-id]')!;
    fireEvent.click(addedMark);
    fireEvent.click(within(screen.getByTestId('reading-v2-mark-popover')).getByRole('button', { name: 'Remove' }));

    // Resolve hydration -> only original [0..5] saved mark remains
    resolveGet(savedDraft);
    await waitFor(() => {
      const marks = passage.querySelectorAll<HTMLElement>('mark[data-highlight-id]');
      expect(marks).toHaveLength(1);
      expect(marks[0]?.dataset.highlightId).toBe('saved-hl-1');
      expect(marks[0]?.textContent?.length).toBe(5);
    });
  });

  it('allows annotating Matching bank option text and restores focus inside the phone sheet when closing a question note', () => {
    setViewport(390, 844);
    const matchingFixture = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['matching-headings'].studentSafe;
    render(<ReadingV2RuntimeShell projection={matchingFixture} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open Questions' }));
    const sheet = screen.getByRole('dialog', { name: 'Bottom-sheet question surface' });
    const bankTextAnchor = sheet.querySelector<HTMLElement>('.reading-v2-runtime__bank-text [data-highlight-node-id]')!;
    expect(bankTextAnchor).not.toBeNull();
    const textNode = bankTextAnchor.firstChild as Text;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, Math.min(8, textNode.textContent!.length));
    range.getBoundingClientRect = () => ({ x: 310, y: 160, top: 160, bottom: 180, left: 280, right: 315, width: 35, height: 20, toJSON: () => ({}) }) as DOMRect;
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
      anchorNode: textNode,
      rangeCount: 1,
      getRangeAt: () => range,
      toString: () => range.toString(),
      removeAllRanges: vi.fn(),
    } as unknown as Selection);

    const questionsSection = sheet.querySelector<HTMLElement>('.reading-v2-runtime__section-questions')!;
    fireEvent.mouseUp(questionsSection);
    const popover = screen.getByTestId('reading-v2-selection-popover');
    expect(parseFloat(popover.style.left)).toBeGreaterThanOrEqual(8);

    fireEvent.click(within(popover).getByRole('button', { name: 'Note' }));
    const drawer = screen.getByTestId('reading-v2-notes-drawer');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));

    expect(sheet.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'More options' }));
  });
});

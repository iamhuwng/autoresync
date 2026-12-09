import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storage } from '../../../core/platform/storage';
import {
  READING_V2_PROJECTION_FIXTURES,
  READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE,
} from '../../../services/reading-v2/fixtures/readingV2ProjectionFixtures';
import type { ReadingV2DerivedProjection } from '../../../services/reading-v2/readingV2Projection.service';
import type { ReadingV2RuntimeDraft } from '../../../services/reading-v2/readingV2RuntimeDraft.service';
import { mergeReadingV2Highlights } from './readingV2RuntimeHighlights';
import { hasOverlappingDiagramHotspots } from './renderers/StructuredEntryRenderers';
import { serializeReadingV2MatchingLayout } from '../../../services/reading-v2/readingV2MatchingLayout';
import { ReadingV2RuntimeShell } from './ReadingV2RuntimeShell';

const setViewport = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  window.dispatchEvent(new Event('resize'));
};

const mockSelectionOnTextNode = (textNode: Text, start: number, end: number) => {
  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, end);
  range.getBoundingClientRect = () => ({
    x: 120,
    y: 140,
    top: 140,
    bottom: 160,
    left: 100,
    right: 180,
    width: 80,
    height: 20,
    toJSON: () => ({}),
  }) as DOMRect;
  const text = textNode.textContent?.slice(start, end) ?? '';
  const removeAllRanges = vi.fn();
  vi.spyOn(window, 'getSelection').mockReturnValue({
    isCollapsed: false,
    anchorNode: textNode,
    rangeCount: 1,
    getRangeAt: () => range,
    toString: () => text,
    removeAllRanges,
  } as unknown as Selection);
  return { range, removeAllRanges };
};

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

describe('ReadingV2RuntimeShell Slice A2 (Notes, Highlights, DnD, Sheet Ergonomics & Polish)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('merges overlapping and adjacent highlight ranges cleanly on the same node', () => {
    const first = {
      id: 'h-1',
      text: 'hello wor',
      color: '#fff59d',
      stimulusId: 's-1',
      paragraphAnchorId: 'p-1',
      startOffset: 0,
      endOffset: 9,
    };
    const overlapping = {
      id: 'h-2',
      text: 'world!',
      color: '#b7f7c4',
      stimulusId: 's-1',
      paragraphAnchorId: 'p-1',
      startOffset: 6,
      endOffset: 12,
    };
    const merged = mergeReadingV2Highlights([first], overlapping);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      startOffset: 0,
      endOffset: 12,
      text: 'hello world!',
      color: '#b7f7c4',
    });
  });

  it('shows floating selection popover across BOTH Passage and Questions, supports single-mark removal, and persists highlights in v1 draft', async () => {
    setViewport(1366, 900);
    const persistenceKey = 'reading-v2:practice:stu-a2:mat-1:proj-hl';
    render(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        persistenceKey={persistenceKey}
      />,
    );

    const passage = screen.getByRole('article', { name: 'Reading passage' });
    const passageAnchor = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor]');
    expect(passageAnchor).not.toBeNull();
    const passageTextNode = passageAnchor!.firstChild as Text;
    mockSelectionOnTextNode(passageTextNode, 0, 12);
    fireEvent.mouseUp(passage);

    const popover = screen.getByTestId('reading-v2-selection-popover');
    fireEvent.click(within(popover).getByRole('button', { name: 'Highlight' }));
    expect(passage.querySelectorAll('mark.reading-v2-runtime__highlight')).toHaveLength(1);

    // Highlight in Questions pane too
    const questionsSection = document.querySelector<HTMLElement>('.reading-v2-runtime__section-questions')!;
    const questionAnchor = questionsSection.querySelector<HTMLElement>('[data-highlight-node-id]');
    expect(questionAnchor).not.toBeNull();
    const walker = document.createTreeWalker(questionAnchor!, NodeFilter.SHOW_TEXT);
    const questionTextNode = walker.nextNode() as Text;
    mockSelectionOnTextNode(questionTextNode, 0, Math.min(8, questionTextNode.textContent!.length));
    fireEvent.mouseUp(questionsSection);

    const qPopover = screen.getByTestId('reading-v2-selection-popover');
    fireEvent.click(within(qPopover).getByRole('button', { name: 'Highlight in Green' }));
    expect(questionsSection.querySelectorAll('mark.reading-v2-runtime__highlight')).toHaveLength(1);

    // Clicking a single mark opens mark-action popover and removes ONLY that mark
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: true,
      rangeCount: 0,
      toString: () => '',
    } as unknown as Selection);
    const passageMark = passage.querySelector<HTMLElement>('mark[data-highlight-id]')!;
    fireEvent.click(passageMark);
    const markPopover = screen.getByTestId('reading-v2-mark-popover');
    fireEvent.click(within(markPopover).getByRole('button', { name: 'Remove' }));

    expect(passage.querySelectorAll('mark.reading-v2-runtime__highlight')).toHaveLength(0);
    expect(questionsSection.querySelectorAll('mark.reading-v2-runtime__highlight')).toHaveLength(1);

    await waitFor(async () => {
      const saved = await storage.get<ReadingV2RuntimeDraft>(persistenceKey);
      expect(saved?.schemaVersion).toBe(1);
      expect(saved?.highlights).toHaveLength(1);
      expect(saved?.highlights[0]?.nodeId).toBeTruthy();
    });
  });

  it('supports quote-to-note auto-focus, inline edit, delete, cross-part Jump, v1 draft persistence, and mobile overflow dot', async () => {
    setViewport(1366, 900);
    const persistenceKey = 'reading-v2:practice:stu-a2:mat-1:proj-notes';
    const { unmount } = render(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        persistenceKey={persistenceKey}
      />,
    );

    const passage = screen.getByRole('article', { name: 'Reading passage' });
    const passageAnchor = passage.querySelector<HTMLElement>('[data-reading-v2-text-anchor]')!;
    const textNode = passageAnchor.firstChild as Text;
    mockSelectionOnTextNode(textNode, 0, 10);
    fireEvent.mouseUp(passage);

    fireEvent.click(within(screen.getByTestId('reading-v2-selection-popover')).getByRole('button', { name: 'Note' }));

    const drawer = screen.getByTestId('reading-v2-notes-drawer');
    const editBox = within(drawer).getByRole('textbox', { name: /Edit note text/i });
    expect(editBox).toHaveFocus();
    fireEvent.change(editBox, { target: { value: 'Key evidence for Q1' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    expect(within(drawer).getByText('Key evidence for Q1')).toBeInTheDocument();
    expect(screen.getByTestId('reading-v2-notes-count')).toHaveTextContent('1');

    // Cross-part jump: switch to Passage 2 if available, then click Jump to text
    const passage2Btn = screen.queryByRole('button', { name: /Passage 2/i });
    if (passage2Btn) {
      fireEvent.click(passage2Btn);
    }
    fireEvent.click(within(drawer).getByRole('button', { name: /Jump to text/i }));
    await waitFor(() => {
      expect(document.querySelector('.reading-v2-runtime__jump-pulse')).not.toBeNull();
    });

    await waitFor(async () => {
      const saved = await storage.get<ReadingV2RuntimeDraft>(persistenceKey);
      expect(saved?.schemaVersion).toBe(1);
      expect(saved?.notes).toHaveLength(1);
      expect(saved?.notes?.[0]?.content).toBe('Key evidence for Q1');
    });

    // Remount on phone viewport and verify Notes persisted + mobile overflow badge dot!
    unmount();
    setViewport(390, 844);
    render(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        persistenceKey={persistenceKey}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('reading-v2-mobile-notes-dot')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Notes (1)' }));
    const mobileDrawer = screen.getByTestId('reading-v2-notes-drawer');
    expect(within(mobileDrawer).getByText('Key evidence for Q1')).toBeInTheDocument();

    fireEvent.click(within(mobileDrawer).getByRole('button', { name: /Delete note/i }));
    expect(within(mobileDrawer).queryByText('Key evidence for Q1')).not.toBeInTheDocument();
  });

  it('supports mobile bottom-sheet swipe-down to close and Peek Passage half/full snap toggle', () => {
    setViewport(390, 844);
    render(<ReadingV2RuntimeShell projection={READING_V2_PROJECTION_FIXTURES.studentSafe} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open Questions' }));
    const sheet = screen.getByRole('dialog', { name: 'Bottom-sheet question surface' });
    expect(sheet).toHaveAttribute('data-snap', 'full');

    const snapBtn = within(sheet).getByRole('button', { name: 'Peek passage in half-height view' });
    expect(snapBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(snapBtn);
    expect(sheet).toHaveAttribute('data-snap', 'half');
    expect(within(sheet).getByRole('button', { name: 'Expand questions to full height' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(sheet).getByRole('button', { name: 'Expand questions to full height' }));
    expect(sheet).toHaveAttribute('data-snap', 'full');

    // Short swipe (< 72px) keeps sheet open
    const dragZone = within(sheet).getByTestId('reading-v2-sheet-drag-zone');
    fireEvent.touchStart(dragZone, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(dragZone, { touches: [{ clientY: 140 }] });
    fireEvent.touchEnd(dragZone);
    expect(screen.getByRole('dialog', { name: 'Bottom-sheet question surface' })).toBeInTheDocument();

    // Full swipe (>= 72px) closes sheet
    fireEvent.touchStart(dragZone, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(dragZone, { touches: [{ clientY: 190 }] });
    fireEvent.touchEnd(dragZone);
    expect(screen.queryByRole('dialog', { name: 'Bottom-sheet question surface' })).not.toBeInTheDocument();
  });

  it('supports DnD, tap-to-assign, slot swap, and optionReuse enforcement for Matching & Summary-from-List', () => {
    setViewport(1366, 900);
    const matchingFixture = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['matching-headings'].studentSafe;
    const onAnswersChange = vi.fn();
    const { unmount } = render(
      <ReadingV2RuntimeShell projection={matchingFixture} onAnswersChange={onAnswersChange} />,
    );

    const bank = screen.getByLabelText('Matching headings reference list');
    const chipI = within(bank).getByRole('button', { name: /^i\./i });
    const slot1 = screen.getByTestId('reading-v2-matching-slot-1');

    // Tap bank chip -> tap slot
    fireEvent.click(chipI);
    expect(chipI).toHaveAttribute('data-picked', 'true');
    fireEvent.click(slot1);
    expect(slot1).toHaveAttribute('data-filled', 'true');
    expect(chipI).toHaveAttribute('data-used', 'true');

    // Drag from filled slot back to bank clears slot
    const dt = createMockDataTransfer();
    fireEvent.dragStart(slot1, { dataTransfer: dt });
    fireEvent.dragOver(bank, { dataTransfer: dt });
    fireEvent.drop(bank, { dataTransfer: dt });
    expect(slot1).toHaveAttribute('data-filled', 'false');
    expect(chipI).toHaveAttribute('data-used', 'false');

    // Drag chip from bank onto slot
    const dt2 = createMockDataTransfer();
    fireEvent.dragStart(chipI, { dataTransfer: dt2 });
    fireEvent.dragOver(slot1, { dataTransfer: dt2 });
    fireEvent.drop(slot1, { dataTransfer: dt2 });
    expect(slot1).toHaveAttribute('data-filled', 'true');
    expect(slot1).toHaveTextContent(/i\./i);
    // Desktop must render ONLY the Inspera drag/tap slot (no duplicate <select> dropdown)
    expect(screen.queryByRole('combobox', { name: 'Question 1 answer' })).not.toBeInTheDocument();

    unmount();

    // Summary-from-List tap-to-assign + 1-tap clear (desktop: slot only, no duplicate <select>)
    const summaryFixture = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['summary-completion-list'].studentSafe;
    render(<ReadingV2RuntimeShell projection={summaryFixture} />);
    const wordBank = screen.getByLabelText('Summary completion option list');
    const firstWordBtn = within(wordBank).getAllByRole('button')[0]!;
    const summarySlot1 = screen.getByTestId('reading-v2-summary-slot-1');
    expect(screen.queryByRole('combobox', { name: 'Question 1 answer' })).not.toBeInTheDocument();

    fireEvent.click(summarySlot1);
    fireEvent.click(firstWordBtn);
    expect(summarySlot1).toHaveAttribute('data-filled', 'true');
    expect(firstWordBtn).toHaveAttribute('data-used', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Clear Question 1' }));
    expect(summarySlot1).toHaveAttribute('data-filled', 'false');
    expect(firstWordBtn).toHaveAttribute('data-used', 'false');
  });

  it('enforces optionReuse across matching-features via the single desktop drop slot (no duplicate A/B/C buttons)', () => {
    setViewport(1366, 900);
    const baseFeatures = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['matching-features'].studentSafe;
    const baseGroup = baseFeatures.content.taskGroups[0]!;
    const firstInteraction = baseGroup.interactions[0]!;
    const secondInteraction = {
      ...firstInteraction,
      interactionId: `${firstInteraction.interactionId}-2`,
      displayNumber: firstInteraction.displayNumber + 1,
      promptText: 'Second feature statement',
    };
    const disallowedFeatures: ReadingV2DerivedProjection = {
      ...baseFeatures,
      content: {
        ...baseFeatures.content,
        taskGroups: [
          {
            ...baseGroup,
            interactions: [
              {
                ...firstInteraction,
                responseShape: firstInteraction.responseShape.kind === 'matching'
                  ? { ...firstInteraction.responseShape, optionReuse: 'disallowed' }
                  : firstInteraction.responseShape,
              },
              {
                ...secondInteraction,
                responseShape: secondInteraction.responseShape.kind === 'matching'
                  ? { ...secondInteraction.responseShape, optionReuse: 'disallowed' }
                  : secondInteraction.responseShape,
              },
            ],
          },
        ],
      },
    };

    const onAnswersChange = vi.fn();
    render(<ReadingV2RuntimeShell projection={disallowedFeatures} onAnswersChange={onAnswersChange} />);

    // Single desktop control invariant: no legacy duplicate button row or dropdown
    expect(screen.queryByLabelText('Question 1 tap to assign choices')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Question 1 answer' })).not.toBeInTheDocument();

    const bank = screen.getByLabelText('Matching features reference list');
    const chipA = within(bank).getByRole('button', { name: /^A\./i });
    const slot1 = screen.getByTestId('reading-v2-matching-slot-1');
    const slot2 = screen.getByTestId('reading-v2-matching-slot-2');

    fireEvent.click(chipA);
    fireEvent.click(slot1);
    expect(slot1).toHaveAttribute('data-filled', 'true');
    expect(chipA).toHaveAttribute('data-used', 'true');

    // Assigning A to Q2 atomically moves it from Q1 so no duplicate exists
    fireEvent.click(chipA);
    fireEvent.click(slot2);
    expect(slot1).toHaveAttribute('data-filled', 'false');
    expect(slot2).toHaveAttribute('data-filled', 'true');
    expect(slot2).toHaveTextContent(/^A\./i);
  });

  it('renders only a clean dropdown picker (no drop slot) on mobile for Matching and Summary-from-List', () => {
    setViewport(390, 844);
    const { unmount } = render(
      <ReadingV2RuntimeShell projection={READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['matching-headings'].studentSafe} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Questions' }));
    expect(screen.getByRole('combobox', { name: 'Question 1 answer' })).toBeInTheDocument();
    expect(screen.queryByTestId('reading-v2-matching-slot-1')).not.toBeInTheDocument();
    const mobileBank = screen.getByLabelText('Matching headings reference list');
    expect(within(mobileBank).queryAllByRole('button')).toHaveLength(0);
    unmount();

    render(
      <ReadingV2RuntimeShell projection={READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['summary-completion-list'].studentSafe} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open Questions' }));
    expect(screen.getByRole('combobox', { name: 'Question 1 answer' })).toBeInTheDocument();
    expect(screen.queryByTestId('reading-v2-summary-slot-1')).not.toBeInTheDocument();
    const mobileSummaryBank = screen.getByLabelText('Summary completion option list');
    expect(within(mobileSummaryBank).queryAllByRole('button')).toHaveLength(0);
  });

  it('renders an Inspera Radio Matrix with zero duplicate drop slots or dropdowns when radio-matrix layout is selected', async () => {
    setViewport(1366, 900);
    const baseInfo = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['matching-information'].studentSafe;
    const baseGroup = baseInfo.content.taskGroups[0]!;
    const matrixProjection: ReadingV2DerivedProjection = {
      ...baseInfo,
      content: {
        ...baseInfo.content,
        optionSets: baseInfo.content.optionSets.map((set, idx) =>
          idx === 0
            ? {
                ...set,
                options: set.options.map((opt, optIdx) =>
                  optIdx === 0 ? { ...opt, label: 'A(', text: 'Paragraph A(' } : opt,
                ),
              }
            : set,
        ),
        taskGroups: [
          {
            ...baseGroup,
            layoutHint: serializeReadingV2MatchingLayout('radio-matrix'),
            optionReuse: 'disallowed',
            interactions: baseGroup.interactions.map((interaction) => ({
              ...interaction,
              responseShape: interaction.responseShape.kind === 'matching'
                ? { ...interaction.responseShape, optionReuse: 'disallowed' }
                : interaction.responseShape,
            })),
          },
        ],
      },
    };

    const onSubmit = vi.fn();
    let container!: HTMLElement;
    let unmount!: () => void;
    await act(async () => {
      const rendered = render(<ReadingV2RuntimeShell projection={matrixProjection} onSubmit={onSubmit} />);
      container = rendered.container;
      unmount = rendered.unmount;
    });

    const matrix = screen.getByTestId('reading-v2-matching-matrix');
    expect(matrix).toBeInTheDocument();
    // Strict whole-group single-control invariants across all rows
    expect(container.querySelectorAll('.reading-v2-runtime__drop-slot')).toHaveLength(0);
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(within(screen.getByLabelText('Paragraph reference list')).queryAllByRole('button')).toHaveLength(0);

    const q1RadioA = within(matrix).getByRole('radio', { name: /Question 1: A\(/i });
    const q2RadioA = within(matrix).getByRole('radio', { name: /Question 2: A\(/i });
    fireEvent.click(q1RadioA);
    expect(q1RadioA).toBeChecked();

    // Disallowed reuse atomically moves A( from Q1 to Q2
    fireEvent.click(q2RadioA);
    expect(q1RadioA).not.toBeChecked();
    expect(q2RadioA).toBeChecked();

    // Simulate a horizontally scrolled wide matrix where radio A is hidden behind the sticky prompt
    Object.defineProperty(matrix, 'scrollWidth', { configurable: true, value: 900 });
    Object.defineProperty(matrix, 'clientWidth', { configurable: true, value: 360 });
    matrix.scrollLeft = 240;
    const q2Row = q2RadioA.closest('tr')!;
    const stickyHeader = q2Row.querySelector<HTMLElement>('.reading-v2-runtime__matrix-row-header')!;
    const q2CellA = q2RadioA.closest<HTMLElement>('td')!;
    vi.spyOn(matrix, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 360, 200));
    vi.spyOn(stickyHeader, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 170, 44));
    vi.spyOn(q2CellA, 'getBoundingClientRect').mockReturnValue(new DOMRect(90, 0, 48, 44));

    // Keyboard Clear (Enter key) removes Q2 answer, restores focus to radio A, and scrolls it clear of the sticky prompt
    const user = userEvent.setup();
    const clearQ2Btn = within(matrix).getByRole('button', { name: 'Clear Question 2' });
    act(() => {
      clearQ2Btn.focus();
    });
    await user.keyboard('{Enter}');
    expect(q2RadioA).not.toBeChecked();
    expect(document.activeElement).toBe(q2RadioA);
    expect(matrix.scrollLeft).toBe(156);

    // Re-select Q1 only and verify exact full submission payload (no stale Q2 value)
    fireEvent.click(q1RadioA);
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Submit' }));
    });
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByLabelText('Pre-submit review summary')).not.toBeInTheDocument());
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      answers: [
        expect.objectContaining({ visibleNumber: 1, value: 'A(' }),
      ],
    }));

    unmount();

    // Empty option set renders a clean empty-state notice instead of a dead matrix
    const emptyOptionsProjection: ReadingV2DerivedProjection = {
      ...matrixProjection,
      content: {
        ...matrixProjection.content,
        optionSets: matrixProjection.content.optionSets.map((set) => ({ ...set, options: [] })),
      },
    };
    await act(async () => {
      render(<ReadingV2RuntimeShell projection={emptyOptionsProjection} />);
    });
    expect(screen.getByTestId('reading-v2-matching-empty')).toHaveTextContent('No matching options configured yet.');
    expect(screen.queryByTestId('reading-v2-matching-matrix')).not.toBeInTheDocument();
  });

  it('supports Clear Answer, MCQ option strikethrough, mobile table scroll hint, and diagram zoom + overlapping pin fallback', () => {
    setViewport(1366, 900);
    const mcqFixture = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['multiple-choice'].studentSafe;
    const { rerender } = render(<ReadingV2RuntimeShell projection={mcqFixture} />);

    // Strikethrough option A via button and right-click without changing answer
    const strikeBtn = screen.getAllByRole('button', { name: 'Cross out option A' })[0]!;
    fireEvent.click(strikeBtn);
    expect(strikeBtn.closest('.reading-v2-runtime__option-row')).toHaveAttribute('data-eliminated', 'true');
    fireEvent.contextMenu(strikeBtn.closest('.reading-v2-runtime__option-row')!);
    expect(strikeBtn.closest('.reading-v2-runtime__option-row')).toHaveAttribute('data-eliminated', 'false');

    // Select an MCQ answer and clear it via Clear Question 1
    expect(screen.queryByRole('button', { name: 'Clear Question 1' })).not.toBeInTheDocument();
    const firstRadio = screen.getAllByRole('radio')[0]!;
    fireEvent.click(firstRadio);
    expect(firstRadio).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Clear Question 1' }));
    expect(firstRadio).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Clear Question 1' })).not.toBeInTheDocument();

    // Wide-table mobile scroll hint
    setViewport(390, 844);
    rerender(<ReadingV2RuntimeShell projection={READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['table-completion'].studentSafe} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Questions' }));
    expect(screen.getByTestId('reading-v2-table-scroll-hint')).toHaveTextContent('Scroll table horizontally');

    // Diagram zoom + overlapping 50/50 pin fallback
    expect(hasOverlappingDiagramHotspots([{ xPercent: 50, yPercent: 50 }, { xPercent: 51, yPercent: 50 }])).toBe(true);
    expect(hasOverlappingDiagramHotspots([{ xPercent: 20, yPercent: 30 }, { xPercent: 75, yPercent: 80 }])).toBe(false);

    setViewport(1366, 900);
    const baseDiagram = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['diagram-labeling'].studentSafe;
    const overlappingDiagram: ReadingV2DerivedProjection = {
      ...baseDiagram,
      content: {
        ...baseDiagram.content,
        stimuli: baseDiagram.content.stimuli.map((stim) =>
          stim.content.kind === 'diagram-content'
            ? {
              ...stim,
              content: {
                ...stim.content,
                hotspots: [
                  ...stim.content.hotspots.map((h) => ({ ...h, xPercent: 50, yPercent: 50 })),
                  { anchorId: 'overlap-extra', label: 'Extra overlapping target', xPercent: 50, yPercent: 50 },
                ],
              },
            }
            : stim,
        ),
      },
    };
    rerender(<ReadingV2RuntimeShell projection={overlappingDiagram} />);

    expect(screen.getByTestId('reading-v2-diagram-zoom')).toHaveTextContent('100%');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in diagram' }));
    expect(screen.getByTestId('reading-v2-diagram-zoom')).toHaveTextContent('125%');
    fireEvent.click(screen.getByRole('button', { name: 'Reset diagram zoom' }));
    expect(screen.getByTestId('reading-v2-diagram-zoom')).toHaveTextContent('100%');
    expect(screen.getByTestId('reading-v2-diagram-fallback-list')).toBeInTheDocument();
  });
});

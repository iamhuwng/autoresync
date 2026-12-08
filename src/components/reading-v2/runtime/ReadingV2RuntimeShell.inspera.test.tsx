import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storage } from '../../../core/platform/storage';
import {
  READING_V2_PROJECTION_FIXTURES,
  READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE,
} from '../../../services/reading-v2/fixtures/readingV2ProjectionFixtures';
import type {
  ReadingV2DerivedProjection,
  ReadingV2ProjectedTaskGroup,
} from '../../../services/reading-v2/readingV2Projection.service';
import type { ReadingV2RuntimeDraft } from '../../../services/reading-v2/readingV2RuntimeDraft.service';
import {
  getTaskGroupOptionReuse,
  getTaskGroupWordLimit,
} from './readingV2RuntimeHelpers';
import { ReadingV2RuntimeShell } from './ReadingV2RuntimeShell';

const setDesktopViewport = () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1366 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  window.dispatchEvent(new Event('resize'));
};

describe('ReadingV2RuntimeShell Inspera Core Chrome (Slice A1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('renders real candidateLabel, Help dialog, and 12-spoke macOS loading spinner', async () => {
    setDesktopViewport();
    const { rerender } = render(<ReadingV2RuntimeShell state="loading" />);

    const loadingShell = screen.getByTestId('reading-v2-loading-shell');
    expect(loadingShell.querySelector('.reading-v2-runtime__macos-spinner')).not.toBeNull();
    expect(loadingShell.querySelectorAll('.reading-v2-runtime__macos-spinner-spoke')).toHaveLength(12);

    rerender(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        candidateLabel="Nguyen Minh Anh"
      />,
    );

    expect(screen.getByTestId('reading-v2-candidate')).toHaveTextContent('Nguyen Minh Anh');

    const helpButton = screen.getByRole('button', { name: 'Help' });
    fireEvent.click(helpButton);
    expect(screen.getByTestId('reading-v2-help-modal')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('reading-v2-help-modal')).not.toBeInTheDocument());
    expect(helpButton).toHaveFocus();
  });

  it('supports 3 contrast themes, 3 text sizes, line spacing, and persists preferences in storage and v1 draft', async () => {
    setDesktopViewport();
    const persistenceKey = 'reading-v2:practice:stu-1:mat-1:proj-prefs';
    const textSizeStorageKey = 'reading_text_size_stu-1';

    render(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        persistenceKey={persistenceKey}
        textSizeStorageKey={textSizeStorageKey}
      />,
    );

    const shell = screen.getByLabelText('Reading V2 Runtime Shell');
    expect(shell).toHaveAttribute('data-contrast', 'black-on-white');
    expect(shell).toHaveAttribute('data-text-size', 'regular');

    const optionsButton = screen.getByRole('button', { name: 'Options' });
    fireEvent.click(optionsButton);

    const modal = screen.getByTestId('reading-v2-options-modal');
    fireEvent.click(within(modal).getByRole('button', { name: 'White on black' }));
    expect(shell).toHaveAttribute('data-contrast', 'white-on-black');

    fireEvent.click(within(modal).getByRole('button', { name: 'Yellow on black' }));
    expect(shell).toHaveAttribute('data-contrast', 'yellow-on-black');

    fireEvent.click(within(modal).getByRole('button', { name: 'Large' }));
    expect(shell).toHaveAttribute('data-text-size', 'large');

    fireEvent.click(within(modal).getByRole('button', { name: 'Extra large' }));
    expect(shell).toHaveAttribute('data-text-size', 'xlarge');

    fireEvent.click(within(modal).getByRole('button', { name: 'Relaxed' }));
    expect(shell).toHaveAttribute('data-line-spacing', 'relaxed');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('reading-v2-options-modal')).not.toBeInTheDocument());
    expect(optionsButton).toHaveFocus();

    await waitFor(async () => {
      const savedDraft = await storage.get<ReadingV2RuntimeDraft>(persistenceKey);
      expect(savedDraft?.contrastTheme).toBe('yellow-on-black');
      expect(savedDraft?.textSize).toBe('xlarge');
      expect(savedDraft?.lineSpacing).toBe('relaxed');
    });
  });

  it('implements Inspera timer thresholds (10m amber, 5m red, <=2m MM:SS, hover exact MM:SS, hide timer)', () => {
    setDesktopViewport();
    const now = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);

    const { rerender } = render(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        timer={{ durationMinutes: 20, startedAt: now - 11 * 60 * 1000, running: false }}
      />,
    );

    const timerEl = screen.getByTestId('reading-v2-timer');
    expect(timerEl).toHaveTextContent('9 minutes left');
    expect(timerEl).toHaveAttribute('data-warning', 'true');
    expect(timerEl).toHaveAttribute('data-urgent', 'false');

    fireEvent.mouseEnter(timerEl);
    expect(timerEl).toHaveTextContent('09:00');
    fireEvent.mouseLeave(timerEl);
    expect(timerEl).toHaveTextContent('9 minutes left');

    rerender(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        timer={{ durationMinutes: 20, startedAt: now - 16 * 60 * 1000, running: false }}
      />,
    );
    expect(timerEl).toHaveTextContent('4 minutes left');
    expect(timerEl).toHaveAttribute('data-warning', 'true');
    expect(timerEl).toHaveAttribute('data-urgent', 'true');

    rerender(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        timer={{ durationMinutes: 20, startedAt: now - (18 * 60 + 15) * 1000, running: false }}
      />,
    );
    expect(timerEl).toHaveTextContent('01:45');

    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Hide timer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(timerEl).toHaveTextContent('Timer hidden');
    expect(timerEl).toHaveAttribute('data-hidden', 'true');

    rerender(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        lifecycle={{ status: 'paused' }}
        timer={{ durationMinutes: 20, startedAt: now - 5 * 60 * 1000, running: false }}
      />,
    );
    expect(timerEl).toHaveTextContent('Paused');
  });

  it('flags questions, persists flaggedIds, shows flagged badges in Review dialog, and restores focus on Escape', async () => {
    setDesktopViewport();
    const persistenceKey = 'reading-v2:practice:stu-1:mat-1:proj-flags';

    render(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        persistenceKey={persistenceKey}
        onSubmit={vi.fn()}
      />,
    );

    const flagButton = screen.getByRole('button', { name: 'Flag current question for review' });
    fireEvent.click(flagButton);
    expect(flagButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('reading-v2-pill-1')).toHaveAttribute('data-flagged', 'true');

    await waitFor(async () => {
      const savedDraft = await storage.get<ReadingV2RuntimeDraft>(persistenceKey);
      expect(savedDraft?.flaggedIds).toHaveLength(1);
    });

    const submitButton = screen.getByRole('button', { name: 'Submit' });
    fireEvent.click(submitButton);
    const reviewDialog = screen.getByRole('dialog', { name: 'Pre-submit review summary' });
    expect(reviewDialog).toHaveTextContent(/still unanswered/i);
    expect(reviewDialog).toHaveTextContent(/1 question is flagged for review/i);
    expect(within(reviewDialog).getByRole('button', { name: /Q1, unanswered, flagged/i })).toHaveAttribute('data-flagged', 'true');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pre-submit review summary' })).not.toBeInTheDocument());
  });

  it('supports multi-slot pills and pre-aa0d1a9e single-pill, wordLimit, and optionReuse fallbacks', () => {
    setDesktopViewport();
    const base = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['multiple-select'].studentSafe;
    const group = base.content.taskGroups[0]!;
    const interaction = group.interactions[0]!;

    const multiSlotProjection: ReadingV2DerivedProjection = {
      ...base,
      content: {
        ...base.content,
        taskGroups: [{
          ...group,
          interactions: [{ ...interaction, displayNumber: 25, displayNumberEnd: 26 }],
        }],
      },
    };

    const { rerender } = render(<ReadingV2RuntimeShell projection={multiSlotProjection} />);
    expect(screen.getByTestId('reading-v2-pill-25')).toBeInTheDocument();
    expect(screen.getByTestId('reading-v2-pill-26')).toBeInTheDocument();

    const legacyProjection: ReadingV2DerivedProjection = {
      ...base,
      content: {
        ...base.content,
        taskGroups: [{
          ...group,
          interactions: [{ ...interaction, displayNumber: 25, displayNumberEnd: undefined }],
        }],
      },
    };

    rerender(<ReadingV2RuntimeShell projection={legacyProjection} />);
    expect(screen.getByTestId('reading-v2-pill-25')).toBeInTheDocument();
    expect(screen.queryByTestId('reading-v2-pill-26')).not.toBeInTheDocument();

    const legacyWordLimitGroup = {
      ...group,
      wordLimit: undefined,
      answerRule: { wordLimit: 3, optionReuse: 'allowed' },
      interactions: [],
    } as unknown as ReadingV2ProjectedTaskGroup;

    expect(getTaskGroupWordLimit(legacyWordLimitGroup)).toBe(3);
    expect(getTaskGroupOptionReuse(legacyWordLimitGroup)).toBe('allowed');
  });

  it('handles Exit dialog Save & Resume Later vs Discard & Exit cleanly', async () => {
    setDesktopViewport();
    const persistenceKey = 'reading-v2:practice:stu-1:mat-1:proj-exit';
    const onExit = vi.fn();

    render(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        persistenceKey={persistenceKey}
        canSaveAndResumeOnExit
        onExit={onExit}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Exit Reading test' }));
    expect(screen.getByTestId('reading-v2-exit-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('reading-v2-exit-save-btn'));

    await waitFor(() => expect(onExit).toHaveBeenCalledWith('save-and-resume'));
    expect(await storage.get<ReadingV2RuntimeDraft>(persistenceKey)).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Exit Reading test' }));
    fireEvent.click(screen.getByTestId('reading-v2-exit-discard-btn'));

    await waitFor(() => expect(onExit).toHaveBeenCalledWith('discard'));
    expect(await storage.get<ReadingV2RuntimeDraft>(persistenceKey)).toBeNull();
  });

  it('preserves saved answers and startedAt when contrast changes before draft hydration completes', async () => {
    setDesktopViewport();
    const persistenceKey = 'reading-v2:practice:stu-1:mat-1:proj-race';
    const firstInteractionId = READING_V2_PROJECTION_FIXTURES.studentSafe.content.taskGroups[0]!.interactions[0]!.interactionId;
    const savedDraft: ReadingV2RuntimeDraft = {
      schemaVersion: 1,
      projectionId: READING_V2_PROJECTION_FIXTURES.studentSafe.projectionId,
      sourceSnapshotVersionId: READING_V2_PROJECTION_FIXTURES.studentSafe.sourceSnapshotVersionId,
      answers: { [firstInteractionId]: 'saved answer' },
      highlights: [],
      startedAt: 1_700_000_000_000,
      updatedAt: 1_700_000_005_000,
    };

    let resolveGet: ((value: unknown) => void) | undefined;
    const getSpy = vi.spyOn(storage, 'get').mockImplementation((key: string) => {
      if (key === persistenceKey) {
        return new Promise((resolve) => {
          resolveGet = resolve;
        }) as ReturnType<typeof storage.get>;
      }
      return Promise.resolve(null) as ReturnType<typeof storage.get>;
    });
    const setSpy = vi.spyOn(storage, 'set').mockResolvedValue(undefined);

    render(
      <ReadingV2RuntimeShell
        projection={READING_V2_PROJECTION_FIXTURES.studentSafe}
        persistenceKey={persistenceKey}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByRole('button', { name: 'White on black' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    resolveGet?.(savedDraft);

    await waitFor(() => {
      const draftWrites = setSpy.mock.calls.filter(([key]) => key === persistenceKey);
      expect(draftWrites.length).toBeGreaterThan(0);
      const latest = draftWrites[draftWrites.length - 1]![1] as ReadingV2RuntimeDraft;
      expect(latest.answers[firstInteractionId]).toBe('saved answer');
      expect(latest.startedAt).toBe(1_700_000_000_000);
      expect(latest.contrastTheme).toBe('white-on-black');
    });

    getSpy.mockRestore();
    setSpy.mockRestore();
  });

  it('keeps exact MM:SS visible while focused after mouseLeave and does not mark incomplete legacy choose-two answered', () => {
    setDesktopViewport();
    const now = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(now);

    const base = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['multiple-select'].studentSafe;
    const group = base.content.taskGroups[0]!;
    const interaction = group.interactions[0]!;
    const legacyProjection: ReadingV2DerivedProjection = {
      ...base,
      content: {
        ...base.content,
        taskGroups: [{
          ...group,
          interactions: [{ ...interaction, displayNumber: 25, displayNumberEnd: undefined }],
        }],
      },
    };

    render(
      <ReadingV2RuntimeShell
        projection={legacyProjection}
        timer={{ durationMinutes: 20, startedAt: now - 11 * 60 * 1000, running: false }}
      />,
    );

    const timerEl = screen.getByTestId('reading-v2-timer');
    fireEvent.focus(timerEl);
    fireEvent.mouseEnter(timerEl);
    fireEvent.mouseLeave(timerEl);
    expect(timerEl).toHaveTextContent('09:00');
    fireEvent.blur(timerEl);
    expect(timerEl).toHaveTextContent('9 minutes left');

    fireEvent.click(screen.getAllByRole('checkbox')[0]!);
    expect(screen.getByTestId('reading-v2-pill-25')).toHaveAttribute('data-answered', 'false');
    fireEvent.click(screen.getAllByRole('checkbox')[1]!);
    expect(screen.getByTestId('reading-v2-pill-25')).toHaveAttribute('data-answered', 'true');
  });

  it('merges answers entered during pending hydration and waits for hydration before Save & Resume Later', async () => {
    setDesktopViewport();
    const projection = READING_V2_PROJECTION_FIXTURES.studentSafe;
    const allIds = projection.content.taskGroups.flatMap((g) => g.interactions.map((i) => i.interactionId));
    const firstId = allIds[0]!;
    const secondId = allIds[1] ?? 'other-saved-interaction';
    const persistenceKey = 'reading-v2:test:delayed-merge-exit';

    let resolveSavedDraft!: (value: unknown) => void;
    const savedDraftPromise = new Promise((resolve) => {
      resolveSavedDraft = resolve;
    });
    const getSpy = vi.spyOn(storage, 'get').mockImplementation((key: string) => {
      if (key === persistenceKey) {
        return savedDraftPromise as Promise<never>;
      }
      return Promise.resolve(null);
    });
    const setSpy = vi.spyOn(storage, 'set').mockResolvedValue(undefined);
    const onExit = vi.fn();

    render(
      <ReadingV2RuntimeShell
        projection={projection}
        persistenceKey={persistenceKey}
        onExit={onExit}
      />,
    );

    // Edit an answer and click Save & Resume Later BEFORE storage.get resolves
    const firstInput = document.querySelector<HTMLInputElement | HTMLTextAreaElement>('input[type="text"], textarea');
    if (firstInput) {
      fireEvent.change(firstInput, { target: { value: 'local edit' } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Exit Reading test' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save & Resume Later' }));

    // Should NOT have written an empty draft yet while hydration is pending
    expect(setSpy.mock.calls.filter(([k]) => k === persistenceKey)).toHaveLength(0);

    resolveSavedDraft({
      schemaVersion: 1,
      projectionId: projection.projectionId,
      sourceSnapshotVersionId: projection.sourceSnapshotVersionId,
      answers: { [secondId]: 'previously saved answer' },
      highlights: [],
      startedAt: 1_700_000_555_000,
      updatedAt: 1_700_000_600_000,
    });

    await waitFor(() => {
      expect(onExit).toHaveBeenCalledWith('save-and-resume');
      const writes = setSpy.mock.calls.filter(([k]) => k === persistenceKey);
      expect(writes.length).toBeGreaterThan(0);
      const latest = writes[writes.length - 1]![1] as ReadingV2RuntimeDraft;
      expect(latest.answers[secondId]).toBe('previously saved answer');
      expect(latest.startedAt).toBe(1_700_000_555_000);
      if (firstInput) {
        expect(latest.answers[firstId]).toBe('local edit');
      }
    });

    getSpy.mockRestore();
    setSpy.mockRestore();
  });

  it('renders multi-slot chips and Flag toggle in the phone question sheet and uses slot-aware counts in Submit Review', () => {
    const base = READING_V2_PROJECTION_FIXTURES_BY_TASK_TYPE['multiple-select'].studentSafe;
    const group = base.content.taskGroups[0]!;
    const interaction = group.interactions[0]!;
    const multiSlotProjection: ReadingV2DerivedProjection = {
      ...base,
      content: {
        ...base.content,
        taskGroups: [{
          ...group,
          interactions: [{ ...interaction, displayNumber: 25, displayNumberEnd: 26 }],
        }],
      },
    };

    // Phone viewport: multi-slot chips + Flag toggle
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 844 });
    window.dispatchEvent(new Event('resize'));

    render(
      <ReadingV2RuntimeShell
        projection={multiSlotProjection}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open Questions' }));
    expect(screen.getByRole('button', { name: /^Question 25$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Question 26$/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Flag current question for review' }));
    expect(screen.getByRole('button', { name: 'Question 25, flagged for review' })).toHaveAttribute('data-flagged', 'true');
    expect(screen.getByRole('button', { name: 'Question 26, flagged for review' })).toHaveAttribute('data-flagged', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Close Questions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(screen.getByText('Answered 0 of 2')).toBeInTheDocument();
    expect(screen.getByText('2 questions are still unanswered.')).toBeInTheDocument();
  });

  it('renders the Inspera Part banner, centered divider handle, Q# input placeholders, and omits legacy desktop PassageControls', () => {
    setDesktopViewport();
    render(<ReadingV2RuntimeShell projection={READING_V2_PROJECTION_FIXTURES.studentSafe} />);

    const banner = screen.getByTestId('reading-v2-part-banner');
    expect(within(banner).getByRole('heading', { name: 'Part 1', level: 2 })).toBeInTheDocument();
    expect(banner).toHaveTextContent(/Read the text and answer questions 1–\d+\./);

    expect(screen.queryByRole('button', { name: /Highlighter/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Passage controls')).not.toBeInTheDocument();

    const q1Input = screen.getByRole('textbox', { name: 'Question 1 answer' });
    expect(q1Input).toHaveAttribute('placeholder', '1');

    const splitter = screen.getByRole('separator', { name: 'Resize passage and questions columns' });
    expect(splitter.querySelector('.reading-v2-runtime__divider-handle')).not.toBeNull();
  });
});

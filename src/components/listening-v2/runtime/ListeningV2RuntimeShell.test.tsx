import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storage } from '../../../core/platform/storage';
import { createCanonical40QuestionListeningV2Document } from '../../../services/listening-v2/fixtures/listeningV2CanonicalFixtures';
import { buildListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Projection.service';
import { ListeningV2RuntimeShell } from './ListeningV2RuntimeShell';
import type { ListeningV2AudioPolicy } from './listeningV2Runtime.types';
import { mergeHighlightsForNode } from './hooks/useSelectionHighlights';

const STRICT_POLICY: ListeningV2AudioPolicy = {
  allowReplay: false,
  allowSpeedControl: false,
  allowSkipSection: false,
  allowPauseAudio: false,
};

const OPEN_POLICY: ListeningV2AudioPolicy = {
  allowReplay: true,
  allowSpeedControl: true,
  allowSkipSection: true,
  allowPauseAudio: true,
};

describe('ListeningV2RuntimeShell', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('completes Sound Check -> Continue to Test flow and renders Inspera-strict audio bar', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(doc);
    const onSubmit = vi.fn();

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="homework"
        audioPolicy={STRICT_POLICY}
        candidateLabel="Candidate 101"
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByTestId('lisv2-sound-check')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Test sound' }));
    expect(screen.getByRole('status')).toHaveTextContent(/sound/i);

    fireEvent.click(screen.getByRole('button', { name: 'Continue to Test' }));
    expect(screen.getByTestId('lisv2-runtime-shell')).toBeInTheDocument();

    const audioBar = screen.getByTestId('lisv2-audio-bar');
    expect(audioBar).toHaveAttribute('data-inspera-strict', 'true');
    expect(audioBar).toHaveTextContent('Audio is playing');
    expect(screen.getByLabelText('Audio volume')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Pause audio|Play audio/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Replay audio')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Seek audio')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Audio playback speed')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Skip audio part')).not.toBeInTheDocument();
  });

  it('shows permitted controls when 4-switch audio policy enables them', () => {
    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={OPEN_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    const audioBar = screen.getByTestId('lisv2-audio-bar');
    expect(audioBar).toHaveAttribute('data-inspera-strict', 'false');
    expect(screen.getByLabelText(/^(Play|Pause) audio$/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Replay audio')).toBeInTheDocument();
    expect(screen.getByLabelText('Seek audio')).toBeInTheDocument();
    expect(screen.getByLabelText('Audio playback speed')).toBeInTheDocument();
    expect(screen.getByLabelText('Skip audio part')).toBeInTheDocument();
  });

  it('switches timer from "N minutes left" to red MM:SS in final 2 minutes and shows 2-min review window banner', () => {
    vi.useFakeTimers();
    const doc = {
      ...createCanonical40QuestionListeningV2Document(),
      durationMinutes: 3,
    };
    const projection = buildListeningV2StudentProjection(doc);
    const onSubmit = vi.fn();

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={OPEN_POLICY}
        skipSoundCheck
        reviewWindowSeconds={120}
        onSubmit={onSubmit}
      />,
    );

    const timer = screen.getByTestId('lisv2-timer');
    expect(timer).toHaveTextContent('3 minutes left');
    expect(timer).toHaveAttribute('data-urgent', 'false');

    // Advance 61 seconds -> 119 seconds left -> red MM:SS
    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    expect(timer).toHaveAttribute('data-urgent', 'true');
    expect(timer).toHaveTextContent('01:59');

    // Skip through Parts 1 -> 2 -> 3 -> 4 -> completes audio -> enters 2-min review banner
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));

    expect(screen.getByTestId('lisv2-review-banner')).toHaveTextContent(
      'Answer check — 01:59 remaining',
    );
  });

  it('applies 3 contrast themes, 3 text sizes, and restores focus on Escape in Options modal', () => {
    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="homework"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    const shell = screen.getByTestId('lisv2-runtime-shell');
    const optionsBtn = screen.getByRole('button', { name: /Options/i });
    fireEvent.click(optionsBtn);

    expect(screen.getByRole('dialog', { name: 'Options' })).toBeInTheDocument();
    expect(screen.getByText(/Exam mode/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'White on black' }));
    expect(shell).toHaveAttribute('data-contrast', 'white-on-black');

    fireEvent.click(screen.getByRole('button', { name: 'Yellow on black' }));
    expect(shell).toHaveAttribute('data-contrast', 'yellow-on-black');

    fireEvent.click(screen.getByRole('button', { name: 'Extra large' }));
    expect(shell).toHaveAttribute('data-text-size', 'extra-large');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Options' })).not.toBeInTheDocument();
    expect(optionsBtn).toHaveFocus();
  });

  it('links Part 1-4 bottom nav pills including multi-slot 13-14 answered state and submit review modal', () => {
    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );
    const onSubmit = vi.fn();

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={onSubmit}
      />,
    );

    // Switch to Part 2 where multiple-select i13-14 lives
    fireEvent.click(screen.getByTestId('lisv2-part-tab-2'));
    expect(screen.getByTestId('lisv2-part-banner')).toHaveTextContent('Part 2');
    expect(screen.getByTestId('lisv2-pill-13')).toHaveAttribute('data-answered', 'false');
    expect(screen.getByTestId('lisv2-pill-14')).toHaveAttribute('data-answered', 'false');

    // Select 1 of 2 -> pill 13 answered, pill 14 still unanswered
    fireEvent.click(screen.getByLabelText(/Questions 13–14 option B/i));
    expect(screen.getByTestId('lisv2-pill-13')).toHaveAttribute('data-answered', 'true');
    expect(screen.getByTestId('lisv2-pill-14')).toHaveAttribute('data-answered', 'false');

    // Select 2 of 2 -> both 13 and 14 answered
    fireEvent.click(screen.getByLabelText(/Questions 13–14 option D/i));
    expect(screen.getByTestId('lisv2-pill-13')).toHaveAttribute('data-answered', 'true');
    expect(screen.getByTestId('lisv2-pill-14')).toHaveAttribute('data-answered', 'true');
    expect(screen.getByText(/Selected 2 of 2 — deselect an option to change your choice/i)).toBeInTheDocument();

    // Next arrow advances past multi-select Q13-14 to Q15 in one step; Previous returns to Q13-14
    expect(screen.getByTestId('lisv2-pill-13')).toHaveAttribute('data-current', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Next question' }));
    expect(screen.getByTestId('lisv2-pill-15')).toHaveAttribute('data-current', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Previous question' }));
    expect(screen.getByTestId('lisv2-pill-13')).toHaveAttribute('data-current', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Previous question' }));
    expect(screen.getByTestId('lisv2-pill-12')).toHaveAttribute('data-current', 'true');

    // Submit review modal -> Confirm submit
    fireEvent.click(screen.getByRole('button', { name: 'Finish test' }));
    expect(screen.getByTestId('lisv2-submit-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm submit' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]![0].answers['i13-14']).toEqual(['B', 'D']);
  });

  it('supports Highlight & Notes with antiSelectClass and persists draft via platform storage', async () => {
    const getSpy = vi.spyOn(storage, 'get').mockResolvedValueOnce({
      version: 1,
      answers: { i1: 'Harrison' },
      highlights: [],
      notes: [],
      flaggedInteractionIds: [],
      contrast: 'white-on-black',
      textSize: 'large',
      activePartNumber: 1,
      updatedAt: 1000,
    });
    const setSpy = vi.spyOn(storage, 'set').mockResolvedValue();

    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="homework"
        audioPolicy={STRICT_POLICY}
        antiSelectClass="anti-select"
        draftStorageKey="lisv2-draft-test-key"
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith('lisv2-draft-test-key');
      expect(screen.getByLabelText('Question 1')).toHaveValue('Harrison');
    });

    const shell = screen.getByTestId('lisv2-runtime-shell');
    expect(shell).toHaveClass('anti-select');
    expect(shell).toHaveAttribute('data-contrast', 'white-on-black');
    expect(shell).toHaveAttribute('data-text-size', 'large');

    // Selectable text nodes carry data-allow-select
    const titleNode = screen.getByText('Oakwood Sports Centre — Membership Application');
    expect(titleNode).toHaveAttribute('data-allow-select');

    // Simulate text selection to open Highlight/Notes popover
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
      anchorNode: titleNode.firstChild,
      rangeCount: 0,
      toString: () => 'Oakwood',
    } as unknown as Selection);

    fireEvent.mouseUp(screen.getByTestId('lisv2-question-paper'));
    expect(screen.getByTestId('lisv2-selection-popover')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(screen.getByTestId('lisv2-notes-drawer')).toBeInTheDocument();
    expect(screen.getByText('Oakwood', { selector: 'mark' })).toBeInTheDocument();

    // Delete note cleanly
    fireEvent.click(screen.getByLabelText('Delete note Oakwood'));
    expect(screen.queryByLabelText('Delete note Oakwood')).not.toBeInTheDocument();

    await waitFor(() => {
      expect(setSpy).toHaveBeenCalledWith(
        'lisv2-draft-test-key',
        expect.objectContaining({
          version: 1,
          answers: expect.objectContaining({ i1: 'Harrison' }),
        }),
      );
    });
  });

  it('opens mobile Tap-to-Assign bottom sheet and mobile Submit sheet when forceMobileLayout is true', () => {
    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );
    const onSubmit = vi.fn();

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        forceMobileLayout
        skipSoundCheck
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByTestId('lisv2-runtime-shell')).toHaveAttribute('data-mobile', 'true');
    fireEvent.click(screen.getByTestId('lisv2-part-tab-2'));

    // Click matching slot Q18 -> opens Tap-to-Assign bottom sheet
    fireEvent.click(screen.getByLabelText(/Question 18 Green Team slot/i));
    const sheet = screen.getByTestId('lisv2-tap-assign-sheet');
    expect(sheet).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /A.*Maintain trail signage/i }));
    expect(screen.queryByTestId('lisv2-tap-assign-sheet')).not.toBeInTheDocument();

    // Open mobile submit sheet and submit
    fireEvent.click(screen.getByRole('button', { name: 'Finish test' }));
    expect(screen.getByTestId('lisv2-submit-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm submit' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]![0].answers.i18).toBe('A');
  });

  // ── Review Regression Tests (1–4, 6–8) ──────────────────────────────────

  it('auto-submits on main timer expiry and review window expiry, but NEVER auto-submits in preview mode', async () => {
    vi.useFakeTimers();
    const doc = {
      ...createCanonical40QuestionListeningV2Document(),
      durationMinutes: 1,
    };
    const projection = buildListeningV2StudentProjection(doc);

    // 1) Main timer expiry auto-submits in solo mode
    const onSoloSubmit = vi.fn().mockResolvedValue(undefined);
    const { unmount } = render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={onSoloSubmit}
      />,
    );

    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(onSoloSubmit).toHaveBeenCalledTimes(1);
    expect(onSoloSubmit.mock.calls[0]![0].autoSubmitted).toBe(true);
    unmount();

    // 2) Post-audio review window expiry auto-submits even when main timer still has time left
    const longDoc = {
      ...createCanonical40QuestionListeningV2Document(),
      durationMinutes: 30,
    };
    const onReviewSubmit = vi.fn().mockResolvedValue(undefined);
    const { unmount: unmountReview } = render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(longDoc)}
        deliveryMode="homework"
        audioPolicy={OPEN_POLICY}
        skipSoundCheck
        reviewWindowSeconds={10}
        onSubmit={onReviewSubmit}
      />,
    );

    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    expect(screen.getByTestId('lisv2-review-banner')).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(11_000);
    });
    expect(onReviewSubmit).toHaveBeenCalledTimes(1);
    expect(onReviewSubmit.mock.calls[0]![0].autoSubmitted).toBe(true);
    unmountReview();

    // 3) Preview mode shows "Time's up (Preview)" and NEVER auto-submits
    const onPreviewSubmit = vi.fn();
    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="preview"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={onPreviewSubmit}
      />,
    );

    await act(async () => {
      vi.advanceTimersByTime(65_000);
    });
    expect(screen.getByTestId('lisv2-timer')).toHaveTextContent("Time's up (Preview)");
    expect(onPreviewSubmit).not.toHaveBeenCalled();
  });

  it('prevents double-submit, recovers with role="alert" on rejected onSubmit, and removes draft on success', async () => {
    vi.spyOn(storage, 'get').mockResolvedValue(null);
    vi.spyOn(storage, 'set').mockResolvedValue();
    const removeSpy = vi.spyOn(storage, 'remove').mockResolvedValue();

    let rejectFirst!: (err: Error) => void;
    const onSubmit = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockResolvedValueOnce(undefined);

    render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(createCanonical40QuestionListeningV2Document())}
        deliveryMode="homework"
        audioPolicy={STRICT_POLICY}
        draftStorageKey="lisv2-submit-cleanup-key"
        skipSoundCheck
        onSubmit={onSubmit}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Finish test' }));
    const confirmBtn = screen.getByRole('button', { name: 'Confirm submit' });

    // Double-click while in flight -> called only once
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    // Reject first attempt -> shows role="alert" error and enables Retry submit
    await act(async () => {
      rejectFirst(new Error('Network offline'));
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Network offline');
    expect(removeSpy).not.toHaveBeenCalled();

    // Retry succeeds -> clears persisted draft via storage.remove
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry submit' }));
    });

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(2);
      expect(removeSpy).toHaveBeenCalledWith('lisv2-submit-cleanup-key');
    });
  });

  it('handles strict-mode autoplay rejection recovery, pauses on submit, stabilizes resolver identity, and handles missing audio', async () => {
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new Error('NotAllowedError'))
      .mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});

    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );

    const resolver1 = vi.fn().mockResolvedValue('https://cdn.example.com/part-1.mp3');
    const resolver2 = vi.fn().mockResolvedValue('https://cdn.example.com/part-1.mp3');
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    const { rerender, unmount } = render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="homework"
        audioPolicy={STRICT_POLICY}
        resolvePartAudioUrl={resolver1}
        skipSoundCheck
        onSubmit={onSubmit}
      />,
    );

    // Flush URL resolution and the rejected autoplay promise before checking the controls.
    await act(async () => {});
    const startAudio = screen.getByRole('button', { name: 'Start audio' });
    expect(screen.getByTestId('lisv2-audio-bar')).not.toHaveTextContent('Audio is playing');

    // Click Start audio -> recovers playback and removes button
    await act(async () => {
      fireEvent.click(startAudio);
    });
    expect(startAudio).not.toBeInTheDocument();
    expect(screen.getByTestId('lisv2-audio-bar')).toHaveTextContent('Audio is playing');

    // Re-rendering with a new resolver function reference must NOT re-invoke URL resolution
    const playCallsBeforeRerender = playSpy.mock.calls.length;
    rerender(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="homework"
        audioPolicy={STRICT_POLICY}
        resolvePartAudioUrl={resolver2}
        skipSoundCheck
        onSubmit={onSubmit}
      />,
    );
    expect(resolver1).toHaveBeenCalledTimes(1);
    expect(resolver2).not.toHaveBeenCalled();
    expect(playSpy.mock.calls.length).toBe(playCallsBeforeRerender);

    // Submitting sets isActive=false -> explicitly pauses audio element
    fireEvent.click(screen.getByRole('button', { name: 'Finish test' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm submit' }));
    });
    await waitFor(() => {
      expect(pauseSpy).toHaveBeenCalled();
    });
    unmount();

    // Missing audio URL renders graceful unavailable state with Retry & Continue
    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        resolvePartAudioUrl={() => null}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId('lisv2-audio-bar')).toHaveTextContent(
        'Audio unavailable for Part 1',
      );
    });
    expect(screen.getByRole('button', { name: 'Retry audio' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
  });

  it('marks exact multi-slot short-answer pill state when only slot 2 is filled', () => {
    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Question 10'), { target: { value: 'water bottle' } });
    expect(screen.getByTestId('lisv2-pill-9')).toHaveAttribute('data-answered', 'false');
    expect(screen.getByTestId('lisv2-pill-10')).toHaveAttribute('data-answered', 'true');
  });

  it('highlights the exact 2nd occurrence of a repeated word via DOM Range and merges overlapping highlights', () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const formGroup = doc.taskGroups['g1-form'];
    if (formGroup.taskType !== 'form-completion') throw new Error('expected form');
    const repeatedDoc = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        'g1-form': {
          ...formGroup,
          formTitle: 'Oakwood club and Oakwood pool',
        },
      },
    };

    render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(repeatedDoc)}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    const titleSpan = screen.getByText('Oakwood club and Oakwood pool');
    const textNode = titleSpan.firstChild as Text;
    const range = document.createRange();
    // 2nd "Oakwood" starts at index 17 ("Oakwood club and ".length === 17)
    range.setStart(textNode, 17);
    range.setEnd(textNode, 24);

    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
      anchorNode: textNode,
      focusNode: textNode,
      rangeCount: 1,
      getRangeAt: () => range,
      toString: () => 'Oakwood',
      removeAllRanges: vi.fn(),
    } as unknown as Selection);

    fireEvent.mouseUp(screen.getByTestId('lisv2-question-paper'));
    fireEvent.click(screen.getByRole('button', { name: 'Highlight' }));

    const marks = titleSpan.querySelectorAll('mark');
    expect(marks).toHaveLength(1);
    // Prefix before the mark must include the first "Oakwood club and "
    expect(titleSpan.firstChild?.textContent).toBe('Oakwood club and ');
    expect(marks[0]?.textContent).toBe('Oakwood');

    // Pure overlap merge verification
    const merged = mergeHighlightsForNode(
      [{ id: 'h1', nodeId: 'n1', start: 0, end: 7, text: 'Oakwood' }],
      { id: 'h2', nodeId: 'n1', start: 4, end: 12, text: 'ood club' },
    );
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ start: 0, end: 12, text: 'Oakwood club' });
  });

  it('traps Tab focus inside Options dialog and restores focus on Escape in mobile Tap-to-Assign sheet', () => {
    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );

    const { unmount } = render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="homework"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    const dialog = screen.getByRole('dialog', { name: 'Options' });
    const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button'));
    expect(buttons.length).toBeGreaterThan(1);

    // Focus last button and press Tab -> wraps to first button inside dialog
    buttons[buttons.length - 1]!.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(buttons[0]).toHaveFocus();

    // Shift+Tab from first button -> wraps to last button inside dialog
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(buttons[buttons.length - 1]).toHaveFocus();
    unmount();

    // Mobile Tap-to-Assign Escape restores focus to triggering slot button
    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={STRICT_POLICY}
        forceMobileLayout
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTestId('lisv2-part-tab-2'));
    const slotBtn = screen.getByLabelText(/Question 18 Green Team slot/i);
    fireEvent.click(slotBtn);
    expect(screen.getByTestId('lisv2-tap-assign-sheet')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('lisv2-tap-assign-sheet')).not.toBeInTheDocument();
    expect(slotBtn).toHaveFocus();
  });

  it('restores draft contrast, textSize, deadlineAt, playingPartNumber without clobbering pre-hydration typing', async () => {
    let resolveDraft!: (value: unknown) => void;
    vi.spyOn(storage, 'get').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDraft = resolve;
        }),
    );
    vi.spyOn(storage, 'set').mockResolvedValue();

    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="homework"
        audioPolicy={OPEN_POLICY}
        draftStorageKey="lisv2-prehydration-key"
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    // Student types into Question 1 BEFORE async storage.get resolves
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'FreshTyped' } });

    const now = Date.now();
    await act(async () => {
      resolveDraft({
        version: 1,
        answers: { i1: 'StaleSaved', i2: '07700 900123' },
        highlights: [],
        notes: [],
        flaggedInteractionIds: [],
        contrast: 'yellow-on-black',
        textSize: 'extra-large',
        activePartNumber: 1,
        playingPartNumber: 2,
        startedAt: now - 60_000,
        deadlineAt: now + 90_000,
        updatedAt: now - 1000,
      });
    });

    await waitFor(() => {
      // Unedited Q2 restored from draft, while dirty Q1 is NOT clobbered!
      expect(screen.getByLabelText('Question 2')).toHaveValue('07700 900123');
      expect(screen.getByLabelText('Question 1')).toHaveValue('FreshTyped');
      expect(screen.getByTestId('lisv2-runtime-shell')).toHaveAttribute(
        'data-contrast',
        'yellow-on-black',
      );
      expect(screen.getByTestId('lisv2-runtime-shell')).toHaveAttribute(
        'data-text-size',
        'extra-large',
      );
      expect(screen.getByTestId('lisv2-audio-bar')).toHaveTextContent(/Part 2/i);
      expect(screen.getByTestId('lisv2-timer')).toHaveTextContent(/01:(29|30)/);
    });
  });
});

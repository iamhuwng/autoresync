import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storage } from '../../../core/platform/storage';
import { toast } from '../../modern/ToastNotification';
import { createCanonical40QuestionListeningV2Document } from '../../../services/listening-v2/fixtures/listeningV2CanonicalFixtures';
import { buildListeningV2StudentProjection } from '../../../services/listening-v2/listeningV2Projection.service';
import { ListeningV2RuntimeShell } from './ListeningV2RuntimeShell';
import type { ListeningV2AudioPolicy, ListeningV2DraftEnvelope } from './listeningV2Runtime.types';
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

  it('shows only basic audio controls in the header bar and moves secondary controls into Options modal', () => {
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
    expect(within(audioBar).getByLabelText(/^(Play|Pause) audio$/i)).toBeInTheDocument();
    expect(within(audioBar).getByLabelText('Seek audio')).toBeInTheDocument();
    expect(within(audioBar).getByLabelText('Mute audio')).toBeInTheDocument();
    expect(within(audioBar).getByLabelText('Audio volume')).toBeInTheDocument();
    // Secondary controls are moved out of the header audio bar
    expect(within(audioBar).queryByLabelText('Replay audio')).not.toBeInTheDocument();
    expect(within(audioBar).queryByLabelText('Audio playback speed')).not.toBeInTheDocument();
    expect(within(audioBar).queryByLabelText('Skip audio part')).not.toBeInTheDocument();
    expect(within(audioBar).queryByLabelText('Rewind 5 seconds')).not.toBeInTheDocument();
    expect(within(audioBar).queryByLabelText('Forward 5 seconds')).not.toBeInTheDocument();

    // Open Options modal -> secondary audio controls appear inside Options
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    const optionsDialog = screen.getByRole('dialog', { name: 'Options' });
    expect(within(optionsDialog).getByLabelText('Replay audio')).toBeInTheDocument();
    expect(within(optionsDialog).getByLabelText('Audio playback speed')).toBeInTheDocument();
    expect(within(optionsDialog).getByLabelText('Skip audio part')).toBeInTheDocument();
    expect(within(optionsDialog).getByLabelText('Rewind 5 seconds')).toBeInTheDocument();
    expect(within(optionsDialog).getByLabelText('Forward 5 seconds')).toBeInTheDocument();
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

    // Skip through Parts 1 -> 2 -> 3 -> 4 via Options modal -> completes audio -> enters 2-min review banner
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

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

    const range = document.createRange();
    range.setStart(titleNode.firstChild!, 0);
    range.setEnd(titleNode.firstChild!, 'Oakwood'.length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);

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

    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByLabelText('Skip audio part'));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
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

    // Strict playback can recover from a missing source without skipping a part.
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
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Skip audio part' })).not.toBeInTheDocument();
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

  it('provides full audio parity controls (mute/unmute, ±5s skip, 2x speed, time readout, playLimit badge, skip wait) while keeping strict mode locked', () => {
    const base = createCanonical40QuestionListeningV2Document();
    const docWithLimits = {
      ...base,
      parts: base.parts.map((part) =>
        part.partNumber === 1
          ? {
              ...part,
              audio: {
                audioUrl: 'https://cdn.example.com/part1.mp3',
                durationSeconds: 185,
                waitTimeBefore: 10,
                playLimit: 2,
              },
            }
          : part,
      ) as typeof base.parts,
    };

    // 1) Practice mode exposes full parity controls
    const { container, unmount } = render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(docWithLimits)}
        deliveryMode="solo"
        audioPolicy={OPEN_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    const audioEl = container.querySelector('audio') as HTMLAudioElement;
    Object.defineProperty(audioEl, 'duration', { value: 185, configurable: true });
    fireEvent.loadedMetadata(audioEl);

    // Wait countdown shown in audio bar, Skip wait lives in Options modal
    expect(screen.getByTestId('lisv2-audio-bar')).toHaveTextContent('Part 1 starts in 10s');
    expect(screen.queryByRole('button', { name: 'Skip countdown' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip countdown' }));
    expect(screen.queryByRole('button', { name: 'Skip countdown' })).not.toBeInTheDocument();

    // Time readout shows mm:ss / mm:ss
    expect(screen.getByTestId('lisv2-audio-time')).toHaveTextContent('00:00 / 03:05');

    // Speed selector in Options includes 2x parity option
    const speedSelect = screen.getByLabelText('Audio playback speed') as HTMLSelectElement;
    expect(Array.from(speedSelect.options, (opt) => opt.value)).toEqual(['0.75', '1', '1.25', '1.5', '2']);
    fireEvent.change(speedSelect, { target: { value: '2' } });
    expect(audioEl.playbackRate).toBe(2);

    // Forward +5s and Rewind -5s in Options adjust live audio currentTime
    fireEvent.click(screen.getByRole('button', { name: 'Forward 5 seconds' }));
    expect(audioEl.currentTime).toBe(5);
    expect(screen.getByTestId('lisv2-audio-time')).toHaveTextContent('00:05 / 03:05');
    fireEvent.click(screen.getByRole('button', { name: 'Rewind 5 seconds' }));
    expect(audioEl.currentTime).toBe(0);

    // playLimit=2 shows "1 replay left" in Options, decrements on Replay, and disables at 0
    expect(screen.getByTestId('lisv2-replays-remaining')).toHaveTextContent('1 replay left');
    const replayBtn = screen.getByRole('button', { name: 'Replay audio' });
    expect(replayBtn).not.toBeDisabled();
    fireEvent.click(replayBtn);
    expect(screen.getByTestId('lisv2-replays-remaining')).toHaveTextContent('0 replays left');
    expect(replayBtn).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Mute/unmute toggle stays in main audio bar and remembers prior non-zero volume
    const volumeSlider = screen.getByLabelText('Audio volume') as HTMLInputElement;
    expect(Number(volumeSlider.value)).toBe(0.85);
    fireEvent.click(screen.getByRole('button', { name: 'Mute audio' }));
    expect(Number(volumeSlider.value)).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'Unmute audio' }));
    expect(Number(volumeSlider.value)).toBe(0.85);
    unmount();

    // 2) Strict mode shows read-only progressbar + time + mute/volume, NEVER seek/skip/speed/skip-wait (even in Options!)
    render(
      <ListeningV2RuntimeShell
        projection={buildListeningV2StudentProjection(docWithLimits)}
        deliveryMode="homework"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByTestId('lisv2-audio-time')).toHaveTextContent('00:00 / 03:05');
    expect(screen.getByRole('progressbar', { name: 'Audio playback progress' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mute audio' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Seek audio')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Options' }));
    const strictOptions = screen.getByRole('dialog', { name: 'Options' });
    expect(within(strictOptions).getByTestId('lisv2-options-audio-controls')).toHaveTextContent(
      /locked during exam playback/i,
    );
    expect(within(strictOptions).queryByRole('button', { name: 'Rewind 5 seconds' })).not.toBeInTheDocument();
    expect(within(strictOptions).queryByRole('button', { name: 'Forward 5 seconds' })).not.toBeInTheDocument();
    expect(within(strictOptions).queryByRole('button', { name: 'Skip countdown' })).not.toBeInTheDocument();
    expect(within(strictOptions).queryByLabelText('Audio playback speed')).not.toBeInTheDocument();
    expect(within(strictOptions).queryByRole('button', { name: 'Skip audio part' })).not.toBeInTheDocument();
  });

  it('supports quote-to-note inline editing, freeform note editing, cross-part Jump to text, highlight removal, and draft persistence', async () => {
    vi.spyOn(storage, 'get').mockResolvedValueOnce(null);
    const setSpy = vi.spyOn(storage, 'set').mockResolvedValue();

    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="homework"
        audioPolicy={STRICT_POLICY}
        draftStorageKey="lisv2-notes-full-test"
        skipSoundCheck
        onSubmit={vi.fn()}
      />,
    );

    // 1. Select text on Part 1 and click "Add note" -> highlights text, opens drawer in inline edit mode
    const titleNode = screen.getByText('Oakwood Sports Centre — Membership Application');
    const range = document.createRange();
    range.setStart(titleNode.firstChild!, 0);
    range.setEnd(titleNode.firstChild!, 'Oakwood'.length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);

    fireEvent.mouseUp(screen.getByTestId('lisv2-question-paper'));
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

    const drawer = screen.getByTestId('lisv2-notes-drawer');
    expect(drawer).toBeInTheDocument();
    const editInput = screen.getByLabelText('Edit note text for Oakwood');
    expect(editInput).toHaveFocus();

    // Type note text and save with Ctrl+Enter
    fireEvent.change(editInput, { target: { value: 'Check exact spelling of centre name' } });
    fireEvent.keyDown(editInput, { key: 'Enter', ctrlKey: true });
    expect(screen.queryByLabelText('Edit note text for Oakwood')).not.toBeInTheDocument();
    expect(screen.getByText('Check exact spelling of centre name')).toBeInTheDocument();

    // 2. Edit existing note via Edit button -> Escape cancels without losing saved text -> Save updates text
    fireEvent.click(screen.getByLabelText('Edit note Oakwood'));
    const editAgain = screen.getByLabelText('Edit note text for Oakwood');
    fireEvent.change(editAgain, { target: { value: 'Discarded draft' } });
    fireEvent.keyDown(editAgain, { key: 'Escape' });
    expect(screen.getByText('Check exact spelling of centre name')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Edit note Oakwood'));
    fireEvent.change(screen.getByLabelText('Edit note text for Oakwood'), {
      target: { value: 'Confirmed Oakwood spelling' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Confirmed Oakwood spelling')).toBeInTheDocument();

    // 3. Add standalone note via top composer
    const newNoteBox = screen.getByLabelText('New note');
    const addNoteBtn = screen.getByTestId('lisv2-add-note-btn');
    expect(addNoteBtn).toBeDisabled();
    fireEvent.change(newNoteBox, { target: { value: 'Remember postcode format' } });
    expect(addNoteBtn).not.toBeDisabled();
    fireEvent.click(addNoteBtn);
    expect(screen.getByText('Remember postcode format')).toBeInTheDocument();
    fireEvent.click(within(drawer).getByLabelText('Edit note'));
    const freeformEditor = within(drawer).getByLabelText('Edit note text');
    fireEvent.change(freeformEditor, { target: { value: 'Discarded note' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Remember postcode format')).toBeInTheDocument();
    fireEvent.click(within(drawer).getByLabelText('Edit note'));
    fireEvent.change(within(drawer).getByLabelText('Edit note text'), { target: { value: 'Check postcode format' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Check postcode format')).toBeInTheDocument();

    // 4. Switch to Part 2 and click "Jump to text" on the Part 1 quoted note -> switches back to Part 1!
    fireEvent.click(screen.getByTestId('lisv2-part-tab-2'));
    expect(screen.getByTestId('lisv2-part-banner')).toHaveTextContent('Part 2');
    fireEvent.click(screen.getByLabelText('Jump to text Oakwood'));
    expect(screen.getByTestId('lisv2-part-banner')).toHaveTextContent('Part 1');

    // 5. Clicking yellow <mark> opens highlight popover -> Remove highlight deletes the <mark>
    window.getSelection()?.removeAllRanges();
    const mark = screen.getByText('Oakwood', { selector: 'mark' });
    fireEvent.click(mark);
    expect(screen.getByTestId('lisv2-highlight-popover')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('lisv2-highlight-popover')).not.toBeInTheDocument();
    fireEvent.click(mark);
    fireEvent.pointerDown(newNoteBox);
    expect(screen.queryByTestId('lisv2-highlight-popover')).not.toBeInTheDocument();
    fireEvent.click(mark);
    fireEvent.click(screen.getByRole('button', { name: 'Remove highlight' }));
    expect(screen.queryByText('Oakwood', { selector: 'mark' })).not.toBeInTheDocument();

    // 6. Verify updated notes and empty highlights persisted to storage
    await waitFor(() => {
      const lastCall = setSpy.mock.calls.at(-1);
      expect(lastCall?.[0]).toBe('lisv2-notes-full-test');
      expect(lastCall?.[1]).toEqual(
        expect.objectContaining({
          highlights: [],
          notes: expect.arrayContaining([
            expect.objectContaining({ quote: 'Oakwood', content: 'Confirmed Oakwood spelling' }),
            expect.objectContaining({ content: 'Check postcode format' }),
          ]),
        }),
      );
    });
  });

  it('hydrates note anchors and jumps to the correct mark after the target part commits', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(doc);
    const group = doc.taskGroups[doc.parts[0]!.taskGroupIds[0]!]!;
    const nodeId = `${group.taskGroupId}-instruction`;
    const firstWord = group.instructions.match(/^\S+/)![0];
    const secondWord = group.instructions.slice(firstWord.length).trimStart().match(/^\S+/)![0];
    const textStart = group.instructions.indexOf(secondWord, firstWord.length);
    vi.spyOn(storage, 'get').mockResolvedValue({
      version: 1,
      activePartNumber: 2,
      notes: [{
        id: 'hydrate-note', partNumber: 1, nodeId, textStart, quote: secondWord,
        content: 'Restored note', createdAt: 1,
      }],
      highlights: [
        { id: 'earlier', nodeId, start: 0, end: firstWord.length, text: firstWord },
        { id: 'quoted', nodeId, start: textStart, end: textStart + secondWord.length, text: secondWord },
        { id: 'option', nodeId: 'g2-ms-opt-A', start: 0, end: 'Solar-heated'.length, text: 'Solar-heated' },
      ],
    });
    vi.spyOn(storage, 'set').mockResolvedValue();

    render(<ListeningV2RuntimeShell
      projection={projection}
      deliveryMode="homework"
      audioPolicy={STRICT_POLICY}
      draftStorageKey="lisv2-anchored-note"
      skipSoundCheck
      onSubmit={vi.fn()}
    />);
    await waitFor(() => expect(screen.getByTestId('lisv2-part-banner')).toHaveTextContent('Part 2'));
    const markedOption = screen.getByText('Solar-heated', { selector: 'mark' });
    fireEvent.click(markedOption);
    expect(screen.getByTestId('lisv2-highlight-popover')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Questions 13–14 option A/i })).not.toBeChecked();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Toggle notes' }));
    const drawer = screen.getByTestId('lisv2-notes-drawer');
    fireEvent.click(within(drawer).getByRole('button', { name: 'Part 2 (0)' }));
    expect(within(drawer).getByText('No notes in Part 2 yet.')).toBeInTheDocument();
    fireEvent.change(within(drawer).getByLabelText('New note'), { target: { value: 'Part 2 note' } });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Add note' }));
    expect(within(drawer).getByText('Part 2 note')).toBeInTheDocument();
    expect(within(drawer).queryByText('Restored note')).not.toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: 'All parts (2)' }));
    fireEvent.click(within(drawer).getByRole('button', { name: `Jump to text ${secondWord}` }));

    expect(screen.getByTestId('lisv2-part-banner')).toHaveTextContent('Part 1');
    const paper = screen.getByTestId('lisv2-question-paper');
    expect(paper.querySelector('[data-highlight-id="quoted"]')).toHaveAttribute('data-highlight-pulse', 'true');
    expect(paper.querySelector('[data-highlight-id="earlier"]')).not.toHaveAttribute('data-highlight-pulse');

    fireEvent.click(within(drawer).getByRole('button', { name: `Delete note ${secondWord}` }));
    expect(within(drawer).queryByText('Restored note')).not.toBeInTheDocument();
    expect(paper.querySelector('[data-highlight-id="quoted"]')).toBeInTheDocument();
  });

  it('shows Exit button only on non-homework/non-preview modes and handles Save & Resume Later vs Close Without Saving', async () => {
    const projection = buildListeningV2StudentProjection(
      createCanonical40QuestionListeningV2Document(),
    );
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(storage, 'get').mockResolvedValue(null);
    const setSpy = vi.spyOn(storage, 'set').mockResolvedValue();
    const removeSpy = vi.spyOn(storage, 'remove').mockResolvedValue();

    // 1) Hidden on homework and preview even if onExit is supplied
    const { unmount: unmountHw } = render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="homework"
        audioPolicy={STRICT_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
        onExit={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('lisv2-exit-btn')).not.toBeInTheDocument();
    unmountHw();

    const { unmount: unmountPreview } = render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="preview"
        audioPolicy={OPEN_POLICY}
        skipSoundCheck
        onSubmit={vi.fn()}
        onExit={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('lisv2-exit-btn')).not.toBeInTheDocument();
    unmountPreview();

    // 2) Solo mode: Save & Resume Later pauses audio, saves draft, does NOT submit
    const onSubmitSave = vi.fn();
    const onExitSave = vi.fn();
    const { unmount: unmountSave } = render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="solo"
        audioPolicy={OPEN_POLICY}
        draftStorageKey="lisv2-exit-save-key"
        skipSoundCheck
        onSubmit={onSubmitSave}
        onExit={onExitSave}
      />,
    );

    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'SavedLater' } });
    fireEvent.click(screen.getByTestId('lisv2-exit-btn'));
    expect(screen.getByRole('dialog', { name: 'Exit listening test' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('lisv2-exit-save-btn')).toBeEnabled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('lisv2-exit-save-btn'));
    });

    expect(pauseSpy).toHaveBeenCalled();
    expect(setSpy).toHaveBeenCalledWith(
      'lisv2-exit-save-key',
      expect.objectContaining({
        version: 1,
        answers: expect.objectContaining({ i1: 'SavedLater' }),
      }),
    );
    expect(onExitSave).toHaveBeenCalledWith('save-and-resume');
    expect(onSubmitSave).not.toHaveBeenCalled();
    unmountSave();

    // 3) Course mode: Close Without Saving pauses audio, removes draft, suppresses further saves, does NOT submit
    setSpy.mockClear();
    removeSpy.mockClear();
    pauseSpy.mockClear();
    const onSubmitDiscard = vi.fn();
    const onExitDiscard = vi.fn();
    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="course_material"
        audioPolicy={OPEN_POLICY}
        draftStorageKey="lisv2-exit-discard-key"
        skipSoundCheck
        onSubmit={onSubmitDiscard}
        onExit={onExitDiscard}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('lisv2-exit-btn')).toBeInTheDocument();
    });
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'ThrowAway' } });
    setSpy.mockClear();

    fireEvent.click(screen.getByTestId('lisv2-exit-btn'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('lisv2-exit-discard-btn'));
    });

    expect(pauseSpy).toHaveBeenCalled();
    expect(removeSpy).toHaveBeenCalledWith('lisv2-exit-discard-key');
    expect(onExitDiscard).toHaveBeenCalledWith('discard');
    expect(onSubmitDiscard).not.toHaveBeenCalled();
    // Ensure no post-discard draft write occurred
    expect(setSpy).not.toHaveBeenCalled();
  });

  it.each([false, true])('restores saved time and the live audio cursor after Sound Check (review window: %s)', async (review) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T00:00:00Z'));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const full = buildListeningV2StudentProjection({
      ...createCanonical40QuestionListeningV2Document(),
      durationMinutes: 1,
    });
    const projection = { ...full, parts: full.parts.slice(0, 1) };
    const draftStorageKey = 'paused-listening-test';
    await storage.remove(draftStorageKey);
    const onSubmit = vi.fn();
    const onExit = vi.fn();
    const runtime = (skipSoundCheck: boolean, deliveryMode: 'solo' | 'homework' = 'solo') => (
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode={deliveryMode}
        audioPolicy={STRICT_POLICY}
        skipSoundCheck={skipSoundCheck}
        reviewWindowSeconds={20}
        draftStorageKey={draftStorageKey}
        onExit={onExit}
        onSubmit={onSubmit}
      />
    );

    const start = render(runtime(true));
    await act(async () => vi.advanceTimersByTime(5_000));
    const audio = start.container.querySelector('audio')!;
    audio.currentTime = 1.75;
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'saved answer' } });
    if (review) fireEvent.ended(audio);
    await act(async () => vi.advanceTimersByTime(5_000));
    fireEvent.click(screen.getByTestId('lisv2-exit-btn'));
    await act(async () => fireEvent.click(screen.getByTestId('lisv2-exit-save-btn')));
    expect(onExit).toHaveBeenCalledWith('save-and-resume');
    expect(onSubmit).not.toHaveBeenCalled();
    const saved = await storage.get<ListeningV2DraftEnvelope>(draftStorageKey);
    expect(saved?.audioPositionSeconds).toBe(1.75);
    expect(saved?.pausedTiming).toEqual({
      elapsedMs: 10_000,
      remainingMs: 50_000,
      ...(review ? { reviewRemainingMs: 15_000 } : {}),
    });
    start.unmount();

    vi.setSystemTime(Date.now() + 120_000);
    if (review) {
      const stillPaused = render(runtime(false));
      await act(async () => vi.advanceTimersByTime(120_000));
      fireEvent.click(screen.getByTestId('lisv2-exit-btn'));
      await act(async () => fireEvent.click(screen.getByTestId('lisv2-exit-save-btn')));
      expect(await storage.get<ListeningV2DraftEnvelope>(draftStorageKey)).toMatchObject({
        pausedTiming: saved?.pausedTiming,
        audioPositionSeconds: 1.75,
      });
      stillPaused.unmount();
    }
    const resumed = render(runtime(false));
    await act(async () => vi.advanceTimersByTime(120_000));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Test' }));
    expect(screen.getByLabelText('Question 1')).toHaveValue('saved answer');
    expect(screen.getByTestId('lisv2-timer')).toHaveTextContent(review ? '00:15' : '00:50');
    if (review) expect(screen.getByText('Audio finished')).toBeInTheDocument();
    const restoredAudio = resumed.container.querySelector('audio')!;
    fireEvent.loadedMetadata(restoredAudio);
    expect(restoredAudio.currentTime).toBe(1.75);
    expect(onSubmit).not.toHaveBeenCalled();
    resumed.unmount();

    // Homework honors its absolute deadline even if a paused snapshot is present.
    if (!review && saved) {
      await storage.set(draftStorageKey, saved);
      render(runtime(true, 'homework'));
      await act(async () => vi.advanceTimersByTime(1_000));
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ autoSubmitted: true }));
      expect(screen.queryByTestId('lisv2-exit-btn')).not.toBeInTheDocument();
    }
    await storage.remove(draftStorageKey);
  });

  it('disables Save without a draft key and announces a failed write without leaving', async () => {
    const projection = buildListeningV2StudentProjection(createCanonical40QuestionListeningV2Document());
    const onSubmit = vi.fn();
    const onExit = vi.fn();
    const props = { projection, deliveryMode: 'solo' as const, audioPolicy: STRICT_POLICY, onSubmit, onExit };
    const first = render(<ListeningV2RuntimeShell {...props} />);
    fireEvent.click(screen.getByTestId('lisv2-exit-btn'));
    expect(screen.getByTestId('lisv2-exit-save-btn')).toBeDisabled();
    expect(screen.getByTestId('lisv2-exit-discard-btn')).toBeEnabled();
    first.unmount();

    const errorToast = vi.spyOn(toast, 'error').mockReturnValue('exit-error');
    vi.spyOn(storage, 'set').mockRejectedValueOnce(new Error('Storage full'));
    render(<ListeningV2RuntimeShell {...props} draftStorageKey="write-failure" />);
    fireEvent.click(screen.getByTestId('lisv2-exit-btn'));
    const save = screen.getByTestId('lisv2-exit-save-btn');
    await waitFor(() => expect(save).toBeEnabled());
    await act(async () => fireEvent.click(save));
    expect(errorToast).toHaveBeenCalledWith(expect.stringContaining('Could not save'));
    expect(screen.getByRole('dialog', { name: 'Exit listening test' })).toBeInTheDocument();
    expect(save).toBeEnabled();
    expect(onExit).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

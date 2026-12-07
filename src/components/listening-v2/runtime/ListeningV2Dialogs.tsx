import React, { useRef } from 'react';
import type { ListeningV2RawAnswers } from '../../../services/listening-v2/listeningV2Grading.service';
import type {
  ListeningV2ContrastMode,
  ListeningV2TextSize,
  TapAssignRequest,
} from './listeningV2Runtime.types';
import type { QuestionSlotDescriptor } from './ListeningV2BottomNav';
import { isSlotAnswered } from './ListeningV2BottomNav';
import {
  LISTENING_V2_SKIP_STEP_SECONDS,
  LISTENING_V2_SPEED_OPTIONS,
  type ListeningV2SecondaryAudioState,
} from './ListeningV2AudioBar';
import { useFocusTrap } from './hooks/useFocusTrap';

export interface OptionsDialogProps {
  readonly open: boolean;
  readonly contrast: ListeningV2ContrastMode;
  readonly textSize: ListeningV2TextSize;
  readonly isStrictAudio: boolean;
  readonly audioControls?: ListeningV2SecondaryAudioState | null;
  readonly onContrastChange: (next: ListeningV2ContrastMode) => void;
  readonly onTextSizeChange: (next: ListeningV2TextSize) => void;
  readonly onClose: () => void;
  readonly restoreFocusTo?: HTMLElement | null;
}

export const ListeningV2OptionsDialog: React.FC<OptionsDialogProps> = ({
  open,
  contrast,
  textSize,
  isStrictAudio,
  audioControls,
  onContrastChange,
  onTextSizeChange,
  onClose,
  restoreFocusTo,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: panelRef, onClose, restoreFocusTo });

  if (!open) return null;

  const ac = audioControls;
  const canShowSpeed = Boolean(ac && ac.audioPolicy.allowSpeedControl && !ac.audioUnavailable);
  const canShowReplayGroup = Boolean(ac && ac.audioPolicy.allowReplay && !ac.audioUnavailable);
  const canShowSkipPart = Boolean(ac && ac.audioPolicy.allowSkipSection && !ac.allCompleted);
  const canShowSkipWait = Boolean(
    ac &&
      ac.waitRemaining > 0 &&
      !ac.audioUnavailable &&
      !ac.allCompleted &&
      (ac.audioPolicy.allowSkipSection || ac.audioPolicy.allowReplay),
  );
  const hasAnySecondaryAudioControl =
    canShowSpeed || canShowReplayGroup || canShowSkipPart || canShowSkipWait;

  return (
    <div
      className="lisv2-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Options"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-modal"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ marginTop: 0 }}>Options</h2>
        <p style={{ marginTop: 0, fontSize: '0.875rem', color: 'var(--lisv2-muted)' }}>
          Audio mode:{' '}
          <strong>
            {isStrictAudio
              ? 'Exam mode (audio plays once continuously)'
              : 'Practice mode (playback controls enabled)'}
          </strong>
        </p>

        {ac && (
          <fieldset
            className="lisv2-options-audio-fieldset"
            data-testid="lisv2-options-audio-controls"
          >
            <legend style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Audio controls</legend>
            {hasAnySecondaryAudioControl ? (
              <div className="lisv2-options-audio-grid">
                {canShowSpeed && (
                  <label className="lisv2-options-audio-speed-row">
                    <span>Playback speed</span>
                    <select
                      className="lisv2-btn lisv2-audio-speed"
                      aria-label="Audio playback speed"
                      disabled={ac.isLoadingUrl}
                      value={ac.playbackRate}
                      onChange={(e) => ac.onPlaybackRateChange(Number(e.target.value))}
                    >
                      {LISTENING_V2_SPEED_OPTIONS.map((rate) => (
                        <option key={rate} value={rate}>
                          {rate}x
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {canShowReplayGroup && (
                  <div className="lisv2-options-audio-btn-row">
                    <button
                      type="button"
                      className="lisv2-btn lisv2-audio-compact-btn"
                      aria-label={`Rewind ${LISTENING_V2_SKIP_STEP_SECONDS} seconds`}
                      title={`Rewind ${LISTENING_V2_SKIP_STEP_SECONDS}s (J)`}
                      disabled={ac.waitRemaining > 0 || ac.isLoadingUrl || ac.allCompleted}
                      onClick={() => ac.onSkipBy(-LISTENING_V2_SKIP_STEP_SECONDS)}
                    >
                      −{LISTENING_V2_SKIP_STEP_SECONDS}s
                    </button>
                    <button
                      type="button"
                      className="lisv2-btn lisv2-audio-compact-btn"
                      aria-label={`Forward ${LISTENING_V2_SKIP_STEP_SECONDS} seconds`}
                      title={`Forward ${LISTENING_V2_SKIP_STEP_SECONDS}s (L)`}
                      disabled={ac.waitRemaining > 0 || ac.isLoadingUrl || ac.allCompleted}
                      onClick={() => ac.onSkipBy(LISTENING_V2_SKIP_STEP_SECONDS)}
                    >
                      +{LISTENING_V2_SKIP_STEP_SECONDS}s
                    </button>
                    <button
                      type="button"
                      className="lisv2-btn lisv2-audio-compact-btn"
                      aria-label="Replay audio"
                      disabled={ac.replayLimitReached || ac.isLoadingUrl || ac.waitRemaining > 0}
                      onClick={ac.onReplay}
                    >
                      Replay part
                    </button>
                    {ac.replaysRemaining !== null && (
                      <span className="lisv2-audio-badge" data-testid="lisv2-replays-remaining">
                        {ac.replaysRemaining === 0
                          ? '0 replays left'
                          : `${ac.replaysRemaining} ${ac.replaysRemaining === 1 ? 'replay' : 'replays'} left`}
                      </span>
                    )}
                  </div>
                )}

                {(canShowSkipPart || canShowSkipWait) && (
                  <div className="lisv2-options-audio-btn-row">
                    {canShowSkipWait && (
                      <button
                        type="button"
                        className="lisv2-btn lisv2-audio-compact-btn"
                        aria-label="Skip countdown"
                        onClick={ac.onSkipWait}
                      >
                        Skip wait ({ac.waitRemaining}s)
                      </button>
                    )}
                    {canShowSkipPart && (
                      <button
                        type="button"
                        className="lisv2-btn lisv2-audio-compact-btn"
                        aria-label="Skip audio part"
                        onClick={ac.onAdvanceToNextPart}
                      >
                        Skip Part
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="lisv2-options-audio-note">
                {isStrictAudio
                  ? 'Speed, replay, and skip controls are locked during exam playback.'
                  : 'No additional audio controls are available right now.'}
              </p>
            )}
          </fieldset>
        )}

        <fieldset style={{ border: 'none', padding: 0, margin: '0 0 1rem' }}>
          <legend style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Contrast</legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {(
              [
                ['black-on-white', 'Black on white'],
                ['white-on-black', 'White on black'],
                ['yellow-on-black', 'Yellow on black'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`lisv2-btn ${contrast === value ? 'lisv2-btn-primary' : ''}`}
                aria-pressed={contrast === value}
                onClick={() => onContrastChange(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset style={{ border: 'none', padding: 0, margin: '0 0 1.25rem' }}>
          <legend style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Text size</legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {(
              [
                ['regular', 'Regular'],
                ['large', 'Large'],
                ['extra-large', 'Extra large'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`lisv2-btn ${textSize === value ? 'lisv2-btn-primary' : ''}`}
                aria-pressed={textSize === value}
                onClick={() => onTextSizeChange(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="lisv2-btn lisv2-btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

export interface SubmitReviewDialogProps {
  readonly open: boolean;
  readonly questionSlots: readonly QuestionSlotDescriptor[];
  readonly answers: ListeningV2RawAnswers;
  readonly flaggedSet: ReadonlySet<string>;
  readonly answeredCount: number;
  readonly totalQuestions: number;
  readonly isSubmitting: boolean;
  readonly submitError: string | null;
  readonly onJumpToQuestion: (slot: QuestionSlotDescriptor) => void;
  readonly onConfirmSubmit: () => void;
  readonly onClose: () => void;
  readonly restoreFocusTo?: HTMLElement | null;
}

export const ListeningV2SubmitReviewDialog: React.FC<SubmitReviewDialogProps> = ({
  open,
  questionSlots,
  answers,
  flaggedSet,
  answeredCount,
  totalQuestions,
  isSubmitting,
  submitError,
  onJumpToQuestion,
  onConfirmSubmit,
  onClose,
  restoreFocusTo,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: panelRef, onClose, restoreFocusTo });

  if (!open) return null;

  const unansweredCount = Math.max(0, totalQuestions - answeredCount);

  return (
    <div
      className="lisv2-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Submit test review"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-modal"
        data-testid="lisv2-submit-modal"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ marginTop: 0 }}>Submit Listening Test</h2>
        <p>
          You have answered <strong>{answeredCount}</strong> of <strong>{totalQuestions}</strong>{' '}
          questions.
          {unansweredCount > 0 ? ` ${unansweredCount} question(s) are still unanswered.` : ''}
        </p>

        {submitError && (
          <div className="lisv2-alert" role="alert">
            {submitError}
          </div>
        )}

        <div className="lisv2-review-grid" aria-label="Question status overview">
          {questionSlots.map((slot) => {
            const answered = isSlotAnswered(slot, answers);
            const flagged = flaggedSet.has(slot.interactionId);
            return (
              <button
                key={`rev-${slot.interactionId}-${slot.slotIndex}`}
                type="button"
                className="lisv2-q-pill"
                data-answered={String(answered)}
                data-flagged={String(flagged)}
                onClick={() => {
                  onClose();
                  onJumpToQuestion(slot);
                }}
              >
                {slot.questionNumber}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
          <button
            type="button"
            className="lisv2-btn"
            disabled={isSubmitting}
            onClick={onClose}
          >
            Back to Test
          </button>
          <button
            type="button"
            className="lisv2-btn lisv2-btn-primary"
            disabled={isSubmitting}
            onClick={onConfirmSubmit}
          >
            {isSubmitting ? 'Submitting…' : submitError ? 'Retry submit' : 'Confirm submit'}
          </button>
        </div>
      </div>
    </div>
  );
};

export interface TapAssignSheetProps {
  readonly request: TapAssignRequest | null;
  readonly onSelectOption: (label: string) => void;
  readonly onClearOption: () => void;
  readonly onClose: () => void;
}

export const ListeningV2TapAssignSheet: React.FC<TapAssignSheetProps> = ({
  request,
  onSelectOption,
  onClearOption,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({
    active: Boolean(request),
    containerRef: panelRef,
    onClose,
    restoreFocusTo: request?.triggerEl ?? null,
  });

  if (!request) return null;

  return (
    <div
      className="lisv2-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Select answer for Question ${request.questionNumberLabel}`}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="lisv2-modal"
        data-testid="lisv2-tap-assign-sheet"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h3 style={{ marginTop: 0 }}>
          Question {request.questionNumberLabel}: {request.promptLabel}
        </h3>
        <div className="lisv2-option-bank-list" style={{ marginBottom: '0.75rem' }}>
          {request.optionSet.items.map((item) => {
            const upper = item.label.toUpperCase();
            const isCurrent = request.currentValue.toUpperCase() === upper;
            const isUsedElsewhere =
              !request.allowReuse && request.usedLabels.has(upper) && !isCurrent;

            return (
              <button
                key={item.label}
                type="button"
                className="lisv2-option-chip"
                data-selected={String(isCurrent)}
                data-used={String(isUsedElsewhere)}
                onClick={() => onSelectOption(item.label)}
              >
                <strong>{item.label}</strong>
                <span>
                  {item.text}
                  {isUsedElsewhere ? ' (used elsewhere — tap to move)' : ''}
                </span>
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
          {request.currentValue ? (
            <button type="button" className="lisv2-btn" onClick={onClearOption}>
              Clear answer
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="lisv2-btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

export interface ExitDialogProps {
  readonly open: boolean;
  readonly isExiting: boolean;
  readonly canSaveDraft: boolean;
  readonly onSaveAndResume: () => void;
  readonly onDiscard: () => void;
  readonly onClose: () => void;
  readonly restoreFocusTo?: HTMLElement | null;
}

export const ListeningV2ExitDialog: React.FC<ExitDialogProps> = ({
  open,
  isExiting,
  canSaveDraft,
  onSaveAndResume,
  onDiscard,
  onClose,
  restoreFocusTo,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap({ active: open, containerRef: panelRef, onClose, restoreFocusTo });

  if (!open) return null;

  return (
    <div
      className="lisv2-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Exit listening test"
      onClick={() => {
        if (!isExiting) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="lisv2-modal"
        data-testid="lisv2-exit-modal"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 style={{ marginTop: 0 }}>Exit Listening Test</h2>
        <p style={{ margin: 0, fontSize: '0.9375rem', color: 'var(--lisv2-muted)' }}>
          Choose how you want to leave this practice session. Leaving does not submit or score your
          test.
        </p>
        {!canSaveDraft && <p>Saving is unavailable for this practice session right now.</p>}

        <div className="lisv2-exit-actions">
          <button
            type="button"
            className="lisv2-btn lisv2-btn-primary"
            data-testid="lisv2-exit-save-btn"
            disabled={isExiting || !canSaveDraft}
            onClick={onSaveAndResume}
          >
            Save &amp; Resume Later
          </button>
          <button
            type="button"
            className="lisv2-btn lisv2-btn-danger"
            data-testid="lisv2-exit-discard-btn"
            disabled={isExiting}
            onClick={onDiscard}
          >
            Close Without Saving
          </button>
          <button
            type="button"
            className="lisv2-btn"
            data-testid="lisv2-exit-cancel-btn"
            disabled={isExiting}
            autoFocus
            onClick={onClose}
          >
            Continue test
          </button>
        </div>
      </div>
    </div>
  );
};


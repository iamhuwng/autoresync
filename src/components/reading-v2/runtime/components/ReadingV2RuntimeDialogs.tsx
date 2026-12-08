import { useRef, type RefObject } from 'react';
import type {
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedTaskGroup,
} from '../../../../services/reading-v2/readingV2Projection.service';
import type {
  ReadingV2AnswerValue,
  ReadingV2ContrastTheme,
  ReadingV2LineSpacingPreset,
  ReadingV2ProjectedSection,
  ReadingV2TextSizePreset,
} from '../readingV2Runtime.types';
import {
  countReadingV2AnsweredSlots,
  getInteractionQuestionNumbers,
  getPassageLabel,
  RUNTIME_STATES,
} from '../readingV2RuntimeHelpers';
import { ReadingV2InstructionText } from '../../shared/ReadingV2InstructionText';
import type { ReadingV2MobileInstructionGroup } from '../ReadingV2MobileUtilities';
import { useReadingV2FocusTrap } from '../hooks/useReadingV2FocusTrap';
export { ReadingV2PhoneQuestionSheet } from './ReadingV2PhoneQuestionSheet';

interface ReadingV2ReviewSummaryDialogProps {
  readonly sections: readonly ReadingV2ProjectedSection[];
  readonly answers: Readonly<Record<string, ReadingV2AnswerValue>>;
  readonly answeredCount: number;
  readonly totalInteractions: number;
  readonly flaggedSet: ReadonlySet<string>;
  readonly submitPhase: 'idle' | 'pending' | 'failure' | 'success';
  readonly canSubmit: boolean;
  readonly manualSubmitDisabled: boolean;
  readonly reviewBackButtonRef: RefObject<HTMLButtonElement | null>;
  readonly restoreFocusTo?: HTMLElement | null;
  readonly taskGroupsBySection: (section: ReadingV2ProjectedSection) => readonly ReadingV2ProjectedTaskGroup[];
  readonly isInteractionComplete: (interaction: ReadingV2ProjectedInteraction) => boolean;
  readonly onSelectInteractionFromReview: (interaction: ReadingV2ProjectedInteraction) => void;
  readonly onClose: () => void;
  readonly onConfirmSubmit: () => void;
}

export function ReadingV2ReviewSummaryDialog({
  sections,
  answers,
  answeredCount,
  totalInteractions,
  flaggedSet,
  submitPhase,
  canSubmit,
  manualSubmitDisabled,
  reviewBackButtonRef,
  restoreFocusTo,
  taskGroupsBySection,
  isInteractionComplete,
  onSelectInteractionFromReview,
  onClose,
  onConfirmSubmit,
}: ReadingV2ReviewSummaryDialogProps) {
  const panelRef = useRef<HTMLElement | null>(null);
  const skipRestoreFocusRef = useRef(false);
  useReadingV2FocusTrap({
    active: true,
    containerRef: panelRef,
    onClose,
    restoreFocusTo,
    initialFocusRef: reviewBackButtonRef,
    skipRestoreFocusRef,
  });

  const unansweredCount = Math.max(0, totalInteractions - answeredCount);
  const flaggedCount = flaggedSet.size;

  return (
    <div
      className="reading-v2-runtime__modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && submitPhase !== 'pending') {
          onClose();
        }
      }}
    >
      <section
        ref={panelRef}
        className="reading-v2-runtime__review"
        aria-label="Pre-submit review summary"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
      >
        <h2>Review Answers</h2>
        <p>
          Answered {answeredCount} of {totalInteractions}
        </p>
        {unansweredCount > 0 ? (
          <p className="reading-v2-runtime__review-warning" role="status">
            {unansweredCount} {unansweredCount === 1 ? 'question is' : 'questions are'} still unanswered.
          </p>
        ) : null}
        {flaggedCount > 0 ? (
          <p className="reading-v2-runtime__review-flagged-note">
            {flaggedCount} {flaggedCount === 1 ? 'question is' : 'questions are'} flagged for review. Select any badge to jump back.
          </p>
        ) : null}
        <div className="reading-v2-runtime__review-sections">
          {sections.map((section, sectionIndex) => {
            const sectionGroups = taskGroupsBySection(section);
            const sectionInteractions = sectionGroups.flatMap((taskGroup) => taskGroup.interactions);
            const { answeredSlots: sectionAnswered, totalSlots: sectionTotal } = countReadingV2AnsweredSlots(sectionInteractions, answers);
            return (
              <section className="reading-v2-runtime__review-section" key={section.sectionId}>
                <h3>
                  {getPassageLabel(sectionIndex)} <span>{sectionAnswered}/{sectionTotal}</span>
                </h3>
                <div className="reading-v2-runtime__review-chips">
                  {sectionInteractions.map((interaction) => {
                    const answered = isInteractionComplete(interaction);
                    const flagged = flaggedSet.has(interaction.interactionId);
                    const numbers = getInteractionQuestionNumbers(interaction);
                    const label = numbers.length > 1
                      ? `Q${numbers[0]}-${numbers[numbers.length - 1]}`
                      : `Q${interaction.displayNumber}`;

                    return (
                      <button
                        key={interaction.interactionId}
                        type="button"
                        data-answered={answered ? 'true' : 'false'}
                        data-flagged={flagged ? 'true' : 'false'}
                        aria-label={`${label}${answered ? ', answered' : ', unanswered'}${flagged ? ', flagged' : ''}`}
                        onClick={() => {
                          skipRestoreFocusRef.current = true;
                          onSelectInteractionFromReview(interaction);
                        }}
                      >
                        <span>{label}</span>
                        {flagged ? <span className="reading-v2-runtime__flag-dot" aria-hidden="true" /> : null}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        {submitPhase === 'failure' ? (
          <p role="alert">{RUNTIME_STATES['submit-failure'].message}</p>
        ) : null}
        <div className="reading-v2-runtime__review-actions">
          <button ref={reviewBackButtonRef} type="button" onClick={onClose}>Back to Test</button>
          <button
            type="button"
            disabled={!canSubmit || manualSubmitDisabled}
            onClick={onConfirmSubmit}
          >
            {submitPhase === 'pending' ? 'Submitting...' : 'Confirm Submit'}
          </button>
        </div>
      </section>
    </div>
  );
}

interface ReadingV2OptionsDialogProps {
  readonly open: boolean;
  readonly contrastTheme: ReadingV2ContrastTheme;
  readonly textSizePreset: ReadingV2TextSizePreset;
  readonly lineSpacingPreset: ReadingV2LineSpacingPreset;
  readonly hideTimer: boolean;
  readonly onContrastChange: (next: ReadingV2ContrastTheme) => void;
  readonly onTextSizePresetChange: (next: ReadingV2TextSizePreset) => void;
  readonly onLineSpacingChange: (next: ReadingV2LineSpacingPreset) => void;
  readonly onHideTimerChange: (next: boolean) => void;
  readonly onClose: () => void;
  readonly restoreFocusTo?: HTMLElement | null;
}

export function ReadingV2OptionsDialog({
  open,
  contrastTheme,
  textSizePreset,
  lineSpacingPreset,
  hideTimer,
  onContrastChange,
  onTextSizePresetChange,
  onLineSpacingChange,
  onHideTimerChange,
  onClose,
  restoreFocusTo,
}: ReadingV2OptionsDialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useReadingV2FocusTrap({ active: open, containerRef: panelRef, onClose, restoreFocusTo });

  if (!open) return null;

  return (
    <div
      className="reading-v2-runtime__modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="reading-v2-runtime__modal"
        role="dialog"
        aria-modal="true"
        aria-label="Options"
        data-testid="reading-v2-options-modal"
        tabIndex={-1}
      >
        <h2>Options</h2>

        <fieldset className="reading-v2-runtime__options-fieldset">
          <legend>Contrast</legend>
          <div className="reading-v2-runtime__options-row">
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
                className="reading-v2-runtime__option-pill"
                aria-pressed={contrastTheme === value}
                onClick={() => onContrastChange(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="reading-v2-runtime__options-fieldset">
          <legend>Text size</legend>
          <div className="reading-v2-runtime__options-row">
            {(
              [
                ['regular', 'Regular'],
                ['large', 'Large'],
                ['xlarge', 'Extra large'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="reading-v2-runtime__option-pill"
                aria-pressed={textSizePreset === value}
                onClick={() => onTextSizePresetChange(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="reading-v2-runtime__options-fieldset">
          <legend>Line spacing</legend>
          <div className="reading-v2-runtime__options-row">
            {(
              [
                ['compact', 'Compact'],
                ['normal', 'Normal'],
                ['relaxed', 'Relaxed'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="reading-v2-runtime__option-pill"
                aria-pressed={lineSpacingPreset === value}
                onClick={() => onLineSpacingChange(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="reading-v2-runtime__options-toggle-row">
          <span>Hide timer</span>
          <button
            type="button"
            role="switch"
            aria-checked={hideTimer}
            aria-label="Hide timer"
            className="reading-v2-runtime__option-pill"
            onClick={() => onHideTimerChange(!hideTimer)}
          >
            {hideTimer ? 'Hidden' : 'Visible'}
          </button>
        </div>

        <div className="reading-v2-runtime__modal-actions">
          <button type="button" className="reading-v2-runtime__modal-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

interface ReadingV2HelpDialogProps {
  readonly open: boolean;
  readonly instructionGroups: readonly ReadingV2MobileInstructionGroup[];
  readonly onClose: () => void;
  readonly restoreFocusTo?: HTMLElement | null;
}

export function ReadingV2HelpDialog({
  open,
  instructionGroups,
  onClose,
  restoreFocusTo,
}: ReadingV2HelpDialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  useReadingV2FocusTrap({ active: open, containerRef: panelRef, onClose, restoreFocusTo });

  if (!open) return null;

  return (
    <div
      className="reading-v2-runtime__modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="reading-v2-runtime__modal"
        role="dialog"
        aria-modal="true"
        aria-label="Help and instructions"
        data-testid="reading-v2-help-modal"
        tabIndex={-1}
      >
        <h2>IELTS Reading Instructions &amp; Help</h2>
        <div className="reading-v2-runtime__help-body">
          <section>
            <h3>General Test Information</h3>
            <ul>
              <li>Read each passage on the left and answer the questions on the right.</li>
              <li>Hover or focus the countdown timer to reveal the exact MM:SS clock.</li>
              <li>Use the bottom navigation bar to switch passages, jump to any question, or flag questions for review.</li>
              <li>Use Options to adjust contrast theme, text size, line spacing, or timer visibility.</li>
            </ul>
          </section>
          {instructionGroups.length > 0 ? (
            <section>
              <h3>Current Passage Instructions</h3>
              {instructionGroups.map((group) => (
                <div key={group.taskGroupId} className="reading-v2-runtime__help-group">
                  <h4>{group.rangeLabel}</h4>
                  {group.texts.map((text, index) => (
                    <ReadingV2InstructionText key={`${group.taskGroupId}-${index}`} text={text} />
                  ))}
                </div>
              ))}
            </section>
          ) : null}
        </div>
        <div className="reading-v2-runtime__modal-actions">
          <button type="button" className="reading-v2-runtime__modal-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

interface ReadingV2ExitDialogProps {
  readonly open: boolean;
  readonly canSaveAndResume: boolean;
  readonly isExiting: boolean;
  readonly onSaveAndResume: () => void;
  readonly onDiscardAndExit: () => void;
  readonly onConfirmLeave: () => void;
  readonly onClose: () => void;
  readonly restoreFocusTo?: HTMLElement | null;
}

export function ReadingV2ExitDialog({
  open,
  canSaveAndResume,
  isExiting,
  onSaveAndResume,
  onDiscardAndExit,
  onConfirmLeave,
  onClose,
  restoreFocusTo,
}: ReadingV2ExitDialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  useReadingV2FocusTrap({
    active: open,
    containerRef: panelRef,
    onClose: () => {
      if (!isExiting) onClose();
    },
    restoreFocusTo,
    initialFocusRef: cancelBtnRef,
  });

  if (!open) return null;

  return (
    <div
      className="reading-v2-runtime__modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isExiting) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="reading-v2-runtime__modal"
        role="dialog"
        aria-modal="true"
        aria-label="Exit Reading test"
        data-testid="reading-v2-exit-modal"
        tabIndex={-1}
      >
        <h2>Exit Reading Test</h2>
        <p className="reading-v2-runtime__modal-copy">
          {canSaveAndResume
            ? 'Choose how you want to leave this practice session. Leaving does not submit or score your test.'
            : 'Are you sure you want to leave this test? Leaving does not submit your answers.'}
        </p>
        <div className="reading-v2-runtime__exit-actions">
          {canSaveAndResume ? (
            <>
              <button
                type="button"
                className="reading-v2-runtime__modal-primary"
                data-testid="reading-v2-exit-save-btn"
                disabled={isExiting}
                onClick={onSaveAndResume}
              >
                Save &amp; Resume Later
              </button>
              <button
                type="button"
                className="reading-v2-runtime__modal-danger"
                data-testid="reading-v2-exit-discard-btn"
                disabled={isExiting}
                onClick={onDiscardAndExit}
              >
                Discard &amp; Exit
              </button>
            </>
          ) : (
            <button
              type="button"
              className="reading-v2-runtime__modal-danger"
              data-testid="reading-v2-exit-confirm-btn"
              disabled={isExiting}
              onClick={onConfirmLeave}
            >
              Leave Test
            </button>
          )}
          <button
            ref={cancelBtnRef}
            type="button"
            className="reading-v2-runtime__modal-secondary"
            data-testid="reading-v2-exit-cancel-btn"
            disabled={isExiting}
            onClick={onClose}
          >
            Continue Test
          </button>
        </div>
      </div>
    </div>
  );
}

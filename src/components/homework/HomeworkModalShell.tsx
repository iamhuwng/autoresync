import type { ReactNode } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
import './HomeworkModalShell.css';

export interface HomeworkModalStep {
  readonly id: string;
  readonly label: string;
  readonly status: 'upcoming' | 'active' | 'completed';
}

export interface HomeworkReadinessStep {
  readonly id: string;
  readonly label: string;
  readonly done: boolean;
  readonly clickable?: boolean;
  readonly onClick?: () => void;
}

export interface HomeworkModalShellProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly disabledClose?: boolean;
  readonly closeOnBackdropClick?: boolean;
  readonly title: string;
  readonly subtitle?: ReactNode;
  readonly headerBadges?: ReactNode;
  readonly size?: 'sm' | 'md' | 'lg' | 'xl';
  readonly flushBody?: boolean;
  readonly overlayClassName?: string;
  readonly modalClassName?: string;
  readonly zIndex?: number;
  readonly usePortal?: boolean;
  readonly ariaLabel?: string;
  readonly steps?: readonly HomeworkModalStep[];
  readonly onStepClick?: (stepId: string) => void;
  readonly readinessSteps?: readonly HomeworkReadinessStep[];
  readonly banner?: ReactNode;
  readonly footer?: ReactNode;
  readonly footerEndAligned?: boolean;
  readonly children: ReactNode;
}

export function HomeworkModalShell({
  isOpen,
  onClose,
  disabledClose = false,
  closeOnBackdropClick = true,
  title,
  subtitle,
  headerBadges,
  size = 'lg',
  flushBody = false,
  overlayClassName,
  modalClassName,
  ariaLabel,
  steps,
  onStepClick,
  readinessSteps,
  banner,
  footer,
  footerEndAligned = false,
  children,
}: HomeworkModalShellProps) {
  const completedReadinessCount = readinessSteps
    ? readinessSteps.filter((item) => item.done).length
    : 0;
  const readinessPercent =
    readinessSteps && readinessSteps.length > 0
      ? Math.round((completedReadinessCount / readinessSteps.length) * 100)
      : 0;

  const hasHeaderSlot = Boolean(
    (steps && steps.length > 0) ||
    (readinessSteps && readinessSteps.length > 0) ||
    banner,
  );

  const headerSlot = hasHeaderSlot ? (
    <>
      {steps && steps.length > 0 ? (
        <nav className="hw-stepper" aria-label="Assignment progress">
          <ol className="hw-stepper-list">
            {steps.map((step, index) => {
              const clickable = step.status === 'completed' && Boolean(onStepClick);
              return (
                <li
                  key={step.id}
                  className={`hw-stepper-item hw-stepper-item--${step.status}`}
                  aria-current={step.status === 'active' ? 'step' : undefined}
                >
                  {clickable ? (
                    <button
                      type="button"
                      className="hw-stepper-btn"
                      onClick={() => onStepClick?.(step.id)}
                    >
                      <span className="hw-stepper-badge" aria-hidden="true">
                        ✓
                      </span>
                      <span className="hw-stepper-label">{step.label}</span>
                    </button>
                  ) : (
                    <>
                      <span className="hw-stepper-badge" aria-hidden="true">
                        {step.status === 'completed' ? '✓' : index + 1}
                      </span>
                      <span className="hw-stepper-label">{step.label}</span>
                    </>
                  )}
                  {index < steps.length - 1 ? (
                    <span className="hw-stepper-connector" aria-hidden="true" />
                  ) : null}
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}

      {readinessSteps && readinessSteps.length > 0 ? (
        <div className="td-progress-strip" aria-label="Assignment readiness">
          <div className="td-progress-steps">
            {readinessSteps.map((step) =>
              step.clickable && step.onClick ? (
                <button
                  key={step.id}
                  type="button"
                  className={`td-progress-step td-progress-step--btn${step.done ? ' is-done' : ''}`}
                  onClick={step.onClick}
                >
                  <span className="td-progress-tick" aria-hidden="true">
                    {step.done ? '✓' : ''}
                  </span>
                  <span>{step.label}</span>
                </button>
              ) : (
                <span
                  key={step.id}
                  className={`td-progress-step${step.done ? ' is-done' : ''}`}
                >
                  <span className="td-progress-tick" aria-hidden="true">
                    {step.done ? '✓' : ''}
                  </span>
                  <span>{step.label}</span>
                </span>
              ),
            )}
          </div>
          <div className="td-progress-track" aria-hidden="true">
            <div
              className="td-progress-fill"
              style={{ width: `${readinessPercent}%` }}
            />
          </div>
        </div>
      ) : null}

      {banner}
    </>
  ) : undefined;

  const dialogClassName = [
    'hw-modal',
    'hw-shell-modal',
    `hw-modal--${size}`,
    'teacher-modal-dialog',
    modalClassName,
    overlayClassName,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <NativeDialog
      opened={isOpen}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      headerBadges={headerBadges}
      headerSlot={headerSlot}
      footer={footer}
      footerClassName="hw-modal-footer"
      footerEndAligned={footerEndAligned}
      flushBody={flushBody}
      size={size}
      busy={disabledClose}
      closeOnBackdropClick={closeOnBackdropClick}
      ariaLabel={ariaLabel}
      closeLabel="Close dialog"
      className={dialogClassName}
    >
      {children}
    </NativeDialog>
  );
}

export default HomeworkModalShell;

import React from 'react';
import type { NativeScorePresentation } from './academicRecordSelectors';

export interface AcademicRecordResultRowProps {
  readonly title: string;
  readonly subtitle: string;
  readonly sigil: string;
  readonly sigilTone: 'reading' | 'listening' | 'writing' | 'speaking' | 'thcs' | 'book';
  readonly score: NativeScorePresentation;
  readonly showUnit?: boolean;
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
  readonly testId?: string;
  readonly selected?: boolean;
  readonly desktopPreview?: boolean;
}

export const AcademicRecordResultRow: React.FC<AcademicRecordResultRowProps> = ({
  title,
  subtitle,
  sigil,
  sigilTone,
  score,
  showUnit = false,
  onClick,
  ariaLabel,
  testId,
  selected,
  desktopPreview,
}) => {
  return (
    <button
      type="button"
      className="student-rec__row"
      onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true });
        onClick?.();
      }}
      aria-current={selected || undefined}
      aria-label={ariaLabel ?? `Open ${title}, ${score.unit === 'Band' ? 'Band ' : ''}${score.label}`}
      data-testid={testId}
      data-desktop-preview={desktopPreview || undefined}
    >
      <span className="student-rec__sigil" data-tone={sigilTone} aria-hidden="true">
        {sigil}
      </span>
      <span className="student-rec__row-main">
        <span className="student-rec__row-title">{title}</span>
        <span className="student-rec__row-meta">{subtitle}</span>
      </span>
      <span className="student-rec__row-score">
        {score.isPending ? (
          <span className="student-rec__score-pill">{score.label}</span>
        ) : (
          <span className="student-rec__marked-score" data-graded={/^\d/.test(score.compactValue) || undefined}>
            {showUnit && score.unit === 'Band' && <span className="student-rec__score-unit">{score.unit} </span>}
            <span className="student-rec__score-val">
              {showUnit && score.unit ? score.compactValue : score.label}
            </span>
            {showUnit && score.unit && score.unit !== 'Band' && <span className="student-rec__score-unit">{score.unit}</span>}
            {/^\d/.test(score.compactValue) && (
              <svg className="student-rec__marked-circle" viewBox="0 0 120 40" preserveAspectRatio="none" aria-hidden="true">
                <path
                  d="M28 4C6 8 0 24 14 33c18 10 80 9 96-3 12-10 2-26-26-28C64 0 44 1 24 7"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            )}
          </span>
        )}
      </span>
      <span className="student-rec__row-arrow" aria-hidden="true">
        ›
      </span>
    </button>
  );
};

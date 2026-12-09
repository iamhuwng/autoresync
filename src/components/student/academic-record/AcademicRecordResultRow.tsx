import React from 'react';
import type { NativeScorePresentation } from './academicRecordSelectors';

export interface AcademicRecordResultRowProps {
  readonly title: string;
  readonly subtitle: string;
  readonly sigil: string;
  readonly sigilTone: 'reading' | 'listening' | 'writing' | 'speaking' | 'thcs' | 'book';
  readonly score: NativeScorePresentation;
  readonly showUnit?: boolean;
  readonly iconMode?: 'sigil' | 'icon';
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
  readonly testId?: string;
}

function renderRowIcon(tone: AcademicRecordResultRowProps['sigilTone']) {
  switch (tone) {
    case 'reading':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
          <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
        </svg>
      );
    case 'listening':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
          <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
        </svg>
      );
    case 'writing':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
        </svg>
      );
    case 'speaking':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
          <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
          <line x1="12" x2="12" y1="19" y2="22" />
        </svg>
      );
    case 'thcs':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M22 10v6M2 10l10-5 10 5-10 5z" />
          <path d="M6 12v5c3 3 9 3 12 0v-5" />
        </svg>
      );
    case 'book':
    default:
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
        </svg>
      );
  }
}

export const AcademicRecordResultRow: React.FC<AcademicRecordResultRowProps> = ({
  title,
  subtitle,
  sigil,
  sigilTone,
  score,
  showUnit = false,
  iconMode = 'sigil',
  onClick,
  ariaLabel,
  testId,
}) => {
  return (
    <button
      type="button"
      className="student-rec__row"
      onClick={onClick}
      aria-label={ariaLabel ?? `Open ${title}, ${score.label}`}
      data-testid={testId}
    >
      <span className="student-rec__sigil" data-tone={sigilTone} aria-hidden="true">
        {iconMode === 'icon' ? renderRowIcon(sigilTone) : sigil}
      </span>
      <span className="student-rec__row-main">
        <span className="student-rec__row-title">{title}</span>
        <span className="student-rec__row-meta">{subtitle}</span>
      </span>
      <span className="student-rec__row-score">
        {score.isPending ? (
          <span className="student-rec__score-pill">{score.label}</span>
        ) : showUnit && score.unit ? (
          <>
            <span className="student-rec__score-val">{score.compactValue}</span>
            <span className="student-rec__score-unit">{score.unit}</span>
          </>
        ) : (
          <span className="student-rec__score-val">{score.label}</span>
        )}
      </span>
      <span className="student-rec__row-arrow" aria-hidden="true">
        ›
      </span>
    </button>
  );
};

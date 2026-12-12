import React from 'react';

export type StudentMarkTone = 'sage' | 'lavender' | 'apricot' | 'honey';
export type StudentMarkVariant = 'ellipse' | 'underline';

export interface StudentMarkedHeadingProps {
  as?: 'h1' | 'h2' | 'h3' | 'h4';
  children: React.ReactNode;
  marked?: boolean;
  markTone?: StudentMarkTone;
  /** Decorative mark style: double-loop sketch ellipse (default) or quiet single hand-drawn underline. */
  variant?: StudentMarkVariant;
  className?: string;
  style?: React.CSSProperties;
}

const MARK_STROKE_PAIRS: Record<StudentMarkTone, { primary: string; secondary: string }> = {
  sage: { primary: '#7E9689', secondary: '#8E84A8' },
  lavender: { primary: '#8980A1', secondary: '#739596' },
  apricot: { primary: '#AC8270', secondary: '#C49E88' },
  honey: { primary: '#9C8A62', secondary: '#7E9689' },
};

/**
 * Editorial serif heading with optional delicate hand-drawn SVG mark (Q146).
 * Supports both the double-loop sketch ellipse (desktop/anchor headings) and
 * the quiet brush underline (phone section headings).
 * Decorative mark is strictly `aria-hidden="true"` and never substitutes for labels.
 */
export const StudentMarkedHeading: React.FC<StudentMarkedHeadingProps> = ({
  as: Tag = 'h2',
  children,
  marked = false,
  markTone = 'lavender',
  variant = 'ellipse',
  className = '',
  style,
}) => {
  const strokes = MARK_STROKE_PAIRS[markTone];

  return (
    <Tag className={`student-marked-heading ${className}`.trim()} style={style}>
      {marked && variant === 'ellipse' && (
        <svg
          className="student-marked-heading__mark student-marked-heading__mark--ellipse"
          viewBox="0 0 300 66"
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M61 8 C13 15 1 37 29 49 C74 70 208 62 266 42 C306 28 290 9 245 5 C192 -1 105 3 62 10"
            fill="none"
            stroke={strokes.primary}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            opacity="0.78"
          />
          <path
            d="M52 11 C12 20 9 38 35 49 C92 65 208 60 264 42 C299 27 279 9 244 6 C177 0 114 4 64 10"
            fill="none"
            stroke={strokes.secondary}
            strokeWidth="1.2"
            strokeDasharray="3 1.5 6 1"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            opacity="0.72"
          />
        </svg>
      )}
      {marked && variant === 'underline' && (
        <svg
          className="student-marked-heading__mark student-marked-heading__mark--underline"
          viewBox="0 0 100 8"
          preserveAspectRatio="none"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M1 5 C 22 1.5, 44 7, 66 3.5 S 92 3, 99 5"
            fill="none"
            stroke={strokes.primary}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
            opacity="0.82"
          />
        </svg>
      )}
      <span className="student-marked-heading__text">{children}</span>
    </Tag>
  );
};

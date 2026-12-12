import React from 'react';

export interface StudentSectionStateProps {
  kind: 'loading' | 'error' | 'empty';
  title?: string;
  message?: string;
  rows?: number;
  onRetry?: () => void;
  retryLabel?: string;
  action?: React.ReactNode;
  testId?: string;
}

/**
 * Section-owned loading skeleton, inline error + Retry, and empty states (CJ-5).
 */
export const StudentSectionState: React.FC<StudentSectionStateProps> = ({
  kind,
  title,
  message,
  rows = 3,
  onRetry,
  retryLabel = 'Try again',
  action,
  testId,
}) => {
  if (kind === 'loading') {
    const widths = ['48%', '86%', '72%', '64%', '80%'];
    return (
      <div
        className="student-section-state"
        role="status"
        aria-live="polite"
        aria-label={title || 'Loading section'}
        data-testid={testId}
      >
        {Array.from({ length: Math.max(1, rows) }).map((_, index) => (
          <div
            key={index}
            className="student-skeleton-line"
            style={{ width: widths[index % widths.length] }}
          />
        ))}
      </div>
    );
  }

  if (kind === 'error') {
    return (
      <div
        className="student-section-state student-section-state--error"
        role="alert"
        data-testid={testId}
      >
        {title && (
          <strong style={{ fontSize: '0.9375rem', fontWeight: 600 }}>{title}</strong>
        )}
        <p style={{ margin: 0, fontSize: '0.875rem', lineHeight: 1.5 }}>
          {message || 'Could not load this section right now.'}
        </p>
        {(onRetry || action) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 4 }}>
            {onRetry && (
              <button type="button" className="student-btn" onClick={onRetry}>
                {retryLabel}
              </button>
            )}
            {action}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="student-section-state" data-testid={testId}>
      {title && (
        <h3 className="student-heading-section" style={{ fontSize: '1.05rem' }}>
          {title}
        </h3>
      )}
      {message && (
        <p className="student-muted-on-surface" style={{ margin: 0, fontSize: '0.875rem', lineHeight: 1.5 }}>
          {message}
        </p>
      )}
      {action && <div style={{ marginTop: 4 }}>{action}</div>}
    </div>
  );
};

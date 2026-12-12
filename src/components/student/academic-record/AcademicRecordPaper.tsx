import { useId, type ReactNode, type Ref } from 'react';
import { StudentSectionState } from '../ui';
import { AcademicRecordResultRow } from './AcademicRecordResultRow';
import type { AcademicHistoryEntry, AcademicHistoryMonthGroup } from './academicRecordSelectors';

export function AcademicRecordSplit({ label, filters, children }: {
  label: string;
  filters: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="student-rec__split">
      <aside className="student-rec__anchor" aria-label={label}>{filters}</aside>
      <div className="student-rec__paper-column">{children}</div>
    </div>
  );
}

export function AcademicRecordPaper({
  title, count, action, sheetRef, children,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
  sheetRef: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section className="student-rec__paper-section" aria-labelledby={headingId}>
      <div className="student-rec__zone-head">
        <h2 className="student-rec__zone-title" id={headingId}>{title}</h2>
        {count !== undefined && <span className="student-rec__paper-count" role="status">
          {count} {count === 1 ? 'result' : 'results'}
        </span>}
        {action}
      </div>
      <div className="student-rec__paper-stack">
        <div className="student-rec__paper" role="region" aria-labelledby={headingId} tabIndex={0} ref={sheetRef}>
          {children}
        </div>
      </div>
    </section>
  );
}

export function AcademicRecordMonthRows({ groups, prefix, onOpen, selectedId, emptyTitle, emptyMessage, flowPreviewLimit }: {
  groups: readonly AcademicHistoryMonthGroup[];
  prefix: string;
  onOpen: (entry: AcademicHistoryEntry) => void;
  selectedId?: string | null;
  emptyTitle: string;
  emptyMessage?: string;
  flowPreviewLimit?: number;
}) {
  if (groups.length === 0) {
    return <StudentSectionState kind="empty" title={emptyTitle} message={emptyMessage} />;
  }
  let offset = 0;
  return groups.map((group) => {
    const startIndex = offset;
    offset += group.entries.length;
    return (
    <section key={group.monthKey} aria-labelledby={`${prefix}-month-${group.monthKey}`} data-testid={`${prefix}-month-${group.monthKey}`}
      data-desktop-preview={flowPreviewLimit !== undefined && startIndex >= flowPreviewLimit || undefined}>
      <h3 className="student-rec__month-label" id={`${prefix}-month-${group.monthKey}`}>{group.monthLabel}</h3>
      {group.entries.map((entry, index) => (
        <AcademicRecordResultRow
          key={entry.id}
          title={entry.title}
          subtitle={entry.subtitle}
          sigil={entry.sigil}
          sigilTone={entry.sigilTone}
          score={entry.score}
          showUnit
          desktopPreview={flowPreviewLimit !== undefined && startIndex + index >= flowPreviewLimit}
          selected={entry.kind === 'assessment' && entry.resultId === selectedId}
          onClick={() => onOpen(entry)}
          testId={`${prefix}-row-${prefix === 'history' || entry.kind === 'book' ? entry.id : entry.resultId}`}
        />
      ))}
    </section>
    );
  });
}

export function AcademicRecordTrend({
  label, trend, onClick, pressed, testId,
}: {
  label: string;
  trend: { readonly points: readonly number[]; readonly average: number | null; readonly attempts: number; readonly pendingCount: number; readonly scaleLabel: string };
  onClick?: () => void;
  pressed?: boolean;
  testId?: string;
}) {
  const { points, average, attempts, pendingCount, scaleLabel } = trend;
  const latest = points.at(-1);
  const first = points[0];
  const trendDirection = points.length >= 2 && latest !== undefined && first !== undefined
    ? (latest < first ? 'down' : 'up')
    : 'flat';
  const minVal = points.length > 0 ? Math.min(...points) : 0;
  const maxVal = points.length > 0 ? Math.max(...points) : 1;
  const spread = maxVal - minVal;
  const pad = Math.max(0.35, spread * 0.28);
  const lo = minVal - pad;
  const hi = maxVal + pad;
  const span = hi - lo || 1;
  const coords = points.map((score, index) => [
    4 + 88 * (points.length === 1 ? 0.5 : index / (points.length - 1)),
    24 - 20 * Math.max(0, Math.min(1, (score - lo) / span)),
  ] as const);
  const end = coords.at(-1);
  const contents = (
    <>
      <span>
        <strong>{label}</strong>
        <small>{scaleLabel === 'Band' ? 'Band' : 'Score /10'} · {attempts} {attempts === 1 ? 'attempt' : 'attempts'}{pendingCount ? ` · ${pendingCount} pending` : ''}</small>
      </span>
      {latest !== undefined && end && (
        <svg viewBox="0 0 96 28" className="student-rec__sparkline" data-direction={trendDirection} aria-hidden="true">
          <polyline points={coords.map((point) => point.join(',')).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={end[0]} cy={end[1]} r="2.6" fill="currentColor" />
        </svg>
      )}
      <span className="student-rec__trend-value">
        {average === null ? '—' : <><span className="sr-only">Average </span>{average.toFixed(1)}</>}
      </span>
    </>
  );
  return onClick
    ? <button type="button" className="student-rec__trend" aria-pressed={pressed} onClick={onClick} data-testid={testId}>{contents}</button>
    : <div className="student-rec__trend">{contents}</div>;
}

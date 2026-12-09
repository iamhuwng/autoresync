import React, { useMemo } from 'react';
import type { ThcsProgressData, ThcsScoreHistoryEntry } from '@/services/academicRecordService';
import type { EnhancedTestResultRecord } from '@/types/results.types';
import { StudentSectionState } from '../ui';
import { AcademicRecordResultRow } from './AcademicRecordResultRow';
import {
  formatShortRecordDate,
  getThcsScaledScore,
  isThcsResult,
  resolveThcsHistoryResultId,
} from './academicRecordSelectors';

export interface AcademicRecordThcsLensProps {
  readonly thcsProgress: ThcsProgressData | null;
  readonly thcsLoading: boolean;
  readonly thcsError?: string | null;
  readonly onRetryThcs?: () => void;
  readonly allRawResults: readonly EnhancedTestResultRecord[];
  readonly allAuthorizedResults: readonly EnhancedTestResultRecord[];
  readonly lockedResultIds: ReadonlySet<string>;
  readonly hasAnyLockedThcsHomework?: boolean;
  readonly onOpenResult: (resultId: string) => void;
}

function formatExamType(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function getEntryDate(entry: ThcsScoreHistoryEntry): number {
  return entry.completedAt ?? entry.date ?? 0;
}

export const AcademicRecordThcsLens: React.FC<AcademicRecordThcsLensProps> = ({
  thcsProgress,
  thcsLoading,
  thcsError = null,
  onRetryThcs,
  allRawResults,
  allAuthorizedResults,
  lockedResultIds,
  hasAnyLockedThcsHomework = false,
  onOpenResult,
}) => {
  const thcsRawResults = useMemo(
    () => allRawResults.filter(isThcsResult),
    [allRawResults],
  );
  const thcsAuthorizedResults = useMemo(
    () => allAuthorizedResults.filter(isThcsResult),
    [allAuthorizedResults],
  );
  const authorizedThcsIds = useMemo(
    () => new Set(thcsAuthorizedResults.map((r) => r.resultId)),
    [thcsAuthorizedResults],
  );
  const hasLockedThcsResults = useMemo(
    () => hasAnyLockedThcsHomework
      || Boolean(thcsProgress?.scoreHistory?.some((e) => Boolean(e.resultId && lockedResultIds.has(e.resultId))))
      || thcsRawResults.some((r) => lockedResultIds.has(r.resultId) || !authorizedThcsIds.has(r.resultId)),
    [authorizedThcsIds, hasAnyLockedThcsHomework, lockedResultIds, thcsProgress?.scoreHistory, thcsRawResults],
  );

  // Build visible history rows: resolve legacy scoreHistory entries against UNFILTERED raw THCS results
  // so a locked row can NEVER fall back to a different visible attempt (HW-8, OQ 7).
  const visibleHistoryRows = useMemo(() => {
    const rawHistory = thcsProgress?.scoreHistory ?? [];
    if (rawHistory.length > 0) {
      return rawHistory
        .map((entry, idx) => ({
          entry,
          idx,
          resolvedResultId: resolveThcsHistoryResultId(
            entry,
            thcsRawResults.length > 0 ? thcsRawResults : thcsAuthorizedResults,
          ),
        }))
        .filter((item) => {
          if (item.entry.resultId && lockedResultIds.has(item.entry.resultId)) {
            return false;
          }
          if (item.resolvedResultId && lockedResultIds.has(item.resolvedResultId)) {
            return false;
          }
          if (!item.resolvedResultId || !authorizedThcsIds.has(item.resolvedResultId)) {
            return false;
          }
          return true;
        })
        .sort((a, b) => {
          const diff = getEntryDate(b.entry) - getEntryDate(a.entry);
          return diff !== 0 ? diff : b.idx - a.idx;
        });
    }

    // Fallback to authorized THCS results directly if thcsProgress node has no scoreHistory.
    // Never fabricate `0/10` or `Grade 9` when missing (Q85–Q86, AR-3).
    return thcsAuthorizedResults
      .slice()
      .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0))
      .map((result, idx) => {
        const thcsData = (result as { thcsData?: { gradeLevel?: number; examType?: string } }).thcsData;
        return {
          entry: {
            resultId: result.resultId,
            testId: result.testId || result.resultId,
            testTitle: result.testTitle || 'THCS Assessment',
            scaledScore: getThcsScaledScore(result),
            gradeLevel: typeof thcsData?.gradeLevel === 'number' && thcsData.gradeLevel > 0
              ? thcsData.gradeLevel
              : null,
            examType: thcsData?.examType ?? 'practice',
            completedAt: result.submittedAt,
          },
          idx,
          resolvedResultId: result.resultId,
        };
      });
  }, [lockedResultIds, thcsAuthorizedResults, thcsProgress?.scoreHistory, thcsRawResults]);

  const numericScores = useMemo(
    () => visibleHistoryRows
      .map((row) => row.entry.scaledScore)
      .filter((score): score is number => typeof score === 'number' && Number.isFinite(score)),
    [visibleHistoryRows],
  );

  const avgScore = numericScores.length > 0
    ? numericScores.reduce((sum, val) => sum + val, 0) / numericScores.length
    : null;
  const bestScore = numericScores.length > 0 ? Math.max(...numericScores) : null;
  const skillEntries = Object.entries(thcsProgress?.skillBreakdown ?? {});

  if (thcsLoading && visibleHistoryRows.length === 0) {
    return <StudentSectionState kind="loading" title="Loading THCS progress…" />;
  }

  if (thcsError && visibleHistoryRows.length === 0) {
    return (
      <StudentSectionState
        kind="error"
        title="Could not load THCS progress"
        message={thcsError}
        onRetry={onRetryThcs}
      />
    );
  }

  if (visibleHistoryRows.length === 0) {
    return (
      <StudentSectionState
        kind="empty"
        title="No THCS results yet"
        message="Your THCS and THPT assessments scored on the /10 scale will appear here."
      />
    );
  }

  return (
    <>
      {thcsError && (
        <StudentSectionState
          kind="error"
          title="Could not refresh THCS progress"
          message={thcsError}
          onRetry={onRetryThcs}
        />
      )}
      <div className="student-rec__metric-strip" aria-label="THCS summary">
        <div className="student-rec__metric">
          <span className="student-rec__metric-label">Recorded attempts</span>
          <strong className="student-rec__metric-value">{visibleHistoryRows.length}</strong>
          <span className="student-rec__metric-hint">THCS / THPT attempts</span>
        </div>
        <div className="student-rec__metric">
          <span className="student-rec__metric-label">Average score</span>
          <strong className="student-rec__metric-value">
            {avgScore !== null ? `${avgScore.toFixed(1)}/10` : '—'}
          </strong>
          <span className="student-rec__metric-hint">Native /10 scale</span>
        </div>
        <div className="student-rec__metric">
          <span className="student-rec__metric-label">Best score</span>
          <strong className="student-rec__metric-value">
            {bestScore !== null ? `${bestScore.toFixed(1)}/10` : '—'}
          </strong>
          <span className="student-rec__metric-hint">Highest completed score</span>
        </div>
      </div>

      <div className="student-rec__body">
        <section className="student-rec__col" aria-labelledby="rec-thcs-history-heading">
          <div className="student-rec__zone-head">
            <h2 id="rec-thcs-history-heading" className="student-rec__zone-title">
              Assessment history
            </h2>
          </div>
          <div className="student-rec__list">
            {visibleHistoryRows.map(({ entry, idx, resolvedResultId }) => {
              const targetId = resolvedResultId;
              const hasNumericScore = typeof entry.scaledScore === 'number' && Number.isFinite(entry.scaledScore);
              const formattedScore = hasNumericScore ? entry.scaledScore.toFixed(1) : '—';
              const hasGrade = typeof entry.gradeLevel === 'number' && entry.gradeLevel > 0;
              const subtitleParts = [
                hasGrade ? `Grade ${entry.gradeLevel}` : null,
                entry.examType ? formatExamType(entry.examType) : null,
                formatShortRecordDate(getEntryDate(entry)),
              ].filter(Boolean);
              return (
                <AcademicRecordResultRow
                  key={`${entry.resultId || entry.testId}-${getEntryDate(entry)}-${idx}`}
                  title={entry.testTitle}
                  subtitle={subtitleParts.join(' · ')}
                  sigil={hasGrade ? `G${entry.gradeLevel}` : 'TH'}
                  sigilTone="thcs"
                  score={{
                    label: hasNumericScore ? `${formattedScore}/10` : '—',
                    compactValue: formattedScore,
                    unit: hasNumericScore ? '/10' : null,
                    isPending: false,
                  }}
                  onClick={targetId ? () => onOpenResult(targetId) : undefined}
                  ariaLabel={
                    hasNumericScore
                      ? `Open THCS result for ${entry.testTitle}, ${formattedScore}/10`
                      : `Open THCS result for ${entry.testTitle}, unscored`
                  }
                  testId={`thcs-history-row-${targetId || entry.testId}-${idx}`}
                />
              );
            })}
          </div>
        </section>

        <section className="student-rec__col" aria-labelledby="rec-thcs-skills-heading">
          <div className="student-rec__zone-head">
            <h2 id="rec-thcs-skills-heading" className="student-rec__zone-title">
              Skill summary
            </h2>
          </div>
          <p className="student-rec__scope-note">
            All-time THCS skill accuracy across recorded attempts; not period filtered.
          </p>
          {hasLockedThcsResults ? (
            <p className="student-rec__scope-note">
              Skill accuracy breakdown is hidden while homework results are awaiting release.
            </p>
          ) : skillEntries.length > 0 ? (
            <div className="student-rec__thcs-skills">
              {skillEntries.map(([skill, summary]) => {
                const pct = summary.total > 0 ? Math.round((summary.correct / summary.total) * 100) : 0;
                return (
                  <div key={skill} className="student-rec__thcs-skill-line">
                    <span style={{ textTransform: 'capitalize', fontWeight: 500 }}>{skill}</span>
                    <span>
                      {pct}% ({summary.correct}/{summary.total})
                    </span>
                    <div className="student-rec__thcs-meter" aria-hidden="true">
                      <span style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="student-rec__scope-note">
              Skill breakdown will appear after graded THCS attempts are recorded.
            </p>
          )}
        </section>
      </div>
    </>
  );
};

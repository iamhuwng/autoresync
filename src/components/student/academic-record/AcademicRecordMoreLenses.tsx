import React, { useMemo, useState } from 'react';
import type { AcademicRecordBookResultRow } from '@/services/academicRecordBookResults.service';
import type { EnhancedTestResultRecord } from '@/types/results.types';
import { StudentSectionState } from '../ui';
import { AcademicRecordResultRow } from './AcademicRecordResultRow';
import {
  buildResultSubtitle,
  formatNativeResultScore,
  formatShortRecordDate,
  getResultSigil,
} from './academicRecordSelectors';

export const AcademicRecordCourseLens: React.FC<{
  readonly results: readonly EnhancedTestResultRecord[];
  readonly onOpenResult: (resultId: string) => void;
}> = ({ results, onOpenResult }) => {
  const courseGroups = useMemo(() => {
    const map = new Map<string, { label: string; rows: EnhancedTestResultRecord[] }>();
    for (const result of results) {
      const key = result.courseId || result.courseName || '__uncategorized__';
      const label = result.courseName || 'Independent & Uncategorized';
      const existing = map.get(key);
      if (existing) {
        existing.rows.push(result);
      } else {
        map.set(key, { label, rows: [result] });
      }
    }
    return Array.from(map.entries()).map(([key, group]) => ({
      key,
      label: group.label,
      rows: group.rows.sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0)),
    }));
  }, [results]);

  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(
    () => new Set(courseGroups.slice(0, 2).map((g) => g.key)),
  );

  if (courseGroups.length === 0) {
    return (
      <StudentSectionState
        kind="empty"
        title="No course results yet"
        message="Assessments linked to your courses will appear grouped here."
      />
    );
  }

  const toggleGroup = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <section aria-labelledby="rec-course-heading">
      <div className="student-rec__zone-head">
        <h2 id="rec-course-heading" className="student-rec__zone-title">
          By course
        </h2>
      </div>
      <div>
        {courseGroups.map((group) => {
          const isOpen = expandedKeys.has(group.key);
          return (
            <div key={group.key} className="student-rec__course-group">
              <button
                type="button"
                className="student-rec__course-summary"
                aria-expanded={isOpen}
                onClick={() => toggleGroup(group.key)}
              >
                <span className="student-rec__course-name">{group.label}</span>
                <span className="student-rec__course-meta">
                  {group.rows.length} {group.rows.length === 1 ? 'result' : 'results'} {isOpen ? '⌄' : '›'}
                </span>
              </button>
              {isOpen && (
                <div className="student-rec__list" style={{ padding: '6px 0 10px' }}>
                  {group.rows.map((result) => {
                    const { sigil, tone } = getResultSigil(result);
                    return (
                      <AcademicRecordResultRow
                        key={result.resultId}
                        title={result.testTitle || 'Assessment'}
                        subtitle={buildResultSubtitle(result)}
                        sigil={sigil}
                        sigilTone={tone}
                        score={formatNativeResultScore(result)}
                        onClick={() => onOpenResult(result.resultId)}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};

export const AcademicRecordBooksLens: React.FC<{
  readonly bookActivityResults: readonly AcademicRecordBookResultRow[];
  readonly onOpenBookActivity: (row: AcademicRecordBookResultRow) => void;
}> = ({ bookActivityResults, onOpenBookActivity }) => {
  return (
    <section aria-labelledby="rec-books-lens-heading">
      <div className="student-rec__zone-head">
        <h2 id="rec-books-lens-heading" className="student-rec__zone-title">
          Book activity results
        </h2>
      </div>
      {bookActivityResults.length === 0 ? (
        <StudentSectionState
          kind="empty"
          title="No book activity results yet"
          message="Submitted Book homework activities in this period will appear here."
        />
      ) : (
        <div className="student-rec__list">
          {bookActivityResults.map((row) => {
            const isPending = row.gradingState === 'review_required' || (!row.scoreLabel && row.gradingState !== 'scored');
            return (
              <AcademicRecordResultRow
                key={`${row.homeworkId}:${row.activityId}`}
                title={`${row.homeworkTitle} · ${row.activityLabel}`}
                subtitle={`Book homework · ${row.statusLabel} · ${formatShortRecordDate(row.submittedAt)}`}
                sigil="B"
                sigilTone="book"
                score={{
                  label: row.scoreLabel ?? (isPending ? 'Pending' : row.statusLabel),
                  compactValue: row.scoreLabel ?? row.statusLabel,
                  unit: null,
                  isPending,
                }}
                onClick={() => onOpenBookActivity(row)}
              />
            );
          })}
        </div>
      )}
    </section>
  );
};

import { useEffect, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { useNavigation } from '../../hooks/useNavigation';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { getSubmission } from '../../services/writingSubmissionService';
import { getSessionResults, type TestResultRecord } from '../../services/testResults.service';
import { classifyTeacherResultVisibility } from '../../services/resultVisibility.service';
import type { WritingSubmission } from '../../types/ielts-writing.types';
import { createTeacherOriginState } from '../../utils/teacherOriginState';
import WritingResultDetailModal from './WritingResultDetailModal';
import { buildWritingResultSurfaceData } from './writingResultSurface';

interface WritingTestResultsSectionProps {
  sessionCode: string;
  testTitle: string;
}

type ViewerRole = 'teacher' | 'super_admin';
type CanonicalWritingResult = TestResultRecord & {
  teacherId?: string;
  visibility?: {
    visibilityOwnerTeacherId?: string | null;
  } | null;
  writingData?: {
    submissionId?: string | null;
    overallBand?: number | null;
    markingStatus?: 'pending-review' | 'graded' | 'reviewed' | null;
    tasks?: Array<{ taskNumber: number; wordCount: number; activeTimeSeconds: number }>;
  };
  markingStatus?: 'pending-review' | 'graded' | 'reviewed';
};

interface WritingResultRow {
  resultId: string;
  submissionId: string;
  studentId: string;
  studentName: string;
  overallBand: number | null;
  phase: 'pending-review' | 'published';
  draftState: 'owned' | 'locked' | null;
  viewerMode: 'teacher-actionable' | 'teacher-read-only';
  taskBands: Array<{ label: string; value: string }>;
  submittedAt: number;
  submission: WritingSubmission | null;
}

function buildViewerTeacherId(result: CanonicalWritingResult, viewerRole: ViewerRole, viewerTeacherId: string): string {
  if (viewerRole === 'super_admin') {
    return result.visibility?.visibilityOwnerTeacherId || viewerTeacherId;
  }
  return viewerTeacherId;
}

function buildRow(
  result: CanonicalWritingResult,
  submission: WritingSubmission | null,
  verdict: ReturnType<typeof classifyTeacherResultVisibility>,
  viewerTeacherId: string,
): WritingResultRow {
  const canAct = verdict.shouldAllowTeacherActions ?? !verdict.excludeFromAnalytics;
  const surfaceData = submission
    ? buildWritingResultSurfaceData(submission, {
        viewerMode: canAct ? 'teacher-actionable' : 'teacher-read-only',
        canRevealPublishedData: true,
      })
    : null;
  const phase: WritingResultRow['phase'] = surfaceData?.phase
    ?? ((submission?.markingStatus === 'graded' || result.writingData?.markingStatus === 'graded' || result.markingStatus === 'graded' || result.markingStatus === 'reviewed') ? 'published' : 'pending-review');
  const draftState: WritingResultRow['draftState'] = submission?.gradingDraftMeta?.ownerTeacherId
    ? (submission.gradingDraftMeta.ownerTeacherId === viewerTeacherId ? 'owned' : 'locked')
    : null;
  const taskBands = surfaceData
    ? surfaceData.tasks.map((task) => ({
        label: `Task ${task.taskNumber}`,
        value: task.isVoided ? 'Voided' : task.taskBand !== null ? task.taskBand.toFixed(1) : '\u2014',
      }))
    : [];

  return {
    resultId: result.resultId,
    submissionId: result.writingData?.submissionId || result.resultId,
    studentId: result.studentId,
    studentName: result.studentName,
    overallBand: phase === 'published' ? (surfaceData?.overallBand ?? result.writingData?.overallBand ?? result.bandScore ?? null) : null,
    phase,
    draftState,
    viewerMode: canAct ? 'teacher-actionable' : 'teacher-read-only',
    taskBands,
    submittedAt: submission?.submittedAt || result.submittedAt,
    submission,
  };
}

export default function WritingTestResultsSection({
  sessionCode,
  testTitle,
}: WritingTestResultsSectionProps) {
  const { user, profile } = useAuth();
  const viewerRole: ViewerRole = profile?.role === 'super_admin' ? 'super_admin' : 'teacher';
  const viewerTeacherId = user?.uid || '';
  const { navigateTo } = useNavigation('teacher');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.results);

  const [rows, setRows] = useState<WritingResultRow[]>([]);
  const [analyticsRows, setAnalyticsRows] = useState<WritingResultRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSubmission, setSelectedSubmission] = useState<WritingSubmission | null>(null);
  const [sortField, setSortField] = useState<'name' | 'band' | 'status' | 'date'>('date');
  const [sortAsc, setSortAsc] = useState(false);

  useEffect(() => {
    void loadRows();
  }, [sessionCode, viewerRole, viewerTeacherId]);

  const loadRows = async () => {
    if (!viewerTeacherId) {
      setRows([]);
      setAnalyticsRows([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    const canonicalResults = await getSessionResults(sessionCode) as CanonicalWritingResult[];
    const classified = canonicalResults.map((result) => ({
      result,
      verdict: classifyTeacherResultVisibility({
        result: result as any,
        teacherId: buildViewerTeacherId(result, viewerRole, viewerTeacherId),
        hasAssignmentAccess: true,
      }),
    }));

    const visibleResults = classified.filter(({ verdict }) => verdict.shouldDisplayInTeacherHistory);
    const analyticsIds = new Set(
      classified
        .filter(({ verdict }) => verdict.shouldDisplayInTeacherHistory && !verdict.excludeFromAnalytics)
        .map(({ result }) => result.resultId),
    );

    const nextRows = await Promise.all(
      visibleResults.map(async ({ result }) => {
        const submissionId = result.writingData?.submissionId || result.resultId;
        try {
          const response = await getSubmission(submissionId);
          const verdict = classifyTeacherResultVisibility({
            result: result as any,
            teacherId: buildViewerTeacherId(result, viewerRole, viewerTeacherId),
            hasAssignmentAccess: true,
          });
          return buildRow(result, response.success ? response.data || null : null, verdict, viewerTeacherId);
        } catch (error) {
          console.warn('[WritingTestResultsSection] Failed to load submission detail', submissionId, error);
          const verdict = classifyTeacherResultVisibility({
            result: result as any,
            teacherId: buildViewerTeacherId(result, viewerRole, viewerTeacherId),
            hasAssignmentAccess: true,
          });
          return buildRow(result, null, verdict, viewerTeacherId);
        }
      }),
    );

    setRows(nextRows);
    setAnalyticsRows(nextRows.filter((row) => analyticsIds.has(row.resultId)));
    setLoading(false);
  };

  const handleSort = (field: typeof sortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
      return;
    }
    setSortField(field);
    setSortAsc(false);
  };

  const sortedRows = [...rows].sort((left, right) => {
    let leftValue: number | string;
    let rightValue: number | string;

    switch (sortField) {
      case 'name':
        leftValue = left.studentName.toLowerCase();
        rightValue = right.studentName.toLowerCase();
        break;
      case 'band':
        leftValue = left.overallBand ?? -1;
        rightValue = right.overallBand ?? -1;
        break;
      case 'status':
        leftValue = `${left.phase}:${left.draftState || 'none'}:${left.viewerMode}`;
        rightValue = `${right.phase}:${right.draftState || 'none'}:${right.viewerMode}`;
        break;
      case 'date':
        leftValue = left.submittedAt;
        rightValue = right.submittedAt;
        break;
      default:
        return 0;
    }

    if (leftValue < rightValue) return sortAsc ? -1 : 1;
    if (leftValue > rightValue) return sortAsc ? 1 : -1;
    return 0;
  });

  const gradedCount = analyticsRows.filter((row) => row.phase === 'published').length;
  const gradedWithBand = analyticsRows.filter((row) => row.phase === 'published' && row.overallBand !== null);
  const avgBand = gradedWithBand.length > 0
    ? gradedWithBand.reduce((sum, row) => sum + (row.overallBand || 0), 0) / gradedWithBand.length
    : null;

  const openSubmission = (row: WritingResultRow) => {
    if (!row.submission) return;
    trackAction('viewResults', {
      source: 'teacher_test_results_writing',
      resultId: row.resultId,
      submissionId: row.submissionId,
    });
    setSelectedSubmission(row.submission);
  };

  const openGrading = (row: WritingResultRow) => {
    trackAction('openWritingGrading', {
      source: 'teacher_test_results_writing',
      resultId: row.resultId,
      submissionId: row.submissionId,
      status: row.phase,
    });
    const gradingIntent = row.draftState === 'owned'
      ? 'resume'
      : row.draftState === 'locked'
        ? 'inspect'
        : 'grade';
    const queueSubmissionIds = sortedRows
      .filter((entry) => entry.phase === 'pending-review' && entry.viewerMode === 'teacher-actionable' && entry.draftState !== 'locked')
      .map((entry) => entry.submissionId);

    navigateTo(
      'TEACHER_GRADING_DETAIL',
      { submissionId: row.submissionId },
      {
        reason: 'teacher_writing_results_grade',
        state: {
          ...createTeacherOriginState({
            originRoute: 'TEACHER_TEST_RESULTS',
            originLabel: testTitle || 'Session Results',
            originParams: { sessionCode },
          }),
          gradingIntent,
          queueSubmissionIds,
        },
      },
    );
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
        Loading writing submissions...
      </div>
    );
  }

  return (
    <div className="sr-writing-section">
      <div style={{ maxWidth: '1400px', margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.8rem', fontWeight: 800, color: 'var(--teacher-ink, #2f3831)' }}>Writing Results</h1>
            <div style={{ fontSize: '1rem', color: 'var(--teacher-muted, #63685e)', marginTop: '0.25rem' }}>
              {testTitle} | Session: {sessionCode}
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
          {[
            ['Total Submissions', analyticsRows.length.toString()],
            ['Graded', `${gradedCount}/${analyticsRows.length}`],
            ['Avg Band', avgBand !== null ? avgBand.toFixed(1) : '-'],
            ['Pending', `${analyticsRows.length - gradedCount}`],
          ].map(([label, value]) => (
            <div key={label} style={{ padding: '1rem', borderRadius: '12px', background: 'var(--teacher-surface, #fffefa)', border: '1px solid var(--teacher-border, #e7e3d8)', textAlign: 'center' }}>
              <div style={{ fontSize: '0.75rem', color: 'var(--teacher-muted, #63685e)', textTransform: 'uppercase' }}>{label}</div>
              <div style={{ fontSize: '2rem', fontWeight: 800, color: 'var(--teacher-ink, #2f3831)' }}>{value}</div>
            </div>
          ))}
        </div>

        <div style={{ background: 'var(--teacher-surface, #fffefa)', borderRadius: '12px', border: '1px solid var(--teacher-border, #e7e3d8)', overflow: 'hidden' }}>
          <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid var(--teacher-border, #e7e3d8)', fontWeight: 700 }}>Individual Results</div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--teacher-border, #e7e3d8)' }}>
                  <th style={{ padding: '12px 16px', textAlign: 'left', cursor: 'pointer' }} onClick={() => handleSort('name')}>Student</th>
                  <th style={{ padding: '12px 16px', textAlign: 'center', cursor: 'pointer' }} onClick={() => handleSort('band')}>Band Summary</th>
                  <th style={{ padding: '12px 16px', textAlign: 'center', cursor: 'pointer' }} onClick={() => handleSort('status')}>Status</th>
                  <th style={{ padding: '12px 16px', textAlign: 'center', cursor: 'pointer' }} onClick={() => handleSort('date')}>Submitted</th>
                  <th style={{ padding: '12px 16px', textAlign: 'center' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((row) => (
                  <tr
                    key={row.resultId}
                    onClick={() => openSubmission(row)}
                    style={{ borderBottom: '1px solid var(--teacher-border, #e7e3d8)', cursor: row.submission ? 'pointer' : 'default' }}
                  >
                    <td style={{ padding: '12px 16px', fontWeight: 600 }}>{row.studentName}</td>
                    <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                      <div style={{ display: 'grid', gap: '4px', justifyItems: 'center' }}>
                        <strong style={{ color: 'var(--teacher-ink, #2f3831)' }}>
                          {row.overallBand !== null ? row.overallBand.toFixed(1) : '\u2014'}
                        </strong>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'center' }}>
                          {row.taskBands.map((taskBand) => (
                            <span
                              key={`${row.resultId}-${taskBand.label}`}
                              style={{
                                borderRadius: '999px',
                                background: 'var(--teacher-canvas, #faf8f3)',
                                border: '1px solid var(--teacher-border, #e7e3d8)',
                                color: 'var(--teacher-muted, #63685e)',
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                padding: '2px 8px',
                              }}
                            >
                              {taskBand.label}: {taskBand.value}
                            </span>
                          ))}
                        </div>
                      </div>
                    </td>
                    <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                      <div style={{ display: 'grid', gap: '4px' }}>
                        <span>{row.phase === 'published' ? 'Published' : 'Pending Review'}</span>
                        {row.draftState === 'owned' && (
                          <span style={{ fontSize: '0.72rem', color: 'var(--teacher-accent, #3f6a58)', fontWeight: 700 }}>Draft in progress</span>
                        )}
                        {row.draftState === 'locked' && (
                          <span style={{ fontSize: '0.72rem', color: 'var(--teacher-warm-ink)', fontWeight: 700 }}>Locked for editing</span>
                        )}
                        {row.viewerMode === 'teacher-read-only' && (
                          <span style={{ fontSize: '0.72rem', color: 'var(--teacher-muted, #63685e)', fontWeight: 700 }}>Read only</span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: '12px 16px', textAlign: 'center' }}>{new Date(row.submittedAt).toLocaleDateString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh' })}</td>
                    <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                      {row.phase === 'pending-review' && row.viewerMode === 'teacher-actionable' && (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            openGrading(row);
                          }}
                          style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid var(--teacher-accent)', background: 'var(--teacher-accent-soft)', color: 'var(--teacher-accent)', cursor: 'pointer' }}
                        >
                          {row.draftState === 'owned'
                            ? 'Resume Draft'
                            : row.draftState === 'locked'
                              ? 'View Conflict'
                              : 'Grade'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {rows.length === 0 && (
            <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--teacher-dim, #77786d)' }}>
              No writing submissions found for this session.
            </div>
          )}
        </div>
      </div>

      {selectedSubmission && (() => {
        const selectedRow = rows.find((row) => row.submissionId === selectedSubmission.id);

        return (
          <WritingResultDetailModal
            submission={selectedSubmission}
            onClose={() => setSelectedSubmission(null)}
            viewerMode={selectedRow?.viewerMode ?? 'teacher-read-only'}
            onEditGrades={selectedRow && selectedRow.viewerMode === 'teacher-actionable'
              ? () => openGrading(selectedRow)
              : undefined}
          />
        );
      })()}
    </div>
  );
}

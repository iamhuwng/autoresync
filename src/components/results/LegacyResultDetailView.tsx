/**
 * LegacyResultDetailView
 * PRD-0039 Task 4.8: Extracted self-contained view from ResultDetailPage.
 *
 * This component:
 *   1. Fetches the result by resultId
 *   2. Validates ownership
 *   3. Renders the full result detail (score summary, question review, feedback)
 *
 * Used by:
 *   - ResultDetailPage (teacher/admin full-page view)
 *   - Future: ResultSlidePanel (student slide-panel view, Task 5.0)
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { ref, onValue } from 'firebase/database';
import {
    IconAlertCircle,
    IconBook2,
    IconChevronRight,
    IconFileCertificate,
    IconFolder,
    IconPrinter,
    IconSchool,
} from '@tabler/icons-react';
import { database } from '../../services/firebase';
import { buildRoute, ROUTES } from '../../constants/routes';
import { TestResultRecord } from '../../services/testResults.service';
import { useAuth } from '../../hooks/useAuth';
import { generateCertificatePDF, isPDFGenerationAvailable } from '../../utils/pdfCertificate';
import { useResultOwnershipCheck } from '../../hooks/useOwnershipCheck';
import { isPermissionDeniedError } from '../../utils/rtdbAccessLost';
import { classifyTeacherResultVisibility } from '../../services/resultVisibility.service';
import { isEligibleForSavedResultFeedback, useFeedbackAutoTrigger } from '../../hooks/useFeedbackAutoTrigger';
import type { FormativeFeedback } from '../../types/thcs-test.types';
import type {
    ResolvedResultVisibilityVerdict,
    ResultVisibilitySourceType,
} from '../../types/results.types';
import { TeacherStateBlock } from '../teacher-ui/TeacherStateBlock';
import { ResultContextBadge } from './ResultContextBadge';
import { SharedSavedResultCore } from './SharedSavedResultCore';
import { useAppNavigate } from '../../hooks/useAppNavigate';
import { createTeacherOriginState } from '../../utils/teacherOriginState';
import type { WritingSubmission } from '../../types/ielts-writing.types';
import WritingTeacherResultSurface from '../writing-results/WritingTeacherResultSurface';
import {
    buildWritingResultSurfaceData,
    buildWritingSubmissionFallbackFromResult,
} from '../writing-results/writingResultSurface';
import './LegacyResultDetailView.css';

interface LegacyResultDetailViewProps {
    resultId: string;
    /** Optional public route handle (e.g. opaque `rh1_...`) preserved on origin/return links */
    publicRouteHandle?: string;
    /** Optional: callback for the "Return" button */
    onReturn?: () => void;
}

export const LegacyResultDetailView: React.FC<LegacyResultDetailViewProps> = ({
    resultId,
    publicRouteHandle,
    onReturn,
}) => {
    const routeResultId = publicRouteHandle ?? resultId;
    const { user, profile } = useAuth();
    const { navigateTo } = useAppNavigate();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<TestResultRecord | null>(null);
    const [writingSubmission, setWritingSubmission] = useState<WritingSubmission | null>(null);
    const [writingSubmissionLoading, setWritingSubmissionLoading] = useState(false);
    const [pdfAvailable, setPdfAvailable] = useState(false);
    const [accessLost, setAccessLost] = useState(false);
    const hadTeacherDetailAccessRef = useRef(false);

    // PRD-0016: Ownership validation
    const {
        allowed: canViewResult,
        loading: ownershipLoading,
        denialReason
    } = useResultOwnershipCheck(result?.studentId);

    const isAdminViewer = profile?.role === 'super_admin';

    const visibilityVerdict = useMemo<ResolvedResultVisibilityVerdict | null>(() => {
        if (!result) {
            return null;
        }

        return classifyTeacherResultVisibility({
            result,
            teacherId: isAdminViewer
                ? (result.visibility?.visibilityOwnerTeacherId ?? '')
                : (user?.uid ?? ''),
            hasAssignmentAccess: isAdminViewer ? true : canViewResult,
        });
    }, [canViewResult, isAdminViewer, result, user?.uid]);

    const canRenderTeacherDetail = Boolean(
        result
        && visibilityVerdict
        && visibilityVerdict.shouldDisplayInTeacherDetail
        && (isAdminViewer || canViewResult)
    );

    const deletedSourceMetadata = visibilityVerdict?.deletedSource ?? null;
    const visibilitySnapshot = result?.visibility ?? null;
    const sourceDisplayName =
        deletedSourceMetadata?.snapshotName
        ?? visibilitySnapshot?.sourceNameSnapshot
        ?? null;
    const currentSourceName =
        deletedSourceMetadata?.currentName
        ?? visibilitySnapshot?.currentSourceName
        ?? null;
    const sourceContextLabel = formatContextTypeLabel(
        visibilitySnapshot?.contextType ?? result?.context?.type ?? null,
    );
    const sourceResolutionLabel = formatResolutionSourceLabel(visibilitySnapshot?.ownerResolutionSource ?? null);
    const shouldShowSourceMetadata = Boolean(
        visibilitySnapshot
        || sourceDisplayName
        || currentSourceName
        || deletedSourceMetadata,
    );
    const hasNewerSourceVersion = Boolean(currentSourceName && sourceDisplayName && currentSourceName !== sourceDisplayName);
    const isSoloPractice = Boolean(visibilityVerdict?.soloPractice.isSoloPractice);
    // Admin detail reads use the owner's verdict, but grading belongs to the selected teacher.
    const allowTeacherOwnedSections = Boolean(visibilityVerdict?.shouldAllowTeacherActions)
        && (!isSoloPractice || visibilitySnapshot?.visibilityOwnerTeacherId === user?.uid);
    const soloPracticeViewOnly = isSoloPractice && !allowTeacherOwnedSections;
    const sourceVisibilityLabel = formatVisibilityClassificationLabel({
        isSoloPractice,
        visibilityOwnerTeacherId: visibilitySnapshot?.visibilityOwnerTeacherId ?? null,
    });
    const assignmentAttemptNumber = typeof result?.context?.assignment?.attemptNumber === 'number'
        ? result.context.assignment.attemptNumber
        : null;
    const isWritingResult = Boolean(
        result && (
            result.testSkill === 'writing'
            || (result as any).writingData
            || (result as any).writingSubmission
        ),
    );
    const feedbackTiming = result?.context?.configApplied?.feedbackTiming || 'after_completion';
    const {
        feedbackLoading: formativeFeedbackLoading,
        feedbackError,
        storedFeedbackNeedsUpgrade,
        handleGenerateFeedback: handleGenerateFormativeFeedback,
    } = useFeedbackAutoTrigger({
        resultId,
        result,
        loading,
        autoTriggerEnabled: true,
        shellName: 'LegacyResultDetailView',
    });

    useEffect(() => {
        if (!result || !isWritingResult) {
            setWritingSubmission(null);
            setWritingSubmissionLoading(false);
            return;
        }

        const fallbackSubmission = buildWritingSubmissionFallbackFromResult(result);
        const submissionId = (result as any).writingData?.submissionId || result.resultId;
        if (!submissionId) {
            setWritingSubmission(fallbackSubmission);
            setWritingSubmissionLoading(false);
            return;
        }

        let cancelled = false;
        setWritingSubmission(fallbackSubmission);
        setWritingSubmissionLoading(!fallbackSubmission);

        void (async () => {
            try {
                const { getSubmission } = await import('../../services/writingSubmissionService');
                const response = await getSubmission(submissionId);
                if (cancelled) return;
                setWritingSubmission(response.success ? response.data || fallbackSubmission : fallbackSubmission);
            } catch (submissionError) {
                console.warn('[LegacyResultDetailView] Failed to load canonical writing submission. Falling back to the saved result snapshot.', submissionError);
                if (!cancelled) {
                    setWritingSubmission(fallbackSubmission);
                }
            } finally {
                if (!cancelled) {
                    setWritingSubmissionLoading(false);
                }
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [isWritingResult, result]);
    const shouldShowAccessLost = Boolean(
        accessLost
        || (
            hadTeacherDetailAccessRef.current
            && !ownershipLoading
            && result
            && !canRenderTeacherDetail
        )
    );

    /**
     * Load result via RTDB real-time listener (PRD-0040 Task 3.5 parity).
     * Converts from one-shot getTestResult to onValue so that feedback
     * generated after page load is reflected without manual refresh.
     */
    useEffect(() => {
        if (!resultId) {
            setError('No result ID provided');
            setLoading(false);
            return;
        }

        setLoading(true);
        setError(null);
        setAccessLost(false);

        const resultRef = ref(database, `test_results/${resultId}`);

        const unsubscribe = onValue(
            resultRef,
            (snapshot) => {
                if (!snapshot.exists()) {
                    setResult(null);
                    setError('Result not found');
                    setLoading(false);
                    return;
                }

                const data = snapshot.val();
                setResult({ id: resultId, ...data } as TestResultRecord);
                setAccessLost(false);
                setLoading(false);
            },
            (err) => {
                console.error('[LegacyResultDetailView] RTDB listener error:', err);
                if (isPermissionDeniedError(err)) {
                    setResult(null);
                    setAccessLost(true);
                    setLoading(false);
                    return;
                }
                setError('Failed to load result');
                setLoading(false);
            },
        );

        isPDFGenerationAvailable().then(setPdfAvailable);

        return () => unsubscribe();
    }, [resultId]);

    useEffect(() => {
        if (!ownershipLoading && canRenderTeacherDetail) {
            hadTeacherDetailAccessRef.current = true;
        }
    }, [canRenderTeacherDetail, ownershipLoading]);

    useEffect(() => {
        if (ownershipLoading || !result || accessLost) {
            return;
        }

        if (hadTeacherDetailAccessRef.current && !canRenderTeacherDetail) {
            setResult(null);
            setError(null);
            setAccessLost(true);
            setLoading(false);
        }
    }, [accessLost, canRenderTeacherDetail, ownershipLoading, result]);

    /**
     * Loading state
     */
    if (loading || ownershipLoading) {
        return <TeacherStateBlock variant="loading" title="Loading result report..." />;
    }

    /**
     * Access-lost state (FR-035 parity — Task 3.3/3.5)
     */
    if (shouldShowAccessLost) {
        return (
            <TeacherStateBlock
                variant="error"
                title="Access Revoked"
                detail="Your access to this result has been revoked. The content has been cleared for security."
                actionLabel={onReturn ? 'Return to Dashboard' : undefined}
                onAction={onReturn}
            />
        );
    }

    /**
     * Error state
     */
    if (error || !result) {
        return (
            <TeacherStateBlock
                variant="error"
                title={error || 'Failed to load result'}
                actionLabel={onReturn ? 'Return to Dashboard' : undefined}
                onAction={onReturn}
            />
        );
    }

    /**
     * Shared teacher/admin visibility verdict is the final authority.
     */
    if (!canRenderTeacherDetail) {
        console.warn(
            `[Security] Access denied to result ${resultId}, reason: ${visibilityVerdict?.exclusionReason ?? denialReason ?? 'ownership'}`,
        );
        return (
            <Navigate
                to={ROUTES.ACCESS_DENIED}
                state={{
                    from: buildRoute('RESULT_DETAIL', { resultId: routeResultId }),
                    reason: 'ownership'
                }}
                replace
            />
        );
    }

    const formattedSubmittedAt = formatVietnamDateTime(result.submittedAt);
    const formattedAssessmentMeta = formatAssessmentMeta(result.testType, result.testSkill);
    const hasDeletedOrArchivedStatus = Boolean(
        deletedSourceMetadata && (deletedSourceMetadata.isDeleted || deletedSourceMetadata.isArchived),
    );
    const hasChips = Boolean(
        result.context
        || isSoloPractice
        || result.courseName
        || result.className
        || result.moduleName
        || result.courseId === null,
    );

    return (
        <div className="trd-root">
            {/* Report Masthead */}
            <header className="trd-masthead">
                <div className="trd-masthead__main">
                    <h2 className="trd-masthead__title">{result.testTitle}</h2>

                    {(result.studentName || formattedSubmittedAt || formattedAssessmentMeta) && (
                        <div className="trd-masthead__meta">
                            {result.studentName && (
                                <span className="trd-masthead__meta-item trd-masthead__meta-student">
                                    {result.studentName}
                                </span>
                            )}
                            {result.studentName && (formattedSubmittedAt || formattedAssessmentMeta) && (
                                <span className="trd-masthead__meta-sep" aria-hidden="true">·</span>
                            )}
                            {formattedSubmittedAt && (
                                <span className="trd-masthead__meta-item">
                                    {formattedSubmittedAt}
                                </span>
                            )}
                            {formattedSubmittedAt && formattedAssessmentMeta && (
                                <span className="trd-masthead__meta-sep" aria-hidden="true">·</span>
                            )}
                            {formattedAssessmentMeta && (
                                <span className="trd-masthead__meta-item">
                                    {formattedAssessmentMeta}
                                </span>
                            )}
                        </div>
                    )}

                    {hasChips && (
                        <div className="trd-masthead__chips">
                            {result.context && (
                                <ResultContextBadge
                                    contextType={result.context.type}
                                    size="md"
                                    showLabel={true}
                                />
                            )}

                            {isSoloPractice && (
                                <span
                                    data-testid={soloPracticeViewOnly ? 'solo-practice-view-only-badge' : 'solo-practice-shared-badge'}
                                    className="trd-solo-pill"
                                >
                                    <span>Solo Practice</span>
                                    <span className="trd-solo-pill__owner">Student-owned</span>
                                    <span className="trd-solo-pill__mode">{soloPracticeViewOnly ? 'View only' : 'Shared for grading'}</span>
                                </span>
                            )}

                            {result.courseName && (
                                <span className="trd-chip trd-chip--course">
                                    <IconBook2 size={14} stroke={1.8} aria-hidden="true" />
                                    <span>{result.courseName}</span>
                                </span>
                            )}

                            {result.className && (
                                <span className="trd-chip trd-chip--class">
                                    <IconSchool size={14} stroke={1.8} aria-hidden="true" />
                                    <span>{result.className}</span>
                                </span>
                            )}

                            {result.moduleName && (
                                <span className="trd-chip trd-chip--module">
                                    <IconFolder size={14} stroke={1.8} aria-hidden="true" />
                                    <span>{result.moduleName}</span>
                                </span>
                            )}

                            {result.courseId === null && (
                                <span className="trd-chip trd-chip--muted">
                                    <IconAlertCircle size={14} stroke={1.8} aria-hidden="true" />
                                    <span>Unassigned Course</span>
                                </span>
                            )}
                        </div>
                    )}
                </div>

                {allowTeacherOwnedSections && !isSoloPractice && (
                    <div className="trd-masthead__actions">
                        {pdfAvailable && (
                            <button
                                type="button"
                                onClick={async () => { await generateCertificatePDF(result); }}
                                className="trd-btn trd-btn--primary"
                            >
                                <IconFileCertificate size={16} stroke={1.8} aria-hidden="true" />
                                <span>Download Certificate</span>
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => window.print()}
                            className="trd-btn trd-btn--secondary"
                        >
                            <IconPrinter size={16} stroke={1.8} aria-hidden="true" />
                            <span>Print Results</span>
                        </button>
                    </div>
                )}
            </header>

            {/* Collapsible Technical Source & Ownership Provenance */}
            {shouldShowSourceMetadata && (
                <details
                    className="trd-provenance"
                    data-testid="result-source-metadata"
                >
                    <summary className="trd-provenance__summary">
                        <span className="trd-provenance__summary-lead">
                            <IconChevronRight
                                size={15}
                                stroke={2}
                                className="trd-provenance__chevron"
                                aria-hidden="true"
                            />
                            <span className="trd-provenance__title">Source &amp; ownership details</span>
                            <span className="trd-provenance__type">
                                {formatSourceTypeLabel(deletedSourceMetadata?.sourceType ?? visibilitySnapshot?.sourceType ?? null)}
                            </span>
                        </span>

                        {hasDeletedOrArchivedStatus && deletedSourceMetadata && (
                            <span data-testid="result-source-status" className="trd-provenance__status">
                                {deletedSourceMetadata.isDeleted && (
                                    <span className="trd-status-badge trd-status-badge--deleted">
                                        Deleted source
                                    </span>
                                )}
                                {deletedSourceMetadata.isArchived && (
                                    <span className="trd-status-badge trd-status-badge--archived">
                                        Archived source
                                    </span>
                                )}
                            </span>
                        )}
                    </summary>

                    <div className="trd-provenance__body">
                        <div data-testid="result-source-primary-label" className="trd-provenance__item">
                            <span className="trd-provenance__label">Submission snapshot</span>
                            <span className="trd-provenance__value trd-provenance__value--strong">
                                {sourceDisplayName ?? 'Snapshot unavailable'}
                            </span>
                        </div>

                        {currentSourceName && currentSourceName !== sourceDisplayName && (
                            <div data-testid="result-source-current-label" className="trd-provenance__item">
                                <span className="trd-provenance__label">Current source name</span>
                                <span className="trd-provenance__value">{currentSourceName}</span>
                            </div>
                        )}

                        {hasNewerSourceVersion && (
                            <div
                                data-testid="result-source-newer-version-note"
                                className="trd-provenance__item trd-provenance__item--wide"
                            >
                                <span className="trd-provenance__label">Version note</span>
                                <span className="trd-provenance__value">
                                    Newer source version available; this review remains bound to the assigned snapshot.
                                </span>
                            </div>
                        )}

                        {sourceContextLabel && (
                            <div data-testid="result-source-context" className="trd-provenance__item">
                                <span className="trd-provenance__label">Visibility context</span>
                                <span className="trd-provenance__value">{sourceContextLabel}</span>
                            </div>
                        )}

                        <div data-testid="result-source-id" className="trd-provenance__item">
                            <span className="trd-provenance__label">Source ID</span>
                            <span className="trd-provenance__value trd-provenance__value--mono">
                                {visibilitySnapshot?.sourceId ?? 'Unavailable'}
                            </span>
                        </div>

                        {assignmentAttemptNumber !== null && (
                            <div data-testid="result-source-attempt" className="trd-provenance__item">
                                <span className="trd-provenance__label">Attempt</span>
                                <span className="trd-provenance__value">Attempt {assignmentAttemptNumber}</span>
                            </div>
                        )}

                        {sourceResolutionLabel && (
                            <div data-testid="result-source-resolution" className="trd-provenance__item">
                                <span className="trd-provenance__label">Ownership resolved by</span>
                                <span className="trd-provenance__value">{sourceResolutionLabel}</span>
                            </div>
                        )}

                        {sourceVisibilityLabel && (
                            <div data-testid="result-source-visibility" className="trd-provenance__item">
                                <span className="trd-provenance__label">Visibility classification</span>
                                <span className="trd-provenance__value">{sourceVisibilityLabel}</span>
                            </div>
                        )}
                    </div>
                </details>
            )}

            {/* ── Shared Result Content Body (PRD-0040 Task 2.3) ── */}
            <div className="trd-body">
                {isWritingResult ? (
                    writingSubmissionLoading ? (
                        <TeacherStateBlock variant="loading" title="Loading writing result..." compact />
                    ) : writingSubmission ? (
                        <WritingTeacherResultSurface
                            data={buildWritingResultSurfaceData(writingSubmission, {
                                viewerMode: allowTeacherOwnedSections ? 'teacher-actionable' : 'teacher-read-only',
                                canRevealPublishedData: true,
                            })}
                            submission={writingSubmission}
                            onOpenGrading={allowTeacherOwnedSections
                                ? () => navigateTo(
                                    'TEACHER_GRADING_DETAIL',
                                    { submissionId: writingSubmission.id },
                                    {
                                        state: {
                                            ...createTeacherOriginState({
                                                originRoute: 'RESULT_DETAIL',
                                                originLabel: result.testTitle || 'Result Detail',
                                                originParams: { resultId: routeResultId },
                                            }),
                                            gradingIntent: writingSubmission.gradingDraftMeta?.ownerTeacherId === user?.uid ? 'resume' : 'grade',
                                        },
                                    },
                                )
                                : undefined}
                            onReopen={allowTeacherOwnedSections
                                ? () => navigateTo(
                                    'TEACHER_GRADING_DETAIL',
                                    { submissionId: writingSubmission.id },
                                    {
                                        state: {
                                            ...createTeacherOriginState({
                                                originRoute: 'RESULT_DETAIL',
                                                originLabel: result.testTitle || 'Result Detail',
                                                originParams: { resultId: routeResultId },
                                            }),
                                            gradingIntent: 'grade',
                                        },
                                    },
                                )
                                : undefined}
                        />
                    ) : (
                        <TeacherStateBlock variant="empty" title="Canonical Writing submission unavailable." compact />
                    )
                ) : (
                    <SharedSavedResultCore
                        result={result}
                        variant="full-page"
                        sections={{
                            teacherFeedback: allowTeacherOwnedSections,
                            writingPlaceholder: allowTeacherOwnedSections,
                        }}
                        feedbackState={{
                            formativeFeedback: result.formativeFeedback as FormativeFeedback | null | undefined,
                            feedbackLoading: formativeFeedbackLoading && !result.formativeFeedback,
                            feedbackError,
                            needsUpgrade: storedFeedbackNeedsUpgrade,
                            isEligibleForAIFeedback: isEligibleForSavedResultFeedback(result),
                            onRetryFeedback: () => handleGenerateFormativeFeedback(storedFeedbackNeedsUpgrade),
                        }}
                        feedbackTiming={feedbackTiming as 'after_completion' | 'after_deadline' | 'never'}
                    />
                )}
            </div>
        </div>
    );
};

function formatVietnamDateTime(timestamp: number | null | undefined): string | null {
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
        return null;
    }

    try {
        return new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Ho_Chi_Minh',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        }).format(new Date(timestamp));
    } catch {
        return null;
    }
}

function formatAssessmentToken(value: string | null | undefined): string | null {
    if (!value || typeof value !== 'string') {
        return null;
    }

    const trimmed = value.trim();
    if (!trimmed) {
        return null;
    }

    return trimmed
        .replace(/[_-]+/g, ' ')
        .replace(/\b(ielts|thcs|thpt|pdf|ai)\b/gi, (match) => match.toUpperCase())
        .replace(/\b[a-z]/g, (char) => char.toUpperCase());
}

function formatAssessmentMeta(
    testType: string | null | undefined,
    testSkill: string | null | undefined,
): string | null {
    const formattedType = formatAssessmentToken(testType);
    const formattedSkill = formatAssessmentToken(testSkill);

    if (formattedType && formattedSkill) {
        if (formattedType.toLowerCase().includes(formattedSkill.toLowerCase())) {
            return formattedType;
        }
        return `${formattedType} · ${formattedSkill}`;
    }

    return formattedType ?? formattedSkill ?? null;
}

function formatSourceTypeLabel(sourceType: ResultVisibilitySourceType | null | undefined): string {
    if (!sourceType) {
        return 'Source unavailable';
    }

    return sourceType
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatContextTypeLabel(contextType: string | null | undefined): string | null {
    if (!contextType) {
        return null;
    }

    return contextType
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatResolutionSourceLabel(source: string | null | undefined): string | null {
    if (!source) {
        return null;
    }

    return source
        .replace(/\./g, ' -> ')
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatVisibilityClassificationLabel(input: {
    isSoloPractice: boolean;
    visibilityOwnerTeacherId: string | null;
}): string | null {
    if (input.isSoloPractice) {
        return 'Student-owned solo practice';
    }

    if (input.visibilityOwnerTeacherId) {
        return 'Teacher-owned teaching context';
    }

    return null;
}

export default LegacyResultDetailView;

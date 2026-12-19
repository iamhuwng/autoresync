import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IconX } from '@tabler/icons-react';
import { ref, onValue } from 'firebase/database';
import { database } from '../../services/firebase';
import { getTestResult, TestResultRecord } from '../../services/testResults.service';
import { SharedSavedResultCore } from './SharedSavedResultCore';
import type { FormativeFeedback } from '../../types/thcs-test.types';
import { isEligibleForSavedResultFeedback, useFeedbackAutoTrigger } from '../../hooks/useFeedbackAutoTrigger';
import { isPermissionDeniedError, AccessLostState, ACCESS_LOST_INITIAL } from '../../utils/rtdbAccessLost';
import type { WritingSubmission } from '../../types/ielts-writing.types';
import { useAuth } from '../../hooks/useAuth';
import { useAppNavigate } from '../../hooks/useAppNavigate';
import { useOpaqueResultNavigation } from '../../hooks/useOpaqueResultNavigation';
import { classifyTeacherResultVisibility } from '../../services/resultVisibility.service';
import { getAuthorizedTeacherResult } from '../../services/feedbackService';
import WritingTeacherResultSurface from '../writing-results/WritingTeacherResultSurface';
import { buildWritingResultSurfaceData, buildWritingSubmissionFallbackFromResult } from '../writing-results/writingResultSurface';
import type { TeacherOriginState } from '../../utils/teacherOriginState';
import { createTeacherOriginState } from '../../utils/teacherOriginState';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { reportingService } from '../../services/reportingService';
import './ResultDetailModal.css';

type TeacherResult = TestResultRecord & {
 attemptNumber?: number;
 integrity?: { flagged?: boolean; violationCount?: number; forceSubmitted?: boolean };
 writingData?: { submissionId?: string };
 writingSubmission?: unknown;
};

export interface ResultDetailModalProps {
    opened: boolean;
    onClose: () => void;
    resultId: string;
    inline?: boolean;
    studentName?: string;
    homeworkTitle?: string;
    originState?: TeacherOriginState;
}

const formatVietnamDateTime = (value?: number) => value
    ? new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
    : 'Not available';
const formatDuration = (seconds?: number) => seconds && seconds > 0 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : 'Not available';
const getInitials = (name?: string) => (name || 'Student').trim().split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase();
const formatContextLabel = (contextType?: string) => ({
    homework: 'Homework',
    session: 'Live Session',
    self_study: 'Practice',
}[contextType || 'self_study'] || 'Practice');
const feedbackTimingLabel = (timing?: string) => ({
    never: 'Student view: answers hidden',
    after_deadline: 'Student view: answers after deadline',
    immediate: 'Student view: immediate answers',
    after_completion: 'Student view: answers after completion',
}[timing || 'after_completion'] || 'Student view: answers after completion');

export const ResultDetailModal = (props: ResultDetailModalProps) => props.opened || props.inline ? <SubmissionReview key={props.resultId} {...props} /> : null;

const SubmissionReview: React.FC<ResultDetailModalProps> = ({ opened, onClose, resultId, inline = false, studentName, homeworkTitle, originState }) => {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const titleId = React.useId();
    const { user } = useAuth();
    const { navigateTo } = useAppNavigate();
    const { openResultDetail } = useOpaqueResultNavigation();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<TeacherResult | null>(null);
    const [writingSubmission, setWritingSubmission] = useState<WritingSubmission | null>(null);
    const [writingSubmissionLoading, setWritingSubmissionLoading] = useState(false);
    const [accessLost, setAccessLost] = useState<AccessLostState>(ACCESS_LOST_INITIAL);
    const { feedbackLoading: formativeFeedbackLoading, feedbackError, storedFeedbackNeedsUpgrade, handleGenerateFeedback: handleGenerateFormativeFeedback } = useFeedbackAutoTrigger({ resultId, result, loading, autoTriggerEnabled: true, shellName: 'ResultDetailModal' });
    const handleFeedbackRetry = useCallback(() => handleGenerateFormativeFeedback(storedFeedbackNeedsUpgrade), [handleGenerateFormativeFeedback, storedFeedbackNeedsUpgrade]);

    React.useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog || inline || !opened) return;
        const trigger = dialog.ownerDocument.activeElement;
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
        return () => {
            if (typeof dialog.close === 'function') dialog.close();
            else dialog.removeAttribute('open');
            if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
        };
    }, [inline, opened]);

    useEffect(() => {
        if (!opened && !inline) return;
        if (!resultId) { setResult(null); setError('No result ID provided'); setLoading(false); return; }
        let hasReceivedSnapshot = false;
        let authorityRecoveryAttempted = false;
        let ownershipRepairAttempted = false;
        let cancelled = false;
        let revision = 0;
        setLoading(true); setError(null); setResult(null); setAccessLost(ACCESS_LOST_INITIAL);
        const resultRef = ref(database, `test_results/${resultId}`);
        const subscribe = () => onValue(resultRef, snapshot => {
            if (cancelled) return;
            revision++;
            hasReceivedSnapshot = true;
            if (snapshot.exists()) {
                const data = snapshot.val() as TestResultRecord;
                setResult(data); setError(null); setAccessLost(ACCESS_LOST_INITIAL);
                if (!ownershipRepairAttempted && data.testSkill === 'writing' && data.context?.type === 'homework' && !data.visibility?.ownershipResolved) {
                    ownershipRepairAttempted = true;
                    void getAuthorizedTeacherResult(resultId).catch(repairError => console.warn('[ResultDetailModal] Writing ownership repair unavailable:', repairError));
                }
            } else { setResult(null); setError('Test result not found.'); }
            setLoading(false);
        }, err => {
            if (cancelled) return;
            revision++;
            if (isPermissionDeniedError(err)) {
                setResult(null);
                if (!hasReceivedSnapshot && !authorityRecoveryAttempted) {
                    authorityRecoveryAttempted = true;
                    void getAuthorizedTeacherResult(resultId).then(() => { if (!cancelled) { unsubscribe(); unsubscribe = subscribe(); } }).catch(() => { if (!cancelled) { setLoading(false); setError(null); setAccessLost({ isAccessLost: true, reason: 'permission_denied' }); } });
                    return;
                }
                setLoading(false); setError(null); setAccessLost({ isAccessLost: true, reason: 'permission_denied' });
            } else if (!hasReceivedSnapshot) {
                const current = revision;
                void getTestResult(resultId).then(data => {
                    if (cancelled || current !== revision) return;
                    setResult(data);
                    setLoading(false);
                }).catch(error => {
                    if (cancelled || current !== revision) return;
                    if (isPermissionDeniedError(error)) setAccessLost({isAccessLost:true, reason:'permission_denied'});
                    else setError('Please try again later.');
                    setLoading(false);
                });
            }
        });
        let unsubscribe = subscribe();
        return () => { cancelled = true; unsubscribe(); };
    }, [opened, inline, resultId]);

    const isWritingResult = Boolean(result && (result.testSkill === 'writing' || result.writingData || result.writingSubmission));
    useEffect(() => {
        if (!result || !isWritingResult) { setWritingSubmission(null); setWritingSubmissionLoading(false); return; }
        const fallback = buildWritingSubmissionFallbackFromResult(result);
        const submissionId = result.writingData?.submissionId || result.resultId;
        if (!submissionId) { setWritingSubmission(fallback); setWritingSubmissionLoading(false); return; }
        let cancelled = false;
        setWritingSubmission(fallback); setWritingSubmissionLoading(!fallback);
        void (async () => {
            try {
                const { getSubmission } = await import('../../services/writingSubmissionService');
                const response = await getSubmission(submissionId);
                if (!cancelled) setWritingSubmission(response.success ? response.data || fallback : fallback);
            } catch (submissionError) { console.warn('[ResultDetailModal] Failed to load canonical writing submission.', submissionError); if (!cancelled) setWritingSubmission(fallback); }
            finally { if (!cancelled) setWritingSubmissionLoading(false); }
        })();
        return () => { cancelled = true; };
    }, [isWritingResult, result]);

    const openFullReport = () => {
        void openResultDetail(
            resultId,
            { state: createTeacherOriginState(originState || { originRoute: 'TEACHER_HOMEWORK', originLabel: 'Homework' }) },
            {
                onBeforeNavigate: () => {
                    reportingService.trackAction(FEATURE_IDS.results, 'viewResults', { source: 'ResultDetailModal' });
                },
            },
        );
    };
    const renderBody = () => {
        if (accessLost.isAccessLost) return <div className="rdm-state" data-testid="rdm-access-lost"><div><strong>Access Revoked</strong><p>This student result is no longer available because access changed.</p></div><button type="button" className="rdm-secondary-button" onClick={onClose}>Close</button></div>;
        if (loading) return <div className="rdm-state" role="status"><div className="rdm-shimmer" aria-hidden="true" /><p>Loading student submission...</p></div>;
        if (error || !result) return <div className="rdm-state"><div><strong>{error || 'Results Unavailable'}</strong><p>Unable to load this student&apos;s result.</p></div><button type="button" className="rdm-secondary-button" onClick={onClose}>Close</button></div>;
        if (isWritingResult) {
            if (writingSubmissionLoading && !writingSubmission) return <div className="rdm-state"><p>Loading writing submission...</p></div>;
            if (!writingSubmission) return <div className="rdm-state"><strong>Writing submission unavailable</strong><p>The saved result exists, but its writing submission could not be loaded.</p></div>;
            const verdict = classifyTeacherResultVisibility({ result: result as any, teacherId: user?.uid || '', hasAssignmentAccess: true });
            const resolvedOrigin = createTeacherOriginState(originState || { originRoute: 'TEACHER_HOMEWORK', originLabel: 'Homework' });
            const openIntent = writingSubmission.gradingDraftMeta?.ownerTeacherId === user?.uid ? 'resume' : 'grade';
            return (
                <div className="rdm-scroll">
                    <WritingTeacherResultSurface
                        data={buildWritingResultSurfaceData(writingSubmission, { viewerMode: verdict.shouldAllowTeacherActions ? 'teacher-actionable' : 'teacher-read-only', canRevealPublishedData: true })}
                        submission={writingSubmission}
                        onClose={onClose}
                        onOpenGrading={verdict.shouldAllowTeacherActions ? () => navigateTo('TEACHER_GRADING_DETAIL', { submissionId: writingSubmission.id }, { state: { ...resolvedOrigin, gradingIntent: openIntent } }) : undefined}
                        onReopen={verdict.shouldAllowTeacherActions ? () => navigateTo('TEACHER_GRADING_DETAIL', { submissionId: writingSubmission.id }, { state: { ...resolvedOrigin, gradingIntent: 'grade' } }) : undefined}
                    />
                </div>
            );
        }
        return <div className="rdm-scroll"><SharedSavedResultCore result={result} variant="modal" reviewVariant="teacher" sections={{ scoreSummary: true, answerMap: true, sectionBreakdown: true, questionReview: true, feedbackDisplay: true, teacherFeedback: true, writingPlaceholder: false }} feedbackState={{ formativeFeedback: result.formativeFeedback as FormativeFeedback | null | undefined, feedbackLoading: formativeFeedbackLoading && !result.formativeFeedback, feedbackError, needsUpgrade: storedFeedbackNeedsUpgrade, isEligibleForAIFeedback: isEligibleForSavedResultFeedback(result), onRetryFeedback: handleFeedbackRetry }} feedbackTiming="after_completion" /></div>;
    };
    const name = accessLost.isAccessLost ? undefined : studentName || result?.studentName;
    const writingMetaBand = writingSubmission?.publishedGrading && Number.isFinite(writingSubmission.publishedGrading.overallBand)
        ? `Band ${writingSubmission.publishedGrading.overallBand.toFixed(1)}`
        : ((result?.markingStatus === 'graded' || result?.markingStatus === 'reviewed') && typeof result?.bandScore === 'number' && Number.isFinite(result.bandScore))
            ? `Band ${result.bandScore.toFixed(1)}`
            : 'Pending review';
    const content = <><header className="rdm-header"><div className="rdm-identity">{name && <span className="rdm-avatar" aria-label="Student initials">{getInitials(name)}</span>}<div><h2 id={titleId}>{(!accessLost.isAccessLost && homeworkTitle) || result?.testTitle || 'Submission Review'}</h2><p>{name || 'Student submission'}</p></div></div><div className="rdm-actions">{result && <button type="button" className="rdm-secondary-button" onClick={openFullReport}>Open Full Report</button>}<button type="button" className="rdm-icon-button" aria-label="Close" onClick={onClose}><IconX size={20} /></button></div></header>{result && !loading && !accessLost.isAccessLost && <div className="rdm-meta"><span>Attempt {result.context?.assignment?.attemptNumber ?? result.attemptNumber ?? 'unavailable'}</span><span>Submitted {formatVietnamDateTime(result.submittedAt)}</span><span>Duration {formatDuration(result.timeElapsed)}</span><span>{isWritingResult ? writingMetaBand : `Score ${Number.isFinite(result.percentage) ? Math.round(result.percentage) + '%' : 'unavailable'}`}</span>{(result.integrity?.flagged || result.integrity?.forceSubmitted || !!result.integrity?.violationCount) && <span className="rdm-integrity">Integrity review</span>}<span className="rdm-visibility-badge">{feedbackTimingLabel(result.context?.configApplied?.feedbackTiming)}</span><span className="rdm-context-pill" data-testid="rdm-context-pill">{formatContextLabel(result.context?.type)}</span></div>}{renderBody()}</>;
    if (inline) return <section className="rdm-inline" aria-labelledby={titleId}>{content}</section>;
    return <dialog ref={dialogRef} className="rdm-dialog" aria-labelledby={titleId} aria-modal="true" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>{content}</dialog>;
};
export default ResultDetailModal;

import { useCallback, useMemo, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { IconChevronDown, IconClock, IconFileCheck, IconListCheck, IconTrophy } from '@tabler/icons-react';
import { RecordDetailLayout } from '../components/teacher-ui/TeacherPageArchetypes';
import { TeacherMetricStrip } from '../components/teacher-ui/TeacherMetricStrip';
import { TeacherStateBlock } from '../components/teacher-ui/TeacherStateBlock';
import { useNavigation } from '../hooks/useNavigation';
import { useStudentHomework } from '../hooks/useStudentHomework';
import { buildOriginBackLabel, createTeacherOriginState, readTeacherOriginState } from '../utils/teacherOriginState';
import './StudentHomeworkProfile.css';

function formatDate(timestamp?: number): string {
    if (!timestamp) return '—';
    return new Date(timestamp).toLocaleDateString('en-US', { timeZone: 'Asia/Ho_Chi_Minh', month: 'short', day: 'numeric', year: 'numeric' });
}

function statusLabel(status: string): string {
    if (status === 'submitted' || status === 'graded') return 'Submitted';
    if (status === 'in_progress') return 'In progress';
    return 'Not started';
}

export default function StudentHomeworkProfile() {
    const { studentId } = useParams<{ studentId: string }>();
    const location = useLocation();
    const { navigateTo } = useNavigation('teacher');
    const originState = useMemo(() => readTeacherOriginState(location.state), [location.state]);
    const { groups, loading, error, loadMore, hasMore, summary } = useStudentHomework(studentId ?? '');
    const [expandedHomework, setExpandedHomework] = useState<Set<string>>(new Set());

    const goBack = useCallback(() => {
        if (originState) {
            navigateTo(originState.originRoute, originState.originParams, {
                reason: 'teacher_homework_student_profile_back',
                state: originState.originRoute === 'TEACHER_HOMEWORK_DETAIL'
                    ? {
                        ...(originState.parentOrigin ? createTeacherOriginState(originState.parentOrigin) : {}),
                        inspectorStudentId: studentId,
                    }
                    : createTeacherOriginState(originState),
                force: true,
            });
            return;
        }
        navigateTo('TEACHER_HOMEWORK', {}, { reason: 'teacher_homework_student_profile_back' });
    }, [navigateTo, originState, studentId]);

    const toggleHomework = useCallback((homeworkId: string) => {
        setExpandedHomework((current) => {
            const next = new Set(current);
            if (next.has(homeworkId)) next.delete(homeworkId);
            else next.add(homeworkId);
            return next;
        });
    }, []);

    if (!studentId) {
        return (
            <RecordDetailLayout route="TEACHER_HOMEWORK_STUDENT" pageTitle="Student Homework" documentTitle="Student Homework · LuyenTap">
                <TeacherStateBlock variant="error" title="Student profile unavailable" detail="No student was provided for this view." />
            </RecordDetailLayout>
        );
    }

    const metrics = [
        { id: 'homework', label: 'Homework', value: summary.totalHomework, icon: <IconListCheck size={16} aria-hidden="true" /> },
        { id: 'completion', label: 'Completion', value: `${summary.completionRate}%`, icon: <IconFileCheck size={16} aria-hidden="true" /> },
        { id: 'score', label: 'Average score', value: groups.some(({ submissions }) => submissions.some((submission) => typeof (submission.percentage ?? submission.score) === 'number')) ? `${summary.avgScore}%` : '—', icon: <IconTrophy size={16} aria-hidden="true" /> },
        { id: 'late', label: 'Late', value: summary.lateCount, icon: <IconClock size={16} aria-hidden="true" /> },
    ];

    return (
        <RecordDetailLayout
            route="TEACHER_HOMEWORK_STUDENT"
            pageTitle="Student Homework"
            documentTitle="Student Homework · LuyenTap"
            breadcrumbs={[
                { label: 'Home', route: 'TEACHER_HOME' },
                { label: 'Homework', route: 'TEACHER_HOMEWORK' },
                { label: 'Student Homework' },
            ]}
            backLabel={buildOriginBackLabel(originState, 'Homework')}
            onBack={goBack}
            masthead={<div className="teacher-student-homework-masthead"><h1>{originState?.filters?.studentName ?? groups.flatMap(({ submissions }) => submissions).find((submission) => submission.studentName)?.studentName ?? 'Student'}'s homework</h1></div>}
        >
            <div className="teacher-student-homework-profile">
                <TeacherMetricStrip ariaLabel="Student homework summary" items={metrics} />
                {loading && groups.length === 0 ? <TeacherStateBlock variant="loading" title="Loading homework history" /> : null}
                {error ? <TeacherStateBlock variant="error" title="Could not load homework history" detail={error} /> : null}
                {!loading && !error && groups.length === 0 ? <TeacherStateBlock variant="empty" title="No homework submissions" detail="This student has no homework history yet." /> : null}
                <div className="teacher-student-homework-list" aria-label="Homework history">
                    {groups.map(({ homework, submissions }) => {
                        const expanded = expandedHomework.has(homework.id);
                        const best = submissions.reduce<number | null>((max, submission) => {
                            const score = submission.percentage ?? submission.score;
                            return typeof score === 'number' ? (max === null ? score : Math.max(max, score)) : max;
                        }, null);
                        const latest = submissions[0];
                        return (
                            <article className="teacher-student-homework-row" key={homework.id}>
                                <button type="button" className="teacher-student-homework-row__toggle" aria-expanded={expanded} onClick={() => toggleHomework(homework.id)}>
                                    <span className="teacher-student-homework-row__copy">
                                        <strong>{homework.title || homework.materialTitle}</strong>
                                        <span>Due {formatDate(homework.scheduling?.dueDate)}{latest?.isLate ? ' · Late' : ''}</span>
                                    </span>
                                    <span className="teacher-student-homework-row__summary">
                                        <span className={`teacher-student-homework-status teacher-student-homework-status--${latest?.status ?? 'not_started'}`}>{statusLabel(latest?.status ?? 'not_started')}</span>
                                        {best !== null && <strong>{Math.round(best)}%</strong>}
                                        <span>{submissions.length} attempt{submissions.length === 1 ? '' : 's'}</span>
                                        <IconChevronDown className={expanded ? 'is-expanded' : undefined} size={17} aria-hidden="true" />
                                    </span>
                                </button>
                                {expanded && (
                                    <div className="teacher-student-homework-attempts">
                                        {submissions.map((submission, index) => (
                                            <div className="teacher-student-homework-attempt" key={submission.id}>
                                                <span>Attempt #{submission.attemptNumber || index + 1}</span>
                                                <strong>{typeof submission.percentage === 'number' ? `${Math.round(submission.percentage)}%` : typeof submission.score === 'number' ? submission.score : '—'}</strong>
                                                <span>{formatDate(submission.submittedAt)}</span>
                                                {submission.isLate && <span className="teacher-student-homework-late">Late</span>}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </article>
                        );
                    })}
                </div>
                {hasMore && <div className="teacher-student-homework-load-more"><button type="button" className="teacher-student-homework-more" disabled={loading} onClick={loadMore}>{loading ? 'Loading…' : 'Load more'}</button></div>}
            </div>
        </RecordDetailLayout>
    );
}

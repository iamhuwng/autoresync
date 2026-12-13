import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    IconArrowRight,
    IconArrowUpRight,
    IconPlus,
} from '@tabler/icons-react';
import {
    TeacherContextualInspector,
    TeacherStateBlock,
} from '../../components/teacher-ui';
import type { UserProfile } from '../../services/userService';
import type { StudentClassTag } from '../../hooks/admin/useTeacherStudentRoster';
import {
    getTeacherStudentResults,
    type TestResultRecord,
} from '../../services/testResults.service';
import { classifyTeacherResultVisibility } from '../../services/resultVisibility.service';
import {
    formatResultSkill,
    formatShortDate,
    getAvatarTone,
    getStudentDisplayName,
    getStudentInitials,
} from './studentPresentation';

const MAX_INSPECTOR_RESULTS = 5;

export interface StudentInspectorPanelProps {
    readonly student: UserProfile | null;
    readonly teacherId: string | null | undefined;
    readonly classes: StudentClassTag[];
    readonly isDone: boolean;
    readonly onClose: () => void;
    readonly onAddToClass: (student: UserProfile) => void;
    readonly onRemoveFromClass: (student: UserProfile, cls: StudentClassTag) => void;
    readonly onOpenFullHistory: (studentId: string) => void;
    readonly onToggleDone: (student: UserProfile, markAsDone: boolean) => void;
    readonly onReleaseStudent: (student: UserProfile) => void;
}

export const StudentInspectorPanel: React.FC<StudentInspectorPanelProps> = ({
    student,
    teacherId,
    classes,
    isDone,
    onClose,
    onAddToClass,
    onRemoveFromClass,
    onOpenFullHistory,
    onToggleDone,
    onReleaseStudent,
}) => {
    const [results, setResults] = useState<TestResultRecord[]>([]);
    const [loadingResults, setLoadingResults] = useState(false);
    const [resultsError, setResultsError] = useState<string | null>(null);
    const fetchVersionRef = useRef(0);

    const loadRecentResults = useCallback(async (targetTeacherId: string, targetStudentId: string) => {
        const version = ++fetchVersionRef.current;
        setLoadingResults(true);
        setResultsError(null);

        try {
            const fetched = await getTeacherStudentResults(
                targetTeacherId,
                targetStudentId,
                undefined,
                { hasAssignmentAccess: true }
            );

            if (version !== fetchVersionRef.current) return;

            const visible = fetched
                .filter((record) =>
                    classifyTeacherResultVisibility({
                        result: record,
                        teacherId: targetTeacherId,
                        hasAssignmentAccess: true,
                    }).shouldDisplayInTeacherHistory
                )
                .sort((left, right) => (right.submittedAt || 0) - (left.submittedAt || 0))
                .slice(0, MAX_INSPECTOR_RESULTS);

            setResults(visible);
        } catch (err) {
            if (version !== fetchVersionRef.current) return;
            console.error('[StudentInspectorPanel] Failed to load recent results:', err);
            setResults([]);
            setResultsError('Could not load recent results.');
        } finally {
            if (version === fetchVersionRef.current) {
                setLoadingResults(false);
            }
        }
    }, []);

    useEffect(() => {
        if (!student || !teacherId) {
            fetchVersionRef.current += 1;
            setResults([]);
            setLoadingResults(false);
            setResultsError(null);
            return;
        }
        void loadRecentResults(teacherId, student.uid);
    }, [student, teacherId, loadRecentResults]);

    if (!student) {
        return null;
    }

    const displayName = getStudentDisplayName(student);
    const initials = getStudentInitials(student.displayName, student.email);
    const tone = getAvatarTone(student.uid);

    return (
        <TeacherContextualInspector
            open={Boolean(student)}
            title={displayName}
            subtitle={student.email || student.uid}
            headerActions={
                <span className={`ts-status-pill${isDone ? ' is-done' : ''}`}>
                    {isDone ? 'Done' : 'Active'}
                </span>
            }
            onClose={onClose}
        >
            <div className="ts-inspector-content">
                <div className="ts-inspector-profile-strip">
                    <span className={`ts-avatar ts-avatar--lg ts-avatar--${tone}`} aria-hidden="true">
                        {initials}
                    </span>
                    <div className="ts-inspector-profile-meta">
                        <span className="ts-inspector-profile-caption">
                            {classes.length === 0
                                ? 'Not enrolled in any active class'
                                : `Enrolled in ${classes.length} ${classes.length === 1 ? 'class' : 'classes'}`}
                        </span>
                        {isDone && (
                            <span className="ts-inspector-profile-note">
                                Marked Done — oversight and class memberships are preserved.
                            </span>
                        )}
                    </div>
                </div>

                {/* Classes section */}
                <section className="ts-inspector-section" aria-label="Student class memberships">
                    <div className="ts-inspector-section__head">
                        <h3>Classes</h3>
                        <button
                            type="button"
                            className="ts-mini-link"
                            onClick={() => onAddToClass(student)}
                        >
                            <IconPlus size={13} stroke={2} aria-hidden="true" />
                            <span>Add to Class</span>
                        </button>
                    </div>

                    {classes.length === 0 ? (
                        <p className="ts-inspector-empty-copy">
                            No current class memberships. Individual-course access is managed separately.
                        </p>
                    ) : (
                        <div className="ts-inspector-list">
                            {classes.map((cls) => (
                                <div key={cls.id} className="ts-membership-row">
                                    <span className="ts-membership-row__copy">
                                        <strong>{cls.name}</strong>
                                        <small>Class · {cls.classCode}</small>
                                    </span>
                                    <button
                                        type="button"
                                        className="ts-membership-row__remove"
                                        aria-label={`Remove ${displayName} from ${cls.name}`}
                                        onClick={() => onRemoveFromClass(student, cls)}
                                    >
                                        Remove
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                </section>

                {/* Bounded Recent Results section */}
                <section className="ts-inspector-section" aria-label="Recent results">
                    <div className="ts-inspector-section__head">
                        <h3>Recent results</h3>
                        <button
                            type="button"
                            className="ts-mini-link"
                            onClick={() => onOpenFullHistory(student.uid)}
                        >
                            <span>Full history</span>
                            <IconArrowUpRight size={13} stroke={1.9} aria-hidden="true" />
                        </button>
                    </div>

                    {loadingResults ? (
                        <TeacherStateBlock
                            variant="loading"
                            title="Loading recent results..."
                            compact
                        />
                    ) : resultsError ? (
                        <TeacherStateBlock
                            variant="error"
                            title={resultsError}
                            actionLabel="Retry"
                            onAction={() => {
                                if (teacherId) void loadRecentResults(teacherId, student.uid);
                            }}
                            compact
                        />
                    ) : results.length === 0 ? (
                        <p className="ts-inspector-empty-copy">
                            No recent results available yet.
                        </p>
                    ) : (
                        <div className="ts-inspector-list">
                            {results.map((record) => {
                                const scoreDisplay = typeof record.bandScore === 'number' && record.bandScore > 0
                                    ? record.bandScore.toFixed(1)
                                    : `${record.percentage ?? 0}%`;
                                return (
                                    <div key={record.resultId} className="ts-result-row">
                                        <span className="ts-result-row__copy">
                                            <strong>{record.testTitle || 'Untitled Test'}</strong>
                                            <small>
                                                {formatShortDate(record.submittedAt)} · {formatResultSkill(record.testSkill)}
                                            </small>
                                        </span>
                                        <span className="ts-result-row__score">{scoreDisplay}</span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>

                {/* Management section */}
                <section className="ts-inspector-section" aria-label="Student management">
                    <div className="ts-inspector-section__head">
                        <h3>Management</h3>
                    </div>

                    <div className="ts-inspector-actions">
                        <button
                            type="button"
                            className="ts-action-line ts-action-line--done"
                            onClick={() => onToggleDone(student, !isDone)}
                        >
                            <span>{isDone ? 'Restore to Active' : 'Mark as Done'}</span>
                            <IconArrowRight size={14} stroke={1.8} aria-hidden="true" />
                        </button>

                        <button
                            type="button"
                            className="ts-action-line ts-action-line--danger"
                            onClick={() => onReleaseStudent(student)}
                        >
                            <span>Release from my oversight</span>
                            <IconArrowRight size={14} stroke={1.8} aria-hidden="true" />
                        </button>
                    </div>
                </section>
            </div>
        </TeacherContextualInspector>
    );
};

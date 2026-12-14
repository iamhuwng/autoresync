/**
 * Release Student Modal Component
 *
 * Warm-matte LisV2 native <dialog> modal for releasing a student from teacher oversight.
 * Uses a TavrixUI ChangeSummary impact card so teachers immediately see that course
 * enrollments remain untouched while oversight is removed.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { IconAlertCircle, IconUserMinus } from '@tabler/icons-react';
import type { StudentTeacherAssignment } from '../../types/assignment.types';
import { NativeDialog, setNativeDialogAutofocus } from './NativeDialog';

export interface ReleaseStudentModalProps {
    opened: boolean;
    onClose: () => void;
    student: {
        uid: string;
        displayName: string;
        email: string;
    } | null;
    assignments: StudentTeacherAssignment[];
    currentTeacherId?: string | null;
    onConfirm: (assignmentIds: string[]) => Promise<void>;
}

function getInitials(name: string, email: string): string {
    const source = (name || email || 'S').trim();
    const parts = source.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
        return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return source.slice(0, 2).toUpperCase();
}

export const ReleaseStudentModal: React.FC<ReleaseStudentModalProps> = ({
    opened,
    onClose,
    student,
    assignments,
    currentTeacherId,
    onConfirm,
}) => {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const relevantAssignments = useMemo(
        () =>
            currentTeacherId
                ? assignments.filter((a) => a.teacherId === currentTeacherId && a.status === 'active')
                : assignments.filter((a) => a.status === 'active'),
        [assignments, currentTeacherId]
    );

    const courseCount = useMemo(() => {
        const courseIds = new Set<string>();
        for (const item of relevantAssignments) {
            for (const courseId of item.coursesEnrolled ?? []) {
                courseIds.add(courseId);
            }
        }
        return courseIds.size;
    }, [relevantAssignments]);

    useEffect(() => {
        setError(null);
        setLoading(false);
    }, [opened, student?.uid]);

    const handleConfirm = async () => {
        if (!student || relevantAssignments.length === 0) return;

        setLoading(true);
        setError(null);

        try {
            const assignmentIds = relevantAssignments.map((a) => a.id);
            await onConfirm(assignmentIds);
            onClose();
        } catch (err) {
            console.error('Error in release modal:', err);
            setError(err instanceof Error ? err.message : 'Failed to release student');
        } finally {
            setLoading(false);
        }
    };

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title="Release Student"
            icon={
                <span className="assignment-dialog__icon-badge assignment-dialog__icon-badge--warm" aria-hidden="true">
                    <IconUserMinus size={17} stroke={1.9} />
                </span>
            }
            size="sm"
            busy={loading}
            closeOnBackdropClick={false}
            footerEndAligned
            footer={
                <>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--secondary"
                        onClick={onClose}
                        disabled={loading}
                        ref={setNativeDialogAutofocus}
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--warning"
                        onClick={handleConfirm}
                        disabled={relevantAssignments.length === 0 || loading}
                    >
                        {loading ? 'Releasing...' : 'Confirm Release'}
                    </button>
                </>
            }
        >
            {student && (
                <>
                    <div className="td-person-strip">
                        <span className="td-avatar td-avatar--warm" aria-hidden="true">
                            {getInitials(student.displayName, student.email)}
                        </span>
                        <div className="td-person-strip__meta">
                            <span className="td-person-strip__name">
                                {student.displayName || student.email}
                            </span>
                            {student.displayName && student.email ? (
                                <span className="td-person-strip__sub">{student.email}</span>
                            ) : null}
                        </div>
                    </div>

                    <div className="td-change-summary" aria-label="Impact summary">
                        <div className="td-change-summary__head">
                            <span>What changes</span>
                            <span>Oversight only</span>
                        </div>
                        <div className="td-change-summary__row">
                            <span className="td-change-summary__label">
                                {currentTeacherId ? 'Your oversight' : 'Teacher assignments'}
                            </span>
                            <span className="td-change-summary__val is-warn">
                                {relevantAssignments.length > 1 && !currentTeacherId
                                    ? `${relevantAssignments.length} active → Removed`
                                    : 'Active → Removed'}
                            </span>
                        </div>
                        <div className="td-change-summary__row">
                            <span className="td-change-summary__label">Course enrollments</span>
                            <span className="td-change-summary__val is-neutral">
                                {courseCount > 0 ? `${courseCount} active · Unchanged` : 'Unchanged'}
                            </span>
                        </div>
                    </div>

                    <p className="assignment-dialog__checkbox-hint">
                        This removes teacher oversight only and does not automatically unenroll the student from courses.
                    </p>
                </>
            )}

            {relevantAssignments.length > 1 && !currentTeacherId && (
                <div className="assignment-dialog__alert assignment-dialog__alert--warning" role="status">
                    <IconAlertCircle size={16} className="assignment-dialog__alert-icon" aria-hidden="true" />
                    <span>
                        This student is assigned to {relevantAssignments.length} teachers. Releasing will remove all
                        these assignments.
                    </span>
                </div>
            )}

            {error && (
                <div className="assignment-dialog__alert assignment-dialog__alert--error" role="alert">
                    <IconAlertCircle size={16} className="assignment-dialog__alert-icon" aria-hidden="true" />
                    <span>{error}</span>
                </div>
            )}
        </NativeDialog>
    );
};

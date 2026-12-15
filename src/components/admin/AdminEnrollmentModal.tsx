import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { IconAlertCircle, IconSearch } from '@tabler/icons-react';
import { enrollStudentInCourse } from '../../services/enrollmentManager';
import { getAllUsersSecure } from '../../services/userService';
import { useSecureService } from '../../hooks/useSecureService';
import type { Course } from '../../types/course.types';
import type { UserProfile } from '../../types/user.types';
import { NativeDialog } from '../assignment/NativeDialog';
import { toast } from '../modern/ToastNotification';
import './admin-warm-matte.css';

interface AdminEnrollmentModalProps {
    opened: boolean;
    onClose: () => void;
    course: Course | null;
    onSuccess: () => void;
}

export const AdminEnrollmentModal: React.FC<AdminEnrollmentModalProps> = ({
    opened,
    onClose,
    course,
    onSuccess,
}) => {
    const { authContext } = useSecureService();
    const authContextRef = useRef(authContext);
    authContextRef.current = authContext;
    const loadRequestIdRef = useRef(0);
    const searchInputId = useId();
    const [students, setStudents] = useState<UserProfile[]>([]);
    const [selectedStudents, setSelectedStudents] = useState<string[]>([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [loadingStudents, setLoadingStudents] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const courseId = course?.id ?? null;

    useEffect(() => {
        const requestId = ++loadRequestIdRef.current;

        setSelectedStudents([]);
        setSearchQuery('');
        setError(null);

        if (!opened) {
            setLoadingStudents(false);
            return;
        }

        const loadStudents = async () => {
            setLoadingStudents(true);
            try {
                // Use secure version with auth context (PRD-0016 Task 3.11)
                const allUsers = await getAllUsersSecure(authContextRef.current);
                if (loadRequestIdRef.current !== requestId) return;
                setStudents(allUsers.filter((u) => u.role === 'student') as UserProfile[]);
            } catch (err) {
                if (loadRequestIdRef.current !== requestId) return;
                console.error('Error loading students for enrollment:', err);
                setError('Failed to load students');
                toast.error('Failed to load students');
            } finally {
                if (loadRequestIdRef.current === requestId) {
                    setLoadingStudents(false);
                }
            }
        };

        void loadStudents();

        return () => {
            loadRequestIdRef.current += 1;
        };
    }, [opened, courseId]);

    const filteredStudents = useMemo(() => {
        const query = searchQuery.trim().toLowerCase();
        if (!query) return students;
        return students.filter((student) => {
            const name = (student.displayName || '').toLowerCase();
            const email = (student.email || '').toLowerCase();
            return name.includes(query) || email.includes(query);
        });
    }, [students, searchQuery]);

    const toggleStudent = (uid: string) => {
        setSelectedStudents((prev) =>
            prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
        );
    };

    const handleEnroll = async () => {
        if (!course || selectedStudents.length === 0) return;

        setLoading(true);
        setError(null);

        try {
            const results = await Promise.all(
                selectedStudents.map((studentId) =>
                    enrollStudentInCourse(studentId, course.id, 'individual')
                )
            );

            const failures = results.filter((r) => !r.success);

            if (failures.length > 0) {
                const message = `Failed to enroll ${failures.length} student(s)`;
                setError(message);
                toast.error(message);
            } else {
                toast.success(`Enrolled ${selectedStudents.length} student(s) in "${course.name}".`);
                onSuccess();
                onClose();
            }
        } catch (err) {
            const message = 'An unexpected error occurred while enrolling students';
            setError(message);
            toast.error(message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title={`Enroll Students in "${course?.name ?? ''}"`}
            size="md"
            busy={loading}
            footerEndAligned
            footer={
                <div className="admin-wm-root admin-wm-group admin-wm-group--end">
                    <button
                        type="button"
                        className="admin-wm-btn admin-wm-btn--subtle"
                        onClick={onClose}
                        disabled={loading}
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="admin-wm-btn admin-wm-btn--primary"
                        onClick={handleEnroll}
                        disabled={loading || selectedStudents.length === 0}
                    >
                        {loading
                            ? 'Enrolling...'
                            : `Enroll ${selectedStudents.length} student(s)`}
                    </button>
                </div>
            }
        >
            <div className="admin-wm-root admin-wm-stack">
                {error && (
                    <div className="admin-wm-alert admin-wm-alert--error" role="alert">
                        <div className="admin-wm-group admin-wm-group--nowrap">
                            <IconAlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
                            <span>{error}</span>
                        </div>
                    </div>
                )}

                <div className="admin-wm-field">
                    <div className="admin-wm-group admin-wm-group--between">
                        <label htmlFor={searchInputId} className="admin-wm-label">
                            Select Students
                        </label>
                        {selectedStudents.length > 0 && (
                            <div className="admin-wm-group" style={{ gap: '8px' }}>
                                <span className="admin-wm-badge admin-wm-badge--sage">
                                    {selectedStudents.length} selected
                                </span>
                                <button
                                    type="button"
                                    className="admin-wm-btn admin-wm-btn--subtle admin-wm-btn--sm"
                                    onClick={() => setSelectedStudents([])}
                                    disabled={loading}
                                >
                                    Clear
                                </button>
                            </div>
                        )}
                    </div>

                    <div className="admin-wm-input-wrap">
                        <span className="admin-wm-input-icon" aria-hidden="true">
                            <IconSearch size={15} />
                        </span>
                        <input
                            id={searchInputId}
                            type="search"
                            className="admin-wm-input admin-wm-input--with-icon"
                            placeholder="Choose students to enroll..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.currentTarget.value)}
                            disabled={loading}
                        />
                    </div>
                </div>

                <div
                    className="admin-wm-checklist"
                    role="group"
                    aria-label="Available students"
                >
                    {loadingStudents ? (
                        <div className="admin-wm-empty" style={{ padding: '20px' }} role="status">
                            <span className="admin-wm-spinner" aria-hidden="true" />
                        </div>
                    ) : filteredStudents.length === 0 ? (
                        <div className="admin-wm-muted" style={{ padding: '14px', textAlign: 'center' }}>
                            No students found
                        </div>
                    ) : (
                        filteredStudents.map((student) => {
                            const checked = selectedStudents.includes(student.uid);
                            return (
                                <label key={student.uid} className="admin-wm-checklist-item">
                                    <input
                                        type="checkbox"
                                        checked={checked}
                                        disabled={loading}
                                        onChange={() => toggleStudent(student.uid)}
                                    />
                                    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                                        <span>{student.displayName || student.email}</span>{' '}
                                        <span className="admin-wm-dim">({student.email})</span>
                                    </span>
                                </label>
                            );
                        })
                    )}
                </div>
            </div>
        </NativeDialog>
    );
};

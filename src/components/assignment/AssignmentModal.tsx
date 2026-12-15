/**
 * Assignment Modal Component
 *
 * Warm-Matte native <dialog> modal handling student-teacher assignments in two modes:
 * 1. assign-to-teacher: Assign a single student to a teacher
 * 2. assign-students: Assign multiple students to a teacher
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import { IconAlertCircle, IconSearch, IconUserPlus, IconUsers, IconX } from '@tabler/icons-react';
import { createAssignment } from '../../services/assignmentManager';
import { NativeDialog, setNativeDialogAutofocus } from './NativeDialog';
import '../admin/admin-warm-matte.css';

export interface AssignmentTeacherOption {
    value: string;
    label: string;
    email?: string;
    photoURL?: string | null;
    avatarUrl?: string | null;
}

export interface AssignmentSelectOption {
    value: string;
    label: string;
}

export interface AssignmentModalProps {
    opened: boolean;
    onClose: () => void;
    mode: 'assign-to-teacher' | 'assign-students';
    // For assign-to-teacher mode
    student?: {
        uid: string;
        displayName?: string;
        email: string;
    };
    // For assign-students mode
    teacher?: {
        uid: string;
        displayName?: string;
        email: string;
    };
    // Available options
    teachers: AssignmentTeacherOption[];
    students: AssignmentSelectOption[];
    courses?: AssignmentSelectOption[];
    // Callbacks
    onSuccess: () => void;
    currentUserId: string; // Admin who is making the assignment
}

function getInitials(name?: string, email?: string): string {
    const source = (name || email || '?').trim();
    const parts = source.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
        return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return source.slice(0, 2).toUpperCase();
}

interface SearchableChecklistProps {
    label: string;
    placeholder: string;
    options: AssignmentSelectOption[];
    value: string[];
    onChange: (nextValue: string[]) => void;
    query: string;
    onQueryChange: (nextQuery: string) => void;
    disabled?: boolean;
    required?: boolean;
    description?: string;
    autoFocusSearch?: boolean;
}

const SearchableChecklist: React.FC<SearchableChecklistProps> = ({
    label,
    placeholder,
    options,
    value,
    onChange,
    query,
    onQueryChange,
    disabled = false,
    required = false,
    description,
    autoFocusSearch = false,
}) => {
    const searchId = useId();

    const selectedSet = useMemo(() => new Set(value), [value]);
    const optionMap = useMemo(() => {
        const map = new Map<string, AssignmentSelectOption>();
        options.forEach((opt) => map.set(opt.value, opt));
        return map;
    }, [options]);

    const filteredOptions = useMemo(() => {
        const trimmed = query.trim().toLowerCase();
        if (!trimmed) return options;
        return options.filter(
            (opt) =>
                opt.label.toLowerCase().includes(trimmed) ||
                opt.value.toLowerCase().includes(trimmed)
        );
    }, [options, query]);

    const toggleOption = (optionValue: string) => {
        if (disabled) return;
        if (selectedSet.has(optionValue)) {
            onChange(value.filter((item) => item !== optionValue));
        } else {
            onChange([...value, optionValue]);
        }
    };

    const removeOption = (optionValue: string) => {
        if (disabled) return;
        onChange(value.filter((item) => item !== optionValue));
    };

    return (
        <div className="assignment-dialog__field">
            <div className="admin-wm-group admin-wm-group--between" style={{ gap: '8px' }}>
                <label htmlFor={searchId} className="assignment-dialog__label">
                    {label}
                    {required && <span aria-hidden="true"> *</span>}
                </label>
                {description && <span className="admin-wm-dim">{description}</span>}
            </div>

            {value.length > 0 && (
                <div
                    className="admin-wm-group"
                    role="list"
                    aria-label={`Selected ${label.toLowerCase()}`}
                    style={{ gap: '6px' }}
                >
                    {value.map((selectedId) => {
                        const opt = optionMap.get(selectedId);
                        const chipLabel = opt?.label ?? selectedId;
                        return (
                            <span
                                key={selectedId}
                                role="listitem"
                                className="admin-wm-badge admin-wm-badge--sage"
                                style={{ paddingRight: '4px' }}
                            >
                                <span>{chipLabel}</span>
                                <button
                                    type="button"
                                    onClick={() => removeOption(selectedId)}
                                    disabled={disabled}
                                    aria-label={`Remove ${chipLabel}`}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        border: 'none',
                                        background: 'transparent',
                                        color: 'inherit',
                                        cursor: disabled ? 'not-allowed' : 'pointer',
                                        padding: '2px',
                                        borderRadius: '999px',
                                    }}
                                >
                                    <IconX size={12} aria-hidden="true" />
                                </button>
                            </span>
                        );
                    })}
                </div>
            )}

            <div className="admin-wm-input-wrap">
                <span className="admin-wm-input-icon" aria-hidden="true">
                    <IconSearch size={15} />
                </span>
                <input
                    id={searchId}
                    ref={autoFocusSearch ? setNativeDialogAutofocus : undefined}
                    type="search"
                    className="admin-wm-input admin-wm-input--with-icon"
                    placeholder={placeholder}
                    value={query}
                    onChange={(e) => onQueryChange(e.target.value)}
                    disabled={disabled}
                />
            </div>

            <div
                className="admin-wm-checklist"
                role="group"
                aria-label={`${label} options`}
            >
                {options.length === 0 ? (
                    <div className="admin-wm-muted" style={{ padding: '10px 8px', textAlign: 'center' }}>
                        No options available
                    </div>
                ) : filteredOptions.length === 0 ? (
                    <div className="admin-wm-muted" style={{ padding: '10px 8px', textAlign: 'center' }}>
                        No matches for &ldquo;{query.trim()}&rdquo;
                    </div>
                ) : (
                    filteredOptions.map((opt) => {
                        const checked = selectedSet.has(opt.value);
                        return (
                            <label key={opt.value} className="admin-wm-checklist-item">
                                <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleOption(opt.value)}
                                    disabled={disabled}
                                    style={{ accentColor: 'var(--admin-accent, #3f6a58)' }}
                                />
                                <span>{opt.label}</span>
                            </label>
                        );
                    })
                )}
            </div>
        </div>
    );
};

interface TeacherOptionAvatarProps {
    teacher: AssignmentTeacherOption;
}

const TeacherOptionAvatar: React.FC<TeacherOptionAvatarProps> = ({ teacher }) => {
    const [failed, setFailed] = useState(false);
    const src = teacher.avatarUrl || teacher.photoURL || undefined;

    return (
        <span className="admin-wm-avatar" aria-hidden="true">
            {src && !failed ? (
                <img src={src} alt="" onError={() => setFailed(true)} />
            ) : (
                teacher.label.trim().charAt(0).toUpperCase() || '?'
            )}
        </span>
    );
};

export const AssignmentModal: React.FC<AssignmentModalProps> = ({
    opened,
    onClose,
    mode,
    student,
    teacher,
    teachers,
    students,
    courses = [],
    onSuccess,
    currentUserId,
}) => {
    const teacherSelectId = useId();
    const teacherFilterId = useId();
    const enrollCheckboxId = useId();

    // Form state
    const [selectedTeacher, setSelectedTeacher] = useState<string | null>(null);
    const [teacherSearch, setTeacherSearch] = useState('');
    const [selectedStudents, setSelectedStudents] = useState<string[]>([]);
    const [studentSearch, setStudentSearch] = useState('');
    const [selectedCourses, setSelectedCourses] = useState<string[]>([]);
    const [courseSearch, setCourseSearch] = useState('');
    const [enrollInCourses, setEnrollInCourses] = useState(false);

    // UI state
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const studentUid = student?.uid;
    const teacherUid = teacher?.uid;

    // Reset target-dependent form state when modal closes/reopens or target/mode changes while mounted
    useEffect(() => {
        setSelectedTeacher(null);
        setTeacherSearch('');
        setSelectedStudents([]);
        setStudentSearch('');
        setSelectedCourses([]);
        setCourseSearch('');
        setEnrollInCourses(false);
        setError(null);
    }, [opened, mode, studentUid, teacherUid]);

    const filteredTeachers = useMemo(() => {
        const trimmed = teacherSearch.trim().toLowerCase();
        if (!trimmed) return teachers;
        return teachers.filter(
            (t) =>
                t.label.toLowerCase().includes(trimmed) ||
                (t.email && t.email.toLowerCase().includes(trimmed))
        );
    }, [teachers, teacherSearch]);

    const handleSubmit = async () => {
        setError(null);
        setLoading(true);

        // Validate currentUserId (assignedBy) is present
        if (!currentUserId) {
            setError(
                'Authentication error: Unable to determine admin user. Please refresh the page and try again.'
            );
            setLoading(false);
            return;
        }

        try {
            if (mode === 'assign-to-teacher') {
                if (!student || !selectedTeacher) {
                    setError('Please select a teacher');
                    setLoading(false);
                    return;
                }

                if (!student.uid) {
                    setError('Error: Student ID is missing. Please refresh and try again.');
                    console.error('[AssignmentModal] student.uid is missing:', student);
                    setLoading(false);
                    return;
                }

                const result = await createAssignment(
                    student.uid,
                    selectedTeacher,
                    currentUserId,
                    enrollInCourses ? selectedCourses : undefined
                );

                if (!result.success) {
                    setError(result.error || 'Failed to create assignment');
                    setLoading(false);
                    return;
                }

                onSuccess();
                onClose();
            } else {
                if (!teacher || selectedStudents.length === 0) {
                    setError('Please select at least one student');
                    setLoading(false);
                    return;
                }

                const results = await Promise.all(
                    selectedStudents.map((studentId) =>
                        createAssignment(
                            studentId,
                            teacher.uid,
                            currentUserId,
                            enrollInCourses ? selectedCourses : undefined
                        )
                    )
                );

                const failures = results.filter((r) => !r.success);
                if (failures.length > 0) {
                    setError(
                        `Failed to assign ${failures.length} student(s). ${failures[0].error || ''}`
                    );
                    setLoading(false);
                    return;
                }

                onSuccess();
                onClose();
            }
        } catch (err) {
            console.error('Error creating assignment:', err);
            setError(err instanceof Error ? err.message : 'An unexpected error occurred');
        } finally {
            setLoading(false);
        }
    };

    const title =
        mode === 'assign-to-teacher'
            ? 'Assign Student to Teacher'
            : 'Assign Students to Teacher';

    const isSubmitDisabled =
        loading ||
        (mode === 'assign-to-teacher' ? !selectedTeacher : selectedStudents.length === 0);

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title={title}
            closeLabel="Close dialog"
            icon={
                <span
                    className="assignment-dialog__icon-badge assignment-dialog__icon-badge--sage"
                    aria-hidden="true"
                >
                    {mode === 'assign-to-teacher' ? (
                        <IconUserPlus size={18} stroke={1.9} />
                    ) : (
                        <IconUsers size={18} stroke={1.9} />
                    )}
                </span>
            }
            size="md"
            busy={loading}
            footerEndAligned
            footer={
                <>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--secondary"
                        onClick={onClose}
                        disabled={loading}
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="assignment-dialog__btn assignment-dialog__btn--primary"
                        onClick={() => void handleSubmit()}
                        disabled={isSubmitDisabled}
                        aria-busy={loading || undefined}
                    >
                        {mode === 'assign-to-teacher'
                            ? 'Assign Student'
                            : `Assign ${selectedStudents.length} Student(s)`}
                    </button>
                </>
            }
        >
            <div className="admin-wm-root admin-wm-stack" style={{ gap: '0.95rem' }}>
                {/* Context banner */}
                {mode === 'assign-to-teacher' && student && (
                    <div className="td-person-strip">
                        <span className="td-avatar" aria-hidden="true">
                            {getInitials(student.displayName, student.email)}
                        </span>
                        <div className="td-person-strip__meta">
                            <span className="td-person-strip__name">
                                <strong>Student:</strong> {student.displayName || student.email}
                            </span>
                            {student.displayName && student.email && (
                                <span className="td-person-strip__sub">{student.email}</span>
                            )}
                        </div>
                    </div>
                )}

                {mode === 'assign-students' && teacher && (
                    <div className="td-person-strip">
                        <span className="td-avatar" aria-hidden="true">
                            {getInitials(teacher.displayName, teacher.email)}
                        </span>
                        <div className="td-person-strip__meta">
                            <span className="td-person-strip__name">
                                <strong>Teacher:</strong> {teacher.displayName || teacher.email}
                            </span>
                            {teacher.displayName && teacher.email && (
                                <span className="td-person-strip__sub">{teacher.email}</span>
                            )}
                        </div>
                    </div>
                )}

                {/* Error Alert */}
                {error && (
                    <div
                        className="assignment-dialog__alert assignment-dialog__alert--error"
                        role="alert"
                    >
                        <IconAlertCircle
                            size={16}
                            className="assignment-dialog__alert-icon"
                            aria-hidden="true"
                        />
                        <span>{error}</span>
                    </div>
                )}

                {/* Selection Fields */}
                {mode === 'assign-to-teacher' ? (
                    <div className="assignment-dialog__field">
                        <label htmlFor={teacherSelectId} className="assignment-dialog__label">
                            Select Teacher <span aria-hidden="true">*</span>
                        </label>
                        <select
                            id={teacherSelectId}
                            ref={setNativeDialogAutofocus}
                            className="assignment-dialog__select"
                            value={selectedTeacher ?? ''}
                            onChange={(e) => {
                                setSelectedTeacher(e.target.value || null);
                                if (error) setError(null);
                            }}
                            disabled={loading}
                            required
                        >
                            <option value="">Choose a teacher to assign this student to</option>
                            {teachers.map((t) => (
                                <option key={t.value} value={t.value}>
                                    {t.label}
                                </option>
                            ))}
                        </select>

                        {teachers.length > 0 && (
                            <div className="admin-wm-stack admin-wm-stack--sm" style={{ marginTop: '4px' }}>
                                <div className="admin-wm-input-wrap">
                                    <span className="admin-wm-input-icon" aria-hidden="true">
                                        <IconSearch size={15} />
                                    </span>
                                    <input
                                        id={teacherFilterId}
                                        type="search"
                                        className="admin-wm-input admin-wm-input--with-icon"
                                        placeholder="Filter teachers by name or email..."
                                        aria-label="Filter teachers"
                                        value={teacherSearch}
                                        onChange={(e) => setTeacherSearch(e.target.value)}
                                        disabled={loading}
                                    />
                                </div>

                                <div
                                    className="td-card-list"
                                    role="list"
                                    aria-label="Select Teacher options"
                                >
                                    {filteredTeachers.length === 0 ? (
                                        <div
                                            className="admin-wm-muted"
                                            style={{ padding: '10px 8px', textAlign: 'center' }}
                                        >
                                            No matching teachers
                                        </div>
                                    ) : (
                                        filteredTeachers.map((item) => {
                                            const isSelected = selectedTeacher === item.value;
                                            return (
                                                <div key={item.value} role="listitem">
                                                    <button
                                                        type="button"
                                                        className={`td-card-row${isSelected ? ' is-selected' : ''}`}
                                                        aria-pressed={isSelected}
                                                        disabled={loading}
                                                        onClick={() => {
                                                            setSelectedTeacher(item.value);
                                                            if (error) setError(null);
                                                        }}
                                                    >
                                                        <div
                                                            className="admin-wm-group admin-wm-group--nowrap"
                                                            style={{ gap: '10px', minWidth: 0, flex: 1 }}
                                                        >
                                                            <TeacherOptionAvatar teacher={item} />
                                                            <div style={{ minWidth: 0 }}>
                                                                <div className="td-card-row__title">
                                                                    {item.label}
                                                                </div>
                                                                {item.email && (
                                                                    <div className="admin-wm-dim">
                                                                        {item.email}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                        {isSelected && (
                                                            <span className="td-card-row__badge td-card-row__badge--sage">
                                                                Selected
                                                            </span>
                                                        )}
                                                    </button>
                                                </div>
                                            );
                                        })
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                ) : (
                    <SearchableChecklist
                        label="Select Students"
                        placeholder="Choose students to assign to this teacher"
                        options={students}
                        value={selectedStudents}
                        onChange={(next) => {
                            setSelectedStudents(next);
                            if (error) setError(null);
                        }}
                        query={studentSearch}
                        onQueryChange={setStudentSearch}
                        disabled={loading}
                        required
                        description={`${selectedStudents.length} student(s) selected`}
                        autoFocusSearch
                    />
                )}

                {/* Optional Course Enrollment */}
                {courses.length > 0 && (
                    <>
                        <div className="assignment-dialog__divider">Optional</div>

                        <label htmlFor={enrollCheckboxId} className="assignment-dialog__checkbox-row">
                            <input
                                id={enrollCheckboxId}
                                type="checkbox"
                                checked={enrollInCourses}
                                onChange={(e) => setEnrollInCourses(e.currentTarget.checked)}
                                disabled={loading}
                            />
                            <span>
                                <strong>Also enroll in courses</strong>
                                <span className="assignment-dialog__checkbox-hint">
                                    Automatically enroll the student(s) in selected courses
                                </span>
                            </span>
                        </label>

                        {enrollInCourses && (
                            <SearchableChecklist
                                label="Select Courses"
                                placeholder="Choose courses for enrollment"
                                options={courses}
                                value={selectedCourses}
                                onChange={setSelectedCourses}
                                query={courseSearch}
                                onQueryChange={setCourseSearch}
                                disabled={loading}
                            />
                        )}
                    </>
                )}
            </div>
        </NativeDialog>
    );
};

export default AssignmentModal;

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    IconArrowUpRight,
    IconDots,
} from '@tabler/icons-react';
import type { UserProfile } from '../../services/userService';
import type {
    StudentClassTag,
} from '../../hooks/admin/useTeacherStudentRoster';
import type { TeacherClassWithMembers } from '../../services/classManager';
import {
    getAvatarTone,
    getStudentDisplayName,
    getStudentInitials,
    type StudentGroupingMode,
    type StudentLayoutMode,
} from './studentPresentation';

export interface StudentsRosterViewProps {
    readonly students: UserProfile[];
    readonly classes: TeacherClassWithMembers[];
    readonly classesByStudent: Record<string, StudentClassTag[]>;
    readonly doneStudentIds: Record<string, number>;
    readonly grouping: StudentGroupingMode;
    readonly layout: StudentLayoutMode;
    readonly selectionMode: boolean;
    readonly selectedIds: Set<string>;
    readonly inspectedStudentId: string | null;
    readonly onInspectStudent: (student: UserProfile) => void;
    readonly onToggleSelectStudent: (studentId: string) => void;
    readonly onAddToClass: (student: UserProfile) => void;
    readonly onToggleDone: (student: UserProfile, markAsDone: boolean) => void;
    readonly onReleaseStudent: (student: UserProfile) => void;
}

interface RowActionsMenuProps {
    readonly student: UserProfile;
    readonly isDone: boolean;
    readonly isOpen: boolean;
    readonly onToggleOpen: () => void;
    readonly onClose: () => void;
    readonly onInspect: () => void;
    readonly onAddToClass: () => void;
    readonly onToggleDone: () => void;
    readonly onRelease: () => void;
}

const RowActionsMenu: React.FC<RowActionsMenuProps> = ({
    student,
    isDone,
    isOpen,
    onToggleOpen,
    onClose,
    onInspect,
    onAddToClass,
    onToggleDone,
    onRelease,
}) => {
    const label = getStudentDisplayName(student);
    const wrapRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!isOpen) return;
        const handleOutside = (event: MouseEvent) => {
            if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
                onClose();
            }
        };
        const handleKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                onClose();
            }
        };
        document.addEventListener('mousedown', handleOutside);
        document.addEventListener('keydown', handleKey);
        return () => {
            document.removeEventListener('mousedown', handleOutside);
            document.removeEventListener('keydown', handleKey);
        };
    }, [isOpen, onClose]);

    return (
        <div
            className="ts-row-menu"
            ref={wrapRef}
            onClick={(event) => event.stopPropagation()}
        >
            <button
                type="button"
                className="ts-dots-btn"
                aria-label={`Actions for ${label}`}
                aria-expanded={isOpen}
                aria-haspopup="menu"
                onClick={onToggleOpen}
            >
                <IconDots size={16} stroke={1.8} aria-hidden="true" />
            </button>
            {isOpen && (
                <div className="ts-row-menu__list" role="menu">
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            onClose();
                            onInspect();
                        }}
                    >
                        View student details
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            onClose();
                            onAddToClass();
                        }}
                    >
                        Add to Class
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                            onClose();
                            onToggleDone();
                        }}
                    >
                        {isDone ? 'Restore to Active' : 'Mark as Done'}
                    </button>
                    <button
                        type="button"
                        role="menuitem"
                        className="is-danger"
                        onClick={() => {
                            onClose();
                            onRelease();
                        }}
                    >
                        Release from my oversight
                    </button>
                </div>
            )}
        </div>
    );
};

export const StudentsRosterView: React.FC<StudentsRosterViewProps> = ({
    students,
    classes,
    classesByStudent,
    doneStudentIds,
    grouping,
    layout,
    selectionMode,
    selectedIds,
    inspectedStudentId,
    onInspectStudent,
    onToggleSelectStudent,
    onAddToClass,
    onToggleDone,
    onReleaseStudent,
}) => {
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);

    const groupedByClass = useMemo(() => {
        if (grouping !== 'class') return [];
        const activeClasses = classes.filter((cls) => cls.status !== 'archived');
        const groups: Array<{ id: string; title: string; subtitle: string; members: UserProfile[] }> = [];

        activeClasses.forEach((cls) => {
            const memberSet = new Set(cls.studentIds);
            const members = students.filter((student) => memberSet.has(student.uid));
            if (members.length > 0) {
                groups.push({
                    id: cls.id,
                    title: cls.name,
                    subtitle: `${members.length} ${members.length === 1 ? 'student' : 'students'} · membership count`,
                    members,
                });
            }
        });

        const unassigned = students.filter(
            (student) => (classesByStudent[student.uid] || []).length === 0
        );
        if (unassigned.length > 0) {
            groups.push({
                id: '__unassigned__',
                title: 'Unassigned',
                subtitle: `${unassigned.length} ${unassigned.length === 1 ? 'student' : 'students'}`,
                members: unassigned,
            });
        }
        return groups;
    }, [grouping, classes, students, classesByStudent]);

    const renderRow = (student: UserProfile, keyPrefix: string) => {
        const displayName = getStudentDisplayName(student);
        const initials = getStudentInitials(student.displayName, student.email);
        const tone = getAvatarTone(student.uid);
        const studentClasses = classesByStudent[student.uid] || [];
        const isDone = Boolean(doneStudentIds[student.uid]);
        const isSelected = selectedIds.has(student.uid);
        const isInspected = inspectedStudentId === student.uid;
        const rowKey = `${keyPrefix}-${student.uid}`;

        const handleRowActivate = () => {
            if (selectionMode) {
                onToggleSelectStudent(student.uid);
            } else {
                onInspectStudent(student);
            }
        };

        return (
            <article
                key={rowKey}
                className={`ts-student-row${isInspected ? ' is-inspected' : ''}${isSelected ? ' is-selected' : ''}`}
                tabIndex={0}
                aria-label={`Student ${displayName}`}
                onClick={handleRowActivate}
                onKeyDown={(event) => {
                    if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        handleRowActivate();
                    }
                }}
            >
                {selectionMode && (
                    <input
                        type="checkbox"
                        className="ts-selection-check"
                        checked={isSelected}
                        aria-label={`Select ${displayName}`}
                        onClick={(event) => event.stopPropagation()}
                        onChange={() => onToggleSelectStudent(student.uid)}
                    />
                )}

                <div className="ts-student-identity">
                    <span className={`ts-avatar ts-avatar--${tone}`} aria-hidden="true">
                        {initials}
                    </span>
                    <span className="ts-identity-copy">
                        <strong>{displayName}</strong>
                        <small>{student.email || student.uid}</small>
                    </span>
                </div>

                <div className="ts-class-chips">
                    {studentClasses.length > 0 ? (
                        studentClasses.map((cls) => (
                            <span key={cls.id} className="ts-class-chip">
                                {cls.name}
                            </span>
                        ))
                    ) : (
                        <span className="ts-class-chip ts-class-chip--quiet">Unassigned</span>
                    )}
                    {isDone && (
                        <span className="ts-class-chip ts-class-chip--done">Done</span>
                    )}
                </div>

                {!selectionMode && (
                    <RowActionsMenu
                        student={student}
                        isDone={isDone}
                        isOpen={openMenuId === rowKey}
                        onToggleOpen={() => setOpenMenuId((prev) => (prev === rowKey ? null : rowKey))}
                        onClose={() => setOpenMenuId(null)}
                        onInspect={() => onInspectStudent(student)}
                        onAddToClass={() => onAddToClass(student)}
                        onToggleDone={() => onToggleDone(student, !isDone)}
                        onRelease={() => onReleaseStudent(student)}
                    />
                )}
            </article>
        );
    };

    if (grouping === 'class') {
        return (
            <div className="ts-class-groups" data-testid="students-class-groups">
                {groupedByClass.map((group) => (
                    <details key={group.id} className="ts-class-group" open>
                        <summary className="ts-class-group__summary">
                            <strong>{group.title}</strong>
                            <span>{group.subtitle}</span>
                        </summary>
                        <div className={`ts-roster-list${selectionMode ? ' is-selection-mode' : ''}`}>
                            {group.members.map((student) => renderRow(student, group.id))}
                        </div>
                    </details>
                ))}
                <p className="ts-group-caption">
                    A student can appear in more than one class group; group counts reflect class memberships.
                </p>
            </div>
        );
    }

    if (layout === 'cards') {
        return (
            <div className="ts-card-grid" data-testid="students-card-grid">
                {students.map((student) => {
                    const displayName = getStudentDisplayName(student);
                    const initials = getStudentInitials(student.displayName, student.email);
                    const tone = getAvatarTone(student.uid);
                    const studentClasses = classesByStudent[student.uid] || [];
                    const isDone = Boolean(doneStudentIds[student.uid]);
                    const isSelected = selectedIds.has(student.uid);
                    const isInspected = inspectedStudentId === student.uid;

                    return (
                        <article
                            key={student.uid}
                            className={`ts-student-card${isInspected ? ' is-inspected' : ''}${isSelected ? ' is-selected' : ''}`}
                            tabIndex={0}
                            aria-label={`Student ${displayName}`}
                            onClick={() => {
                                if (selectionMode) {
                                    onToggleSelectStudent(student.uid);
                                } else {
                                    onInspectStudent(student);
                                }
                            }}
                            onKeyDown={(event) => {
                                if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                                    event.preventDefault();
                                    if (selectionMode) {
                                        onToggleSelectStudent(student.uid);
                                    } else {
                                        onInspectStudent(student);
                                    }
                                }
                            }}
                        >
                            <div className="ts-student-card__head">
                                <div className="ts-student-identity">
                                    {selectionMode && (
                                        <input
                                            type="checkbox"
                                            className="ts-selection-check"
                                            checked={isSelected}
                                            aria-label={`Select ${displayName}`}
                                            onClick={(event) => event.stopPropagation()}
                                            onChange={() => onToggleSelectStudent(student.uid)}
                                        />
                                    )}
                                    <span className={`ts-avatar ts-avatar--${tone}`} aria-hidden="true">
                                        {initials}
                                    </span>
                                    <span className="ts-identity-copy">
                                        <strong>{displayName}</strong>
                                        <small>{student.email || student.uid}</small>
                                    </span>
                                </div>
                            </div>

                            <div className="ts-class-chips">
                                {studentClasses.length > 0 ? (
                                    studentClasses.map((cls) => (
                                        <span key={cls.id} className="ts-class-chip">
                                            {cls.name}
                                        </span>
                                    ))
                                ) : (
                                    <span className="ts-class-chip ts-class-chip--quiet">Unassigned</span>
                                )}
                                {isDone && (
                                    <span className="ts-class-chip ts-class-chip--done">Done</span>
                                )}
                            </div>

                            <div className="ts-student-card__foot">
                                <span>
                                    {studentClasses.length === 0
                                        ? 'No class'
                                        : `${studentClasses.length} ${studentClasses.length === 1 ? 'class' : 'classes'}`}
                                </span>
                                <span className="ts-student-card__cta">
                                    Details <IconArrowUpRight size={13} stroke={1.8} aria-hidden="true" />
                                </span>
                            </div>
                        </article>
                    );
                })}
            </div>
        );
    }

    return (
        <div
            className={`ts-roster-list${selectionMode ? ' is-selection-mode' : ''}`}
            data-testid="students-roster-list"
        >
            <div className="ts-list-head" aria-hidden="true">
                {selectionMode && <span />}
                <span>Student</span>
                <span>Classes</span>
                {!selectionMode && <span />}
            </div>
            {students.map((student) => renderRow(student, 'all'))}
        </div>
    );
};

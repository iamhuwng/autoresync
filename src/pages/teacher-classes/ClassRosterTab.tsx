import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    IconCheck,
    IconChevronRight,
    IconCopy,
    IconNote,
    IconSearch,
    IconTrash,
    IconX,
} from '@tabler/icons-react';
import { TeacherStateBlock, toast } from '../../components/teacher-ui';
import type { TestResultRecord } from '../../services/testResults.service';
import {
    TEACHER_STUDENT_NOTE_MAX_LENGTH,
    getClassStudentNotes,
    saveClassStudentNote,
    type TeacherStudentNote,
} from '../../services/teacherStudentNotes.service';
import type { ClassStudent } from '../../types/class.types';
import type {
    AttendanceClassLedger,
    AttendanceSummaryStats,
} from '../../types/classAttendance.types';
import type { HomeworkAssignment } from '../../types/homework.types';
import {
    formatVietnamDate,
    studentAvatarTone,
    studentRosterInitials,
} from './classPresentation';
import { RosterStudentInspector } from './RosterStudentInspector';
import './RosterStudentInspector.css';

const DAY_MS = 24 * 60 * 60 * 1000;

export function formatClassTenure(joinedAt?: number | null, nowMs = Date.now()): string {
    if (typeof joinedAt !== 'number' || !Number.isFinite(joinedAt) || joinedAt <= 0) {
        return '—';
    }
    const diffMs = nowMs - joinedAt;
    if (diffMs < DAY_MS) {
        return 'Today';
    }
    const days = Math.floor(diffMs / DAY_MS);
    if (days < 30) {
        return days === 1 ? '1 day' : `${days} days`;
    }
    if (days < 365) {
        const months = Math.max(1, Math.min(11, Math.floor(days / 30)));
        return `${months} mo`;
    }
    const years = Math.floor(days / 365);
    const remMonths = Math.floor((days % 365) / 30);
    return remMonths > 0 ? `${years} yr ${remMonths} mo` : `${years} yr`;
}

type ClassStudentWithOptionalAvatar = ClassStudent & {
    readonly avatarUrl?: string | null;
    readonly photoURL?: string | null;
};

function resolveStudentAvatarSrc(
    student: ClassStudentWithOptionalAvatar,
    studentAvatarUrls?: Readonly<Record<string, string | null | undefined>>,
): string | undefined {
    const uidKey = (student.uid || '').trim();
    const idKey = (student.id || '').trim();
    const hydrated =
        (uidKey ? studentAvatarUrls?.[uidKey] : undefined) ||
        (idKey ? studentAvatarUrls?.[idKey] : undefined);
    const candidate = hydrated || student.avatarUrl || student.photoURL;
    if (typeof candidate !== 'string') return undefined;
    const trimmed = candidate.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}

interface StudentRosterAvatarProps {
    readonly name?: string | null;
    readonly email?: string | null;
    readonly seed: string;
    readonly src?: string;
}

const StudentRosterAvatar: React.FC<StudentRosterAvatarProps> = ({
    name,
    email,
    seed,
    src,
}) => {
    const [failedSrc, setFailedSrc] = useState<string | null>(null);
    const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

    const initials = studentRosterInitials(name, email);
    const tone = studentAvatarTone(seed || name || email);
    const showImage = Boolean(src && failedSrc !== src);
    const ready = Boolean(showImage && loadedSrc === src);

    return (
        <span
            className={`tc-roster-avatar tc-roster-avatar--${tone}`}
            data-ready={ready ? '' : undefined}
            data-testid="roster-student-avatar"
            aria-hidden="true"
        >
            <span className="tc-roster-avatar__face">
                <span className="tc-roster-avatar__initials">{initials}</span>
                {showImage && src && (
                    <img
                        className="tc-roster-avatar__img"
                        src={src}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                        onLoad={() => setLoadedSrc(src)}
                        onError={() => setFailedSrc(src)}
                        ref={(el) => {
                            if (el?.complete && el.naturalWidth > 0 && loadedSrc !== src) {
                                setLoadedSrc(src);
                            }
                        }}
                    />
                )}
            </span>
        </span>
    );
};

interface StudentAttendanceDonutProps {
    readonly stats: AttendanceSummaryStats | null;
}

const DONUT_RADIUS = 7.5;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

const StudentAttendanceDonut: React.FC<StudentAttendanceDonutProps> = ({ stats }) => {
    const present = stats?.present ?? 0;
    const late = stats?.late ?? 0;
    const absent = stats?.absent ?? 0;
    const excused = stats?.excused ?? 0;
    const totalMarked = present + late + absent + excused;

    const breakdownLabel =
        totalMarked > 0
            ? `${present} Present · ${late} Late · ${absent} Absent · ${excused} Excused`
            : 'No attendance recorded';

    const rateText =
        stats && stats.countedTotal > 0 && stats.ratePercent !== null
            ? `${stats.ratePercent}%`
            : '—';

    const segments = useMemo(() => {
        if (totalMarked <= 0) return [];
        const raw: Array<{ readonly key: string; readonly count: number; readonly color: string }> = [
            { key: 'present', count: present, color: '#3f6a58' },
            { key: 'late', count: late, color: '#b07142' },
            { key: 'absent', count: absent, color: '#9a3d34' },
            { key: 'excused', count: excused, color: '#2c556d' },
        ];
        let offset = 0;
        return raw
            .filter((item) => item.count > 0)
            .map((item) => {
                const length = (item.count / totalMarked) * DONUT_CIRCUMFERENCE;
                const currentOffset = offset;
                offset += length;
                return {
                    key: item.key,
                    color: item.color,
                    dashArray: `${length.toFixed(2)} ${DONUT_CIRCUMFERENCE.toFixed(2)}`,
                    dashOffset: -currentOffset,
                };
            });
    }, [absent, excused, late, present, totalMarked]);

    return (
        <span
            className={`tc-attend-cell${totalMarked === 0 ? ' is-unmarked' : ''}`}
            title={breakdownLabel}
            aria-label={`Attendance ${rateText}: ${breakdownLabel}`}
            data-testid="roster-attendance-donut"
        >
            <svg
                className="tc-attend-donut"
                width="22"
                height="22"
                viewBox="0 0 22 22"
                aria-hidden="true"
            >
                {totalMarked === 0 ? (
                    <circle
                        cx="11"
                        cy="11"
                        r={DONUT_RADIUS}
                        fill="none"
                        stroke="#cfc9ba"
                        strokeWidth="2.4"
                        strokeDasharray="3 2.5"
                    />
                ) : (
                    <>
                        <circle
                            cx="11"
                            cy="11"
                            r={DONUT_RADIUS}
                            fill="none"
                            stroke="#efece3"
                            strokeWidth="3.2"
                        />
                        <g transform="rotate(-90 11 11)">
                            {segments.map((seg) => (
                                <circle
                                    key={seg.key}
                                    cx="11"
                                    cy="11"
                                    r={DONUT_RADIUS}
                                    fill="none"
                                    stroke={seg.color}
                                    strokeWidth="3.2"
                                    strokeDasharray={seg.dashArray}
                                    strokeDashoffset={seg.dashOffset}
                                    data-segment={seg.key}
                                />
                            ))}
                        </g>
                    </>
                )}
            </svg>
            <span className="tc-attend-cell__pct">{rateText}</span>
        </span>
    );
};

interface StudentNotePopoverProps {
    readonly studentName: string;
    readonly existingNote: TeacherStudentNote | undefined;
    readonly readOnly: boolean;
    readonly canPersist: boolean;
    readonly saving: boolean;
    readonly openAbove: boolean;
    readonly onSave: (nextText: string) => Promise<void>;
    readonly onClose: () => void;
}

const StudentNotePopover: React.FC<StudentNotePopoverProps> = ({
    studentName,
    existingNote,
    readOnly,
    canPersist,
    saving,
    openAbove,
    onSave,
    onClose,
}) => {
    const [draft, setDraft] = useState(existingNote?.text ?? '');
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const popoverRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        setDraft(existingNote?.text ?? '');
    }, [existingNote?.text]);

    useEffect(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
    }, []);

    useEffect(() => {
        const handleOutside = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;
            if (popoverRef.current?.contains(target)) return;
            if (target.closest('[data-note-trigger="true"]')) return;
            onClose();
        };
        document.addEventListener('mousedown', handleOutside);
        return () => {
            document.removeEventListener('mousedown', handleOutside);
        };
    }, [onClose]);

    const handleSubmit = () => {
        if (readOnly || saving || !canPersist) return;
        void onSave(draft);
    };

    const handleClear = () => {
        if (readOnly || saving || !canPersist) return;
        void onSave('');
    };

    const hasExisting = Boolean(existingNote?.text.trim());

    return (
        <div
            ref={popoverRef}
            className={`tc-note-popover${openAbove ? ' is-above' : ''}`}
            role="dialog"
            aria-label={`Private note for ${studentName}`}
            data-testid="tc-note-popover"
            onClick={(event) => event.stopPropagation()}
        >
            <div className="tc-note-popover__head">
                <span className="tc-note-popover__title" title={`Private note · ${studentName}`}>
                    Private note &middot; {studentName}
                </span>
                <span className="tc-note-popover__badge">Teacher-only</span>
            </div>

            <textarea
                ref={textareaRef}
                className="tc-note-popover__textarea"
                rows={4}
                maxLength={TEACHER_STUDENT_NOTE_MAX_LENGTH}
                placeholder={
                    readOnly
                        ? 'Archived or completed class — notes are read-only.'
                        : 'Private observation, study goal, parent contact...'
                }
                value={draft}
                disabled={readOnly || saving || !canPersist}
                aria-label={`Private note text for ${studentName}`}
                onChange={(event) => setDraft(event.currentTarget.value)}
                onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    if (event.key === 'Escape') {
                        event.preventDefault();
                        event.stopPropagation();
                        onClose();
                    } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                        event.preventDefault();
                        event.stopPropagation();
                        handleSubmit();
                    }
                }}
            />

            <div className="tc-note-popover__foot">
                <span className="tc-note-popover__count">
                    {draft.length}/{TEACHER_STUDENT_NOTE_MAX_LENGTH}
                </span>
                <div className="tc-note-popover__actions">
                    {hasExisting && !readOnly && canPersist && (
                        <button
                            type="button"
                            className="tc-note-popover__btn is-danger"
                            disabled={saving}
                            onClick={handleClear}
                        >
                            Clear
                        </button>
                    )}
                    <button
                        type="button"
                        className="tc-note-popover__btn"
                        onClick={onClose}
                    >
                        Cancel
                    </button>
                    {!readOnly && (
                        <button
                            type="button"
                            className="tc-note-popover__btn is-primary"
                            disabled={saving || !canPersist}
                            onClick={handleSubmit}
                        >
                            {saving ? 'Saving...' : 'Save'}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

export interface ClassRosterTabProps {
    readonly classId?: string;
    readonly className?: string;
    readonly teacherId?: string;
    readonly attendanceLedger?: AttendanceClassLedger | null;
    readonly classHomework?: readonly HomeworkAssignment[];
    readonly studentNotes?: Readonly<Record<string, TeacherStudentNote>>;
    readonly nowMs?: number;
    readonly onOpenResult?: (result: TestResultRecord) => void;
    readonly classCode: string;
    readonly pendingStudents: readonly ClassStudent[];
    readonly activeStudents: readonly ClassStudent[];
    readonly studentAvatarUrls?: Readonly<Record<string, string | null | undefined>>;
    readonly readOnly?: boolean;
    readonly canDecidePending?: boolean;
    readonly approvingStudentId: string | null;
    readonly rejectingStudentId: string | null;
    readonly removingStudentId: string | null;
    readonly onApproveStudent: (student: ClassStudent) => void;
    readonly onRequestRejectStudent: (student: ClassStudent) => void;
    readonly onRequestRemoveStudent: (student: ClassStudent) => void;
    readonly onViewStudentHistory: (student: ClassStudent) => void;
    readonly onCopyClassCode: () => void;
}

export const ClassRosterTab: React.FC<ClassRosterTabProps> = ({
    classId,
    className,
    teacherId,
    attendanceLedger,
    classHomework,
    studentNotes,
    nowMs,
    onOpenResult,
    classCode,
    pendingStudents,
    activeStudents,
    studentAvatarUrls,
    readOnly = false,
    canDecidePending = true,
    approvingStudentId,
    rejectingStudentId,
    removingStudentId,
    onApproveStudent,
    onRequestRejectStudent,
    onRequestRemoveStudent,
    onViewStudentHistory,
    onCopyClassCode,
}) => {
    const [mountedNowMs] = useState(() => Date.now());
    const effectiveNowMs = nowMs ?? mountedNowMs;
    const [rosterSearch, setRosterSearch] = useState('');
    const [selectedStudentUid, setSelectedStudentUid] = useState<string | null>(null);
    const [notesByStudentId, setNotesByStudentId] = useState<Record<string, TeacherStudentNote>>(
        () => (studentNotes ? { ...studentNotes } : {}),
    );
    const [openNoteStudentId, setOpenNoteStudentId] = useState<string | null>(null);
    const [savingNoteStudentId, setSavingNoteStudentId] = useState<string | null>(null);
    const notesReqSeqRef = useRef(0);

    const getStudentKey = useCallback(
        (student: ClassStudent): string => (student.uid || student.id || '').trim(),
        [],
    );

    // Sync controlled studentNotes prop when provided
    useEffect(() => {
        if (studentNotes !== undefined) {
            setNotesByStudentId({ ...studentNotes });
        }
    }, [studentNotes]);

    // Fetch strictly teacher-private notes once per (teacherId, classId)
    useEffect(() => {
        if (studentNotes !== undefined) return undefined;
        const reqSeq = ++notesReqSeqRef.current;
        let active = true;

        if (!teacherId || !classId) {
            setNotesByStudentId({});
            return () => {
                active = false;
            };
        }

        const load = async () => {
            const loaded = await getClassStudentNotes(teacherId, classId);
            if (!active || reqSeq !== notesReqSeqRef.current) return;
            setNotesByStudentId(loaded);
        };

        void load();
        return () => {
            active = false;
        };
    }, [classId, studentNotes, teacherId]);

    const selectedStudent = useMemo(
        () =>
            selectedStudentUid
                ? activeStudents.find((student) => getStudentKey(student) === selectedStudentUid) ?? null
                : null,
        [activeStudents, getStudentKey, selectedStudentUid],
    );

    // Clear inspector selection if the selected student is removed from activeStudents
    useEffect(() => {
        if (selectedStudentUid && !selectedStudent) {
            setSelectedStudentUid(null);
        }
    }, [selectedStudent, selectedStudentUid]);

    // Close note popover if student removed
    useEffect(() => {
        if (
            openNoteStudentId &&
            !activeStudents.some((student) => getStudentKey(student) === openNoteStudentId)
        ) {
            setOpenNoteStudentId(null);
        }
    }, [activeStudents, getStudentKey, openNoteStudentId]);

    // Close popover first, then inspector on Escape
    useEffect(() => {
        if (!selectedStudent && !openNoteStudentId) return undefined;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key !== 'Escape') return;
            if (openNoteStudentId) {
                setOpenNoteStudentId(null);
            } else if (selectedStudent) {
                setSelectedStudentUid(null);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, [openNoteStudentId, selectedStudent]);

    const toggleStudentSelection = useCallback((studentKey: string) => {
        if (!studentKey) return;
        setSelectedStudentUid((current) => (current === studentKey ? null : studentKey));
    }, []);

    const attendanceStatsByStudentId = useMemo(() => {
        const map = new Map<string, AttendanceSummaryStats>();
        if (!attendanceLedger) return map;
        for (const row of attendanceLedger.students) {
            if (row.studentId) {
                map.set(row.studentId, row.stats);
            }
        }
        return map;
    }, [attendanceLedger]);

    const handleSaveNote = useCallback(
        async (studentId: string, nextText: string) => {
            if (!teacherId || !classId || !studentId) {
                toast.error('Cannot save note right now.');
                return;
            }
            const trimmed = nextText.trim();
            setSavingNoteStudentId(studentId);
            try {
                const saved = await saveClassStudentNote({
                    teacherId,
                    classId,
                    studentId,
                    text: trimmed,
                });

                if (trimmed && !saved) {
                    toast.error('Database restore is in progress. Note could not be saved.');
                    return;
                }

                setNotesByStudentId((prev) => {
                    const next = { ...prev };
                    if (saved) {
                        next[studentId] = saved;
                    } else {
                        delete next[studentId];
                    }
                    return next;
                });
                setOpenNoteStudentId(null);
                toast.success(saved ? 'Private note saved' : 'Private note cleared');
            } catch (error) {
                console.error('Error saving private student note:', error);
                toast.error('Could not save private note.');
            } finally {
                setSavingNoteStudentId((current) => (current === studentId ? null : current));
            }
        },
        [classId, teacherId],
    );

    const filteredActive = useMemo(() => {
        const query = rosterSearch.trim().toLowerCase();
        if (!query) return activeStudents;
        return activeStudents.filter((student) =>
            `${student.name || ''} ${student.email || ''}`.toLowerCase().includes(query),
        );
    }, [activeStudents, rosterSearch]);

    if (pendingStudents.length === 0 && activeStudents.length === 0) {
        return (
            <TeacherStateBlock
                variant="empty"
                title="No students in this class yet"
                detail={`Share class code ${classCode} with students so they can request to join.`}
                actionLabel={`Copy code ${classCode}`}
                onAction={onCopyClassCode}
            />
        );
    }

    return (
        <div className="tc-tab-stack">
            {pendingStudents.length > 0 && (
                <section className="tc-pending-panel" aria-label="Pending join requests">
                    <header className="tc-pending-panel__header">
                        <div className="tc-pending-panel__title-group">
                            <h2 className="tc-section-heading">Pending Join Requests</h2>
                            <span className="tc-pill is-warm">{pendingStudents.length}</span>
                        </div>
                        <span className="tc-pending-panel__note">
                            {readOnly
                                ? 'Archived class — restore to approve or reject join requests.'
                                : !canDecidePending
                                    ? 'Only the class owner can approve or reject join requests.'
                                    : 'Approving reserves a seat and applies auto-enrolled courses.'}
                        </span>
                    </header>

                    <div className="tc-pending-list">
                        {pendingStudents.map((student) => {
                            const isApproving = approvingStudentId === student.id;
                            const isRejecting = rejectingStudentId === student.id;
                            const decisionDisabled = isApproving || isRejecting || readOnly || !canDecidePending;
                            const decisionTitle = readOnly
                                ? 'Restore this class to decide join requests'
                                : !canDecidePending
                                    ? 'Only the class owner can approve or reject join requests'
                                    : undefined;
                            const avatarSrc = resolveStudentAvatarSrc(student, studentAvatarUrls);

                            return (
                                <div key={student.id} className="tc-pending-row">
                                    <div className="tc-pending-row__identity">
                                        <StudentRosterAvatar
                                            name={student.name}
                                            email={student.email}
                                            seed={student.uid || student.id}
                                            src={avatarSrc}
                                        />
                                        <div className="tc-pending-row__info">
                                            <strong className="tc-row-title">{student.name}</strong>
                                            <span className="tc-row-meta">
                                                {student.email && (
                                                    <>
                                                        <span>{student.email}</span>
                                                        <span aria-hidden="true">&middot;</span>
                                                    </>
                                                )}
                                                <span>Requested {formatVietnamDate(student.joinedAt)}</span>
                                            </span>
                                        </div>
                                    </div>
                                    <div className="tc-btn-group">
                                        <button
                                            type="button"
                                            className="tc-btn is-primary"
                                            disabled={decisionDisabled}
                                            title={decisionTitle}
                                            onClick={() => onApproveStudent(student)}
                                        >
                                            <IconCheck size={14} stroke={2} aria-hidden="true" />
                                            <span>{isApproving ? 'Approving...' : 'Approve'}</span>
                                        </button>
                                        <button
                                            type="button"
                                            className="tc-btn is-danger-outline"
                                            disabled={decisionDisabled}
                                            title={decisionTitle}
                                            onClick={() => onRequestRejectStudent(student)}
                                        >
                                            <IconX size={14} stroke={2} aria-hidden="true" />
                                            <span>{isRejecting ? 'Rejecting...' : 'Reject'}</span>
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}

            <section className="tc-roster-section" aria-label="Active roster">
                <div className="tc-section-bar">
                    <div className="tc-section-bar__title">
                        <h2 className="tc-section-heading">Active Roster</h2>
                        <span className="tc-pill">{activeStudents.length}</span>
                    </div>

                    <div className="tc-section-bar__controls">
                        {activeStudents.length > 5 && (
                            <div className="tc-search-field tc-search-field--inline">
                                <IconSearch size={14} stroke={1.8} aria-hidden="true" className="tc-search-field__icon" />
                                <input
                                    type="search"
                                    aria-label="Search class roster"
                                    placeholder="Search students..."
                                    value={rosterSearch}
                                    onChange={(event) => setRosterSearch(event.currentTarget.value)}
                                />
                                {rosterSearch && (
                                    <button
                                        type="button"
                                        className="tc-search-field__clear"
                                        aria-label="Clear roster search"
                                        onClick={() => setRosterSearch('')}
                                    >
                                        <IconX size={14} stroke={2} aria-hidden="true" />
                                    </button>
                                )}
                            </div>
                        )}
                        <button type="button" className="tc-btn" onClick={onCopyClassCode}>
                            <IconCopy size={14} stroke={1.8} aria-hidden="true" />
                            <span>Copy code {classCode}</span>
                        </button>
                    </div>
                </div>

                {activeStudents.length === 0 ? (
                    <TeacherStateBlock
                        variant="empty"
                        compact
                        title="No approved students yet"
                        detail="Approve pending join requests above to add students to the active roster."
                    />
                ) : filteredActive.length === 0 ? (
                    <TeacherStateBlock
                        variant="empty"
                        compact
                        title="No students match your search"
                        actionLabel="Clear search"
                        onAction={() => setRosterSearch('')}
                    />
                ) : (
                    <div
                        className={`tc-roster-split${selectedStudent ? ' is-inspector-open' : ''}`}
                        data-testid="class-roster-split"
                    >
                        <div className="tc-roster-split__table">
                            <div className="tc-table-wrap tc-table-wrap--roster">
                                <table className="tc-table tc-table--responsive tc-table--roster">
                                    <thead>
                                        <tr>
                                            <th>Student</th>
                                            <th>In Class</th>
                                            <th>Attend.</th>
                                            <th>Note</th>
                                            <th className="tc-col-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredActive.map((student, rowIdx) => {
                                            const isRemoving = removingStudentId === student.id;
                                            const historyTargetId = getStudentKey(student);
                                            const isSelected = Boolean(
                                                selectedStudentUid && historyTargetId === selectedStudentUid,
                                            );
                                            const avatarSrc = resolveStudentAvatarSrc(student, studentAvatarUrls);
                                            const stats =
                                                attendanceStatsByStudentId.get(historyTargetId) ??
                                                attendanceStatsByStudentId.get(student.id) ??
                                                null;
                                            const note = notesByStudentId[historyTargetId];
                                            const hasNote = Boolean(note?.text.trim());
                                            const isNoteOpen = Boolean(
                                                openNoteStudentId && openNoteStudentId === historyTargetId,
                                            );
                                            const openAbove =
                                                filteredActive.length >= 3 && rowIdx >= filteredActive.length - 1;
                                            const tenureLabel = formatClassTenure(student.joinedAt, effectiveNowMs);
                                            const joinedTitle = `Joined ${formatVietnamDate(student.joinedAt)}`;

                                            return (
                                                <tr
                                                    key={student.id}
                                                    className={`tc-roster-row${isSelected ? ' is-selected' : ''}`}
                                                    onClick={(event) => {
                                                        const target = event.target as HTMLElement | null;
                                                        if (
                                                            target?.closest(
                                                                'button, a, input, select, textarea, [role="button"], [role="dialog"]',
                                                            )
                                                        ) {
                                                            return;
                                                        }
                                                        toggleStudentSelection(historyTargetId);
                                                    }}
                                                >
                                                    <td className="tc-td--primary">
                                                        <button
                                                            type="button"
                                                            className="tc-roster-select-btn"
                                                            aria-pressed={isSelected}
                                                            onClick={() => toggleStudentSelection(historyTargetId)}
                                                        >
                                                            <StudentRosterAvatar
                                                                name={student.name}
                                                                email={student.email}
                                                                seed={historyTargetId}
                                                                src={avatarSrc}
                                                            />
                                                            <div className="tc-cell-primary">
                                                                <strong>{student.name}</strong>
                                                                {student.email && <small>{student.email}</small>}
                                                            </div>
                                                            <IconChevronRight
                                                                size={15}
                                                                stroke={1.8}
                                                                className="tc-roster-select-btn__chevron"
                                                                aria-hidden="true"
                                                            />
                                                        </button>
                                                    </td>
                                                    <td
                                                        className="tc-cell-tenure"
                                                        data-label="In Class"
                                                        title={joinedTitle}
                                                    >
                                                        {tenureLabel}
                                                    </td>
                                                    <td data-label="Attend.">
                                                        <StudentAttendanceDonut stats={stats} />
                                                    </td>
                                                    <td className="tc-note-cell" data-label="Note">
                                                        <div className="tc-note-anchor">
                                                            <button
                                                                type="button"
                                                                className={`tc-note-btn${hasNote ? ' has-note' : ''}${isNoteOpen ? ' is-open' : ''}`}
                                                                data-note-trigger="true"
                                                                data-has-note={hasNote ? 'true' : 'false'}
                                                                aria-expanded={isNoteOpen}
                                                                aria-label={
                                                                    hasNote
                                                                        ? `Edit private note for ${student.name}`
                                                                        : `Add private note for ${student.name}`
                                                                }
                                                                title={
                                                                    hasNote
                                                                        ? note?.text
                                                                        : `Add private note for ${student.name}`
                                                                }
                                                                onClick={(event) => {
                                                                    event.stopPropagation();
                                                                    setOpenNoteStudentId((current) =>
                                                                        current === historyTargetId
                                                                            ? null
                                                                            : historyTargetId,
                                                                    );
                                                                }}
                                                            >
                                                                <IconNote size={15} stroke={1.85} aria-hidden="true" />
                                                                {hasNote && (
                                                                    <span
                                                                        className="tc-note-btn__dot"
                                                                        aria-hidden="true"
                                                                    />
                                                                )}
                                                            </button>

                                                            {isNoteOpen && (
                                                                <StudentNotePopover
                                                                    studentName={student.name}
                                                                    existingNote={note}
                                                                    readOnly={readOnly}
                                                                    canPersist={Boolean(teacherId && classId)}
                                                                    saving={savingNoteStudentId === historyTargetId}
                                                                    openAbove={openAbove}
                                                                    onSave={(nextText) =>
                                                                        handleSaveNote(historyTargetId, nextText)
                                                                    }
                                                                    onClose={() => setOpenNoteStudentId(null)}
                                                                />
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="tc-col-right tc-td--actions">
                                                        <div className="tc-btn-group tc-btn-group--end">
                                                            <button
                                                                type="button"
                                                                className="tc-btn tc-btn--compact is-danger-outline"
                                                                disabled={isRemoving || readOnly}
                                                                title={
                                                                    readOnly
                                                                        ? 'Restore this class to remove students'
                                                                        : `Remove ${student.name}`
                                                                }
                                                                onClick={(event) => {
                                                                    event.stopPropagation();
                                                                    onRequestRemoveStudent(student);
                                                                }}
                                                            >
                                                                <IconTrash size={14} stroke={1.8} aria-hidden="true" />
                                                                <span>{isRemoving ? 'Removing...' : 'Remove'}</span>
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {selectedStudent && (
                            <aside
                                className="tc-roster-split__inspector"
                                aria-label="Selected student details"
                            >
                                <RosterStudentInspector
                                    student={selectedStudent}
                                    avatarSrc={resolveStudentAvatarSrc(selectedStudent, studentAvatarUrls)}
                                    classId={classId}
                                    classCode={classCode}
                                    className={className}
                                    teacherId={teacherId}
                                    attendanceLedger={attendanceLedger}
                                    classHomework={classHomework}
                                    onClose={() => setSelectedStudentUid(null)}
                                    onViewStudentHistory={onViewStudentHistory}
                                    onOpenResult={onOpenResult}
                                    nowMs={effectiveNowMs}
                                />
                            </aside>
                        )}
                    </div>
                )}
            </section>
        </div>
    );
};

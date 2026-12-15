import React, { useMemo, useState } from 'react';
import {
    IconCheck,
    IconCopy,
    IconHistory,
    IconSearch,
    IconTrash,
    IconX,
} from '@tabler/icons-react';
import { TeacherStateBlock } from '../../components/teacher-ui';
import type { ClassStudent } from '../../types/class.types';
import {
    formatVietnamDate,
    formatVietnamDateTime,
    studentAvatarTone,
    studentRosterInitials,
} from './classPresentation';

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

export interface ClassRosterTabProps {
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
    const [rosterSearch, setRosterSearch] = useState('');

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
                    <div className="tc-table-wrap">
                        <table className="tc-table tc-table--responsive">
                            <thead>
                                <tr>
                                    <th>Student</th>
                                    <th>Presence</th>
                                    <th>Joined</th>
                                    <th>Last Active</th>
                                    <th className="tc-col-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredActive.map((student) => {
                                    const isRemoving = removingStudentId === student.id;
                                    const historyTargetId = student.uid || student.id;
                                    const avatarSrc = resolveStudentAvatarSrc(student, studentAvatarUrls);
                                    return (
                                        <tr key={student.id}>
                                            <td className="tc-td--primary">
                                                <div className="tc-roster-identity">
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
                                                </div>
                                            </td>
                                            <td data-label="Presence">
                                                <span className={`tc-presence${student.isOnline ? ' is-online' : ''}`}>
                                                    <span className="tc-presence__dot" aria-hidden="true" />
                                                    <span>{student.isOnline ? 'Online' : 'Offline'}</span>
                                                </span>
                                            </td>
                                            <td className="tc-cell-date" data-label="Joined">{formatVietnamDate(student.joinedAt)}</td>
                                            <td className="tc-cell-date" data-label="Last Active">{formatVietnamDateTime(student.lastActiveAt)}</td>
                                            <td className="tc-col-right tc-td--actions">
                                                <div className="tc-btn-group tc-btn-group--end">
                                                    {historyTargetId && (
                                                        <button
                                                            type="button"
                                                            className="tc-btn"
                                                            onClick={() => onViewStudentHistory(student)}
                                                        >
                                                            <IconHistory size={14} stroke={1.8} aria-hidden="true" />
                                                            <span>History</span>
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        className="tc-btn is-danger-outline"
                                                        disabled={isRemoving || readOnly}
                                                        title={readOnly ? 'Restore this class to remove students' : undefined}
                                                        onClick={() => onRequestRemoveStudent(student)}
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
                )}
            </section>
        </div>
    );
};

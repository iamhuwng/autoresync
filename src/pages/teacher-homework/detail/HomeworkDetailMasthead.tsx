import { useEffect, useRef, useState } from 'react';
import {
    IconArchive,
    IconBell,
    IconCalendarPlus,
    IconChevronDown,
    IconCopy,
    IconEdit,
    IconLock,
    IconRefresh,
} from '@tabler/icons-react';
import { HomeworkStatusBadge } from '../../../components/homework/HomeworkStatusBadge';
import type { HomeworkAssignment } from '../../../types/homework.types';

function formatTargetSummary(target: HomeworkAssignment['target']): string {
    if (target.type === 'class') {
        return target.className || target.classId;
    }
    if (target.type === 'students') {
        const count = target.studentIds.length;
        return `${count} student${count === 1 ? '' : 's'}`;
    }
    if (target.type === 'group') {
        return target.groupName;
    }
    return target.courseName || target.courseId;
}

function formatShortDueDate(value?: number | null): string {
    if (!value) {
        return 'No due date';
    }
    return new Date(value).toLocaleString('en-US', {
        timeZone: 'Asia/Ho_Chi_Minh',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export interface HomeworkDetailMastheadProps {
    homework: HomeworkAssignment;
    materialTypeLabel: string;
}

export function HomeworkDetailMasthead({
    homework,
    materialTypeLabel,
}: HomeworkDetailMastheadProps) {
    const tags = homework.tags ?? [];

    return (
        <div className="hw-detail-masthead">
            <div className="hw-detail-masthead__badges">
                <HomeworkStatusBadge status={homework.status} />
                <span className="hw-detail-pill hw-detail-pill--sage">{formatTargetSummary(homework.target)}</span>
                <span className="hw-detail-pill hw-detail-pill--warm hw-tnum">
                    Due {formatShortDueDate(homework.scheduling.dueDate)}
                </span>
                <span className="hw-detail-pill hw-detail-pill--muted">{materialTypeLabel}</span>
            </div>

            {homework.description ? (
                <p className="hw-detail-masthead__description">{homework.description}</p>
            ) : null}

            {tags.length > 0 ? (
                <div className="hw-detail-masthead__tags" aria-label="Assignment tags">
                    {tags.map((tag) => (
                        <span key={tag} className="hw-detail-tag">
                            {tag}
                        </span>
                    ))}
                </div>
            ) : null}
        </div>
    );
}

export interface HomeworkDetailActionsProps {
    homework: HomeworkAssignment;
    eligibleRemindCount?: number;
    remindAllLoading: boolean;
    duplicating: boolean;
    onExtendDeadline: () => void;
    onEditSettings: () => void;
    onRemindAll: () => void;
    onRefresh: () => void;
    onDuplicate: () => void;
    onCloseAssignment: () => void;
    onArchiveAssignment: () => void;
}

export function HomeworkDetailActions({
    homework,
    eligibleRemindCount,
    remindAllLoading,
    duplicating,
    onExtendDeadline,
    onEditSettings,
    onRemindAll,
    onRefresh,
    onDuplicate,
    onCloseAssignment,
    onArchiveAssignment,
}: HomeworkDetailActionsProps) {
    const [menuOpen, setMenuOpen] = useState(false);
    const menuContainerRef = useRef<HTMLDivElement | null>(null);
    const menuTriggerRef = useRef<HTMLButtonElement | null>(null);

    const canRemind = homework.status === 'active' || homework.status === 'past_due';
    const hasRemindableStudents = eligibleRemindCount === undefined || eligibleRemindCount > 0;
    const canClose = homework.status !== 'closed' && !homework.archived;
    const canArchive = !homework.archived;

    useEffect(() => {
        if (!menuOpen) return;

        const handlePointerDown = (event: MouseEvent) => {
            if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
                setMenuOpen(false);
            }
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                setMenuOpen(false);
                menuTriggerRef.current?.focus();
            }
        };

        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [menuOpen]);

    return (
        <div className="hw-detail-toolbar" role="toolbar" aria-label="Assignment lifecycle actions">
            <button
                type="button"
                className="hw-detail-btn"
                disabled={homework.archived}
                onClick={onExtendDeadline}
            >
                <IconCalendarPlus size={15} stroke={1.8} aria-hidden="true" />
                <span>Extend deadline</span>
            </button>

            <button
                type="button"
                className="hw-detail-btn"
                disabled={homework.archived}
                onClick={onEditSettings}
            >
                <IconEdit size={15} stroke={1.8} aria-hidden="true" />
                <span>Edit settings</span>
            </button>

            {canRemind ? (
                <button
                    type="button"
                    className={`hw-detail-btn${hasRemindableStudents ? ' hw-detail-btn--primary' : ''}`}
                    disabled={remindAllLoading || !hasRemindableStudents}
                    title={!hasRemindableStudents ? 'All assigned students have already submitted' : undefined}
                    onClick={onRemindAll}
                >
                    <IconBell size={15} stroke={1.8} aria-hidden="true" />
                    <span>{remindAllLoading ? 'Sending…' : 'Remind All'}</span>
                </button>
            ) : null}

            <button
                type="button"
                className="hw-detail-btn hw-detail-btn--icon"
                aria-label="Refresh"
                title="Refresh"
                onClick={onRefresh}
            >
                <IconRefresh size={15} stroke={1.8} aria-hidden="true" />
            </button>

            <div className="hw-detail-more" ref={menuContainerRef}>
                <button
                    ref={menuTriggerRef}
                    type="button"
                    className="hw-detail-btn"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    onClick={() => setMenuOpen((current) => !current)}
                >
                    <span>More</span>
                    <IconChevronDown size={14} stroke={1.9} aria-hidden="true" />
                </button>

                {menuOpen ? (
                    <div className="hw-detail-more__menu" role="menu" aria-label="More assignment actions">
                        <button
                            type="button"
                            role="menuitem"
                            className="hw-detail-more__item"
                            disabled={duplicating}
                            onClick={() => {
                                setMenuOpen(false);
                                onDuplicate();
                            }}
                        >
                            <IconCopy size={15} stroke={1.8} aria-hidden="true" />
                            <span>{duplicating ? 'Duplicating…' : 'Duplicate'}</span>
                        </button>

                        {canClose ? (
                            <button
                                type="button"
                                role="menuitem"
                                className="hw-detail-more__item"
                                onClick={() => {
                                    setMenuOpen(false);
                                    onCloseAssignment();
                                }}
                            >
                                <IconLock size={15} stroke={1.8} aria-hidden="true" />
                                <span>Close assignment</span>
                            </button>
                        ) : null}

                        {canArchive ? (
                            <button
                                type="button"
                                role="menuitem"
                                className="hw-detail-more__item hw-detail-more__item--danger"
                                onClick={() => {
                                    setMenuOpen(false);
                                    onArchiveAssignment();
                                }}
                            >
                                <IconArchive size={15} stroke={1.8} aria-hidden="true" />
                                <span>Archive</span>
                            </button>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </div>
    );
}

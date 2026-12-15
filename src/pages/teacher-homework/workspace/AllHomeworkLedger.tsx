import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    IconArchive,
    IconCalendarPlus,
    IconCheck,
    IconCircleCheck,
    IconCopy,
    IconDots,
    IconEdit,
    IconFilter,
    IconRestore,
    IconSearch,
    IconTrash,
    IconUser,
    IconUsers,
    IconX,
} from '@tabler/icons-react';
import { isBookHomeworkCompatibilityProjection } from '../../../services/book-homework/bookHomeworkCompatibilityProjection.service';
import type { HomeworkListSort } from '../../../hooks/useHomeworkList';
import type { HomeworkTag } from '../../../hooks/useHomeworkTags';
import type { HomeworkAssignment, HomeworkStatus } from '../../../types/homework.types';
import {
    formatMaterialLabel,
    formatRelativeDueHint,
    formatVietnamShortDate,
    formatVietnamShortDateTime,
    getFallbackAssignmentMetrics,
    getHumanHomeworkStatus,
    getInitials,
    getRecipientPresentation,
    pickAvatarTone,
    type AssignmentMetrics,
} from './homeworkCalendarUtils';
import { HomeworkHoverCard } from './HomeworkHoverCard';

export type CatalogGroupingMode = 'timeline' | 'by_status';

export interface AllHomeworkFilterState {
    readonly statuses: readonly HomeworkStatus[];
    readonly tag: string | null;
    readonly showClosed: boolean;
    readonly showArchived: boolean;
    readonly sort: HomeworkListSort;
}

export interface AllHomeworkLedgerProps {
    readonly items: readonly HomeworkAssignment[];
    readonly searchInput: string;
    readonly grouping: CatalogGroupingMode;
    readonly filters: AllHomeworkFilterState;
    readonly availableTags: readonly HomeworkTag[];
    readonly metricsByHomeworkId: ReadonlyMap<string, AssignmentMetrics>;
    readonly selectedIds: ReadonlySet<string>;
    readonly hasMore: boolean;
    readonly onSearchInputChange: (value: string) => void;
    readonly onGroupingChange: (mode: CatalogGroupingMode) => void;
    readonly onFiltersChange: (next: AllHomeworkFilterState) => void;
    readonly onToggleSelect: (homeworkId: string) => void;
    readonly onOpenDetail: (homework: HomeworkAssignment) => void;
    readonly onEdit: (homework: HomeworkAssignment) => void;
    readonly onExtend: (homework: HomeworkAssignment) => void;
    readonly onDuplicate: (homework: HomeworkAssignment) => void;
    readonly onArchive: (homework: HomeworkAssignment) => void;
    readonly onRestore: (homework: HomeworkAssignment) => void;
    readonly onPermanentDelete: (homework: HomeworkAssignment) => void;
    readonly onLoadMore: () => Promise<void>;
    readonly onCreateHomework: () => void;
}

const STATUS_FILTER_OPTIONS: readonly { readonly value: HomeworkStatus; readonly label: string }[] = [
    { value: 'active', label: 'Active' },
    { value: 'past_due', label: 'Overdue' },
    { value: 'scheduled', label: 'Scheduled' },
    { value: 'draft', label: 'Draft' },
];

const SORT_OPTIONS: readonly { readonly value: HomeworkListSort; readonly label: string }[] = [
    { value: 'dueDate_asc', label: 'Due date (soonest)' },
    { value: 'dueDate_desc', label: 'Due date (latest)' },
    { value: 'createdAt_desc', label: 'Recently assigned' },
    { value: 'completionRate_asc', label: 'Lowest completion' },
    { value: 'title_asc', label: 'Title (A–Z)' },
];

const STATUS_GROUP_ORDER: readonly HomeworkStatus[] = ['past_due', 'active', 'scheduled', 'draft', 'closed'];
const STATUS_GROUP_LABELS: Record<HomeworkStatus, string> = {
    past_due: 'Overdue',
    active: 'Active',
    scheduled: 'Scheduled',
    draft: 'Draft',
    closed: 'Closed',
};

export const AllHomeworkLedger: React.FC<AllHomeworkLedgerProps> = ({
    items,
    searchInput,
    grouping,
    filters,
    availableTags,
    metricsByHomeworkId,
    selectedIds,
    hasMore,
    onSearchInputChange,
    onGroupingChange,
    onFiltersChange,
    onToggleSelect,
    onOpenDetail,
    onEdit,
    onExtend,
    onDuplicate,
    onArchive,
    onRestore,
    onPermanentDelete,
    onLoadMore,
    onCreateHomework,
}) => {
    const [filterMenuOpen, setFilterMenuOpen] = useState(false);
    const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
    const filterAnchorRef = useRef<HTMLDivElement | null>(null);
    const filterTriggerRef = useRef<HTMLButtonElement | null>(null);
    const sentinelRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!filterMenuOpen) return;
        const onPointerDown = (event: MouseEvent) => {
            if (filterAnchorRef.current && !filterAnchorRef.current.contains(event.target as Node)) {
                setFilterMenuOpen(false);
            }
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                setFilterMenuOpen(false);
                filterTriggerRef.current?.focus();
            }
        };
        document.addEventListener('mousedown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [filterMenuOpen]);

    useEffect(() => {
        if (!openRowMenuId) return;
        const onPointerDown = (event: MouseEvent) => {
            const target = event.target as HTMLElement | null;
            if (!target?.closest('[data-hw-row-menu]')) {
                setOpenRowMenuId(null);
            }
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setOpenRowMenuId(null);
            }
        };
        document.addEventListener('mousedown', onPointerDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onPointerDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [openRowMenuId]);

    useEffect(() => {
        if (!hasMore || typeof IntersectionObserver === 'undefined') return;
        const sentinel = sentinelRef.current;
        if (!sentinel) return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    void onLoadMore();
                }
            },
            { rootMargin: '160px' },
        );
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [hasMore, onLoadMore]);

    const activeFilterCount =
        filters.statuses.length
        + (filters.tag ? 1 : 0)
        + (filters.showClosed ? 1 : 0)
        + (filters.showArchived ? 1 : 0);

    const toggleStatus = (status: HomeworkStatus) => {
        const exists = filters.statuses.includes(status);
        const nextStatuses = exists
            ? filters.statuses.filter((s) => s !== status)
            : [...filters.statuses, status];
        onFiltersChange({ ...filters, statuses: nextStatuses });
    };

    const clearAllFilters = () => {
        onFiltersChange({
            statuses: [],
            tag: null,
            showClosed: false,
            showArchived: false,
            sort: 'dueDate_asc',
        });
    };

    const now = Date.now();

    const renderRecipientCell = (hw: HomeworkAssignment) => {
        const recipient = getRecipientPresentation(hw);
        if (recipient.kind === 'students' && recipient.studentNames.length > 1) {
            const shown = recipient.studentNames.slice(0, 2);
            const overflow = Math.max(0, recipient.count - shown.length);
            return (
                <div className="hw-recipient-stack">
                    <span className="hw-avatar-group" aria-hidden="true">
                        {shown.map((name) => (
                            <span
                                key={name}
                                className={`hw-avatar hw-avatar--xs hw-avatar--${pickAvatarTone(name)}`}
                            >
                                {getInitials(name)}
                            </span>
                        ))}
                        {overflow > 0 ? (
                            <span className="hw-avatar hw-avatar--xs hw-avatar--slate">+{overflow}</span>
                        ) : null}
                    </span>
                    <span className="hw-recipient-stack__label">{recipient.count} students</span>
                </div>
            );
        }

        const isClassTarget = recipient.kind === 'class';

        return (
            <span className={`hw-recipient-inline${isClassTarget ? ' is-class' : ' is-student'}`}>
                {isClassTarget
                    ? <IconUsers size={14} stroke={1.8} className="hw-recipient-inline__icon" aria-hidden="true" />
                    : <IconUser size={14} stroke={1.8} className="hw-recipient-inline__icon" aria-hidden="true" />}
                <span className="hw-recipient-inline__text">{recipient.label}</span>
            </span>
        );
    };

    const renderRows = (list: readonly HomeworkAssignment[]) => (
        <div className="hw-table-wrap">
            <table className="hw-ledger-table">
                <thead>
                    <tr>
                        <th className="hw-ledger-table__sel-col" aria-label="Select" />
                        <th>Homework</th>
                        <th>Assigned To</th>
                        <th>Due Date</th>
                        <th>Progress</th>
                        <th className="hw-ledger-table__act-col" aria-label="Actions" />
                    </tr>
                </thead>
                <tbody>
                    {list.map((hw) => {
                        const isBook: boolean = isBookHomeworkCompatibilityProjection(hw);
                        const isSelected = !isBook && selectedIds.has(hw.id);
                        const metrics = metricsByHomeworkId.get(hw.id) ?? getFallbackAssignmentMetrics(hw);
                        const status = getHumanHomeworkStatus(hw, now, metrics);
                        const donePct = metrics.totalAssigned > 0
                            ? Math.min(100, (metrics.uniqueSubmitted / metrics.totalAssigned) * 100)
                            : 0;
                        const trashDaysLeft = hw.archived && hw.trashExpiresAt
                            ? Math.max(1, Math.ceil((hw.trashExpiresAt - now) / (24 * 60 * 60 * 1000)))
                            : null;

                        return (
                            <tr
                                key={hw.id}
                                className={[
                                    'hw-ledger-row',
                                    isSelected ? 'is-selected' : '',
                                    hw.archived ? 'is-archived' : '',
                                ].filter(Boolean).join(' ')}
                                data-testid={isBook ? `book-homework-card-${hw.id}` : `hw-catalog-row-${hw.id}`}
                            >
                                <td className="hw-ledger-table__sel-col">
                                    {!isBook ? (
                                        <button
                                            type="button"
                                            className={`hw-sel-dot${isSelected ? ' is-selected' : ''}`}
                                            aria-label={`${isSelected ? 'Deselect' : 'Select'} ${hw.title || hw.materialTitle}`}
                                            aria-pressed={isSelected}
                                            onClick={() => onToggleSelect(hw.id)}
                                        >
                                            {isSelected ? <IconCheck size={12} stroke={2.4} aria-hidden="true" /> : null}
                                        </button>
                                    ) : null}
                                </td>

                                <td className="hw-ledger-table__title-col">
                                    <div className="hw-ledger-title-block">
                                        <HomeworkHoverCard
                                            homework={hw}
                                            metrics={metrics}
                                            onOpenDetail={onOpenDetail}
                                        />
                                        <div className="hw-ledger-sub">
                                            <span>Assigned {formatVietnamShortDate(hw.createdAt)}</span>
                                            <span>·</span>
                                            <span>{formatMaterialLabel(hw)}</span>
                                            {isBook ? (
                                                <span className="hw-ws-badge hw-ws-badge--neutral hw-ws-badge--xs">Book</span>
                                            ) : null}
                                            {trashDaysLeft !== null ? (
                                                <span className="hw-ws-badge hw-ws-badge--warm hw-ws-badge--xs">
                                                    Expires in {trashDaysLeft}d
                                                </span>
                                            ) : null}
                                        </div>
                                    </div>
                                </td>

                                <td className="hw-ledger-table__recipient-col">
                                    {renderRecipientCell(hw)}
                                </td>

                                <td className="hw-ledger-table__due-col">
                                    <div className="hw-tnum hw-ledger-due-main">
                                        {formatVietnamShortDateTime(hw.scheduling.dueDate)}
                                    </div>
                                    <div className={`hw-ledger-due-sub is-${status.tone}`}>
                                        {hw.archived
                                            ? 'Archived'
                                            : hw.status === 'closed'
                                                ? 'Closed'
                                                : !isBook && metrics.totalAssigned > 0 && metrics.uniqueSubmitted >= metrics.totalAssigned
                                                    ? 'All submitted'
                                                    : formatRelativeDueHint(hw.scheduling.dueDate, now)}
                                    </div>
                                </td>

                                <td className="hw-ledger-table__progress-col">
                                    {isBook ? (
                                        <button
                                            type="button"
                                            className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--sm"
                                            onClick={() => onOpenDetail(hw)}
                                        >
                                            View details
                                        </button>
                                    ) : (
                                        <div className="hw-progress-inline">
                                            <span className="hw-bar-track hw-bar-track--ledger" aria-hidden="true">
                                                <span className="hw-bar-done" style={{ width: `${donePct}%` }} />
                                            </span>
                                            <span className="hw-tnum hw-ledger-progress-val">
                                                {metrics.uniqueSubmitted} / {metrics.totalAssigned}
                                                {metrics.totalAssigned > 0 && metrics.uniqueSubmitted >= metrics.totalAssigned ? (
                                                    <IconCircleCheck
                                                        size={14}
                                                        stroke={2}
                                                        className="hw-progress-done-icon"
                                                        aria-hidden="true"
                                                    />
                                                ) : null}
                                            </span>
                                        </div>
                                    )}
                                </td>

                                <td className="hw-ledger-table__act-col">
                                    {hw.archived && !isBook ? (
                                        <div className="hw-row-recovery-actions">
                                            <button
                                                type="button"
                                                className="hw-ws-btn hw-ws-btn--sm"
                                                onClick={() => onRestore(hw)}
                                            >
                                                <IconRestore size={13} stroke={1.8} aria-hidden="true" />
                                                <span>Restore</span>
                                            </button>
                                            <button
                                                type="button"
                                                className="hw-ws-btn hw-ws-btn--sm hw-ws-btn--danger"
                                                onClick={() => onPermanentDelete(hw)}
                                            >
                                                <IconTrash size={13} stroke={1.8} aria-hidden="true" />
                                                <span>Delete forever</span>
                                            </button>
                                        </div>
                                    ) : isBook ? null : (
                                        <div className="hw-row-menu" data-hw-row-menu>
                                            <button
                                                type="button"
                                                className="hw-icon-btn"
                                                aria-label={`More actions for ${hw.title || hw.materialTitle}`}
                                                aria-haspopup="menu"
                                                aria-expanded={openRowMenuId === hw.id}
                                                onClick={() => setOpenRowMenuId((cur) => (cur === hw.id ? null : hw.id))}
                                            >
                                                <IconDots size={16} stroke={1.8} aria-hidden="true" />
                                            </button>

                                            {openRowMenuId === hw.id ? (
                                                <div className="hw-dropdown-menu" role="menu">
                                                    <button
                                                        type="button"
                                                        role="menuitem"
                                                        className="hw-dropdown-menu__item"
                                                        onClick={() => {
                                                            setOpenRowMenuId(null);
                                                            onEdit(hw);
                                                        }}
                                                    >
                                                        <IconEdit size={14} stroke={1.8} aria-hidden="true" />
                                                        <span>Edit settings</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        role="menuitem"
                                                        className="hw-dropdown-menu__item"
                                                        onClick={() => {
                                                            setOpenRowMenuId(null);
                                                            onExtend(hw);
                                                        }}
                                                    >
                                                        <IconCalendarPlus size={14} stroke={1.8} aria-hidden="true" />
                                                        <span>Extend deadline</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        role="menuitem"
                                                        className="hw-dropdown-menu__item"
                                                        onClick={() => {
                                                            setOpenRowMenuId(null);
                                                            onDuplicate(hw);
                                                        }}
                                                    >
                                                        <IconCopy size={14} stroke={1.8} aria-hidden="true" />
                                                        <span>Duplicate</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        role="menuitem"
                                                        className="hw-dropdown-menu__item is-danger"
                                                        onClick={() => {
                                                            setOpenRowMenuId(null);
                                                            onArchive(hw);
                                                        }}
                                                    >
                                                        <IconArchive size={14} stroke={1.8} aria-hidden="true" />
                                                        <span>Archive</span>
                                                    </button>
                                                </div>
                                            ) : null}
                                        </div>
                                    )}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );

    const groupedByStatus = useMemo(() => {
        if (grouping !== 'by_status') return null;
        const buckets = new Map<HomeworkStatus, HomeworkAssignment[]>();
        STATUS_GROUP_ORDER.forEach((s) => buckets.set(s, []));
        const bookItems: HomeworkAssignment[] = [];
        items.forEach((hw) => {
            if (isBookHomeworkCompatibilityProjection(hw)) {
                bookItems.push(hw);
                return;
            }
            const bucket = buckets.get(hw.status);
            if (bucket) bucket.push(hw);
        });
        return { buckets, bookItems };
    }, [grouping, items]);

    return (
        <div className="hw-catalog" data-testid="hw-all-catalog">
            <div className="hw-catalog-toolbar">
                <div className="hw-search-field">
                    <IconSearch size={15} stroke={1.8} className="hw-search-field__icon" aria-hidden="true" />
                    <input
                        type="search"
                        className="hw-search-field__input"
                        placeholder="Search assignment name, class, student, or tag..."
                        aria-label="Search homework"
                        value={searchInput}
                        onChange={(event) => onSearchInputChange(event.target.value)}
                    />
                    {searchInput ? (
                        <button
                            type="button"
                            className="hw-search-field__clear"
                            aria-label="Clear search"
                            onClick={() => onSearchInputChange('')}
                        >
                            <IconX size={14} stroke={2} aria-hidden="true" />
                        </button>
                    ) : null}
                </div>

                <div className="hw-ws-segmented" role="group" aria-label="Catalog grouping">
                    <button
                        type="button"
                        className="hw-ws-segmented__btn"
                        aria-pressed={grouping === 'timeline'}
                        onClick={() => onGroupingChange('timeline')}
                    >
                        Timeline
                    </button>
                    <button
                        type="button"
                        className="hw-ws-segmented__btn"
                        aria-pressed={grouping === 'by_status'}
                        onClick={() => onGroupingChange('by_status')}
                    >
                        By Status
                    </button>
                </div>

                <div className="hw-filter-anchor" ref={filterAnchorRef}>
                    <button
                        ref={filterTriggerRef}
                        type="button"
                        className={`hw-ws-btn${activeFilterCount > 0 ? ' is-active' : ''}`}
                        aria-haspopup="dialog"
                        aria-expanded={filterMenuOpen}
                        onClick={() => setFilterMenuOpen((prev) => !prev)}
                    >
                        <IconFilter size={14} stroke={1.8} aria-hidden="true" />
                        <span>Filters</span>
                        {activeFilterCount > 0 ? (
                            <span className="hw-count-pill">{activeFilterCount}</span>
                        ) : null}
                    </button>

                    {filterMenuOpen ? (
                        <div className="hw-filter-popover" role="dialog" aria-label="Filter homework">
                            <div className="hw-filter-popover__head">
                                <strong>Filters &amp; Sort</strong>
                                <button
                                    type="button"
                                    className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--sm"
                                    onClick={() => setFilterMenuOpen(false)}
                                >
                                    Done
                                </button>
                            </div>

                            <div className="hw-filter-popover__body">
                                <div className="hw-ws-filter-group">
                                    <div className="hw-ws-filter-group__title">Status</div>
                                    {STATUS_FILTER_OPTIONS.map((opt) => (
                                        <label key={opt.value} className="hw-filter-option">
                                            <input
                                                type="checkbox"
                                                checked={filters.statuses.includes(opt.value)}
                                                onChange={() => toggleStatus(opt.value)}
                                            />
                                            <span>{opt.label}</span>
                                        </label>
                                    ))}
                                </div>

                                <div className="hw-ws-filter-group">
                                    <div className="hw-ws-filter-group__title">Closed &amp; Archived Recovery</div>
                                    <label className="hw-filter-option">
                                        <input
                                            type="checkbox"
                                            checked={filters.showClosed}
                                            onChange={(e) => onFiltersChange({ ...filters, showClosed: e.target.checked })}
                                        />
                                        <span>Include closed assignments</span>
                                    </label>
                                    <label className="hw-filter-option">
                                        <input
                                            type="checkbox"
                                            checked={filters.showArchived}
                                            onChange={(e) => onFiltersChange({ ...filters, showArchived: e.target.checked })}
                                        />
                                        <span>Show archived (30-day recovery)</span>
                                    </label>
                                </div>

                                {availableTags.length > 0 ? (
                                    <div className="hw-ws-filter-group">
                                        <div className="hw-ws-filter-group__title">Tag</div>
                                        <select
                                            className="hw-filter-select"
                                            aria-label="Filter by tag"
                                            value={filters.tag ?? ''}
                                            onChange={(e) =>
                                                onFiltersChange({ ...filters, tag: e.target.value || null })
                                            }
                                        >
                                            <option value="">All tags</option>
                                            {availableTags.map((tag) => (
                                                <option key={tag.id} value={tag.id}>{tag.label}</option>
                                            ))}
                                        </select>
                                    </div>
                                ) : null}

                                <div className="hw-ws-filter-group">
                                    <div className="hw-ws-filter-group__title">Sort order</div>
                                    {SORT_OPTIONS.map((opt) => (
                                        <label key={opt.value} className="hw-filter-option">
                                            <input
                                                type="radio"
                                                name="hw-catalog-sort"
                                                checked={filters.sort === opt.value}
                                                onChange={() => onFiltersChange({ ...filters, sort: opt.value })}
                                            />
                                            <span>{opt.label}</span>
                                        </label>
                                    ))}
                                </div>
                            </div>

                            {activeFilterCount > 0 ? (
                                <div className="hw-filter-popover__foot">
                                    <button
                                        type="button"
                                        className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--sm"
                                        onClick={clearAllFilters}
                                    >
                                        Clear all
                                    </button>
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            </div>

            {activeFilterCount > 0 ? (
                <div className="hw-chip-bar" aria-label="Active filters">
                    {filters.statuses.map((status) => (
                        <span key={status} className="hw-filter-chip">
                            <span>Status: {STATUS_GROUP_LABELS[status]}</span>
                            <button
                                type="button"
                                aria-label={`Remove ${STATUS_GROUP_LABELS[status]} filter`}
                                onClick={() => toggleStatus(status)}
                            >
                                <IconX size={11} stroke={2.2} aria-hidden="true" />
                            </button>
                        </span>
                    ))}
                    {filters.tag ? (
                        <span className="hw-filter-chip">
                            <span>
                                Tag: {availableTags.find((t) => t.id === filters.tag)?.label ?? filters.tag}
                            </span>
                            <button
                                type="button"
                                aria-label="Remove tag filter"
                                onClick={() => onFiltersChange({ ...filters, tag: null })}
                            >
                                <IconX size={11} stroke={2.2} aria-hidden="true" />
                            </button>
                        </span>
                    ) : null}
                    {filters.showClosed ? (
                        <span className="hw-filter-chip">
                            <span>Including closed</span>
                            <button
                                type="button"
                                aria-label="Hide closed assignments"
                                onClick={() => onFiltersChange({ ...filters, showClosed: false })}
                            >
                                <IconX size={11} stroke={2.2} aria-hidden="true" />
                            </button>
                        </span>
                    ) : null}
                    {filters.showArchived ? (
                        <span className="hw-filter-chip">
                            <span>Archived recovery</span>
                            <button
                                type="button"
                                aria-label="Hide archived assignments"
                                onClick={() => onFiltersChange({ ...filters, showArchived: false })}
                            >
                                <IconX size={11} stroke={2.2} aria-hidden="true" />
                            </button>
                        </span>
                    ) : null}
                    <button
                        type="button"
                        className="hw-ws-btn hw-ws-btn--ghost hw-ws-btn--sm"
                        onClick={clearAllFilters}
                    >
                        Clear all
                    </button>
                </div>
            ) : null}

            {items.length === 0 ? (
                <div className="hw-empty-state">
                    <h3 className="hw-empty-state__title">No matching homework</h3>
                    <p className="hw-empty-state__detail">
                        {searchInput || activeFilterCount > 0
                            ? 'Try broadening your search or clearing active filters.'
                            : 'Assign your first homework to see it tracked here.'}
                    </p>
                    {searchInput || activeFilterCount > 0 ? (
                        <button
                            type="button"
                            className="hw-ws-btn"
                            onClick={() => {
                                onSearchInputChange('');
                                clearAllFilters();
                            }}
                        >
                            Reset filters
                        </button>
                    ) : (
                        <button
                            type="button"
                            className="hw-ws-btn hw-ws-btn--primary"
                            onClick={onCreateHomework}
                        >
                            Assign homework
                        </button>
                    )}
                </div>
            ) : grouping === 'by_status' && groupedByStatus ? (
                <div className="hw-status-groups">
                    {STATUS_GROUP_ORDER.map((statusKey) => {
                        const groupItems = groupedByStatus.buckets.get(statusKey) ?? [];
                        if (groupItems.length === 0) return null;
                        return (
                            <section key={statusKey} className="hw-status-group">
                                <h3 className="hw-status-group__title">
                                    <span>{STATUS_GROUP_LABELS[statusKey]}</span>
                                    <span className="hw-count-pill">{groupItems.length}</span>
                                </h3>
                                {renderRows(groupItems)}
                            </section>
                        );
                    })}
                    {groupedByStatus.bookItems.length > 0 ? (
                        <section className="hw-status-group">
                            <h3 className="hw-status-group__title">
                                <span>Book Homework</span>
                                <span className="hw-count-pill">{groupedByStatus.bookItems.length}</span>
                            </h3>
                            {renderRows(groupedByStatus.bookItems)}
                        </section>
                    ) : null}
                </div>
            ) : (
                renderRows(items)
            )}

            {hasMore ? (
                <div ref={sentinelRef} className="hw-load-sentinel" aria-hidden="true" />
            ) : null}
        </div>
    );
};

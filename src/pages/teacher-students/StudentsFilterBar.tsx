import React, { useEffect, useRef, useState } from 'react';
import {
    IconAdjustmentsHorizontal,
    IconCheckbox,
    IconLayoutGrid,
    IconList,
    IconRefresh,
    IconX,
} from '@tabler/icons-react';
import { SearchIcon } from '../../components/modern/icons';
import type { SelectOptionItem } from '../../hooks/admin/useTeacherStudentRoster';
import type {
    StudentGroupingMode,
    StudentLayoutMode,
    StudentStatusFilter,
} from './studentPresentation';

export interface StudentsFilterBarProps {
    readonly grouping: StudentGroupingMode;
    readonly onGroupingChange: (mode: StudentGroupingMode) => void;
    readonly searchTerm: string;
    readonly onSearchChange: (value: string) => void;
    readonly onClearSearch: () => void;
    readonly statusFilter: StudentStatusFilter;
    readonly onStatusFilterChange: (status: StudentStatusFilter) => void;
    readonly classFilter: string;
    readonly onClassFilterChange: (value: string) => void;
    readonly classOptions: SelectOptionItem[];
    readonly doneCount: number;
    readonly activeFilterCount: number;
    readonly onClearFilters: () => void;
    readonly layout: StudentLayoutMode;
    readonly onLayoutChange: (layout: StudentLayoutMode) => void;
    readonly selectionMode: boolean;
    readonly onToggleSelectionMode: () => void;
    readonly syncing: boolean;
    readonly onSync: () => void;
}

export const StudentsFilterBar: React.FC<StudentsFilterBarProps> = ({
    grouping,
    onGroupingChange,
    searchTerm,
    onSearchChange,
    onClearSearch,
    statusFilter,
    onStatusFilterChange,
    classFilter,
    onClassFilterChange,
    classOptions,
    doneCount,
    activeFilterCount,
    onClearFilters,
    layout,
    onLayoutChange,
    selectionMode,
    onToggleSelectionMode,
    syncing,
    onSync,
}) => {
    const [filtersOpen, setFiltersOpen] = useState(false);
    const popoverWrapRef = useRef<HTMLDivElement | null>(null);
    const filterButtonRef = useRef<HTMLButtonElement | null>(null);

    useEffect(() => {
        if (!filtersOpen) return;

        const handlePointerDown = (event: MouseEvent) => {
            const target = event.target as Node | null;
            if (target && popoverWrapRef.current && !popoverWrapRef.current.contains(target)) {
                setFiltersOpen(false);
            }
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                setFiltersOpen(false);
                filterButtonRef.current?.focus();
            }
        };

        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [filtersOpen]);

    return (
        <div className="ts-toolbar" role="region" aria-label="Student roster controls">
            <div className="ts-segmented" role="group" aria-label="Roster grouping">
                <button
                    type="button"
                    aria-pressed={grouping === 'all'}
                    onClick={() => onGroupingChange('all')}
                >
                    All Students
                </button>
                <button
                    type="button"
                    aria-pressed={grouping === 'class'}
                    onClick={() => onGroupingChange('class')}
                >
                    By Class
                </button>
            </div>

            <div className="ts-search">
                <span className="ts-search__icon" aria-hidden="true">
                    <SearchIcon size={15} />
                </span>
                <input
                    type="search"
                    className="ts-search__input"
                    aria-label="Search students"
                    placeholder="Search name, email or class..."
                    value={searchTerm}
                    onChange={(event) => onSearchChange(event.target.value)}
                />
                {searchTerm && (
                    <button
                        type="button"
                        className="ts-search__clear"
                        onClick={onClearSearch}
                        aria-label="Clear search"
                    >
                        <IconX size={14} stroke={1.9} aria-hidden="true" />
                    </button>
                )}
            </div>

            <div className="ts-filter-wrap" ref={popoverWrapRef}>
                <button
                    ref={filterButtonRef}
                    type="button"
                    className={`ts-tool-btn${activeFilterCount > 0 ? ' is-active' : ''}`}
                    aria-expanded={filtersOpen}
                    aria-haspopup="dialog"
                    onClick={() => setFiltersOpen((prev) => !prev)}
                >
                    <IconAdjustmentsHorizontal size={15} stroke={1.75} aria-hidden="true" />
                    <span>Filters</span>
                    {activeFilterCount > 0 && (
                        <span className="ts-count-pill">{activeFilterCount}</span>
                    )}
                </button>

                {filtersOpen && (
                    <div
                        className="ts-filter-popover"
                        role="dialog"
                        aria-label="Filter students"
                    >
                        <div className="ts-filter-popover__section">
                            <span className="ts-filter-popover__heading">Student status</span>
                            <div className="ts-filter-popover__list">
                                <button
                                    type="button"
                                    className={statusFilter === 'active' ? 'is-selected' : undefined}
                                    aria-pressed={statusFilter === 'active'}
                                    onClick={() => onStatusFilterChange('active')}
                                >
                                    Active students
                                </button>
                                <button
                                    type="button"
                                    className={statusFilter === 'done' ? 'is-selected' : undefined}
                                    aria-pressed={statusFilter === 'done'}
                                    onClick={() => onStatusFilterChange('done')}
                                >
                                    Done students{doneCount > 0 ? ` (${doneCount})` : ''}
                                </button>
                                <button
                                    type="button"
                                    className={statusFilter === 'all' ? 'is-selected' : undefined}
                                    aria-pressed={statusFilter === 'all'}
                                    onClick={() => onStatusFilterChange('all')}
                                >
                                    All students
                                </button>
                            </div>
                        </div>

                        <div className="ts-filter-popover__section">
                            <label className="ts-filter-popover__heading" htmlFor="ts-class-filter-select">
                                Class
                            </label>
                            <select
                                id="ts-class-filter-select"
                                aria-label="Filter by class"
                                className="ts-filter-popover__select"
                                value={classFilter}
                                onChange={(event) => onClassFilterChange(event.target.value)}
                            >
                                <option value="all">All Classes</option>
                                {classOptions.map((cls) => (
                                    <option key={cls.value} value={cls.value}>
                                        {cls.label}
                                    </option>
                                ))}
                                <option value="none">Unassigned (No Class)</option>
                            </select>
                        </div>

                        <div className="ts-filter-popover__footer">
                            <button
                                type="button"
                                className="ts-filter-popover__clear"
                                onClick={() => {
                                    onClearFilters();
                                    setFiltersOpen(false);
                                }}
                            >
                                Clear
                            </button>
                            <button
                                type="button"
                                className="ts-filter-popover__done"
                                onClick={() => setFiltersOpen(false)}
                            >
                                Done
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {grouping === 'all' && (
                <div className="ts-view-switch" role="group" aria-label="Roster layout">
                    <button
                        type="button"
                        aria-pressed={layout === 'list'}
                        aria-label="List view"
                        title="List view"
                        onClick={() => onLayoutChange('list')}
                    >
                        <IconList size={15} stroke={1.85} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        aria-pressed={layout === 'cards'}
                        aria-label="Card view"
                        title="Card view"
                        onClick={() => onLayoutChange('cards')}
                    >
                        <IconLayoutGrid size={15} stroke={1.85} aria-hidden="true" />
                    </button>
                </div>
            )}

            <button
                type="button"
                className="ts-tool-btn"
                onClick={onSync}
                disabled={syncing}
            >
                <IconRefresh
                    size={14}
                    stroke={1.8}
                    aria-hidden="true"
                    className={syncing ? 'ts-spin' : undefined}
                />
                <span>{syncing ? 'Syncing...' : 'Sync'}</span>
            </button>

            <button
                type="button"
                className={`ts-tool-btn${selectionMode ? ' is-active' : ''}`}
                aria-pressed={selectionMode}
                onClick={onToggleSelectionMode}
            >
                <IconCheckbox size={14} stroke={1.8} aria-hidden="true" />
                <span>Select</span>
            </button>
        </div>
    );
};

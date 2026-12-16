/**
 * WritingFilterMenu & WritingFilterChips
 *
 * Grouped filter popover + removable active chip bar adapted from `@tavrixui/filter-menu`
 * (MIT License, Copyright (c) 2026 Florian Höller / adfects) onto LuyenTap warm-sage
 * `--teacher-*` tokens with trigger-anchored viewport-safe positioning.
 */

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { IconAdjustmentsHorizontal, IconChevronRight, IconX } from '@tabler/icons-react';
import { useScreenSize } from '../../core/platform/hooks/useScreenSize';
import {
    countActiveWritingFilters,
    type WritingFilterSelection,
    type WritingQueueStatusKey,
    type WritingSignalKey,
    type WritingSourceKey,
} from './gradingPresentation';

type FilterGroupKey = 'sources' | 'statuses' | 'signals';

interface FilterOption<T extends string> {
    readonly value: T;
    readonly label: string;
}

const SOURCE_OPTIONS: readonly FilterOption<WritingSourceKey>[] = [
    { value: 'homework', label: 'Homework' },
    { value: 'live-session', label: 'Live session' },
    { value: 'solo-practice', label: 'Solo practice' },
];

const STATUS_OPTIONS: readonly FilterOption<WritingQueueStatusKey>[] = [
    { value: 'pending', label: 'Pending' },
    { value: 'draft', label: 'Draft saved' },
    { value: 'conflict', label: 'Lock conflict' },
];

const SIGNAL_OPTIONS: readonly FilterOption<WritingSignalKey>[] = [
    { value: 'paste', label: 'Paste alerts' },
    { value: 'late', label: 'Late submission' },
    { value: 'imported', label: 'Externally imported' },
];

const GROUP_LABELS: Record<FilterGroupKey, string> = {
    sources: 'Source',
    statuses: 'Status',
    signals: 'Signal',
};

const VALUE_LABELS: Record<string, string> = {
    homework: 'Homework',
    'live-session': 'Live session',
    'solo-practice': 'Solo practice',
    pending: 'Pending',
    draft: 'Draft saved',
    conflict: 'Lock conflict',
    paste: 'Paste alerts',
    late: 'Late',
    imported: 'Imported',
};

export interface WritingFilterMenuProps {
    readonly filters: WritingFilterSelection;
    readonly onChange: (next: WritingFilterSelection) => void;
    readonly onClearAll: () => void;
}

interface PopoverCoords {
    readonly top?: number;
    readonly bottom?: number;
    readonly left: number;
    readonly maxHeight: number;
}

export const WritingFilterMenu: React.FC<WritingFilterMenuProps> = ({
    filters,
    onChange,
    onClearAll,
}) => {
    const popoverId = useId();
    const { width: viewportWidth, height: viewportHeight } = useScreenSize();
    const [open, setOpen] = useState(false);
    const [expandedGroups, setExpandedGroups] = useState<Record<FilterGroupKey, boolean>>({
        sources: true,
        statuses: true,
        signals: false,
    });
    const [coords, setCoords] = useState<PopoverCoords | null>(null);

    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);

    const activeCount = countActiveWritingFilters(filters);

    const updatePosition = useCallback(() => {
        const trigger = triggerRef.current;
        if (!trigger) return;
        const rect = trigger.getBoundingClientRect();
        const gutter = 12;
        const panelWidth = Math.min(312, Math.max(240, viewportWidth - gutter * 2));
        const spaceBelow = viewportHeight - rect.bottom - gutter;
        const spaceAbove = rect.top - gutter;
        const placeAbove = spaceBelow < 240 && spaceAbove > spaceBelow;

        const maxHeight = Math.max(
            180,
            Math.min(440, placeAbove ? spaceAbove - 6 : spaceBelow - 6)
        );
        const left = Math.max(
            gutter,
            Math.min(rect.left, viewportWidth - panelWidth - gutter)
        );

        if (placeAbove) {
            setCoords({
                bottom: Math.max(gutter, viewportHeight - rect.top + 6),
                left,
                maxHeight,
            });
            return;
        }

        const top = Math.min(viewportHeight - gutter - 120, rect.bottom + 6);
        setCoords({ top, left, maxHeight });
    }, [viewportHeight, viewportWidth]);

    useLayoutEffect(() => {
        if (!open) {
            setCoords(null);
            return;
        }
        updatePosition();
    }, [open, updatePosition]);

    useEffect(() => {
        if (!open) return;

        const handlePointerDown = (event: PointerEvent) => {
            const target = event.target as Node | null;
            if (!target) return;
            if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) {
                return;
            }
            setOpen(false);
        };

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                setOpen(false);
                triggerRef.current?.focus();
            }
        };

        const handleScrollOrResize = () => updatePosition();

        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        window.addEventListener('resize', handleScrollOrResize);
        window.addEventListener('scroll', handleScrollOrResize, true);

        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('resize', handleScrollOrResize);
            window.removeEventListener('scroll', handleScrollOrResize, true);
        };
    }, [open, updatePosition]);

    const toggleGroup = (group: FilterGroupKey) => {
        setExpandedGroups((prev) => ({ ...prev, [group]: !prev[group] }));
    };

    const toggleValue = <K extends FilterGroupKey>(
        group: K,
        value: WritingFilterSelection[K][number]
    ) => {
        const current = filters[group] as readonly string[];
        const exists = current.includes(value);
        const updated = exists
            ? current.filter((item) => item !== value)
            : [...current, value];
        onChange({
            ...filters,
            [group]: updated,
        });
    };

    return (
        <div className="tg-filter-menu">
            <button
                ref={triggerRef}
                type="button"
                className={`tg-filter-trigger${activeCount > 0 ? ' has-active' : ''}`}
                aria-expanded={open}
                aria-controls={popoverId}
                aria-haspopup="dialog"
                onClick={() => setOpen((prev) => !prev)}
            >
                <IconAdjustmentsHorizontal size={15} stroke={1.85} aria-hidden="true" />
                <span>Filters</span>
                {activeCount > 0 && (
                    <span className="tg-filter-trigger__count" aria-label={`${activeCount} active filters`}>
                        {activeCount}
                    </span>
                )}
            </button>

            {open && (
                <div
                    ref={panelRef}
                    id={popoverId}
                    role="dialog"
                    aria-label="Filter writing queue"
                    className="tg-filter-popover"
                    style={
                        coords
                            ? {
                                ...(coords.top !== undefined ? { top: `${coords.top}px` } : {}),
                                ...(coords.bottom !== undefined ? { bottom: `${coords.bottom}px` } : {}),
                                left: `${coords.left}px`,
                                maxHeight: `${coords.maxHeight}px`,
                            }
                            : undefined
                    }
                >
                    <div className="tg-filter-popover__head">
                        <span className="tg-filter-popover__title">Filter queue</span>
                        <button
                            type="button"
                            className="tg-filter-popover__clear"
                            disabled={activeCount === 0}
                            onClick={onClearAll}
                        >
                            Clear all
                        </button>
                    </div>

                    <div className="tg-filter-popover__body">
                        <FilterGroupSection
                            label="Source"
                            expanded={expandedGroups.sources}
                            onToggle={() => toggleGroup('sources')}
                            options={SOURCE_OPTIONS}
                            selected={filters.sources}
                            onSelect={(value) => toggleValue('sources', value)}
                        />
                        <FilterGroupSection
                            label="Queue status"
                            expanded={expandedGroups.statuses}
                            onToggle={() => toggleGroup('statuses')}
                            options={STATUS_OPTIONS}
                            selected={filters.statuses}
                            onSelect={(value) => toggleValue('statuses', value)}
                        />
                        <FilterGroupSection
                            label="Signals"
                            expanded={expandedGroups.signals}
                            onToggle={() => toggleGroup('signals')}
                            options={SIGNAL_OPTIONS}
                            selected={filters.signals}
                            onSelect={(value) => toggleValue('signals', value)}
                        />
                    </div>
                </div>
            )}
        </div>
    );
};

interface FilterGroupSectionProps<T extends string> {
    readonly label: string;
    readonly expanded: boolean;
    readonly onToggle: () => void;
    readonly options: readonly FilterOption<T>[];
    readonly selected: readonly T[];
    readonly onSelect: (value: T) => void;
}

function FilterGroupSection<T extends string>({
    label,
    expanded,
    onToggle,
    options,
    selected,
    onSelect,
}: FilterGroupSectionProps<T>): React.ReactElement {
    return (
        <div className="tg-filter-group">
            <button
                type="button"
                className="tg-filter-group__btn"
                aria-expanded={expanded}
                onClick={onToggle}
            >
                <span>{label}</span>
                <IconChevronRight
                    size={14}
                    stroke={1.9}
                    className="tg-filter-group__chevron"
                    aria-hidden="true"
                />
            </button>
            {expanded && (
                <div className="tg-filter-group__opts">
                    {options.map((opt) => (
                        <label key={opt.value} className="tg-filter-opt">
                            <input
                                type="checkbox"
                                checked={selected.includes(opt.value)}
                                onChange={() => onSelect(opt.value)}
                            />
                            <span>{opt.label}</span>
                        </label>
                    ))}
                </div>
            )}
        </div>
    );
}

export interface WritingFilterChipsProps {
    readonly filters: WritingFilterSelection;
    readonly onRemove: (group: FilterGroupKey, value: string) => void;
    readonly onClearAll: () => void;
}

export const WritingFilterChips: React.FC<WritingFilterChipsProps> = ({
    filters,
    onRemove,
    onClearAll,
}) => {
    const chips: Array<{ group: FilterGroupKey; value: string; prefix: string; label: string }> = [];

    for (const source of filters.sources) {
        chips.push({
            group: 'sources',
            value: source,
            prefix: GROUP_LABELS.sources,
            label: VALUE_LABELS[source] ?? source,
        });
    }
    for (const status of filters.statuses) {
        chips.push({
            group: 'statuses',
            value: status,
            prefix: GROUP_LABELS.statuses,
            label: VALUE_LABELS[status] ?? status,
        });
    }
    for (const signal of filters.signals) {
        chips.push({
            group: 'signals',
            value: signal,
            prefix: GROUP_LABELS.signals,
            label: VALUE_LABELS[signal] ?? signal,
        });
    }

    if (chips.length === 0) {
        return null;
    }

    return (
        <div className="tg-chip-bar" role="region" aria-label="Active filters">
            {chips.map((chip) => (
                <span key={`${chip.group}:${chip.value}`} className="tg-filter-chip">
                    <em>{chip.prefix}:</em>
                    <span>{chip.label}</span>
                    <button
                        type="button"
                        className="tg-filter-chip__remove"
                        aria-label={`Remove ${chip.label} filter`}
                        onClick={() => onRemove(chip.group, chip.value)}
                    >
                        <IconX size={12} stroke={2} aria-hidden="true" />
                    </button>
                </span>
            ))}
            <button type="button" className="tg-filter-popover__clear" onClick={onClearAll}>
                Clear all
            </button>
        </div>
    );
};

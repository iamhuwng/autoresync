import React, { useState, useRef, useEffect, useCallback, useMemo, useLayoutEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import {
    IconCheck,
    IconMessagePlus,
    IconPencil,
    IconSearch,
    IconSettings,
    IconTrash,
    IconX,
} from '@tabler/icons-react';
import type { QuickCommentPreset, CommentCategoryId } from '../../types/ielts-writing.types';
import { COMMENT_CATEGORIES } from '../../types/ielts-writing.types';
import type { QuickCommentSelectionSnapshot } from './EssayEditor';
import './QuickCommentsDialog.css';

export type QuickCommentTaskScope = 1 | 2 | 'both';

export interface QuickCommentsDialogProps {
    taskNumber: 1 | 2;
    hasSelection: boolean;
    selectionSnapshot?: QuickCommentSelectionSnapshot | null;
    presets: QuickCommentPreset[];
    recentPresetIds?: string[];
    isMobileSheet?: boolean;
    open: boolean;
    onOpenChange: (nextOpen: boolean) => void;
    onSelectPreset: (preset: QuickCommentPreset) => void;
    onCreatePreset: (
        text: string,
        categoryId: CommentCategoryId,
        taskScope: QuickCommentTaskScope,
    ) => void | Promise<void>;
    onUpdatePreset?: (
        presetId: string,
        patch: { text: string; categoryId: CommentCategoryId; taskScope: QuickCommentTaskScope },
    ) => void | Promise<void>;
    onDeletePreset: (presetId: string) => void | Promise<void>;
}

interface PopoverCoords {
    top?: number;
    bottom?: number;
    left: number;
    maxHeight: number;
}

interface FlatOptionItem {
    optionId: string;
    groupId: string;
    preset: QuickCommentPreset;
    displayLabel: string;
    displayColor: string;
}

const SCOPE_OPTIONS: ReadonlyArray<{ value: QuickCommentTaskScope; label: string; ariaLabel: string }> = [
    { value: 1, label: 'T1', ariaLabel: 'Task 1 only' },
    { value: 2, label: 'T2', ariaLabel: 'Task 2 only' },
    { value: 'both', label: 'All', ariaLabel: 'All tasks' },
];

function resolvePresetScope(preset: QuickCommentPreset): QuickCommentTaskScope {
    if (preset.taskScope === 1 || preset.taskScope === 2 || preset.taskScope === 'both') {
        return preset.taskScope;
    }
    if (preset.categoryId === 'ta') return 1;
    if (preset.categoryId === 'tr') return 2;
    return 'both';
}

function defaultScopeForCategory(categoryId: CommentCategoryId): QuickCommentTaskScope {
    if (categoryId === 'ta') return 1;
    if (categoryId === 'tr') return 2;
    return 'both';
}

function formatScopeBadge(scope: QuickCommentTaskScope): string {
    if (scope === 1) return 'T1';
    if (scope === 2) return 'T2';
    return 'All';
}

function scopesOverlap(a: QuickCommentTaskScope, b: QuickCommentTaskScope): boolean {
    return a === 'both' || b === 'both' || a === b;
}

const QuickCommentsDialog: React.FC<QuickCommentsDialogProps> = ({
    taskNumber,
    hasSelection,
    selectionSnapshot = null,
    presets,
    recentPresetIds = [],
    isMobileSheet = false,
    open: isOpen,
    onOpenChange,
    onSelectPreset,
    onCreatePreset,
    onUpdatePreset,
    onDeletePreset,
}) => {
    const listboxId = useId();

    const [viewMode, setViewMode] = useState<'insert' | 'manage'>('insert');
    const [showAllTasks, setShowAllTasks] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [activeOptionIndex, setActiveOptionIndex] = useState(0);

    const [newPresetText, setNewPresetText] = useState('');
    const [newPresetCategory, setNewPresetCategory] = useState<CommentCategoryId>('gra');
    const [newPresetScope, setNewPresetScope] = useState<QuickCommentTaskScope>('both');

    const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
    const [editingText, setEditingText] = useState('');
    const [editingCategory, setEditingCategory] = useState<CommentCategoryId>('gra');
    const [editingScope, setEditingScope] = useState<QuickCommentTaskScope>('both');

    const [mutationError, setMutationError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [popoverPos, setPopoverPos] = useState<PopoverCoords>({
        top: 64,
        left: 24,
        maxHeight: 420,
    });

    const dialogRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const remapTaskSpecificCategory = useCallback((categoryId: CommentCategoryId): CommentCategoryId => {
        if (taskNumber === 1 && categoryId === 'tr') return 'ta';
        if (taskNumber === 2 && categoryId === 'ta') return 'tr';
        return categoryId;
    }, [taskNumber]);

    // Sync default category when teacher switches Task 1 <-> Task 2
    useEffect(() => {
        setNewPresetCategory((current) => remapTaskSpecificCategory(current));
        setEditingCategory((current) => remapTaskSpecificCategory(current));
    }, [remapTaskSpecificCategory]);

    const positionPopover = useCallback(() => {
        if (isMobileSheet || typeof document === 'undefined') return;
        const vw = document.documentElement.clientWidth || 1280;
        const vh = document.documentElement.clientHeight || 800;
        const width = Math.min(396, vw - 24);
        const margin = 12;
        const gap = 8;
        const minSideSpace = 240;

        const clampLeft = (rawLeft: number) =>
            Math.round(Math.max(margin, Math.min(rawLeft, Math.max(margin, vw - width - margin))));

        // Prefer anchoring above/below the captured selection rect when either side has >= 240px
        if (selectionSnapshot?.rect) {
            const { top: selTop, bottom: selBottom, left: selLeft } = selectionSnapshot.rect;
            const spaceBelow = vh - selBottom - margin;
            const spaceAbove = selTop - margin;

            if (spaceBelow >= minSideSpace) {
                setPopoverPos({
                    top: Math.round(selBottom + gap),
                    bottom: undefined,
                    left: clampLeft(selLeft),
                    maxHeight: Math.round(Math.max(minSideSpace, Math.min(460, spaceBelow - 12))),
                });
                return;
            }
            if (spaceAbove >= minSideSpace) {
                setPopoverPos({
                    top: undefined,
                    bottom: Math.round(Math.max(margin, vh - selTop + gap)),
                    left: clampLeft(selLeft),
                    maxHeight: Math.round(Math.max(minSideSpace, Math.min(460, spaceAbove - 12))),
                });
                return;
            }
        }

        // Fall back to toolbar trigger button when no selection rect or neither side has 240px
        const trigger = triggerRef.current;
        if (!trigger) return;
        const triggerRect = trigger.getBoundingClientRect();
        const spaceBelow = vh - triggerRect.bottom - margin;
        const spaceAbove = triggerRect.top - margin;

        if (spaceBelow >= minSideSpace || spaceBelow >= spaceAbove) {
            setPopoverPos({
                top: Math.round(triggerRect.bottom + gap),
                bottom: undefined,
                left: clampLeft(triggerRect.right - width),
                maxHeight: Math.round(Math.max(180, Math.min(460, spaceBelow - 12))),
            });
        } else {
            setPopoverPos({
                top: undefined,
                bottom: Math.round(Math.max(margin, vh - triggerRect.top + gap)),
                left: clampLeft(triggerRect.right - width),
                maxHeight: Math.round(Math.max(180, Math.min(460, spaceAbove - 12))),
            });
        }
    }, [isMobileSheet, selectionSnapshot]);

    useLayoutEffect(() => {
        if (!isOpen) return;
        positionPopover();

        // Skip autofocus on mobile sheet / coarse touch pointers so virtual keyboard doesn't jump
        const isCoarsePointer = Boolean(isMobileSheet)
            || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);
        if (!isCoarsePointer && viewMode === 'insert') {
            const raf = typeof requestAnimationFrame === 'function'
                ? requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }))
                : null;
            return () => {
                if (raf !== null && typeof cancelAnimationFrame === 'function') {
                    cancelAnimationFrame(raf);
                }
            };
        }
    }, [isMobileSheet, isOpen, positionPopover, viewMode]);

    useEffect(() => {
        if (!isOpen) {
            setViewMode('insert');
            setSearchQuery('');
            setActiveOptionIndex(0);
            setEditingPresetId(null);
            setMutationError(null);
            return;
        }

        const handleClickOutside = (event: MouseEvent) => {
            const target = event.target as Node;
            if (
                dialogRef.current
                && !dialogRef.current.contains(target)
                && triggerRef.current
                && !triggerRef.current.contains(target)
            ) {
                onOpenChange(false);
            }
        };

        const handleScroll = (event: Event) => {
            const target = event.target as Node | null;
            if (target && dialogRef.current?.contains(target)) {
                return;
            }
            positionPopover();
        };

        window.addEventListener('resize', positionPopover);
        document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
        document.addEventListener('mousedown', handleClickOutside);
        return () => {
            window.removeEventListener('resize', positionPopover);
            document.removeEventListener('scroll', handleScroll, true);
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isOpen, onOpenChange, positionPopover]);

    const hasDuplicatePreset = useCallback((
        candidateText: string,
        candidateCategory: CommentCategoryId,
        candidateScope: QuickCommentTaskScope,
        excludePresetId?: string | null,
    ) => {
        const normalized = candidateText.trim().toLowerCase();
        if (!normalized) return false;
        return presets.some((preset) => {
            if (excludePresetId && preset.id === excludePresetId) {
                return false;
            }
            if (preset.text.trim().toLowerCase() !== normalized) {
                return false;
            }
            if (preset.categoryId !== candidateCategory) {
                return false;
            }
            return scopesOverlap(resolvePresetScope(preset), candidateScope);
        });
    }, [presets]);

    const handlePresetClick = useCallback((preset: QuickCommentPreset) => {
        if (!hasSelection) {
            setMutationError('Highlight text in the essay first to insert this quick comment.');
            return;
        }
        const adjustedCategoryId = remapTaskSpecificCategory(preset.categoryId);
        const adjustedPreset = {
            ...preset,
            categoryId: adjustedCategoryId,
            categoryLabel: COMMENT_CATEGORIES[adjustedCategoryId].label,
            color: COMMENT_CATEGORIES[adjustedCategoryId].color,
        };

        setMutationError(null);
        onSelectPreset(adjustedPreset);
        onOpenChange(false);
    }, [hasSelection, onOpenChange, onSelectPreset, remapTaskSpecificCategory]);

    const handleAddPreset = useCallback(async () => {
        const trimmed = newPresetText.trim();
        if (!trimmed || busy) return;

        if (hasDuplicatePreset(trimmed, newPresetCategory, newPresetScope, null)) {
            setMutationError('A preset with this text already exists in this category and task scope.');
            return;
        }

        setBusy(true);
        setMutationError(null);
        try {
            await onCreatePreset(trimmed, newPresetCategory, newPresetScope);
            setNewPresetText('');
        } catch (err) {
            setMutationError(err instanceof Error ? err.message : 'Failed to save preset.');
        } finally {
            setBusy(false);
        }
    }, [busy, hasDuplicatePreset, newPresetCategory, newPresetScope, newPresetText, onCreatePreset]);

    const handleSaveEdit = useCallback(async () => {
        if (!editingPresetId || !onUpdatePreset || busy) return;
        const trimmed = editingText.trim();
        if (!trimmed) return;

        if (hasDuplicatePreset(trimmed, editingCategory, editingScope, editingPresetId)) {
            setMutationError('A preset with this text already exists in this category and task scope.');
            return;
        }

        setBusy(true);
        setMutationError(null);
        try {
            await onUpdatePreset(editingPresetId, {
                text: trimmed,
                categoryId: editingCategory,
                taskScope: editingScope,
            });
            setEditingPresetId(null);
        } catch (err) {
            setMutationError(err instanceof Error ? err.message : 'Failed to update preset.');
        } finally {
            setBusy(false);
        }
    }, [busy, editingCategory, editingPresetId, editingScope, editingText, hasDuplicatePreset, onUpdatePreset]);

    const handleDeletePreset = useCallback(async (presetId: string) => {
        if (busy) return;
        setBusy(true);
        setMutationError(null);
        try {
            await onDeletePreset(presetId);
            if (editingPresetId === presetId) {
                setEditingPresetId(null);
            }
        } catch (err) {
            setMutationError(err instanceof Error ? err.message : 'Failed to remove preset.');
        } finally {
            setBusy(false);
        }
    }, [busy, editingPresetId, onDeletePreset]);

    const taskSpecificCategoryId: CommentCategoryId = taskNumber === 1 ? 'ta' : 'tr';
    const taskSpecificLabel = taskNumber === 1 ? 'TA' : 'TR';

    const resolveDisplayMeta = useCallback((preset: QuickCommentPreset) => {
        const displayCategoryId: CommentCategoryId =
            viewMode === 'insert' && (preset.categoryId === 'ta' || preset.categoryId === 'tr')
                ? taskSpecificCategoryId
                : preset.categoryId;
        const category = COMMENT_CATEGORIES[displayCategoryId] || COMMENT_CATEGORIES.uncategorized;
        const displayLabel =
            viewMode === 'insert' && (preset.categoryId === 'ta' || preset.categoryId === 'tr')
                ? taskSpecificLabel
                : (preset.categoryLabel || category.label);
        return { displayCategoryId, displayLabel, displayColor: category.color };
    }, [taskSpecificCategoryId, taskSpecificLabel, viewMode]);

    const matchesSearchAndTask = useCallback((preset: QuickCommentPreset, includeAllTasks: boolean) => {
        const scope = resolvePresetScope(preset);
        if (!includeAllTasks && scope !== 'both' && scope !== taskNumber) {
            return false;
        }
        const normalizedQuery = searchQuery.trim().toLowerCase();
        if (!normalizedQuery) {
            return true;
        }
        return (
            preset.text.toLowerCase().includes(normalizedQuery)
            || preset.categoryLabel.toLowerCase().includes(normalizedQuery)
        );
    }, [searchQuery, taskNumber]);

    const recentVisiblePresets = useMemo(() => {
        if (recentPresetIds.length === 0) return [];
        const byId = new Map(presets.map((preset) => [preset.id, preset]));
        const matched: QuickCommentPreset[] = [];
        for (const id of recentPresetIds) {
            const preset = byId.get(id);
            if (preset && matchesSearchAndTask(preset, false)) {
                matched.push(preset);
                if (matched.length >= 3) break;
            }
        }
        return matched;
    }, [matchesSearchAndTask, presets, recentPresetIds]);

    const groupedInsertPresets = useMemo(() => {
        const groups: Record<string, { label: string; color: string; presets: QuickCommentPreset[] }> = {};

        for (const preset of presets) {
            if (!matchesSearchAndTask(preset, false)) continue;
            const { displayCategoryId, displayLabel, displayColor } = resolveDisplayMeta(preset);

            if (!groups[displayCategoryId]) {
                groups[displayCategoryId] = {
                    label: displayLabel,
                    color: displayColor,
                    presets: [],
                };
            }
            groups[displayCategoryId].presets.push(preset);
        }

        const order: CommentCategoryId[] = [taskSpecificCategoryId, 'cc', 'lr', 'gra', 'uncategorized'];
        return order
            .filter((id) => groups[id])
            .map((id) => ({ id, ...groups[id]! }));
    }, [matchesSearchAndTask, presets, resolveDisplayMeta, taskSpecificCategoryId]);

    const flatInsertOptions = useMemo<FlatOptionItem[]>(() => {
        const items: FlatOptionItem[] = [];
        recentVisiblePresets.forEach((preset) => {
            const { displayLabel, displayColor } = resolveDisplayMeta(preset);
            items.push({
                optionId: `qc-opt-recent-${preset.id}`,
                groupId: 'recent',
                preset,
                displayLabel,
                displayColor,
            });
        });
        groupedInsertPresets.forEach((group) => {
            group.presets.forEach((preset) => {
                items.push({
                    optionId: `qc-opt-${group.id}-${preset.id}`,
                    groupId: group.id,
                    preset,
                    displayLabel: group.label,
                    displayColor: group.color,
                });
            });
        });
        return items;
    }, [groupedInsertPresets, recentVisiblePresets, resolveDisplayMeta]);

    useEffect(() => {
        setActiveOptionIndex(0);
    }, [searchQuery, taskNumber, viewMode, isOpen]);

    const clampedActiveIndex = flatInsertOptions.length > 0
        ? Math.min(activeOptionIndex, flatInsertOptions.length - 1)
        : -1;
    const activeOption = clampedActiveIndex >= 0 ? flatInsertOptions[clampedActiveIndex] : null;

    const handleInsertSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (flatInsertOptions.length === 0) return;

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveOptionIndex((current) => (current + 1) % flatInsertOptions.length);
            return;
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveOptionIndex((current) => (current - 1 + flatInsertOptions.length) % flatInsertOptions.length);
            return;
        }
        if (event.key === 'Enter' && activeOption) {
            event.preventDefault();
            handlePresetClick(activeOption.preset);
        }
    };

    const managePresets = useMemo(() => {
        return presets.filter((preset) => matchesSearchAndTask(preset, showAllTasks));
    }, [matchesSearchAndTask, presets, showAllTasks]);

    const categoryOptions = useMemo(() => {
        if (viewMode === 'manage' && showAllTasks) {
            return [
                { id: 'gra' as CommentCategoryId, label: 'GRA' },
                { id: 'lr' as CommentCategoryId, label: 'LR' },
                { id: 'cc' as CommentCategoryId, label: 'CC' },
                { id: 'ta' as CommentCategoryId, label: 'TA' },
                { id: 'tr' as CommentCategoryId, label: 'TR' },
                { id: 'uncategorized' as CommentCategoryId, label: 'General' },
            ];
        }
        return [
            { id: 'gra' as CommentCategoryId, label: 'GRA' },
            { id: 'lr' as CommentCategoryId, label: 'LR' },
            { id: 'cc' as CommentCategoryId, label: 'CC' },
            {
                id: taskSpecificCategoryId,
                label: COMMENT_CATEGORIES[taskSpecificCategoryId].label,
            },
            { id: 'uncategorized' as CommentCategoryId, label: 'General' },
        ];
    }, [showAllTasks, taskSpecificCategoryId, viewMode]);

    const portalRoot = typeof document !== 'undefined' ? document.body : null;
    const desktopStyle: React.CSSProperties | undefined = isMobileSheet
        ? undefined
        : {
            top: popoverPos.top,
            bottom: popoverPos.bottom,
            left: popoverPos.left,
            maxHeight: popoverPos.maxHeight,
        };

    const popoverNode = isOpen ? (
        <div
            ref={dialogRef}
            className={`quick-comments-dialog ${isMobileSheet ? 'quick-comments-dialog--mobile-sheet' : ''}`}
            id="quick-comments-dialog"
            role="dialog"
            aria-label="Quick Comments"
            style={desktopStyle}
        >
            <div className="quick-comments-header">
                <div className="quick-comments-header-top">
                    <span className="quick-comments-title">
                        {viewMode === 'insert' ? 'Quick Comments' : 'Manage Quick Comments'}
                    </span>
                    <div className="quick-comments-header-actions">
                        <button
                            type="button"
                            className={`quick-comments-mode-btn ${viewMode === 'manage' ? 'is-active' : ''}`}
                            onClick={() => {
                                setMutationError(null);
                                setEditingPresetId(null);
                                setViewMode((current) => (current === 'insert' ? 'manage' : 'insert'));
                            }}
                            aria-pressed={viewMode === 'manage'}
                        >
                            {viewMode === 'insert' ? (
                                <>
                                    <IconSettings size={13} stroke={1.9} aria-hidden="true" />
                                    <span>Manage</span>
                                </>
                            ) : (
                                <span>Done</span>
                            )}
                        </button>
                        <button
                            type="button"
                            className="quick-comments-close"
                            onClick={() => onOpenChange(false)}
                            aria-label="Close Quick Comments"
                        >
                            <IconX size={14} stroke={2} aria-hidden="true" />
                        </button>
                    </div>
                </div>

                <div className="quick-comments-search-wrap">
                    <IconSearch size={14} stroke={1.9} className="quick-comments-search-icon" aria-hidden="true" />
                    <input
                        ref={searchInputRef}
                        type="text"
                        className="quick-comments-search"
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        onKeyDown={viewMode === 'insert' ? handleInsertSearchKeyDown : undefined}
                        placeholder={viewMode === 'insert' ? 'Search presets or category (↑↓ + Enter)...' : 'Filter presets...'}
                        aria-label="Search quick comments"
                        role={viewMode === 'insert' ? 'combobox' : undefined}
                        aria-expanded={viewMode === 'insert' ? true : undefined}
                        aria-controls={viewMode === 'insert' ? listboxId : undefined}
                        aria-activedescendant={viewMode === 'insert' ? activeOption?.optionId : undefined}
                        aria-autocomplete={viewMode === 'insert' ? 'list' : undefined}
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            className="quick-comments-search-clear"
                            onClick={() => setSearchQuery('')}
                            aria-label="Clear search"
                        >
                            <IconX size={12} stroke={2} aria-hidden="true" />
                        </button>
                    )}
                </div>

                {viewMode === 'manage' && (
                    <label className="quick-comments-scope-filter">
                        <input
                            type="checkbox"
                            checked={showAllTasks}
                            onChange={(event) => setShowAllTasks(event.target.checked)}
                        />
                        <span>Show all tasks</span>
                    </label>
                )}

                {viewMode === 'insert' && !hasSelection && (
                    <div className="quick-comments-hint">
                        Highlight text in the essay to insert a preset — or switch to Manage to edit your library.
                    </div>
                )}

                {mutationError && (
                    <div className="quick-comments-error" role="alert">
                        {mutationError}
                    </div>
                )}
            </div>

            {viewMode === 'insert' ? (
                <div
                    className="quick-comments-body"
                    id={listboxId}
                    role="listbox"
                    aria-label="Quick comment presets"
                >
                    {flatInsertOptions.length === 0 ? (
                        <div className="quick-comments-empty">No matching presets found.</div>
                    ) : (
                        <>
                            {recentVisiblePresets.length > 0 && (
                                <div className="quick-comments-group" role="presentation">
                                    <div className="quick-comments-group-header is-recent">
                                        <span>Recent</span>
                                    </div>
                                    <div className="quick-comments-list">
                                        {recentVisiblePresets.map((preset) => {
                                            const optionId = `qc-opt-recent-${preset.id}`;
                                            const optionIdx = flatInsertOptions.findIndex((item) => item.optionId === optionId);
                                            const isSelected = optionIdx === clampedActiveIndex;
                                            const { displayLabel, displayColor } = resolveDisplayMeta(preset);

                                            return (
                                                <div
                                                    key={optionId}
                                                    id={optionId}
                                                    role="option"
                                                    aria-selected={isSelected}
                                                    tabIndex={-1}
                                                    className={`quick-comment-option ${isSelected ? 'is-active' : ''} ${!hasSelection ? 'is-browse-only' : ''}`}
                                                    onMouseEnter={() => setActiveOptionIndex(optionIdx)}
                                                    onClick={() => handlePresetClick(preset)}
                                                    title={hasSelection ? `Insert "${preset.text}"` : 'Select text first to insert'}
                                                >
                                                    <span className="quick-comment-option-text">{preset.text}</span>
                                                    <span className="quick-comment-option-tag">
                                                        <span className="group-dot" style={{ backgroundColor: displayColor }} aria-hidden="true" />
                                                        {displayLabel}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {groupedInsertPresets.map((group) => (
                                <div key={group.id} className="quick-comments-group" role="presentation">
                                    <div
                                        className="quick-comments-group-header"
                                        style={{ borderLeftColor: group.color }}
                                    >
                                        <span className="group-dot" style={{ backgroundColor: group.color }} aria-hidden="true" />
                                        <span>{group.label}</span>
                                    </div>
                                    <div className="quick-comments-list">
                                        {group.presets.map((preset) => {
                                            const optionId = `qc-opt-${group.id}-${preset.id}`;
                                            const optionIdx = flatInsertOptions.findIndex((item) => item.optionId === optionId);
                                            const isSelected = optionIdx === clampedActiveIndex;

                                            return (
                                                <div
                                                    key={optionId}
                                                    id={optionId}
                                                    role="option"
                                                    aria-selected={isSelected}
                                                    tabIndex={-1}
                                                    className={`quick-comment-option ${isSelected ? 'is-active' : ''} ${!hasSelection ? 'is-browse-only' : ''}`}
                                                    onMouseEnter={() => setActiveOptionIndex(optionIdx)}
                                                    onClick={() => handlePresetClick(preset)}
                                                    title={hasSelection ? `Insert "${preset.text}"` : 'Select text first to insert'}
                                                >
                                                    <span className="quick-comment-option-text">{preset.text}</span>
                                                    <span className="quick-comment-option-tag">
                                                        <span className="group-dot" style={{ backgroundColor: group.color }} aria-hidden="true" />
                                                        {group.label}
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))}
                        </>
                    )}
                </div>
            ) : (
                <>
                    <div className="quick-comments-add" id="quick-comments-add-section">
                        <div className="quick-comments-manage-form">
                            <input
                                className="quick-comments-add-input quick-comments-full-input"
                                type="text"
                                value={newPresetText}
                                onChange={(event) => {
                                    setNewPresetText(event.target.value);
                                    if (mutationError) setMutationError(null);
                                }}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                        event.preventDefault();
                                        void handleAddPreset();
                                    }
                                }}
                                placeholder="Add reusable preset..."
                                aria-label="New preset text"
                                id="quick-comments-add-input"
                            />
                            <div className="quick-comments-manage-controls">
                                <select
                                    className="quick-comments-add-category"
                                    value={newPresetCategory}
                                    onChange={(event) => {
                                        const nextCat = event.target.value as CommentCategoryId;
                                        setNewPresetCategory(nextCat);
                                        setNewPresetScope(defaultScopeForCategory(nextCat));
                                    }}
                                    id="quick-comments-add-category"
                                    aria-label="New preset category"
                                >
                                    {categoryOptions.map((option) => (
                                        <option key={option.id} value={option.id}>{option.label}</option>
                                    ))}
                                </select>
                                <div className="quick-comments-scope-segment" role="group" aria-label="New preset task scope">
                                    {SCOPE_OPTIONS.map((opt) => (
                                        <button
                                            key={String(opt.value)}
                                            type="button"
                                            className={`quick-comments-scope-btn ${newPresetScope === opt.value ? 'is-active' : ''}`}
                                            aria-pressed={newPresetScope === opt.value}
                                            aria-label={opt.ariaLabel}
                                            onClick={() => setNewPresetScope(opt.value)}
                                        >
                                            {opt.label}
                                        </button>
                                    ))}
                                </div>
                                <button
                                    type="button"
                                    className="quick-comments-add-btn"
                                    onClick={() => void handleAddPreset()}
                                    disabled={!newPresetText.trim() || busy}
                                    id="quick-comments-add-btn"
                                >
                                    Save
                                </button>
                            </div>
                        </div>
                    </div>

                    <div className="quick-comments-body">
                        {managePresets.length === 0 ? (
                            <div className="quick-comments-empty">No presets match this filter.</div>
                        ) : (
                            <div className="quick-comments-manage-list">
                                {managePresets.map((preset) => {
                                    const presetScope = resolvePresetScope(preset);
                                    const category = COMMENT_CATEGORIES[preset.categoryId] || COMMENT_CATEGORIES.uncategorized;

                                    if (editingPresetId === preset.id) {
                                        return (
                                            <div key={preset.id} className="quick-comment-edit-card">
                                                <input
                                                    type="text"
                                                    className="quick-comments-add-input quick-comments-full-input"
                                                    value={editingText}
                                                    onChange={(event) => {
                                                        setEditingText(event.target.value);
                                                        if (mutationError) setMutationError(null);
                                                    }}
                                                    onKeyDown={(event) => {
                                                        if (event.key === 'Enter') {
                                                            event.preventDefault();
                                                            void handleSaveEdit();
                                                        }
                                                    }}
                                                    aria-label="Edit preset text"
                                                    autoFocus
                                                />
                                                <div className="quick-comments-manage-controls">
                                                    <select
                                                        className="quick-comments-add-category"
                                                        value={editingCategory}
                                                        onChange={(event) => setEditingCategory(event.target.value as CommentCategoryId)}
                                                        aria-label="Edit preset category"
                                                    >
                                                        {categoryOptions.map((opt) => (
                                                            <option key={opt.id} value={opt.id}>{opt.label}</option>
                                                        ))}
                                                    </select>
                                                    <div className="quick-comments-scope-segment" role="group" aria-label="Edit preset task scope">
                                                        {SCOPE_OPTIONS.map((opt) => (
                                                            <button
                                                                key={String(opt.value)}
                                                                type="button"
                                                                className={`quick-comments-scope-btn ${editingScope === opt.value ? 'is-active' : ''}`}
                                                                aria-pressed={editingScope === opt.value}
                                                                aria-label={`Edit scope ${opt.ariaLabel}`}
                                                                onClick={() => setEditingScope(opt.value)}
                                                            >
                                                                {opt.label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                    <button
                                                        type="button"
                                                        className="quick-comment-icon-btn is-confirm"
                                                        onClick={() => void handleSaveEdit()}
                                                        disabled={!editingText.trim() || busy}
                                                        aria-label="Save preset"
                                                    >
                                                        <IconCheck size={13} stroke={2.1} aria-hidden="true" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="quick-comment-icon-btn"
                                                        onClick={() => {
                                                            setEditingPresetId(null);
                                                            setMutationError(null);
                                                        }}
                                                        aria-label="Cancel edit"
                                                    >
                                                        <IconX size={13} stroke={2} aria-hidden="true" />
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    }

                                    return (
                                        <div key={preset.id} className="quick-comment-manage-row">
                                            <div className="quick-comment-manage-main">
                                                <span className="quick-comment-manage-text">{preset.text}</span>
                                                <div className="quick-comment-manage-meta">
                                                    <span className="quick-comment-option-tag">
                                                        <span className="group-dot" style={{ backgroundColor: category.color }} aria-hidden="true" />
                                                        {preset.categoryLabel || category.label}
                                                    </span>
                                                    <span className="quick-comment-scope-badge">
                                                        {formatScopeBadge(presetScope)}
                                                    </span>
                                                    {preset.isDefault && (
                                                        <span className="quick-comment-default-badge">Default</span>
                                                    )}
                                                </div>
                                            </div>
                                            {!preset.isDefault && (
                                                <div className="quick-comment-manage-actions">
                                                    {onUpdatePreset && (
                                                        <button
                                                            type="button"
                                                            className="chip-action-btn"
                                                            onClick={() => {
                                                                setMutationError(null);
                                                                setEditingPresetId(preset.id);
                                                                setEditingText(preset.text);
                                                                setEditingCategory(preset.categoryId);
                                                                setEditingScope(presetScope);
                                                            }}
                                                            title="Edit preset"
                                                            aria-label={`Edit preset ${preset.text}`}
                                                        >
                                                            <IconPencil size={13} stroke={1.9} aria-hidden="true" />
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        className="chip-action-btn chip-action-delete"
                                                        onClick={() => void handleDeletePreset(preset.id)}
                                                        title="Remove preset"
                                                        aria-label={`Remove preset ${preset.text}`}
                                                    >
                                                        <IconTrash size={13} stroke={1.9} aria-hidden="true" />
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    ) : null;

    return (
        <div className="quick-comments-wrapper" id="quick-comments-wrapper">
            <button
                ref={triggerRef}
                type="button"
                className={`essay-toolbar-btn quick-comments-trigger ${isOpen ? 'is-active' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onOpenChange(!isOpen)}
                title="Quick Comments (Alt+Q)"
                aria-expanded={isOpen}
                aria-haspopup="dialog"
                id="quick-comments-fab"
            >
                <IconMessagePlus className="essay-toolbar-icon" size={16} stroke={1.85} aria-hidden="true" />
                <span className="quick-comments-fab-label">Quick</span>
            </button>

            {popoverNode && (portalRoot ? createPortal(popoverNode, portalRoot) : popoverNode)}
        </div>
    );
};

export default QuickCommentsDialog;

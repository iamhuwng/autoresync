import React, { useEffect, useId, useRef, useState } from 'react';
import {
    IconAlertTriangle,
    IconBolt,
    IconBook2,
    IconBroadcast,
    IconChalkboard,
    IconFileText,
    IconLayoutGrid,
    IconSearch,
    IconUser,
} from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../../assignment/NativeDialog';
import './AdminQuickFinder.css';

export type AdminQuickFinderResultKind =
    | 'workspace'
    | 'action'
    | 'user'
    | 'class'
    | 'course'
    | 'material'
    | 'session';

export interface AdminQuickFinderResult {
    readonly id: string;
    readonly kind: AdminQuickFinderResultKind;
    readonly title: string;
    readonly subtitle?: string;
    readonly badge?: string;
}

export interface AdminQuickFinderProps {
    readonly opened: boolean;
    readonly onClose: () => void;
    readonly query: string;
    readonly onQueryChange: (query: string) => void;
    readonly loading?: boolean;
    readonly error?: string | null;
    readonly results: readonly AdminQuickFinderResult[];
    readonly onSelect: (id: string) => void;
}

const KIND_LABELS: Record<AdminQuickFinderResultKind, string> = {
    workspace: 'Workspace',
    action: 'Action',
    user: 'User',
    class: 'Class',
    course: 'Course',
    material: 'Material',
    session: 'Session',
};

function renderKindIcon(kind: AdminQuickFinderResultKind): React.ReactNode {
    switch (kind) {
        case 'workspace':
            return <IconLayoutGrid size={16} stroke={1.8} aria-hidden="true" />;
        case 'action':
            return <IconBolt size={16} stroke={1.8} aria-hidden="true" />;
        case 'user':
            return <IconUser size={16} stroke={1.8} aria-hidden="true" />;
        case 'class':
            return <IconChalkboard size={16} stroke={1.8} aria-hidden="true" />;
        case 'course':
            return <IconBook2 size={16} stroke={1.8} aria-hidden="true" />;
        case 'material':
            return <IconFileText size={16} stroke={1.8} aria-hidden="true" />;
        case 'session':
            return <IconBroadcast size={16} stroke={1.8} aria-hidden="true" />;
    }
}

/**
 * Global Quick Finder modal built on canonical NativeDialog (<dialog>):
 * - Light-dismiss via `closeOnBackdropClick={true}` (`closedby="any"` + Safari fallback)
 * - Full keyboard navigation: ArrowDown / ArrowUp / Home / End / Enter
 * - Zero `aria-controls` clutter; clean loading, error, and empty states.
 */
export const AdminQuickFinder: React.FC<AdminQuickFinderProps> = ({
    opened,
    onClose,
    query,
    onQueryChange,
    loading = false,
    error = null,
    results,
    onSelect,
}) => {
    const [activeIndex, setActiveIndex] = useState(0);
    const listId = useId();
    const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

    useEffect(() => {
        setActiveIndex(results.length > 0 ? 0 : -1);
    }, [results, opened]);

    useEffect(() => {
        if (!opened || activeIndex < 0) return;
        const activeButton = itemRefs.current[activeIndex];
        activeButton?.scrollIntoView({ block: 'nearest' });
    }, [activeIndex, opened]);

    const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (results.length === 0) return;

        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex((prev) => (prev + 1) % results.length);
            return;
        }

        if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
            return;
        }

        if (event.key === 'Home') {
            event.preventDefault();
            setActiveIndex(0);
            return;
        }

        if (event.key === 'End') {
            event.preventDefault();
            setActiveIndex(results.length - 1);
            return;
        }

        if (event.key === 'Enter' && activeIndex >= 0 && activeIndex < results.length) {
            event.preventDefault();
            onSelect(results[activeIndex].id);
        }
    };

    const activeDescendantId =
        activeIndex >= 0 && activeIndex < results.length
            ? `${listId}-opt-${activeIndex}`
            : undefined;

    const searchHeaderSlot = (
        <div className="admin-quick-finder__search-bar">
            <IconSearch
                size={17}
                stroke={1.85}
                className="admin-quick-finder__search-icon"
                aria-hidden="true"
            />
            <input
                ref={setNativeDialogAutofocus}
                type="search"
                className="admin-quick-finder__input"
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Search workspaces, users, classes, courses, materials, sessions…"
                aria-label="Search admin workspaces and records"
                aria-activedescendant={activeDescendantId}
                autoComplete="off"
                spellCheck={false}
            />
        </div>
    );

    const footer = (
        <div className="admin-quick-finder__footer">
            <span className="admin-quick-finder__hint">
                <kbd>↑</kbd>
                <kbd>↓</kbd>
                <span>Navigate</span>
            </span>
            <span className="admin-quick-finder__hint">
                <kbd>Enter</kbd>
                <span>Open</span>
            </span>
            <span className="admin-quick-finder__hint">
                <kbd>Esc</kbd>
                <span>Close</span>
            </span>
        </div>
    );

    return (
        <NativeDialog
            opened={opened}
            onClose={onClose}
            title="Quick Finder"
            size="md"
            flushBody={true}
            closeOnBackdropClick={true}
            headerSlot={searchHeaderSlot}
            footer={footer}
            className="admin-quick-finder"
        >
            <div className="admin-quick-finder__results" role="region" aria-label="Search results">
                {loading && (
                    <div className="admin-quick-finder__state" role="status" aria-live="polite">
                        <span className="admin-quick-finder__spinner" aria-hidden="true" />
                        <span>Searching…</span>
                    </div>
                )}

                {!loading && error && (
                    <div className="admin-quick-finder__state admin-quick-finder__state--error" role="alert">
                        <IconAlertTriangle size={16} stroke={1.8} aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                {!loading && !error && results.length === 0 && (
                    <div className="admin-quick-finder__state" role="status">
                        <span>{query.trim() ? 'No matching records.' : 'No items available.'}</span>
                    </div>
                )}

                {!loading && !error && results.length > 0 && (
                    <ul id={listId} className="admin-quick-finder__list" role="listbox" aria-label="Results">
                        {results.map((item, index) => {
                            const isActive = index === activeIndex;
                            return (
                                <li
                                    key={item.id}
                                    id={`${listId}-opt-${index}`}
                                    role="option"
                                    aria-selected={isActive}
                                    className="admin-quick-finder__item"
                                >
                                    <button
                                        ref={(node) => {
                                            itemRefs.current[index] = node;
                                        }}
                                        type="button"
                                        tabIndex={-1}
                                        className={`admin-quick-finder__row${isActive ? ' is-active' : ''}`}
                                        onMouseEnter={() => setActiveIndex(index)}
                                        onClick={() => onSelect(item.id)}
                                    >
                                        <span className={`admin-quick-finder__kind-icon is-${item.kind}`}>
                                            {renderKindIcon(item.kind)}
                                        </span>
                                        <span className="admin-quick-finder__row-main">
                                            <span className="admin-quick-finder__row-title">{item.title}</span>
                                            {item.subtitle && (
                                                <span className="admin-quick-finder__row-sub">
                                                    {item.subtitle}
                                                </span>
                                            )}
                                        </span>
                                        <span className="admin-quick-finder__row-tags">
                                            {item.badge && (
                                                <span className="admin-quick-finder__badge">
                                                    {item.badge}
                                                </span>
                                            )}
                                            <span className="admin-quick-finder__kind-tag">
                                                {KIND_LABELS[item.kind]}
                                            </span>
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </NativeDialog>
    );
};

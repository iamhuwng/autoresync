import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import './TeacherUnderlineTabs.css';

export interface TeacherUnderlineTabItem<T extends string = string> {
    readonly id: T;
    readonly label: string;
    readonly icon?: React.ReactNode;
    readonly count?: number;
    readonly countTestId?: string;
    readonly panelId?: string;
}

export interface TeacherUnderlineTabsProps<T extends string = string> {
    readonly items: readonly TeacherUnderlineTabItem<T>[];
    readonly activeId: T;
    readonly onChange: (id: T) => void;
    readonly ariaLabel: string;
    readonly className?: string;
    /** Optional prefix used to derive tab `id` and default `aria-controls` panel IDs. */
    readonly idPrefix?: string;
}

/**
 * Editorial underline section tabs for Teacher Workspace Archetype 2 & 3 pages
 * (Students, Homework, Classes, Courses, Profile & Settings).
 *
 * Implements WAI-ARIA tablist keyboard navigation (ArrowLeft/ArrowRight/Home/End + roving tabindex),
 * edge-fade scroll affordances, active-tab auto-scroll, and >= 44px touch targets.
 */
export function TeacherUnderlineTabs<T extends string = string>({
    items,
    activeId,
    onChange,
    ariaLabel,
    className,
    idPrefix: explicitIdPrefix,
}: TeacherUnderlineTabsProps<T>): React.ReactElement {
    const autoIdPrefix = useId();
    const idPrefix = explicitIdPrefix ?? autoIdPrefix;

    const listRef = useRef<HTMLDivElement | null>(null);
    const tabRefs = useRef<Map<T, HTMLButtonElement | null>>(new Map());
    const [overflowStart, setOverflowStart] = useState(false);
    const [overflowEnd, setOverflowEnd] = useState(false);

    const updateOverflowState = useCallback(() => {
        const el = listRef.current;
        if (!el) return;
        const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
        if (maxScroll <= 1) {
            setOverflowStart(false);
            setOverflowEnd(false);
            return;
        }
        setOverflowStart(el.scrollLeft > 2);
        setOverflowEnd(el.scrollLeft < maxScroll - 2);
    }, []);

    useEffect(() => {
        updateOverflowState();
        const el = listRef.current;
        if (!el) return undefined;

        const handleScroll = () => updateOverflowState();
        el.addEventListener('scroll', handleScroll, { passive: true });
        window.addEventListener('resize', handleScroll);

        let resizeObserver: ResizeObserver | null = null;
        if (typeof ResizeObserver === 'function') {
            resizeObserver = new ResizeObserver(() => updateOverflowState());
            resizeObserver.observe(el);
        }

        return () => {
            el.removeEventListener('scroll', handleScroll);
            window.removeEventListener('resize', handleScroll);
            resizeObserver?.disconnect();
        };
    }, [items.length, updateOverflowState]);

    useEffect(() => {
        const activeButton = tabRefs.current.get(activeId);
        if (activeButton && typeof activeButton.scrollIntoView === 'function') {
            activeButton.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        updateOverflowState();
    }, [activeId, updateOverflowState]);

    const handleKeyDown = useCallback(
        (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
            if (items.length === 0) return;

            let nextIndex: number | null = null;
            if (event.key === 'ArrowRight') {
                nextIndex = (currentIndex + 1) % items.length;
            } else if (event.key === 'ArrowLeft') {
                nextIndex = (currentIndex - 1 + items.length) % items.length;
            } else if (event.key === 'Home') {
                nextIndex = 0;
            } else if (event.key === 'End') {
                nextIndex = items.length - 1;
            }

            if (nextIndex === null) return;
            event.preventDefault();

            const targetItem = items[nextIndex];
            if (!targetItem) return;
            const targetBtn = tabRefs.current.get(targetItem.id);
            targetBtn?.focus();
            if (targetItem.id !== activeId) {
                onChange(targetItem.id);
            }
        },
        [activeId, items, onChange],
    );

    const classes = ['teacher-underline-tabs', className].filter(Boolean).join(' ');

    return (
        <div
            ref={listRef}
            className={classes}
            role="tablist"
            aria-label={ariaLabel}
            aria-orientation="horizontal"
            data-overflow-start={overflowStart ? 'true' : 'false'}
            data-overflow-end={overflowEnd ? 'true' : 'false'}
        >
            {items.map((item, index) => {
                const isActive = item.id === activeId;
                const tabId = `${idPrefix}-tab-${item.id}`;
                const controlsId = item.panelId ?? `${idPrefix}-panel-${item.id}`;

                return (
                    <button
                        key={item.id}
                        ref={(node) => {
                            if (node) {
                                tabRefs.current.set(item.id, node);
                            } else {
                                tabRefs.current.delete(item.id);
                            }
                        }}
                        id={tabId}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-controls={controlsId}
                        tabIndex={isActive ? 0 : -1}
                        className={`teacher-underline-tabs__tab${isActive ? ' is-active' : ''}`}
                        onClick={() => onChange(item.id)}
                        onKeyDown={(event) => handleKeyDown(event, index)}
                    >
                        {item.icon}
                        <span>{item.label}</span>
                        {typeof item.count === 'number' && item.count > 0 && (
                            <span className="teacher-underline-tabs__count" data-testid={item.countTestId}>
                                {item.count}
                            </span>
                        )}
                    </button>
                );
            })}
        </div>
    );
}

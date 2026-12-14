/**
 * HomeworkLayerStackTabs — Repurposed TavrixUI Layer Stack View Switcher
 *
 * Interactive isometric 3-layer frosted glass prism synchronized with three
 * frosted editorial view pills (Today & This Week, All Homework, By Class / Student).
 * Adapted from TavrixUI `layer-stack` (MIT, Florian Höller / adfects) and tuned to
 * LisV2 Ambient Minimalist Editorial + Teacher Forest Sage (#3F6A58).
 */

import React, { useRef, useState } from 'react';

export interface HomeworkLayerStackTabItem<T extends string = string> {
    readonly id: T;
    readonly label: string;
    readonly shortLabel?: string;
    readonly count?: number;
}

export interface HomeworkLayerStackTabsProps<T extends string = string> {
    readonly items: readonly HomeworkLayerStackTabItem<T>[];
    readonly activeId: T;
    readonly onChange: (id: T) => void;
    readonly ariaLabel: string;
}

export function HomeworkLayerStackTabs<T extends string>({
    items,
    activeId,
    onChange,
    ariaLabel,
}: HomeworkLayerStackTabsProps<T>) {
    const [hoveredId, setHoveredId] = useState<T | null>(null);
    const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

    const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
        let nextIndex: number | null = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
            nextIndex = (index + 1) % items.length;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
            nextIndex = (index - 1 + items.length) % items.length;
        } else if (event.key === 'Home') {
            nextIndex = 0;
        } else if (event.key === 'End') {
            nextIndex = items.length - 1;
        }

        if (nextIndex !== null) {
            event.preventDefault();
            const nextItem = items[nextIndex];
            if (nextItem) {
                onChange(nextItem.id);
                tabRefs.current[nextIndex]?.focus();
            }
        }
    };

    return (
        <div className="hw-layer-nav">
            {/* Interactive Isometric 3-Layer Frosted Glass Prism */}
            <div className="hw-layer-prism" aria-hidden="true">
                {items.map((item, index) => {
                    const isActive = item.id === activeId;
                    const isPreview = hoveredId === item.id && !isActive;
                    return (
                        <button
                            key={item.id}
                            type="button"
                            tabIndex={-1}
                            title={item.label}
                            className={`hw-layer-plate hw-layer-plate--${index}${isActive ? ' is-active' : ''}${isPreview ? ' is-preview' : ''}`}
                            onClick={() => onChange(item.id)}
                            onMouseEnter={() => setHoveredId(item.id)}
                            onMouseLeave={() => setHoveredId((prev) => (prev === item.id ? null : prev))}
                        />
                    );
                })}
            </div>

            {/* Synchronized Frosted Editorial Tab Pills */}
            <div className="hw-layer-tablist" role="tablist" aria-label={ariaLabel}>
                {items.map((item, index) => {
                    const isActive = item.id === activeId;
                    return (
                        <button
                            key={item.id}
                            ref={(el) => {
                                tabRefs.current[index] = el;
                            }}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            tabIndex={isActive ? 0 : -1}
                            className={`hw-layer-tab${isActive ? ' is-active' : ''}`}
                            onClick={() => onChange(item.id)}
                            onKeyDown={(e) => handleKeyDown(e, index)}
                            onMouseEnter={() => setHoveredId(item.id)}
                            onMouseLeave={() => setHoveredId((prev) => (prev === item.id ? null : prev))}
                        >
                            <span className="hw-layer-tab__diamond" aria-hidden="true" />
                            <span className="hw-layer-tab__label">{item.label}</span>
                            {typeof item.count === 'number' ? (
                                <span className="hw-layer-tab__count hw-tnum">{item.count}</span>
                            ) : null}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

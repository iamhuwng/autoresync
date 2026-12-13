import React from 'react';
import './TeacherUnderlineTabs.css';

export interface TeacherUnderlineTabItem<T extends string = string> {
    readonly id: T;
    readonly label: string;
    readonly icon?: React.ReactNode;
    readonly count?: number;
    readonly countTestId?: string;
}

export interface TeacherUnderlineTabsProps<T extends string = string> {
    readonly items: readonly TeacherUnderlineTabItem<T>[];
    readonly activeId: T;
    readonly onChange: (id: T) => void;
    readonly ariaLabel: string;
    readonly className?: string;
}

/**
 * Editorial underline section tabs for Teacher Workspace Archetype 2 & 3 pages
 * (Students, Homework, Classes, Courses, Profile & Settings).
 */
export function TeacherUnderlineTabs<T extends string = string>({
    items,
    activeId,
    onChange,
    ariaLabel,
    className,
}: TeacherUnderlineTabsProps<T>): React.ReactElement {
    const classes = ['teacher-underline-tabs', className].filter(Boolean).join(' ');

    return (
        <nav className={classes} role="tablist" aria-label={ariaLabel}>
            {items.map((item) => {
                const isActive = item.id === activeId;
                return (
                    <button
                        key={item.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        className={`teacher-underline-tabs__tab${isActive ? ' is-active' : ''}`}
                        onClick={() => onChange(item.id)}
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
        </nav>
    );
}

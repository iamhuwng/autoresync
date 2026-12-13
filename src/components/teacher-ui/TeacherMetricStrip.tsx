import React from 'react';
import './TeacherMetricStrip.css';

export interface TeacherMetricItem {
    readonly id: string;
    readonly label: string;
    readonly value: React.ReactNode;
    readonly note?: string;
    readonly icon?: React.ReactNode;
    readonly testId?: string;
}

export interface TeacherMetricStripProps {
    readonly items: readonly TeacherMetricItem[];
    readonly ariaLabel: string;
    readonly className?: string;
}

/**
 * Compact 2–4 column warm editorial summary strip for Teacher Workspace pages.
 * Keeps KPIs quiet and scannable without decorative gradients or oversized cards.
 */
export const TeacherMetricStrip: React.FC<TeacherMetricStripProps> = ({
    items,
    ariaLabel,
    className,
}) => {
    const classes = ['teacher-metric-strip', className].filter(Boolean).join(' ');
    const columnCount = Math.max(1, Math.min(items.length, 4));

    return (
        <section
            className={classes}
            aria-label={ariaLabel}
            style={{ '--teacher-metric-columns': String(columnCount) } as React.CSSProperties}
        >
            {items.map((item) => (
                <article key={item.id} className="teacher-metric-strip__card">
                    {item.icon && (
                        <span className="teacher-metric-strip__mark" aria-hidden="true">
                            {item.icon}
                        </span>
                    )}
                    <span className="teacher-metric-strip__copy">
                        <span className="teacher-metric-strip__label">{item.label}</span>
                        <strong className="teacher-metric-strip__value" data-testid={item.testId}>
                            {item.value}
                        </strong>
                        {item.note && (
                            <span className="teacher-metric-strip__note">{item.note}</span>
                        )}
                    </span>
                </article>
            ))}
        </section>
    );
};

/**
 * AdminStatsHeader Component
 *
 * Displays key statistics in compact Warm-Matte cards.
 * Shows user counts, pending requests, and other admin metrics.
 */

import type { ReactNode } from 'react';
import './admin-warm-matte.css';

export interface StatItem {
    label: string;
    value: number;
    icon: ReactNode;
    color: string;
    bg: string;
}

export interface AdminStatsHeaderProps {
    stats: StatItem[];
}

export function AdminStatsHeader({ stats }: AdminStatsHeaderProps) {
    return (
        <div
            className="admin-wm-root"
            style={{
                display: 'flex',
                gap: '12px',
                flexWrap: 'wrap',
                marginBottom: '16px',
            }}
        >
            {stats.map((stat, i) => (
                <div
                    key={`${stat.label}-${i}`}
                    className="admin-wm-sheet"
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '12px',
                        padding: '12px 16px',
                        minWidth: '170px',
                    }}
                >
                    <div
                        aria-hidden="true"
                        style={{
                            width: '40px',
                            height: '40px',
                            borderRadius: '10px',
                            backgroundColor: stat.bg || 'var(--admin-accent-soft)',
                            color: stat.color || 'var(--admin-accent)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                        }}
                    >
                        {stat.icon}
                    </div>
                    <div style={{ minWidth: 0 }}>
                        <div
                            className="admin-wm-dim"
                            style={{
                                fontWeight: 600,
                                textTransform: 'uppercase',
                                letterSpacing: '0.04em',
                                lineHeight: 1.25,
                            }}
                        >
                            {stat.label}
                        </div>
                        <div
                            className="admin-wm-heading"
                            style={{
                                fontSize: '1.375rem',
                                lineHeight: 1.15,
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        >
                            {stat.value}
                        </div>
                    </div>
                </div>
            ))}
        </div>
    );
}

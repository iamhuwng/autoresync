/**
 * GradingAuditTrail — PRD-0030 Task 5.8
 * Collapsible section showing grading history entries.
 * Newest first, table of previous scores per entry.
 * Synced with Teacher View Warm-Matte tokens; zero Mantine, zero emojis.
 */

import { useState } from 'react';
import { IconBan, IconChevronDown, IconChevronRight, IconHistory } from '@tabler/icons-react';
import type { WritingGradingAudit } from '../../types/ielts-writing.types';

interface GradingAuditTrailProps {
    entries: WritingGradingAudit[];
}

export default function GradingAuditTrail({ entries }: GradingAuditTrailProps) {
    const [collapsed, setCollapsed] = useState(true);

    if (entries.length === 0) return null;

    const sorted = [...entries].sort((a, b) => (b.gradedAt || 0) - (a.gradedAt || 0));

    const formatTime = (ts?: number) => {
        if (!ts) return '—';
        const d = new Date(ts);
        return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
            + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    };

    return (
        <div className="wgp-audit-trail">
            <button
                type="button"
                className="wgp-audit-toggle"
                onClick={() => setCollapsed(!collapsed)}
                aria-expanded={!collapsed}
            >
                <span className="wgp-audit-toggle-label">
                    <IconHistory size={15} stroke={1.9} aria-hidden="true" />
                    <span>Grading History ({entries.length})</span>
                </span>
                {collapsed
                    ? <IconChevronRight size={15} stroke={1.9} aria-hidden="true" />
                    : <IconChevronDown size={15} stroke={1.9} aria-hidden="true" />}
            </button>

            {!collapsed && (
                <div className="wgp-audit-list">
                    {sorted.map((entry, i) => (
                        <div key={i} className="wgp-audit-entry">
                            <div className="wgp-audit-meta">
                                <span className="wgp-audit-time">{formatTime(entry.gradedAt)}</span>
                                <span className="wgp-audit-version">
                                    v{entry.version} · {entry.teacherId?.slice(0, 8) || 'Teacher'}
                                </span>
                            </div>
                            {entry.reason && (
                                <div className="wgp-audit-reason">
                                    &ldquo;{entry.reason}&rdquo;
                                </div>
                            )}
                            {entry.previousScores && (
                                <table className="wgp-audit-table">
                                    <thead>
                                        <tr>
                                            <th>Task</th>
                                            <th>Band</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <tr>
                                            <td>Overall</td>
                                            <td>{entry.previousScores.overallBand ?? '—'}</td>
                                        </tr>
                                        {entry.previousScores.perTask?.map((task) => (
                                            <tr key={task.taskNumber}>
                                                <td>
                                                    Task {task.taskNumber}
                                                    {task.isVoided && (
                                                        <span className="wgp-audit-void-tag">
                                                            <IconBan size={11} stroke={2} aria-hidden="true" />
                                                            Voided
                                                        </span>
                                                    )}
                                                </td>
                                                <td>{task.isVoided ? 'Voided' : task.taskBand}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

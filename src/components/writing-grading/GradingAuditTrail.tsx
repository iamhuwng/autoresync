/**
 * GradingAuditTrail — Standalone collapsible grading history component.
 * Renders teacherName, action badge, Asia/Ho_Chi_Minh timestamps, and score history.
 */

import { useEffect, useRef, useState } from 'react';
import { IconBan, IconChevronDown, IconChevronRight, IconHistory } from '@tabler/icons-react';
import type { WritingGradingAudit } from '../../types/ielts-writing.types';
import './GradingAuditTrail.css';

interface GradingAuditTrailProps {
    entries: WritingGradingAudit[];
    /** Incrementing nonce to programmatically expand and scroll the audit trail into view */
    expandRequestNonce?: number;
}

function formatActionLabel(action?: WritingGradingAudit['action']): string {
    switch (action) {
    case 'regraded':
        return 'Regraded';
    case 'discarded-draft':
        return 'Draft Discarded';
    case 'published':
    default:
        return 'Published';
    }
}

function formatVietnamAuditTime(ts?: number): string {
    if (!ts) return '\u2014';
    const d = new Date(ts);
    return d.toLocaleString('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export default function GradingAuditTrail({
    entries,
    expandRequestNonce = 0,
}: GradingAuditTrailProps) {
    const [collapsed, setCollapsed] = useState(true);
    const rootRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (expandRequestNonce > 0) {
            setCollapsed(false);
            requestAnimationFrame(() => {
                rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            });
        }
    }, [expandRequestNonce]);

    if (entries.length === 0) return null;

    const sorted = [...entries].sort((a, b) => (b.gradedAt || 0) - (a.gradedAt || 0));

    return (
        <div className="wgp-audit-trail" ref={rootRef}>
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
                        <div key={`${entry.version}-${entry.gradedAt}-${i}`} className="wgp-audit-entry">
                            <div className="wgp-audit-meta">
                                <span className="wgp-audit-time">{formatVietnamAuditTime(entry.gradedAt)}</span>
                                <span className={`wgp-audit-action-pill is-${entry.action || 'published'}`}>
                                    {formatActionLabel(entry.action)}
                                </span>
                            </div>
                            <div className="wgp-audit-actor">
                                v{entry.version} · {entry.teacherName || (entry.teacherId ? `Teacher (${entry.teacherId.slice(0, 6)})` : 'Teacher')}
                            </div>
                            {entry.reason && (
                                <div className="wgp-audit-reason">
                                    &ldquo;{entry.reason}&rdquo;
                                </div>
                            )}
                            {entry.previousScores && (entry.action === 'regraded' || entry.previousScores.perTask?.length > 0) && (
                                <table className="wgp-audit-table">
                                    <thead>
                                        <tr>
                                            <th>Previous Snapshot</th>
                                            <th>Band</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        <tr>
                                            <td>Overall</td>
                                            <td>{entry.previousScores.overallBand ?? '\u2014'}</td>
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

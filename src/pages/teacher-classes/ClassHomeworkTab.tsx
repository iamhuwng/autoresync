import React from 'react';
import { IconArrowUpRight, IconPlus } from '@tabler/icons-react';
import { TeacherStateBlock } from '../../components/teacher-ui';
import type { HomeworkAssignment } from '../../types/homework.types';
import {
    formatVietnamDateTime,
    homeworkStatusLabel,
    homeworkStatusTone,
} from './classPresentation';

export interface ClassHomeworkStatusCounts {
    readonly active?: number;
    readonly scheduled?: number;
    readonly past_due?: number;
    readonly closed?: number;
    readonly draft?: number;
}

export interface ClassHomeworkTabProps {
    readonly items: readonly HomeworkAssignment[];
    readonly statusCounts: ClassHomeworkStatusCounts;
    readonly loading: boolean;
    readonly error: string | null;
    readonly readOnly?: boolean;
    readonly onRetry: () => void;
    readonly onAssignHomework: () => void;
    readonly onOpenHomeworkDashboard: () => void;
    readonly onOpenHomeworkDetail: (homeworkId: string) => void;
}

export const ClassHomeworkTab: React.FC<ClassHomeworkTabProps> = ({
    items,
    statusCounts,
    loading,
    error,
    readOnly = false,
    onRetry,
    onAssignHomework,
    onOpenHomeworkDashboard,
    onOpenHomeworkDetail,
}) => {
    const openCount = (statusCounts.active ?? 0) + (statusCounts.scheduled ?? 0);
    const pastDueCount = statusCounts.past_due ?? 0;
    const closedCount = statusCounts.closed ?? 0;

    return (
        <div className="tc-tab-stack">
            <div className="tc-section-bar">
                <div className="tc-section-bar__title">
                    <h2 className="tc-section-heading">Class Homework</h2>
                    <span className="tc-section-bar__meta">
                        {items.length} {items.length === 1 ? 'assignment' : 'assignments'} &middot; {openCount} open &middot; {pastDueCount} past due &middot; {closedCount} closed
                    </span>
                </div>
                <div className="tc-btn-group">
                    <button type="button" className="tc-btn" onClick={onOpenHomeworkDashboard}>
                        <span>View All Homework</span>
                        <IconArrowUpRight size={14} stroke={1.8} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        className="tc-btn is-primary"
                        disabled={readOnly}
                        title={readOnly ? 'Restore this class to assign homework' : undefined}
                        onClick={onAssignHomework}
                    >
                        <IconPlus size={15} stroke={2} aria-hidden="true" />
                        <span>Assign Homework</span>
                    </button>
                </div>
            </div>

            {loading ? (
                <TeacherStateBlock variant="loading" title="Loading class homework..." compact />
            ) : error ? (
                <TeacherStateBlock
                    variant="error"
                    title="Could not load class homework"
                    detail={error}
                    actionLabel="Retry"
                    onAction={onRetry}
                    compact
                />
            ) : items.length === 0 ? (
                <TeacherStateBlock
                    variant="empty"
                    title="No homework assigned to this class yet"
                    detail="Assign homework from your materials library or inspect assignments across all classes."
                    actionLabel={readOnly ? undefined : 'Assign Homework'}
                    onAction={readOnly ? undefined : onAssignHomework}
                    secondaryActionLabel="View All Homework"
                    onSecondaryAction={onOpenHomeworkDashboard}
                />
            ) : (
                <div className="tc-table-wrap">
                    <table className="tc-table tc-table--responsive">
                        <thead>
                            <tr>
                                <th>Homework</th>
                                <th>Status</th>
                                <th>Due</th>
                                <th>Submissions</th>
                                <th className="tc-col-right">Open</th>
                            </tr>
                        </thead>
                        <tbody>
                            {items.map((item) => {
                                const submitted = item.stats?.submitted ?? 0;
                                const total = item.stats?.totalAssigned ?? 0;
                                const pct = total > 0 ? Math.min(100, Math.round((submitted / total) * 100)) : 0;
                                const title = item.title || item.materialTitle;
                                const metaParts = [item.materialSkill, item.materialType].filter(Boolean);

                                return (
                                    <tr key={item.id}>
                                        <td className="tc-td--primary">
                                            <div className="tc-cell-primary">
                                                <button
                                                    type="button"
                                                    className="tc-row-link"
                                                    onClick={() => onOpenHomeworkDetail(item.id)}
                                                >
                                                    {title}
                                                </button>
                                                {metaParts.length > 0 && (
                                                    <small className="tc-capitalize">{metaParts.join(' · ')}</small>
                                                )}
                                            </div>
                                        </td>
                                        <td data-label="Status">
                                            <span className={`tc-pill ${homeworkStatusTone(item.status)}`}>
                                                {homeworkStatusLabel(item.status)}
                                            </span>
                                        </td>
                                        <td className="tc-cell-date" data-label="Due">
                                            {item.scheduling?.dueDate
                                                ? formatVietnamDateTime(item.scheduling.dueDate)
                                                : 'No due date'}
                                        </td>
                                        <td data-label="Submissions">
                                            <div className="tc-progress-cell">
                                                <span className="tc-progress-bar" aria-hidden="true">
                                                    <span style={{ width: `${pct}%` }} />
                                                </span>
                                                <span className="tc-tabular">
                                                    {submitted} / {total}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="tc-col-right tc-td--actions">
                                            <button
                                                type="button"
                                                className="tc-btn"
                                                onClick={() => onOpenHomeworkDetail(item.id)}
                                            >
                                                <span>Inspect</span>
                                                <IconArrowUpRight size={14} stroke={1.8} aria-hidden="true" />
                                            </button>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
};

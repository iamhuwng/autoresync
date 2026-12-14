import React from 'react';
import { IconArrowUpRight, IconPlus } from '@tabler/icons-react';
import { TeacherStateBlock } from '../../components/teacher-ui';
import type { TestAssignment } from '../../types/class.types';
import { assignmentStatusLabel, assignmentStatusTone } from './classPresentation';

export interface ClassTestsTabProps {
    readonly assignments: readonly TestAssignment[];
    readonly readOnly?: boolean;
    readonly onAssignNewTest: () => void;
    readonly onViewResults: () => void;
}

export const ClassTestsTab: React.FC<ClassTestsTabProps> = ({
    assignments,
    readOnly = false,
    onAssignNewTest,
    onViewResults,
}) => {
    return (
        <div className="tc-tab-stack">
            <div className="tc-section-bar">
                <div className="tc-section-bar__title">
                    <h2 className="tc-section-heading">Class Tests</h2>
                    <span className="tc-pill">{assignments.length}</span>
                </div>
                <button
                    type="button"
                    className="tc-btn is-primary"
                    disabled={readOnly}
                    title={readOnly ? 'Restore this class to assign tests' : undefined}
                    onClick={onAssignNewTest}
                >
                    <IconPlus size={15} stroke={2} aria-hidden="true" />
                    <span>New Test or Quiz</span>
                </button>
            </div>

            {assignments.length === 0 ? (
                <TeacherStateBlock
                    variant="empty"
                    title="No active class tests"
                    detail="Assign a test or quiz to this class from your Materials workspace."
                    actionLabel={readOnly ? undefined : 'New Test or Quiz'}
                    onAction={readOnly ? undefined : onAssignNewTest}
                />
            ) : (
                <div className="tc-table-wrap">
                    <table className="tc-table tc-table--responsive">
                        <thead>
                            <tr>
                                <th>Assignment</th>
                                <th>Type</th>
                                <th>Status</th>
                                <th>Progress</th>
                                <th className="tc-col-right">Results</th>
                            </tr>
                        </thead>
                        <tbody>
                            {assignments.map((assignment) => {
                                const submitted = assignment.stats?.submitted ?? 0;
                                const total = assignment.stats?.totalStudents ?? 0;
                                const pct = total > 0 ? Math.min(100, Math.round((submitted / total) * 100)) : 0;

                                return (
                                    <tr key={assignment.id}>
                                        <td className="tc-td--primary">
                                            <strong className="tc-row-title">{assignment.testTitle}</strong>
                                        </td>
                                        <td data-label="Type">
                                            <span className="tc-pill tc-capitalize">{assignment.testType}</span>
                                        </td>
                                        <td data-label="Status">
                                            <span className={`tc-pill ${assignmentStatusTone(assignment.status)}`}>
                                                {assignmentStatusLabel(assignment.status)}
                                            </span>
                                        </td>
                                        <td data-label="Progress">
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
                                            <button type="button" className="tc-btn" onClick={onViewResults}>
                                                <span>View Results</span>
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

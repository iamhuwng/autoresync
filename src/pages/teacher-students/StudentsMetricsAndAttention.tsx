import React from 'react';
import {
    IconAlertTriangle,
    IconArrowUpRight,
    IconBook2,
    IconCalendarPlus,
    IconUsers,
} from '@tabler/icons-react';
import type { TeacherClassWithMembers } from '../../services/classManager';

export interface StudentsMetricsAndAttentionProps {
    readonly activeCount: number;
    readonly totalCount: number;
    readonly expectedCount: number;
    readonly isPartial: boolean;
    readonly newLast30DaysCount: number;
    readonly doneCount: number;
    readonly classesWithPendingJoins: TeacherClassWithMembers[];
    readonly totalPendingClassJoins: number;
    readonly onReviewClassJoins: () => void;
}

export const StudentsMetricsAndAttention: React.FC<StudentsMetricsAndAttentionProps> = ({
    activeCount,
    totalCount,
    expectedCount,
    isPartial,
    newLast30DaysCount,
    doneCount,
    classesWithPendingJoins,
    totalPendingClassJoins,
    onReviewClassJoins,
}) => {
    const classNamesSummary = (() => {
        if (classesWithPendingJoins.length === 0) return '';
        if (classesWithPendingJoins.length <= 2) {
            return classesWithPendingJoins.map((cls) => cls.name).join(' · ');
        }
        const firstTwo = classesWithPendingJoins.slice(0, 2).map((cls) => cls.name).join(' · ');
        const remaining = classesWithPendingJoins.length - 2;
        return `${firstTwo} · ${remaining} more ${remaining === 1 ? 'class' : 'classes'}`;
    })();

    return (
        <div className="ts-top-context">
            <section className="ts-metrics" aria-label="Student roster summary">
                <article className="ts-metric">
                    <span className="ts-metric__mark" aria-hidden="true">
                        <IconUsers size={17} stroke={1.65} />
                    </span>
                    <span className="ts-metric__copy">
                        <span className="ts-metric__label">Active Students</span>
                        <strong className="ts-metric__value" data-testid="stat-active-students">
                            {activeCount}
                        </strong>
                        <span className="ts-metric__note">
                            {isPartial ? 'Verified active' : 'Currently teaching'}
                        </span>
                    </span>
                </article>

                <article className="ts-metric">
                    <span className="ts-metric__mark" aria-hidden="true">
                        <IconBook2 size={17} stroke={1.65} />
                    </span>
                    <span className="ts-metric__copy">
                        <span className="ts-metric__label">Total Students</span>
                        <strong className="ts-metric__value" data-testid="stat-total-students">
                            {totalCount}
                        </strong>
                        <span className="ts-metric__note">
                            {isPartial
                                ? `${totalCount} of ${expectedCount} verified`
                                : doneCount > 0
                                    ? `Includes ${doneCount} Done`
                                    : 'Assigned to you'}
                        </span>
                    </span>
                </article>

                <article className="ts-metric">
                    <span className="ts-metric__mark" aria-hidden="true">
                        <IconCalendarPlus size={17} stroke={1.65} />
                    </span>
                    <span className="ts-metric__copy">
                        <span className="ts-metric__label">New · Last 30 Days</span>
                        <strong className="ts-metric__value" data-testid="stat-new-students">
                            {newLast30DaysCount}
                        </strong>
                        <span className="ts-metric__note">Joined your roster</span>
                    </span>
                </article>
            </section>

            {totalPendingClassJoins > 0 && (
                <div className="ts-attention-strip" role="region" aria-label="Pending class join requests">
                    <div className="ts-attention-strip__copy">
                        <span className="ts-attention-strip__icon" aria-hidden="true">
                            <IconAlertTriangle size={15} stroke={1.75} />
                        </span>
                        <span className="ts-attention-strip__text">
                            <strong>
                                {totalPendingClassJoins}{' '}
                                {totalPendingClassJoins === 1 ? 'class join request needs' : 'class join requests need'} your attention
                            </strong>
                            <span>{classNamesSummary}</span>
                        </span>
                    </div>
                    <button
                        type="button"
                        className="ts-quiet-link"
                        onClick={onReviewClassJoins}
                    >
                        <span>Review in Classes</span>
                        <IconArrowUpRight size={14} stroke={1.8} aria-hidden="true" />
                    </button>
                </div>
            )}
        </div>
    );
};

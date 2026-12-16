import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeacherStatsPanel } from './TeacherStatsPanel';
import { buildTeacherHomeStats } from './teacherHomeModel';

afterEach(() => {
    cleanup();
});

describe('TeacherStatsPanel', () => {
    it('renders the 42-tick telemetry dock, spotlights hovered dials, toggles Week/Month, and navigates on click', () => {
        const onPeriodChange = vi.fn();
        const onOpenGrading = vi.fn();
        const onOpenHomework = vi.fn();
        const onOpenClasses = vi.fn();

        const stats = buildTeacherHomeStats({
            period: 'week',
            todayKey: '2026-12-17',
            writingGradedCount: 8,
            writingTotalCount: 12,
            writingPendingCount: 4,
            writingActivity: [],
            resultActivity: [],
            homeworkRows: [
                {
                    id: 'hw-1',
                    status: 'active',
                    archived: false,
                    createdAt: new Date('2026-12-16T10:00:00+07:00').getTime(),
                } as any,
            ],
            classes: [
                {
                    id: 'cls-1',
                    name: 'Class A',
                    classCode: 'A1',
                    status: 'active',
                    studentIds: ['s1', 's2'],
                    pendingRequestCount: 0,
                    createdAt: 1,
                    studentCount: 2,
                    activeAssignments: 1,
                    completedAssignments: 0,
                    studentActivity: [
                        { uid: 's1', isOnline: true, lastActiveAt: new Date('2026-12-17T08:00:00+07:00').getTime() },
                        { uid: 's2', isOnline: false, lastActiveAt: 0 },
                    ],
                },
            ],
            todaySeconds: 1800,
            weekSeconds: 4500,
            monthSeconds: 10800,
        });

        render(
            <TeacherStatsPanel
                stats={stats}
                period="week"
                onPeriodChange={onPeriodChange}
                writingStatus="ready"
                homeworkStatus="ready"
                classesStatus="ready"
                onOpenGrading={onOpenGrading}
                onOpenHomework={onOpenHomework}
                onOpenClasses={onOpenClasses}
            />,
        );

        expect(screen.getByTestId('stats-tick-strip').querySelectorAll('.tactile-dock-tick')).toHaveLength(42);
        expect(screen.getByTestId('stat-writing').textContent).toContain('8/12');
        expect(screen.getByTestId('stat-homework').textContent).toContain('1this week');
        expect(screen.getByTestId('stat-students').textContent).toContain('1/2');
        expect(screen.getByTestId('stat-online-time').textContent).toContain('30m');

        // Hovering a dial spotlights its dedicated metric readout
        fireEvent.mouseEnter(screen.getByTestId('stat-writing'));
        expect(screen.getByTestId('stats-readout-lead').textContent).toBe('67% writing graded');

        fireEvent.mouseEnter(screen.getByTestId('stat-homework'));
        expect(screen.getByTestId('stats-readout-lead').textContent).toBe('1 assigned this week');

        fireEvent.click(screen.getByRole('button', { name: 'Month' }));
        expect(onPeriodChange).toHaveBeenCalledWith('month');

        fireEvent.click(screen.getByTestId('stat-writing'));
        expect(onOpenGrading).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByTestId('stat-homework'));
        expect(onOpenHomework).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByTestId('stat-students'));
        expect(onOpenClasses).toHaveBeenCalledTimes(1);
    });

    it('renders honest unavailable indicators instead of fake zeros on source errors', () => {
        const stats = buildTeacherHomeStats({
            period: 'week',
            todayKey: '2026-12-17',
            writingGradedCount: 0,
            writingTotalCount: 0,
            writingPendingCount: 0,
            writingActivity: [],
            resultActivity: [],
            homeworkRows: [],
            classes: [],
            todaySeconds: 0,
            weekSeconds: 0,
            monthSeconds: 0,
        });

        render(
            <TeacherStatsPanel
                stats={stats}
                period="week"
                onPeriodChange={vi.fn()}
                writingStatus="error"
                homeworkStatus="error"
                classesStatus="error"
                onOpenGrading={vi.fn()}
                onOpenHomework={vi.fn()}
                onOpenClasses={vi.fn()}
            />,
        );

        expect(screen.getByTestId('stat-writing').textContent).toContain('—');
        expect(screen.getByTestId('stat-homework').textContent).toContain('—');
        expect(screen.getByTestId('stat-students').textContent).toContain('—');

        fireEvent.mouseEnter(screen.getByTestId('stat-writing'));
        expect(screen.getByTestId('stats-readout-lead').textContent).toBe('Writing unavailable');
    });
});

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeacherStatsPanel } from './TeacherStatsPanel';
import { buildTeacherHomeStats } from './teacherHomeModel';

afterEach(() => {
    cleanup();
});

describe('TeacherStatsPanel', () => {
    it('renders 36-tick dock with writing, speaking, homework submission %, students, and AI connected tick box', () => {
        const onPeriodChange = vi.fn();
        const onOpenGrading = vi.fn();
        const onOpenSpeaking = vi.fn();
        const onOpenHomework = vi.fn();
        const onOpenClasses = vi.fn();
        const onRefreshAi = vi.fn();

        const stats = buildTeacherHomeStats({
            period: 'week',
            todayKey: '2026-12-17',
            writingGradedCount: 8,
            writingTotalCount: 12,
            writingPendingCount: 4,
            speakingGradedCount: 3,
            speakingTotalCount: 4,
            speakingPendingCount: 1,
            writingActivity: [],
            resultActivity: [],
            homeworkRows: [
                {
                    id: 'hw-1',
                    status: 'active',
                    archived: false,
                    createdAt: new Date('2026-12-16T10:00:00+07:00').getTime(),
                    stats: { submitted: 3, totalAssigned: 5 },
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
                speakingStatus="ready"
                homeworkStatus="ready"
                classesStatus="ready"
                aiConnection={{ isPlaceholder: true, status: 'connected', cooldownSeconds: null, reason: null, refresh: onRefreshAi }}
                onOpenGrading={onOpenGrading}
                onOpenSpeaking={onOpenSpeaking}
                onOpenHomework={onOpenHomework}
                onOpenClasses={onOpenClasses}
            />,
        );

        expect(screen.getByTestId('stats-tick-strip').querySelectorAll('.tactile-dock-tick')).toHaveLength(36);
        expect(screen.getByTestId('stat-writing').textContent).toContain('8/12');
        expect(screen.getByTestId('stat-speaking').textContent).toContain('3/4');
        expect(screen.getByTestId('stat-homework').textContent).toContain('1· 60%');
        expect(screen.getByTestId('stat-students').textContent).toContain('1/2');
        expect(screen.getByTestId('stat-online-time').textContent).toContain('30m');

        // Companion TavrixUI AI Core module (placeholder until BYO AI M1 #489)
        const aiBox = screen.getByTestId('stat-ai-status');
        expect(aiBox.getAttribute('data-placeholder')).toBe('true');
        expect(aiBox.getAttribute('data-status')).toBe('connected');
        expect(aiBox.querySelectorAll('.tactile-ai-matrix i')).toHaveLength(9);
        expect(aiBox.textContent).toContain('AI');
        expect(aiBox.textContent).toContain('ON');
        expect(aiBox.textContent).toContain('Connected');
        expect(aiBox.textContent).toContain('Platform default');
        fireEvent.click(aiBox);
        expect(onRefreshAi).toHaveBeenCalledTimes(1);

        // Hover spotlighting
        fireEvent.mouseEnter(screen.getByTestId('stat-speaking'));
        expect(screen.getByTestId('stats-readout-lead').textContent).toBe('75% speaking graded');

        fireEvent.mouseEnter(screen.getByTestId('stat-homework'));
        expect(screen.getByTestId('stats-readout-lead').textContent).toBe('60% homework submitted');

        fireEvent.click(screen.getByRole('button', { name: 'Month' }));
        expect(onPeriodChange).toHaveBeenCalledWith('month');

        fireEvent.click(screen.getByTestId('stat-writing'));
        expect(onOpenGrading).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('stat-speaking'));
        expect(onOpenSpeaking).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('stat-homework'));
        expect(onOpenHomework).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('stat-students'));
        expect(onOpenClasses).toHaveBeenCalledTimes(1);
    });

    it('renders honest unavailable and AI offline states without fake zeros', () => {
        const stats = buildTeacherHomeStats({
            period: 'week',
            todayKey: '2026-12-17',
            writingGradedCount: 0,
            writingTotalCount: 0,
            writingPendingCount: 0,
            speakingGradedCount: 0,
            speakingTotalCount: 0,
            speakingPendingCount: 0,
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
                speakingStatus="error"
                homeworkStatus="error"
                classesStatus="error"
                aiConnection={{ isPlaceholder: true, status: 'offline', cooldownSeconds: 18, reason: 'Offline', refresh: vi.fn() }}
                onOpenGrading={vi.fn()}
                onOpenSpeaking={vi.fn()}
                onOpenHomework={vi.fn()}
                onOpenClasses={vi.fn()}
            />,
        );

        expect(screen.getByTestId('stat-writing').textContent).toContain('—');
        expect(screen.getByTestId('stat-speaking').textContent).toContain('—');
        expect(screen.getByTestId('stat-homework').textContent).toContain('—');
        expect(screen.getByTestId('stat-students').textContent).toContain('—');

        const aiBox = screen.getByTestId('stat-ai-status');
        expect(aiBox.getAttribute('data-status')).toBe('offline');
        expect(aiBox.textContent).toContain('OFF');
        expect(aiBox.textContent).toContain('Offline');
        expect(aiBox.textContent).toContain('Retry 18s');
    });
});

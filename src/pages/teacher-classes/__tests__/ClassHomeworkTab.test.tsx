import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { localDateTimeToVietnamUtcMs } from '../../../services/teacherSchedule.domain';
import type { HomeworkAssignment } from '../../../types/homework.types';
import {
    buildLessonHomeworkTags,
    type ClassHomeworkScheduleOccurrence,
} from '../classHomeworkLessons';
import { ClassHomeworkTab } from '../ClassHomeworkTab';

const updateHomeworkMock = vi.fn();
const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();

vi.mock('../../../services/homeworkManager', () => ({
    updateHomework: (...args: unknown[]) => updateHomeworkMock(...args),
}));

vi.mock('../../../components/teacher-ui', async () => {
    const actual = await vi.importActual<typeof import('../../../components/teacher-ui')>(
        '../../../components/teacher-ui',
    );
    return {
        ...actual,
        toast: {
            ...actual.toast,
            success: (...args: unknown[]) => toastSuccessMock(...args),
            error: (...args: unknown[]) => toastErrorMock(...args),
        },
    };
});

function makeOccurrence(
    occurrenceId: string,
    localDate: string,
    startMinute = 1080,
    durationMinutes = 90,
    overrides: Partial<ClassHomeworkScheduleOccurrence> = {},
): ClassHomeworkScheduleOccurrence {
    const startAtMs = localDateTimeToVietnamUtcMs(localDate, startMinute);
    return {
        occurrenceId,
        localDate,
        startMinute,
        durationMinutes,
        startAtMs,
        endAtMs: startAtMs + durationMinutes * 60_000,
        ...overrides,
    };
}

function makeHomework(
    id: string,
    title: string,
    overrides: Partial<HomeworkAssignment> = {},
): HomeworkAssignment {
    const baseMs = localDateTimeToVietnamUtcMs('2026-12-10', 1200);
    return {
        id,
        createdBy: 'teacher-1',
        createdAt: baseMs,
        updatedAt: baseMs,
        materialId: `mat-${id}`,
        materialTitle: title,
        materialType: 'test',
        materialSkill: 'reading',
        target: { type: 'class', classId: 'IELTS1', className: 'IELTS 1' },
        scheduling: {
            availableFrom: baseMs,
            dueDate: baseMs + 2 * 86_400_000,
        },
        config: {
            timerMinutes: null,
            maxAttempts: 1,
            feedbackTiming: 'after_completion',
            lateSubmissionAllowed: false,
        },
        visibility: {
            showTimer: true,
            showAttempts: true,
            showDueDate: true,
            showQuestionCount: true,
            showDuration: true,
        },
        status: 'active',
        title,
        stats: {
            totalAssigned: 10,
            started: 7,
            submitted: 6,
            lateSubmissions: 0,
        },
        ...overrides,
    };
}

describe('ClassHomeworkTab', () => {
    beforeEach(() => {
        updateHomeworkMock.mockReset();
        toastSuccessMock.mockReset();
        toastErrorMock.mockReset();
    });

    const nowMs = localDateTimeToVietnamUtcMs('2026-12-17', 900);
    const occurrences = [
        makeOccurrence('occ-1', '2026-12-12', 1080, 90),
        makeOccurrence('occ-2', '2026-12-17', 1080, 90),
        makeOccurrence('occ-3', '2026-12-20', 1080, 90),
    ];

    it('splits homework by lesson and shows ONLY the selected lesson in the workspace', () => {
        const hw1 = makeHomework('hw-1', 'Lesson 1 Reading Passage', {
            tags: [...buildLessonHomeworkTags('occ-1', '2026-12-12'), 'core'],
        });
        const hw2 = makeHomework('hw-2', 'Lesson 2 Listening Section', {
            materialSkill: 'listening',
            tags: buildLessonHomeworkTags('occ-2', '2026-12-17'),
        });
        const onAssignHomework = vi.fn();
        const onOpenHomeworkDetail = vi.fn();

        render(
            <ClassHomeworkTab
                items={[hw1, hw2]}
                statusCounts={{ active: 2, past_due: 0, closed: 0 }}
                loading={false}
                error={null}
                scheduleOccurrences={occurrences}
                lessonNotes={{ 'occ-2': { text: 'Listening Map Labelling' } }}
                nowMs={nowMs}
                onRetry={vi.fn()}
                onAssignHomework={onAssignHomework}
                onOpenHomeworkDashboard={vi.fn()}
                onOpenHomeworkDetail={onOpenHomeworkDetail}
            />,
        );

        const workspace = screen.getByTestId('class-homework-lesson-workspace');
        // Defaults to Lesson 2 (today) — must NOT show Lesson 1's homework at the same time
        expect(within(workspace).getByText('Lesson 2 Listening Section')).toBeTruthy();
        expect(within(workspace).queryByText('Lesson 1 Reading Passage')).toBeNull();
        expect(within(workspace).getByText('Listening Map Labelling')).toBeTruthy();

        // Internal lesson tags must never appear in the rendered UI
        expect(screen.queryByText(/lesson:occ-/i)).toBeNull();
        expect(screen.queryByText(/lesson-date:/i)).toBeNull();

        // Clicking "+ Assign to Lesson 2" passes structured lesson context with suggested due date
        fireEvent.click(within(workspace).getByRole('button', { name: /Assign to Lesson 2/i }));
        expect(onAssignHomework).toHaveBeenCalledTimes(1);
        expect(onAssignHomework).toHaveBeenCalledWith(
            expect.objectContaining({
                occurrenceId: 'occ-2',
                localDate: '2026-12-17',
                lessonNumber: 2,
                suggestedDueDateMs: occurrences[2].startAtMs - 60 * 60 * 1000,
            }),
        );

        // Switch to Lesson 1 via left rail
        const rail = screen.getByTestId('class-homework-lesson-rail');
        fireEvent.click(within(rail).getByRole('button', { name: /Lesson 1/i }));
        expect(within(workspace).getByText('Lesson 1 Reading Passage')).toBeTruthy();
        expect(within(workspace).getByText('core')).toBeTruthy();
        expect(within(workspace).queryByText('Lesson 2 Listening Section')).toBeNull();

        // Switch to Lesson 3 (empty lesson)
        fireEvent.click(within(rail).getByRole('button', { name: /Lesson 3/i }));
        expect(within(workspace).getByTestId('class-homework-lesson-empty')).toBeTruthy();
        expect(within(workspace).getByText(/No homework assigned for Lesson 3 yet/i)).toBeTruthy();
    });

    it('still renders the lesson rail when scheduled lessons exist and 0 homework is assigned yet', () => {
        render(
            <ClassHomeworkTab
                items={[]}
                statusCounts={{ active: 0, past_due: 0, closed: 0 }}
                loading={false}
                error={null}
                scheduleOccurrences={occurrences}
                nowMs={nowMs}
                onRetry={vi.fn()}
                onAssignHomework={vi.fn()}
                onOpenHomeworkDashboard={vi.fn()}
                onOpenHomeworkDetail={vi.fn()}
            />,
        );

        expect(screen.getByTestId('class-homework-lesson-split')).toBeTruthy();
        expect(screen.getByText(/No homework assigned for Lesson 2 yet/i)).toBeTruthy();
    });

    it('groups legacy unscheduled homework by date rather than dumping all at once', () => {
        const hwOlder = makeHomework('hw-a', 'Dec 10 Writing Task', {
            createdAt: localDateTimeToVietnamUtcMs('2026-12-10', 900),
            scheduling: {
                availableFrom: localDateTimeToVietnamUtcMs('2026-12-10', 900),
                dueDate: localDateTimeToVietnamUtcMs('2026-12-12', 900),
            },
        });
        const hwNewer = makeHomework('hw-b', 'Dec 16 Reading Task', {
            createdAt: localDateTimeToVietnamUtcMs('2026-12-16', 900),
            scheduling: {
                availableFrom: localDateTimeToVietnamUtcMs('2026-12-16', 900),
                dueDate: localDateTimeToVietnamUtcMs('2026-12-18', 900),
            },
        });

        render(
            <ClassHomeworkTab
                items={[hwOlder, hwNewer]}
                statusCounts={{ active: 2 }}
                loading={false}
                error={null}
                nowMs={nowMs}
                onRetry={vi.fn()}
                onAssignHomework={vi.fn()}
                onOpenHomeworkDashboard={vi.fn()}
                onOpenHomeworkDetail={vi.fn()}
            />,
        );

        const workspace = screen.getByTestId('class-homework-lesson-workspace');
        expect(within(workspace).getByText('Dec 16 Reading Task')).toBeTruthy();
        expect(within(workspace).queryByText('Dec 10 Writing Task')).toBeNull();
    });

    it('removes duplicate top header Assign Homework button, keeps By Lesson clean, and supports Move to lesson exclusively in All Homework', async () => {
        updateHomeworkMock.mockResolvedValue(undefined);
        const onHomeworkUpdated = vi.fn();
        const occurrencesWithAdHoc = [
            makeOccurrence('occ-1', '2026-12-11', 1080, 90, { occurrenceKind: 'regular' }),
            makeOccurrence('occ-extra', '2026-12-16', 1080, 90, { occurrenceKind: 'extra' }),
            makeOccurrence('occ-2', '2026-12-17', 1080, 90, { occurrenceKind: 'regular' }),
            makeOccurrence('occ-makeup', '2026-12-19', 1080, 90, { occurrenceKind: 'makeup' }),
        ];

        const hw1 = makeHomework('hw-1', 'Reading Drill 1', {
            tags: ['core', ...buildLessonHomeworkTags('occ-1', '2026-12-11')],
            createdAt: localDateTimeToVietnamUtcMs('2026-12-11', 1200),
        });
        const hw2 = makeHomework('hw-2', 'Listening Practice 2', {
            tags: buildLessonHomeworkTags('occ-2', '2026-12-17'),
            createdAt: localDateTimeToVietnamUtcMs('2026-12-17', 1200),
        });

        render(
            <ClassHomeworkTab
                items={[hw1, hw2]}
                statusCounts={{ active: 2 }}
                loading={false}
                error={null}
                scheduleOccurrences={occurrencesWithAdHoc}
                nowMs={nowMs}
                onRetry={vi.fn()}
                onAssignHomework={vi.fn()}
                onOpenHomeworkDashboard={vi.fn()}
                onOpenHomeworkDetail={vi.fn()}
                onHomeworkUpdated={onHomeworkUpdated}
            />,
        );

        // Top bar must NOT contain a duplicate generic "Assign Homework" button
        expect(screen.queryByRole('button', { name: /^Assign Homework$/i })).toBeNull();
        const viewAllBtn = screen.getByRole('button', { name: /View All Homework/i });
        expect(viewAllBtn).toBeTruthy();

        // Sub-tabs render inside .tc-section-bar immediately before View All Homework
        const subTabs = screen.getByTestId('class-homework-subtabs');
        const sectionBar = subTabs.closest('.tc-section-bar');
        expect(sectionBar).toBeTruthy();
        expect(sectionBar?.contains(viewAllBtn)).toBe(true);
        expect(subTabs.nextElementSibling).toBe(viewAllBtn);

        // By Lesson is default and has NO Move select; Extra & Make-up labels don't shift Lesson 1/2
        expect(screen.queryByLabelText('Move homework to lesson')).toBeNull();
        const rail = screen.getByTestId('class-homework-lesson-rail');
        expect(within(rail).getByRole('button', { name: /Extra · Wed, 16 Dec/i })).toBeTruthy();
        expect(within(rail).getByRole('button', { name: /Make-up · Sat, 19 Dec/i })).toBeTruthy();
        expect(within(rail).getByRole('button', { name: /Lesson 2/i })).toBeTruthy();
        expect(within(rail).queryByRole('button', { name: /Lesson 3/i })).toBeNull();

        // Switch to All Homework sub-tab
        fireEvent.click(screen.getByRole('tab', { name: /All Homework/i }));
        const allPanel = screen.getByTestId('class-homework-all-panel');
        expect(within(allPanel).getByText('Reading Drill 1')).toBeTruthy();
        expect(within(allPanel).getByText('Listening Practice 2')).toBeTruthy();

        const moveSelects = within(allPanel).getAllByLabelText(
            'Move homework to lesson',
        ) as HTMLSelectElement[];
        expect(moveSelects).toHaveLength(2);
        // Sorted newest-first: hw-2 (occ-2), then hw-1 (occ-1)
        expect(moveSelects[0].value).toBe('occ-2');
        expect(moveSelects[1].value).toBe('occ-1');

        // Move hw-1 from Lesson 1 -> Extra · Wed, 16 Dec while preserving 'core' tag
        fireEvent.change(moveSelects[1], { target: { value: 'occ-extra' } });
        await waitFor(() => {
            expect(updateHomeworkMock).toHaveBeenCalledWith('hw-1', {
                tags: ['core', 'lesson:occ-extra', 'lesson-date:2026-12-16'],
            });
        });
        expect(toastSuccessMock).toHaveBeenCalledWith('Moved homework to Extra · Wed, 16 Dec.');
        expect(onHomeworkUpdated).toHaveBeenCalledTimes(1);

        // Move hw-2 to General (unlinked)
        fireEvent.change(moveSelects[0], { target: { value: '' } });
        await waitFor(() => {
            expect(updateHomeworkMock).toHaveBeenCalledWith('hw-2', {
                tags: [],
            });
        });
        expect(toastSuccessMock).toHaveBeenCalledWith('Moved homework to General (unlinked).');
        expect(onHomeworkUpdated).toHaveBeenCalledTimes(2);
    });
});

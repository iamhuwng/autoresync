import { describe, expect, it } from 'vitest';
import { localDateTimeToVietnamUtcMs } from '../../../services/teacherSchedule.domain';
import type { HomeworkAssignment } from '../../../types/homework.types';
import {
    LESSON_DATE_TAG_PREFIX,
    LESSON_OCCURRENCE_TAG_PREFIX,
    buildClassHomeworkLessonBuckets,
    buildLessonHomeworkTags,
    computeSuggestedLessonDueDateMs,
    filterVisibleLessonBuckets,
    formatLessonBucketOptionLabel,
    parseLessonHomeworkTags,
    replaceLessonHomeworkTags,
    stripInternalHomeworkTags,
    type ClassHomeworkScheduleOccurrence,
} from '../classHomeworkLessons';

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
    overrides: Partial<HomeworkAssignment> = {},
): HomeworkAssignment {
    const baseMs = localDateTimeToVietnamUtcMs('2026-12-10', 1200);
    return {
        id,
        createdBy: 'teacher-1',
        createdAt: baseMs,
        updatedAt: baseMs,
        materialId: `mat-${id}`,
        materialTitle: `Material ${id}`,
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
        title: `Homework ${id}`,
        stats: {
            totalAssigned: 12,
            started: 6,
            submitted: 5,
            lateSubmissions: 0,
        },
        ...overrides,
    };
}

describe('classHomeworkLessons', () => {
    it('builds, parses, and strips internal lesson tags cleanly', () => {
        const built = buildLessonHomeworkTags('evt-1__2026-12-17', '2026-12-17');
        expect(built).toEqual([
            `${LESSON_OCCURRENCE_TAG_PREFIX}evt-1__2026-12-17`,
            `${LESSON_DATE_TAG_PREFIX}2026-12-17`,
        ]);

        const parsed = parseLessonHomeworkTags(['ielts', ...built, 'priority']);
        expect(parsed).toEqual({
            occurrenceId: 'evt-1__2026-12-17',
            localDate: '2026-12-17',
        });

        expect(stripInternalHomeworkTags(['ielts', ...built, 'priority'])).toEqual([
            'ielts',
            'priority',
        ]);
    });

    it('replaces lesson tags cleanly while preserving user-defined tags and supports unlinking to General', () => {
        const existing = ['ielts', 'lesson:occ-1', 'lesson-date:2026-12-11', 'priority'];
        expect(
            replaceLessonHomeworkTags(existing, { occurrenceId: 'occ-3', localDate: '2026-12-16' }),
        ).toEqual(['ielts', 'priority', 'lesson:occ-3', 'lesson-date:2026-12-16']);

        expect(replaceLessonHomeworkTags(existing, null)).toEqual(['ielts', 'priority']);
        expect(
            replaceLessonHomeworkTags(undefined, { occurrenceId: 'occ-2', localDate: '2026-12-14' }),
        ).toEqual(['lesson:occ-2', 'lesson-date:2026-12-14']);
        expect(replaceLessonHomeworkTags(undefined, null)).toEqual([]);
    });

    it('numbers ONLY regular lessons sequentially and labels extra/makeup separately without shifting Lesson N', () => {
        const occurrences = [
            makeOccurrence('occ-1', '2026-12-11', 1080, 90, { occurrenceKind: 'regular' }),
            makeOccurrence('occ-extra', '2026-12-16', 1080, 90, { occurrenceKind: 'extra' }),
            makeOccurrence('occ-2', '2026-12-18', 1080, 90, { occurrenceKind: 'regular' }),
            makeOccurrence('occ-makeup', '2026-12-19', 1080, 90, { occurrenceKind: 'makeup' }),
            makeOccurrence('occ-3', '2026-12-21', 1080, 90),
        ];

        const result = buildClassHomeworkLessonBuckets({
            items: [],
            occurrences,
            nowMs: localDateTimeToVietnamUtcMs('2026-12-17', 900),
        });

        expect(result.buckets.map((b) => ({
            key: b.key,
            occurrenceKind: b.occurrenceKind,
            lessonNumber: b.lessonNumber,
            label: b.label,
            optionLabel: formatLessonBucketOptionLabel(b),
        }))).toEqual([
            {
                key: 'occ-1',
                occurrenceKind: 'regular',
                lessonNumber: 1,
                label: 'Lesson 1',
                optionLabel: 'Lesson 1 · Fri, 11 Dec',
            },
            {
                key: 'occ-extra',
                occurrenceKind: 'extra',
                lessonNumber: undefined,
                label: 'Extra · Wed, 16 Dec',
                optionLabel: 'Extra · Wed, 16 Dec',
            },
            {
                key: 'occ-2',
                occurrenceKind: 'regular',
                lessonNumber: 2,
                label: 'Lesson 2',
                optionLabel: 'Lesson 2 · Fri, 18 Dec',
            },
            {
                key: 'occ-makeup',
                occurrenceKind: 'makeup',
                lessonNumber: undefined,
                label: 'Make-up · Sat, 19 Dec',
                optionLabel: 'Make-up · Sat, 19 Dec',
            },
            {
                key: 'occ-3',
                occurrenceKind: 'regular',
                lessonNumber: 3,
                label: 'Lesson 3',
                optionLabel: 'Lesson 3 · Mon, 21 Dec',
            },
        ]);
    });

    it('maps homework by exact occurrence tag, date tag fallback, timestamp fallback, and general bucket while skipping canceled lessons', () => {
        const occurrences = [
            makeOccurrence('occ-1', '2026-12-08', 1080, 90),
            makeOccurrence('occ-off', '2026-12-10', 1080, 90, { canceled: true, exceptionKind: 'off' }),
            makeOccurrence('occ-2', '2026-12-12', 1080, 90),
            makeOccurrence('occ-3', '2026-12-17', 1080, 90),
            makeOccurrence('occ-4', '2026-12-20', 1080, 90),
        ];

        const exactTagHw = makeHomework('hw-exact', {
            tags: buildLessonHomeworkTags('occ-3', '2026-12-17'),
            createdAt: localDateTimeToVietnamUtcMs('2026-12-01', 600),
            scheduling: { availableFrom: localDateTimeToVietnamUtcMs('2026-12-01', 600), dueDate: localDateTimeToVietnamUtcMs('2026-12-19', 1020) },
        });
        const migratedDateTagHw = makeHomework('hw-date-fallback', {
            tags: ['lesson:old-evt__2026-12-12', 'lesson-date:2026-12-12'],
        });
        const preLessonOneHw = makeHomework('hw-pre-l1', {
            createdAt: localDateTimeToVietnamUtcMs('2026-12-06', 1080),
            scheduling: {
                availableFrom: localDateTimeToVietnamUtcMs('2026-12-06', 1080),
                dueDate: localDateTimeToVietnamUtcMs('2026-12-08', 1020),
            },
        });
        const afterLessonOneHw = makeHomework('hw-after-l1', {
            createdAt: localDateTimeToVietnamUtcMs('2026-12-09', 900),
            scheduling: {
                availableFrom: localDateTimeToVietnamUtcMs('2026-12-09', 900),
                dueDate: localDateTimeToVietnamUtcMs('2026-12-12', 1020),
            },
        });
        const unlinkedOldHw = makeHomework('hw-general', {
            createdAt: localDateTimeToVietnamUtcMs('2026-11-01', 900),
            scheduling: {
                availableFrom: localDateTimeToVietnamUtcMs('2026-11-01', 900),
                dueDate: localDateTimeToVietnamUtcMs('2026-11-05', 900),
            },
        });

        const nowMs = localDateTimeToVietnamUtcMs('2026-12-17', 900);
        const result = buildClassHomeworkLessonBuckets({
            items: [exactTagHw, migratedDateTagHw, preLessonOneHw, afterLessonOneHw, unlinkedOldHw],
            occurrences,
            lessonNotes: {
                'occ-3': { text: 'Reading Passage 2: True/False/Not Given' },
            },
            nowMs,
        });

        expect(result.hasSchedule).toBe(true);
        // 4 non-canceled lessons + 1 General bucket
        expect(result.buckets).toHaveLength(5);
        expect(result.buckets.map((b) => b.label)).toEqual([
            'Lesson 1',
            'Lesson 2',
            'Lesson 3',
            'Lesson 4',
            'General homework',
        ]);
        expect(result.defaultBucketKey).toBe('occ-3');
        expect(result.currentLessonKey).toBe('occ-3');
        expect(result.lessonsWithHomeworkCount).toBe(3);

        expect(result.buckets[0].items.map((i) => i.id)).toEqual(['hw-after-l1', 'hw-pre-l1']);
        expect(result.buckets[1].items.map((i) => i.id)).toEqual(['hw-date-fallback']);
        expect(result.buckets[2].items.map((i) => i.id)).toEqual(['hw-exact']);
        expect(result.buckets[2].noteText).toBe('Reading Passage 2: True/False/Not Given');
        expect(result.buckets[2].isToday).toBe(true);
        expect(result.buckets[3].items).toEqual([]);
        expect(result.buckets[4].key).toBe('general');
        expect(result.buckets[4].items.map((i) => i.id)).toEqual(['hw-general']);
    });

    it('groups legacy unscheduled homework by Vietnam calendar date newest-first', () => {
        const hwOlder = makeHomework('hw-1', {
            createdAt: localDateTimeToVietnamUtcMs('2026-12-10', 900),
            scheduling: {
                availableFrom: localDateTimeToVietnamUtcMs('2026-12-10', 900),
                dueDate: localDateTimeToVietnamUtcMs('2026-12-12', 900),
            },
        });
        const hwNewer = makeHomework('hw-2', {
            createdAt: localDateTimeToVietnamUtcMs('2026-12-16', 1380),
            scheduling: {
                availableFrom: localDateTimeToVietnamUtcMs('2026-12-16', 1380),
                dueDate: localDateTimeToVietnamUtcMs('2026-12-18', 900),
            },
        });

        const result = buildClassHomeworkLessonBuckets({
            items: [hwOlder, hwNewer],
            occurrences: [],
            nowMs: localDateTimeToVietnamUtcMs('2026-12-17', 900),
        });

        expect(result.hasSchedule).toBe(false);
        expect(result.buckets.map((b) => b.key)).toEqual(['date:2026-12-16', 'date:2026-12-10']);
        expect(result.defaultBucketKey).toBe('date:2026-12-16');
        expect(result.buckets[0].items.map((i) => i.id)).toEqual(['hw-2']);
        expect(result.buckets[1].items.map((i) => i.id)).toEqual(['hw-1']);
    });

    it('suggests due date 1 hour before next future lesson, else +3 days fallback', () => {
        const nowMs = localDateTimeToVietnamUtcMs('2026-12-17', 900);
        const nextLessonStartAtMs = localDateTimeToVietnamUtcMs('2026-12-20', 1080);

        expect(
            computeSuggestedLessonDueDateMs(
                { startAtMs: nowMs, nextLessonStartAtMs },
                nowMs,
            ),
        ).toBe(nextLessonStartAtMs - 60 * 60 * 1000);

        // No next lesson -> +3 days from max(startAtMs, nowMs)
        expect(
            computeSuggestedLessonDueDateMs(
                { startAtMs: nowMs - 2 * 86_400_000, nextLessonStartAtMs: undefined },
                nowMs,
            ),
        ).toBe(nowMs + 3 * 86_400_000);
    });

    it('filters rail buckets cleanly across recent, with_homework, and all modes', () => {
        const occurrences = Array.from({ length: 20 }, (_, i) => {
            const day = String(i + 1).padStart(2, '0');
            return makeOccurrence(`occ-${i + 1}`, `2026-12-${day}`, 1080, 90);
        });
        const earlyHw = makeHomework('hw-early', {
            tags: buildLessonHomeworkTags('occ-1', '2026-12-01'),
        });
        const nowMs = localDateTimeToVietnamUtcMs('2026-12-12', 900);
        const built = buildClassHomeworkLessonBuckets({
            items: [earlyHw],
            occurrences,
            nowMs,
        });

        const recent = filterVisibleLessonBuckets(built.buckets, 'recent', built.currentLessonKey);
        // Should include Lesson 1 because it has homework, plus window around Lesson 12
        expect(recent.some((b) => b.key === 'occ-1')).toBe(true);
        expect(recent.some((b) => b.key === 'occ-12')).toBe(true);
        expect(recent.length).toBeLessThan(built.buckets.length);

        const withWork = filterVisibleLessonBuckets(built.buckets, 'with_homework', built.currentLessonKey);
        expect(withWork.map((b) => b.key)).toEqual(['occ-1']);

        const all = filterVisibleLessonBuckets(built.buckets, 'all', built.currentLessonKey);
        expect(all).toHaveLength(20);
    });
});

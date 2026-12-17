import {
    vietnamDateKeyFromMs,
    type TeacherScheduleOccurrence,
} from '../../services/teacherSchedule.domain';
import type { ClassOccurrenceKind, LessonNote } from '../../types/classAttendance.types';
import type { HomeworkAssignment } from '../../types/homework.types';

export const LESSON_OCCURRENCE_TAG_PREFIX = 'lesson:' as const;
export const LESSON_DATE_TAG_PREFIX = 'lesson-date:' as const;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';

export type ClassLessonNoteRecord = Pick<LessonNote, 'text'> & Partial<LessonNote>;

export type ClassHomeworkScheduleOccurrence = Pick<
    TeacherScheduleOccurrence,
    'occurrenceId' | 'localDate' | 'startMinute' | 'durationMinutes' | 'startAtMs'
> & {
    readonly endAtMs?: number;
    readonly isPast?: boolean;
    readonly canceled?: boolean;
    readonly exceptionKind?: 'off' | 'moved';
    readonly occurrenceKind?: ClassOccurrenceKind;
};

export interface ParsedLessonHomeworkTags {
    readonly occurrenceId?: string;
    readonly localDate?: string;
}

export interface ClassHomeworkLessonBucket {
    readonly key: string;
    readonly kind: 'lesson' | 'date_group' | 'general';
    readonly occurrenceKind?: ClassOccurrenceKind;
    readonly lessonNumber?: number;
    readonly occurrenceId?: string;
    readonly localDate?: string;
    readonly startMinute?: number;
    readonly durationMinutes?: number;
    readonly startAtMs?: number;
    readonly nextLessonStartAtMs?: number;
    readonly label: string;
    readonly dateLabel: string;
    readonly fullDateLabel?: string;
    readonly timeLabel?: string;
    readonly noteText?: string;
    readonly isToday?: boolean;
    readonly isCurrent?: boolean;
    readonly isPast?: boolean;
    readonly items: HomeworkAssignment[];
}

export interface BuildClassHomeworkLessonBucketsParams {
    readonly items: readonly HomeworkAssignment[];
    readonly occurrences?: readonly ClassHomeworkScheduleOccurrence[];
    readonly lessonNotes?: Readonly<Record<string, ClassLessonNoteRecord | null | undefined>>;
    readonly nowMs?: number;
}

export interface BuildClassHomeworkLessonBucketsResult {
    readonly buckets: ClassHomeworkLessonBucket[];
    readonly defaultBucketKey: string | null;
    readonly hasSchedule: boolean;
    readonly lessonsWithHomeworkCount: number;
    readonly currentLessonKey: string | null;
}

export type LessonRailFilter = 'recent' | 'with_homework' | 'all';

const weekdayShortFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: VN_TIME_ZONE,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
});

const fullDateFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: VN_TIME_ZONE,
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
});

const dateGroupLabelFormatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: VN_TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
});

function localDateToUtcNoon(localDate: string): Date | null {
    if (!DATE_KEY_PATTERN.test(localDate)) return null;
    const [year, month, day] = localDate.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day, 5, 0, 0));
    return Number.isNaN(date.getTime()) ? null : date;
}

function formatLessonDateShort(localDate: string): string {
    const date = localDateToUtcNoon(localDate);
    if (!date) return localDate;
    const parts = weekdayShortFormatter.formatToParts(date);
    const weekday = parts.find((part) => part.type === 'weekday')?.value;
    const day = parts.find((part) => part.type === 'day')?.value;
    const month = parts.find((part) => part.type === 'month')?.value;
    if (weekday && day && month) {
        return `${weekday}, ${day} ${month}`;
    }
    return weekdayShortFormatter.format(date);
}

function formatLessonDateFull(localDate: string): string {
    const date = localDateToUtcNoon(localDate);
    return date ? fullDateFormatter.format(date) : localDate;
}

function formatDateGroupHeading(localDate: string): string {
    const date = localDateToUtcNoon(localDate);
    return date ? dateGroupLabelFormatter.format(date) : localDate;
}

function formatMinuteOfDay(minute: number): string {
    const clamped = ((Math.round(minute) % 1440) + 1440) % 1440;
    const hours = Math.floor(clamped / 60);
    const mins = clamped % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function formatLessonTimeRange(startMinute?: number, durationMinutes?: number): string | undefined {
    if (typeof startMinute !== 'number' || !Number.isFinite(startMinute)) return undefined;
    const startLabel = formatMinuteOfDay(startMinute);
    if (typeof durationMinutes !== 'number' || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
        return startLabel;
    }
    return `${startLabel}–${formatMinuteOfDay(startMinute + durationMinutes)}`;
}

export function isInternalHomeworkTag(tag: string): boolean {
    return (
        tag.startsWith(LESSON_OCCURRENCE_TAG_PREFIX) ||
        tag.startsWith(LESSON_DATE_TAG_PREFIX)
    );
}

export function buildLessonHomeworkTags(occurrenceId: string, localDate: string): string[] {
    const tags: string[] = [];
    const normalizedOccurrence = occurrenceId.trim();
    const normalizedDate = localDate.trim();
    if (normalizedOccurrence) {
        tags.push(`${LESSON_OCCURRENCE_TAG_PREFIX}${normalizedOccurrence}`);
    }
    if (DATE_KEY_PATTERN.test(normalizedDate)) {
        tags.push(`${LESSON_DATE_TAG_PREFIX}${normalizedDate}`);
    }
    return tags;
}

export function parseLessonHomeworkTags(tags?: readonly string[]): ParsedLessonHomeworkTags {
    if (!Array.isArray(tags) || tags.length === 0) return {};
    let occurrenceId: string | undefined;
    let localDate: string | undefined;

    for (const raw of tags) {
        if (typeof raw !== 'string') continue;
        const trimmed = raw.trim();
        if (!occurrenceId && trimmed.startsWith(LESSON_OCCURRENCE_TAG_PREFIX)) {
            const value = trimmed.slice(LESSON_OCCURRENCE_TAG_PREFIX.length).trim();
            if (value) occurrenceId = value;
        } else if (!localDate && trimmed.startsWith(LESSON_DATE_TAG_PREFIX)) {
            const value = trimmed.slice(LESSON_DATE_TAG_PREFIX.length).trim();
            if (DATE_KEY_PATTERN.test(value)) localDate = value;
        }
    }

    return {
        ...(occurrenceId ? { occurrenceId } : {}),
        ...(localDate ? { localDate } : {}),
    };
}

export function stripInternalHomeworkTags(tags?: readonly string[]): string[] {
    if (!Array.isArray(tags) || tags.length === 0) return [];
    return tags.filter((tag) => typeof tag === 'string' && !isInternalHomeworkTag(tag.trim()));
}

export function replaceLessonHomeworkTags(
    existingTags: readonly string[] | undefined,
    nextLesson: { readonly occurrenceId: string; readonly localDate: string } | null,
): string[] {
    const preserved = stripInternalHomeworkTags(existingTags);
    if (!nextLesson) {
        return Array.from(new Set(preserved));
    }
    const lessonTags = buildLessonHomeworkTags(nextLesson.occurrenceId, nextLesson.localDate);
    return Array.from(new Set([...preserved, ...lessonTags]));
}

export function formatLessonBucketOptionLabel(
    bucket: Pick<ClassHomeworkLessonBucket, 'kind' | 'occurrenceKind' | 'lessonNumber' | 'label' | 'dateLabel'>,
): string {
    if (bucket.kind === 'general') {
        return 'General (unlinked)';
    }
    if (bucket.kind === 'lesson' && bucket.occurrenceKind !== 'extra' && bucket.occurrenceKind !== 'makeup') {
        return `${bucket.label} · ${bucket.dateLabel}`;
    }
    return bucket.label;
}

function compareHomeworkNewestFirst(a: HomeworkAssignment, b: HomeworkAssignment): number {
    const aTime = a.createdAt || a.scheduling?.availableFrom || 0;
    const bTime = b.createdAt || b.scheduling?.availableFrom || 0;
    if (bTime !== aTime) return bTime - aTime;
    return (a.id || '').localeCompare(b.id || '');
}

function getHomeworkAnchorMs(item: HomeworkAssignment): number | null {
    const availableFrom = item.scheduling?.availableFrom;
    if (typeof availableFrom === 'number' && Number.isFinite(availableFrom) && availableFrom > 0) {
        return availableFrom;
    }
    if (typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) && item.createdAt > 0) {
        return item.createdAt;
    }
    return null;
}

export function computeSuggestedLessonDueDateMs(
    lesson: Pick<ClassHomeworkLessonBucket, 'startAtMs' | 'nextLessonStartAtMs'>,
    nowMs = Date.now(),
): number {
    if (
        typeof lesson.nextLessonStartAtMs === 'number' &&
        Number.isFinite(lesson.nextLessonStartAtMs) &&
        lesson.nextLessonStartAtMs > nowMs + HOUR_MS
    ) {
        return lesson.nextLessonStartAtMs - HOUR_MS;
    }
    const baseMs = Math.max(
        typeof lesson.startAtMs === 'number' && Number.isFinite(lesson.startAtMs)
            ? lesson.startAtMs
            : nowMs,
        nowMs,
    );
    return baseMs + 3 * DAY_MS;
}

export function buildClassHomeworkLessonBuckets(
    params: BuildClassHomeworkLessonBucketsParams,
): BuildClassHomeworkLessonBucketsResult {
    const { items, occurrences, lessonNotes, nowMs = Date.now() } = params;
    const activeOccurrences = (occurrences ?? [])
        .filter((occ) => !occ.canceled && occ.exceptionKind !== 'off')
        .slice()
        .sort((a, b) => {
            if (a.startAtMs !== b.startAtMs) return a.startAtMs - b.startAtMs;
            if (a.localDate !== b.localDate) return a.localDate.localeCompare(b.localDate);
            return a.occurrenceId.localeCompare(b.occurrenceId);
        });

    if (activeOccurrences.length > 0) {
        const todayKey = vietnamDateKeyFromMs(nowMs);
        let currentIndex = -1;

        // Prefer today's lesson if present; otherwise latest started lesson; otherwise Lesson 1.
        for (let i = 0; i < activeOccurrences.length; i += 1) {
            if (activeOccurrences[i].localDate === todayKey) {
                currentIndex = i;
            }
        }
        if (currentIndex === -1) {
            for (let i = activeOccurrences.length - 1; i >= 0; i -= 1) {
                if (activeOccurrences[i].startAtMs <= nowMs) {
                    currentIndex = i;
                    break;
                }
            }
        }
        if (currentIndex === -1) {
            currentIndex = 0;
        }

        const byOccurrenceId = new Map<string, number>();
        const byLocalDate = new Map<string, number>();
        const lessonItems: HomeworkAssignment[][] = activeOccurrences.map(() => []);
        const generalItems: HomeworkAssignment[] = [];

        activeOccurrences.forEach((occ, idx) => {
            byOccurrenceId.set(occ.occurrenceId, idx);
            if (!byLocalDate.has(occ.localDate)) {
                byLocalDate.set(occ.localDate, idx);
            }
        });

        for (const item of items) {
            const parsed = parseLessonHomeworkTags(item.tags);
            let matchedIdx: number | undefined;

            // 1. Exact occurrence tag match
            if (parsed.occurrenceId && byOccurrenceId.has(parsed.occurrenceId)) {
                matchedIdx = byOccurrenceId.get(parsed.occurrenceId);
            }

            // 2. Date tag fallback (resilient to migrated occurrenceIds)
            if (matchedIdx === undefined && parsed.localDate && byLocalDate.has(parsed.localDate)) {
                matchedIdx = byLocalDate.get(parsed.localDate);
            }

            // 3. Smart timestamp fallback for untagged / legacy homework
            if (matchedIdx === undefined) {
                const anchorMs = getHomeworkAnchorMs(item);
                if (anchorMs !== null) {
                    let latestPriorIdx = -1;
                    for (let i = activeOccurrences.length - 1; i >= 0; i -= 1) {
                        if (activeOccurrences[i].startAtMs <= anchorMs) {
                            latestPriorIdx = i;
                            break;
                        }
                    }
                    if (latestPriorIdx >= 0) {
                        const priorOcc = activeOccurrences[latestPriorIdx];
                        const nextOcc = activeOccurrences[latestPriorIdx + 1];
                        const within14Days = anchorMs - priorOcc.startAtMs <= 14 * DAY_MS;
                        const beforeNextLesson = nextOcc !== undefined && anchorMs < nextOcc.startAtMs;
                        if (within14Days || beforeNextLesson) {
                            matchedIdx = latestPriorIdx;
                        }
                    } else {
                        const firstOcc = activeOccurrences[0];
                        if (firstOcc.startAtMs - anchorMs <= 3 * DAY_MS) {
                            matchedIdx = 0;
                        }
                    }
                }
            }

            if (matchedIdx !== undefined) {
                lessonItems[matchedIdx].push(item);
            } else {
                generalItems.push(item);
            }
        }

        let regularLessonCounter = 0;
        const buckets: ClassHomeworkLessonBucket[] = activeOccurrences.map((occ, idx) => {
            const nextOcc = activeOccurrences[idx + 1];
            const rawNote = lessonNotes?.[occ.occurrenceId]?.text;
            const noteText = typeof rawNote === 'string' && rawNote.trim().length > 0
                ? rawNote.trim()
                : undefined;
            const bucketItems = lessonItems[idx].sort(compareHomeworkNewestFirst);
            const occurrenceKind: ClassOccurrenceKind =
                occ.occurrenceKind === 'extra' || occ.occurrenceKind === 'makeup'
                    ? occ.occurrenceKind
                    : 'regular';
            const dateLabel = formatLessonDateShort(occ.localDate);
            const lessonNumber = occurrenceKind === 'regular' ? ++regularLessonCounter : undefined;
            const label =
                occurrenceKind === 'extra'
                    ? `Extra · ${dateLabel}`
                    : occurrenceKind === 'makeup'
                        ? `Make-up · ${dateLabel}`
                        : `Lesson ${lessonNumber}`;

            return {
                key: occ.occurrenceId,
                kind: 'lesson',
                occurrenceKind,
                ...(lessonNumber !== undefined ? { lessonNumber } : {}),
                occurrenceId: occ.occurrenceId,
                localDate: occ.localDate,
                startMinute: occ.startMinute,
                durationMinutes: occ.durationMinutes,
                startAtMs: occ.startAtMs,
                nextLessonStartAtMs: nextOcc?.startAtMs,
                label,
                dateLabel,
                fullDateLabel: formatLessonDateFull(occ.localDate),
                timeLabel: formatLessonTimeRange(occ.startMinute, occ.durationMinutes),
                noteText,
                isToday: occ.localDate === todayKey,
                isCurrent: idx === currentIndex,
                isPast: occ.isPast ?? occ.startAtMs < nowMs,
                items: bucketItems,
            };
        });

        if (generalItems.length > 0) {
            buckets.push({
                key: 'general',
                kind: 'general',
                label: 'General homework',
                dateLabel: 'No lesson linked',
                items: generalItems.sort(compareHomeworkNewestFirst),
            });
        }

        const currentLessonKey = activeOccurrences[currentIndex]?.occurrenceId ?? null;
        const lessonsWithHomeworkCount = buckets.filter(
            (bucket) => bucket.kind === 'lesson' && bucket.items.length > 0,
        ).length;

        return {
            buckets,
            defaultBucketKey: currentLessonKey,
            hasSchedule: true,
            lessonsWithHomeworkCount,
            currentLessonKey,
        };
    }

    // Legacy class without a schedule — group by Vietnam calendar date (newest first)
    if (items.length === 0) {
        return {
            buckets: [],
            defaultBucketKey: null,
            hasSchedule: false,
            lessonsWithHomeworkCount: 0,
            currentLessonKey: null,
        };
    }

    const groupedByDate = new Map<string, HomeworkAssignment[]>();
    for (const item of items) {
        const anchorMs = getHomeworkAnchorMs(item) ?? nowMs;
        const dateKey = vietnamDateKeyFromMs(anchorMs);
        const existing = groupedByDate.get(dateKey);
        if (existing) existing.push(item);
        else groupedByDate.set(dateKey, [item]);
    }

    const sortedDateKeys = Array.from(groupedByDate.keys()).sort((a, b) => b.localeCompare(a));
    const todayKey = vietnamDateKeyFromMs(nowMs);

    const buckets: ClassHomeworkLessonBucket[] = sortedDateKeys.map((dateKey) => ({
        key: `date:${dateKey}`,
        kind: 'date_group',
        localDate: dateKey,
        label: formatDateGroupHeading(dateKey),
        dateLabel: formatLessonDateShort(dateKey),
        fullDateLabel: formatLessonDateFull(dateKey),
        isToday: dateKey === todayKey,
        items: (groupedByDate.get(dateKey) ?? []).sort(compareHomeworkNewestFirst),
    }));

    return {
        buckets,
        defaultBucketKey: buckets[0]?.key ?? null,
        hasSchedule: false,
        lessonsWithHomeworkCount: buckets.length,
        currentLessonKey: null,
    };
}

export function filterVisibleLessonBuckets(
    buckets: readonly ClassHomeworkLessonBucket[],
    filter: LessonRailFilter,
    currentLessonKey: string | null,
    selectedBucketKey?: string | null,
): ClassHomeworkLessonBucket[] {
    if (filter === 'all') {
        return [...buckets];
    }

    if (filter === 'with_homework') {
        return buckets.filter((bucket) => bucket.items.length > 0);
    }

    // 'recent' — focused window around current lesson + every bucket that has homework + selected bucket
    const lessonBuckets = buckets.filter((bucket) => bucket.kind === 'lesson');
    if (lessonBuckets.length === 0) {
        return [...buckets];
    }

    const currentIdx = Math.max(
        0,
        lessonBuckets.findIndex((bucket) => bucket.key === currentLessonKey),
    );
    const windowStart = Math.max(0, currentIdx - 4);
    const windowEnd = Math.min(lessonBuckets.length - 1, currentIdx + 5);

    const includedKeys = new Set<string>();
    for (let i = windowStart; i <= windowEnd; i += 1) {
        includedKeys.add(lessonBuckets[i].key);
    }
    for (const bucket of buckets) {
        if (bucket.items.length > 0 || bucket.kind === 'general' || bucket.key === selectedBucketKey) {
            includedKeys.add(bucket.key);
        }
    }

    return buckets.filter((bucket) => includedKeys.has(bucket.key));
}

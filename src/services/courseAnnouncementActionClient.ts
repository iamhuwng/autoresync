import { getAuth } from 'firebase/auth';
import { get, query, ref, orderByChild, equalTo } from 'firebase/database';
import type { CourseEnrollment } from '../types/course.types';
import { database } from './firebase';
import type { CourseAnnouncement } from './courseAnnouncementService';
import type { NotificationDeliveryResult } from './notificationProducerClient';
import { postOrdinaryNotificationEvent } from './ordinaryNotificationEventsClient';

const ID = /^[A-Za-z0-9_-]{1,128}$/u;
const PAGE_MAX_ENROLLMENTS = 8;
const MAX_PAGE_BODY_BYTES = 480;
const MAX_EVENT_PAGES = 20; // <= 160 recipients per 60s limiter window
const PAGE_SPACING_MS = 200;

const unattempted = (code: string, count: number): NotificationDeliveryResult =>
    ({ status: 'failed', delivered: 0, failed: 0, unknown: 0, unattempted: count, code });

/** Private mapping for the public committed-event port. The caller supplies no audience or inbox content. */
export async function notifyCourseAnnouncementCommitted(
    announcementId: string,
    signal?: AbortSignal,
): Promise<NotificationDeliveryResult> {
    if (!ID.test(announcementId)) return unattempted('notification_event_invalid', 0);
    const actor = getAuth().currentUser?.uid;
    if (!actor) return unattempted('notification_unauthenticated', 0);

    const source = (await get(ref(database, `course_announcements/${announcementId}`))).val() as CourseAnnouncement | null;
    if (!source || source.id !== announcementId || !ID.test(source.courseId) || source.teacherId !== actor
        || !Number.isSafeInteger(source.createdAt) || source.createdAt <= 0) {
        return unattempted('source_not_current', 0);
    }
    const owner = (await get(ref(database, `courses/${source.courseId}/ownerId`))).val();
    if (owner !== actor) return unattempted('source_not_current', 0);

    const snapshot = await get(query(ref(database, 'course_enrollments'), orderByChild('courseId'), equalTo(source.courseId)));
    const audience = new Map<string, string>();
    const now = Date.now();
    for (const [enrollmentId, row] of Object.entries((snapshot.val() || {}) as Record<string, CourseEnrollment>)) {
        if (ID.test(enrollmentId) && typeof row?.studentId === 'string' && ID.test(row.studentId)
            && row.courseId === source.courseId && row.status === 'active'
            && (row.expiresAt === 0 || row.expiresAt > now)
            && (!source.targetClassIds || Boolean(row.sourceClassId && source.targetClassIds[row.sourceClassId]))
            && !audience.has(row.studentId)) {
            audience.set(row.studentId, enrollmentId);
        }
    }
    if (!audience.size) return { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: 0 };

    const enrollmentIds = [...audience]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, enrollmentId]) => enrollmentId);

    const encoder = new TextEncoder();
    const pages: string[][] = [];
    let currentPage: string[] = [];
    for (const enrollmentId of enrollmentIds) {
        const candidate = [...currentPage, enrollmentId];
        const bodyBytes = encoder.encode(JSON.stringify({
            kind: 'course-announcement-posted',
            eventId: announcementId,
            enrollmentIds: candidate,
        })).byteLength;
        if (currentPage.length >= PAGE_MAX_ENROLLMENTS || bodyBytes > MAX_PAGE_BODY_BYTES) {
            if (currentPage.length > 0) pages.push(currentPage);
            currentPage = [enrollmentId];
        } else {
            currentPage = candidate;
        }
    }
    if (currentPage.length > 0) pages.push(currentPage);

    const allowedPages = pages.slice(0, MAX_EVENT_PAGES);
    let delivered = 0;
    let failed = 0;
    let unknown = 0;
    let processedRecipients = 0;

    for (let pageIndex = 0; pageIndex < allowedPages.length; pageIndex += 1) {
        const page = allowedPages[pageIndex]!;
        if (signal?.aborted || getAuth().currentUser?.uid !== actor) {
            return {
                status: unknown ? 'unknown' : 'failed',
                delivered,
                failed,
                unknown,
                unattempted: enrollmentIds.length - processedRecipients,
                code: signal?.aborted ? 'notification_timeout' : 'notification_actor_changed',
            };
        }

        let pageResult: NotificationDeliveryResult;
        try {
            pageResult = await postOrdinaryNotificationEvent({
                payload: {
                    kind: 'course-announcement-posted',
                    eventId: announcementId,
                    enrollmentIds: page,
                },
                intendedCount: page.length,
                actorUid: actor,
                signal,
            });
        } catch {
            return {
                status: unknown ? 'unknown' : 'failed',
                delivered,
                failed,
                unknown,
                unattempted: enrollmentIds.length - processedRecipients,
                code: 'notification_source_unknown',
            };
        }

        delivered += pageResult.delivered;
        failed += pageResult.failed;
        unknown += pageResult.unknown;
        processedRecipients += page.length;
        const remainingUnattempted = pageResult.unattempted + (enrollmentIds.length - processedRecipients);

        if (pageResult.status === 'failed' || pageResult.status === 'unknown') {
            return {
                status: pageResult.status,
                delivered,
                failed,
                unknown,
                unattempted: remainingUnattempted,
                code: pageResult.code,
            };
        }

        if (pageIndex + 1 < allowedPages.length) {
            await new Promise(resolve => setTimeout(resolve, PAGE_SPACING_MS));
        }
    }

    const remainder = enrollmentIds.length - processedRecipients;
    if (remainder > 0) {
        return {
            status: 'failed',
            delivered,
            failed,
            unknown,
            unattempted: remainder,
            code: 'notification_event_budget',
        };
    }

    return {
        status: delivered > 0 ? 'written' : 'skipped',
        delivered,
        failed: 0,
        unknown: 0,
        unattempted: 0,
    };
}

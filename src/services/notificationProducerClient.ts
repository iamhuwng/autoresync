import { get, ref } from 'firebase/database';
import { database } from './firebase';
import { FEATURE_IDS } from '../config/featureRegistry';
import { isRestoreInProgress } from './restoreGuard';
import { notifyCourseAnnouncementCommitted } from './courseAnnouncementActionClient';
import { postOrdinaryNotificationEvent } from './ordinaryNotificationEventsClient';
import { RESULT_ID_PATTERN, SAFE_ID_PATTERN as ID, UUID_PATTERN as UUID } from './notificationTemplates';
import {
    createTelemetryRequestId,
    telemetryAdapter,
    withCorrelatedRequestHeaders,
} from './telemetryAdapter';
import { getAuth } from 'firebase/auth';
import type { NotificationType } from '../types/notification.types';
import {
    createNotificationCommandClient,
    NotificationCommandClientError,
    type NotificationCommandProducerFamily,
} from './notificationCommandClient';

export interface TrustedProducerNotificationInput {
    readonly producerFamily: NotificationCommandProducerFamily;
    readonly authorityRecordId: string;
    readonly recipientId: string;
    readonly operationKey: string;
    readonly type: NotificationType;
    readonly title: string;
    readonly message: string;
    readonly link?: string;
}

export interface TrustedProducerClientOptions {
    readonly workerOrigin?: string;
    readonly getIdToken?: (forceRefresh?: boolean) => Promise<string>;
    readonly fetchImpl?: typeof fetch;
}

export interface TrustedProducerNotificationResult {
    readonly success: boolean;
    readonly notificationId?: string;
    readonly error?: string;
}

export type NotificationDeliveryResult = {
    readonly status: 'written' | 'failed' | 'unknown' | 'skipped';
    readonly delivered: number;
    readonly failed: number;
    readonly unknown: number;
    readonly unattempted: number;
    readonly code?: string;
};

export type CommittedDomainEvent =
    | { readonly eventKind: 'homework-submitted'; readonly submissionId: string }
    | { readonly eventKind: 'homework-reset'; readonly eventId: string }
    | { readonly eventKind: 'homework-reminder'; readonly eventId: string }
    | { readonly eventKind: 'thcs-homework-assigned'; readonly homeworkId: string }
    | { readonly eventKind: 'result-completed'; readonly resultId: string }
    | { readonly eventKind: 'feedback-saved'; readonly resultId: string; readonly eventId: string }
    | { readonly eventKind: 'result-reviewed'; readonly resultId: string; readonly eventId: string }
    | { readonly eventKind: 'class-membership'; readonly action: 'join-pending' | 'direct-add' | 'approve' | 'reject'; readonly classId: string; readonly studentId: string; readonly occurredAt: number }
    | { readonly eventKind: 'course-announcement-posted'; readonly announcementId: string }
    | { readonly eventKind: 'course-request-decided'; readonly requestId: string; readonly decision: 'approved' | 'denied'; readonly occurredAt: number }
    | { readonly eventKind: 'assignment-approved'; readonly requestId: string; readonly occurredAt: number }
    | { readonly eventKind: 'course-type-decided'; readonly requestId: string; readonly decision: 'approved' | 'rejected'; readonly occurredAt: number }
    | { readonly eventKind: 'writing-submitted'; readonly submissionId: string; readonly occurredAt: number; readonly audience: 'student' | 'teacher' };

type BoundedEvent = Extract<CommittedDomainEvent, { eventKind: 'feedback-saved' | 'result-reviewed' | 'result-completed' | 'assignment-approved' | 'course-type-decided' }>;
type WritingEvent = Extract<CommittedDomainEvent, { eventKind: 'writing-submitted' }>;

type DeliveryAttempt = { actor: string | undefined; signal: AbortSignal; started: boolean };
const activeDeliveries = new Map<string, { actor: string | undefined; promise: Promise<NotificationDeliveryResult> }>();
const failedDelivery = (code: string, count: number): NotificationDeliveryResult =>
    ({ status: 'failed', delivered: 0, failed: count, unknown: 0, unattempted: 0, code });
const unattemptedDelivery = (code: string, count: number): NotificationDeliveryResult =>
    ({ status: 'failed', delivered: 0, failed: 0, unknown: 0, unattempted: count, code });
const checkAttempt = (attempt: DeliveryAttempt): void => {
    if (attempt.signal.aborted) throw new Error('notification_timeout');
    if (getAuth().currentUser?.uid !== attempt.actor) throw new Error('notification_actor_changed');
};

/** Delivery is bounded and independent of the canonical product commit. */
function notifyBoundedEvent(event: BoundedEvent): Promise<NotificationDeliveryResult> {
    const feedback = event.eventKind === 'feedback-saved';
    const completed = event.eventKind === 'result-completed';
    const assignment = event.eventKind === 'assignment-approved';
    const courseType = event.eventKind === 'course-type-decided';
    const intended = assignment ? 2 : 1;
    const eventId = assignment ? `ordinary_assignment_approved_${event.requestId}_${event.occurredAt}`
        : courseType ? `ordinary_course_type_${event.decision}_${event.requestId}_${event.occurredAt}`
        : completed ? `ordinary_complete_${event.resultId}`
        : feedback ? `ordinary_feedback_${event.resultId}_${event.eventId}` : `ordinary_review_${event.resultId}_${event.eventId}`;
    let actor: string | undefined;
    try { actor = getAuth().currentUser?.uid; } catch { /* The async attempt reports unavailable auth. */ }
    const controller = new AbortController();
    const attempt: DeliveryAttempt = { actor, signal: controller.signal, started: false };
    let timer: ReturnType<typeof setTimeout>;
    const report = (result: NotificationDeliveryResult): NotificationDeliveryResult => {
        if (result.status === 'failed' || result.status === 'unknown') {
            try { telemetryAdapter.recordNotificationFailure({
                eventId, feature: assignment || courseType ? FEATURE_IDS.adminPanel : FEATURE_IDS.results,
                action: assignment ? 'approveStudentRequest' : courseType ? (event.decision === 'approved' ? 'approveCourseType' : 'rejectCourseType') : completed ? 'notification_delivery_failed' : feedback ? 'saveFeedback' : 'markAsReviewed', route: 'firestore-do', status: result.status,
                code: result.code || result.status, occurredAt: assignment || courseType ? event.occurredAt : 0, attemptedAt: Date.now(),
                recipientCount: result.delivered + result.failed + result.unknown + result.unattempted,
                delivered: result.delivered, failed: result.failed, unknown: result.unknown, unattempted: result.unattempted,
            }); } catch { /* Reporting cannot reverse product success. */ }
        }
        return result;
    };
    const active = activeDeliveries.get(eventId);
    if (active) return active.actor === actor ? active.promise
        : Promise.resolve(report(unattemptedDelivery('notification_actor_changed', intended)));
    const operation = (assignment ? notifyAssignmentApproved(event, attempt) : courseType ? notifyCourseTypeDecision(event, attempt) : completed ? notifyResultCompleted(event, attempt) : feedback ? notifyFeedbackSaved(event, attempt) : notifyResultReviewed(event, attempt))
        .catch(error => attempt.started ? failedDelivery(error instanceof Error ? error.message : 'notification_failed', intended)
            : unattemptedDelivery(error instanceof Error ? error.message : 'notification_failed', intended));
    const promise = Promise.race([operation, new Promise<NotificationDeliveryResult>(resolve => {
        timer = setTimeout(() => {
            controller.abort();
            resolve(attempt.started
                ? { status: 'unknown', delivered: 0, failed: 0, unknown: intended, unattempted: 0, code: 'notification_timeout' }
                : unattemptedDelivery('notification_timeout', intended));
        }, 15_000);
    })]).then(report).finally(() => {
        clearTimeout(timer);
        if (activeDeliveries.get(eventId)?.promise === promise) activeDeliveries.delete(eventId);
    });
    activeDeliveries.set(eventId, { actor, promise });
    return promise;
}

async function notifyAssignmentApproved(event: Extract<CommittedDomainEvent, { eventKind: 'assignment-approved' }>, attempt: DeliveryAttempt): Promise<NotificationDeliveryResult> {
    if (!ID.test(event.requestId) || !Number.isSafeInteger(event.occurredAt) || event.occurredAt <= 0) {
        return unattemptedDelivery('notification_event_invalid', 2);
    }
    if (await isRestoreInProgress()) return { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: 2, code: 'restore_in_progress' };
    checkAttempt(attempt);
    if (!attempt.actor) return unattemptedDelivery('notification_unauthenticated', 2);
    return postOrdinaryNotificationEvent({
        payload: { kind: 'assignment-approved', requestId: event.requestId, occurredAt: event.occurredAt },
        intendedCount: 2,
        actorUid: attempt.actor,
        signal: attempt.signal,
        onStarted: () => { attempt.started = true; },
    });
}

async function notifyCourseTypeDecision(event: Extract<CommittedDomainEvent, { eventKind: 'course-type-decided' }>, attempt: DeliveryAttempt): Promise<NotificationDeliveryResult> {
    if (!ID.test(event.requestId) || !['approved', 'rejected'].includes(event.decision)
        || !Number.isSafeInteger(event.occurredAt) || event.occurredAt <= 0) {
        return unattemptedDelivery('notification_event_invalid', 1);
    }
    if (await isRestoreInProgress()) return { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: 1, code: 'restore_in_progress' };
    checkAttempt(attempt);
    if (!attempt.actor) return unattemptedDelivery('notification_unauthenticated', 1);
    return postOrdinaryNotificationEvent({
        payload: { kind: 'course-type-decided', requestId: event.requestId, decision: event.decision, occurredAt: event.occurredAt },
        intendedCount: 1,
        actorUid: attempt.actor,
        signal: attempt.signal,
        onStarted: () => { attempt.started = true; },
    });
}

async function notifyResultCompleted(event: Extract<CommittedDomainEvent, { eventKind: 'result-completed' }>, attempt: DeliveryAttempt): Promise<NotificationDeliveryResult> {
    if (!RESULT_ID_PATTERN.test(event.resultId)) return unattemptedDelivery('notification_event_invalid', 1);
    if (await isRestoreInProgress()) return { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: 1, code: 'restore_in_progress' };
    checkAttempt(attempt);
    if (!attempt.actor) return unattemptedDelivery('notification_unauthenticated', 1);
    return postOrdinaryNotificationEvent({
        payload: { kind: 'result-completed', resultId: event.resultId },
        intendedCount: 1,
        actorUid: attempt.actor,
        signal: attempt.signal,
        onStarted: () => { attempt.started = true; },
    });
}

async function notifyResultReviewed(event: Extract<CommittedDomainEvent, { eventKind: 'result-reviewed' }>, attempt: DeliveryAttempt): Promise<NotificationDeliveryResult> {
    if (!RESULT_ID_PATTERN.test(event.resultId) || !UUID.test(event.eventId)) return unattemptedDelivery('notification_event_invalid', 1);
    if (await isRestoreInProgress()) return { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: 1, code: 'restore_in_progress' };
    checkAttempt(attempt);
    if (!attempt.actor) return unattemptedDelivery('notification_unauthenticated', 1);
    return postOrdinaryNotificationEvent({
        payload: { kind: 'result-reviewed', resultId: event.resultId, eventId: event.eventId },
        intendedCount: 1,
        actorUid: attempt.actor,
        signal: attempt.signal,
        onStarted: () => { attempt.started = true; },
    });
}

async function notifyFeedbackSaved(event: Extract<CommittedDomainEvent, { eventKind: 'feedback-saved' }>, attempt: DeliveryAttempt): Promise<NotificationDeliveryResult> {
    if (!RESULT_ID_PATTERN.test(event.resultId) || !UUID.test(event.eventId)) return unattemptedDelivery('notification_event_invalid', 1);
    if (await isRestoreInProgress()) return { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: 1, code: 'restore_in_progress' };
    checkAttempt(attempt);
    if (!attempt.actor) return unattemptedDelivery('notification_unauthenticated', 1);
    return postOrdinaryNotificationEvent({
        payload: { kind: 'feedback-saved', resultId: event.resultId, eventId: event.eventId },
        intendedCount: 1,
        actorUid: attempt.actor,
        signal: attempt.signal,
        onStarted: () => { attempt.started = true; },
    });
}

const CLASS_ID = /^[A-Za-z0-9_-]{1,64}$/u;

async function notifyClassMembership(event: Extract<CommittedDomainEvent, { eventKind: 'class-membership' }>): Promise<NotificationDeliveryResult> {
    const intended = event.action === 'join-pending' ? 2 : 1;
    if (!CLASS_ID.test(event.classId) || !ID.test(event.studentId)
        || !Number.isSafeInteger(event.occurredAt) || event.occurredAt <= 0) {
        return unattemptedDelivery('notification_event_invalid', intended);
    }
    if (await isRestoreInProgress()) {
        return { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: intended, code: 'restore_in_progress' };
    }
    const actor = getAuth().currentUser?.uid;
    if (!actor) return unattemptedDelivery('notification_unauthenticated', intended);

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const timeoutPromise = new Promise<NotificationDeliveryResult>(resolve => {
            timer = setTimeout(() => {
                controller.abort();
                resolve({ status: 'unknown', delivered: 0, failed: 0, unknown: intended, unattempted: 0, code: 'notification_timeout' });
            }, 15_000);
        });
        return await Promise.race([
            postOrdinaryNotificationEvent({
                payload: {
                    kind: 'class-membership',
                    action: event.action,
                    classId: event.classId,
                    studentId: event.studentId,
                    occurredAt: event.occurredAt,
                },
                intendedCount: intended,
                actorUid: actor,
                signal: controller.signal,
            }),
            timeoutPromise,
        ]);
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

/** Private source mapping for a saved course decision. */
async function notifyCourseRequestDecision(
    input: Extract<CommittedDomainEvent, { eventKind: 'course-request-decided' }>,
): Promise<NotificationDeliveryResult> {
    if (!ID.test(input.requestId)
        || (input.decision !== 'approved' && input.decision !== 'denied')
        || !Number.isSafeInteger(input.occurredAt) || input.occurredAt <= 0) {
        return unattemptedDelivery('notification_event_invalid', 1);
    }
    if (await isRestoreInProgress()) {
        return { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: 1, code: 'restore_in_progress' };
    }
    const actor = getAuth().currentUser?.uid;
    if (!actor) return unattemptedDelivery('notification_unauthenticated', 1);

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const timeoutPromise = new Promise<NotificationDeliveryResult>(resolve => {
            timer = setTimeout(() => {
                controller.abort();
                resolve({ status: 'unknown', delivered: 0, failed: 0, unknown: 1, unattempted: 0, code: 'notification_timeout' });
            }, 15_000);
        });
        return await Promise.race([
            postOrdinaryNotificationEvent({
                payload: {
                    kind: 'course-request-decided',
                    requestId: input.requestId,
                    decision: input.decision,
                    occurredAt: input.occurredAt,
                },
                intendedCount: 1,
                actorUid: actor,
                signal: controller.signal,
            }),
            timeoutPromise,
        ]);
    } finally {
        if (timer !== undefined) clearTimeout(timer);
    }
}

const homeworkNoticeStarts: number[] = [];
let homeworkNoticeBusy = false;

type HomeworkEvent = Extract<CommittedDomainEvent, { eventKind: 'homework-submitted' | 'homework-reset' | 'homework-reminder' | 'thcs-homework-assigned' }>;

function notifyHomeworkEvent(event: HomeworkEvent): Promise<NotificationDeliveryResult> {
    const sourceId = event.eventKind === 'homework-submitted' ? event.submissionId
        : event.eventKind === 'thcs-homework-assigned' ? event.homeworkId : event.eventId;
    const id = `ordinary_${event.eventKind}_${sourceId}`;
    let actor: string | undefined;
    try { actor = getAuth().currentUser?.uid; } catch { /* The result reports unavailable auth. */ }
    const active = activeDeliveries.get(id);
    if (active) return active.actor === actor ? active.promise : Promise.resolve(unattemptedDelivery('notification_actor_changed', 1));
    let stopped = false, intended = 1, delivered = 0, failed = 0, unknown = 0, inFlight = 0;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
        if (stopped || getAuth().currentUser?.uid !== actor) throw Error(stopped ? 'homework_notification_timeout' : 'notification_actor_changed');
    };
    const operation = async (): Promise<NotificationDeliveryResult> => {
        if (!actor || !ID.test(sourceId)) return unattemptedDelivery('notification_event_invalid', 1);
        if (!import.meta.env.VITE_HOMEWORK_NOTIFICATION_URL?.trim()) return unattemptedDelivery('homework_notification_not_qualified', 1);
        if (await isRestoreInProgress()) return { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: 1, code: 'restore_in_progress' };
        const { notifyHomeworkCommitted } = await import('./homeworkNotificationClient');
        check();
        if (event.eventKind !== 'thcs-homework-assigned') {
            const now = Date.now();
            while (homeworkNoticeStarts.length && homeworkNoticeStarts[0] <= now - 60000) homeworkNoticeStarts.shift();
            if (homeworkNoticeStarts.length >= 20) return unattemptedDelivery('notification_rate_limited', 1);
            homeworkNoticeStarts.push(now);
            inFlight = 1;
            return notifyHomeworkCommitted(event.eventKind, sourceId);
        }
        const [{ doc, getDoc }, { firestore }] = await Promise.all([import('firebase/firestore'), import('./firebase')]);
        const source = (await getDoc(doc(firestore, 'homework_assignments', sourceId))).data();
        check();
        if (!source || source.id !== sourceId || source.createdBy !== actor || source.materialType !== 'thcs-test') return unattemptedDelivery('homework_source_unproven', 1);
        let recipients: string[];
        if (source.target?.type === 'students') recipients = source.target.studentIds ?? [];
        else if (source.target?.type === 'class' && ID.test(source.target.classId)) {
            const roster = (await get(ref(database, `classes/${source.target.classId}/students`))).val() ?? {};
            recipients = Object.keys(roster).filter(uid => roster[uid]?.status === 'active');
        } else if (source.target?.type === 'group' && ID.test(source.target.groupId)) {
            const group = (await getDoc(doc(firestore, 'student_groups', source.target.groupId))).data();
            recipients = group?.teacherId === actor ? group.studentIds ?? [] : [];
        } else return unattemptedDelivery('homework_target_unqualified', 1);
        check();
        recipients = [...new Set(recipients.filter(uid => typeof uid === 'string' && ID.test(uid)))].sort();
        intended = recipients.length;
        if (!recipients.length) return { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: 0, code: 'notification_empty_audience' };
        if (homeworkNoticeBusy) return unattemptedDelivery('notification_delivery_busy', recipients.length);
        homeworkNoticeBusy = true;
        try {
            const now = Date.now();
            while (homeworkNoticeStarts.length && homeworkNoticeStarts[0] <= now - 60000) homeworkNoticeStarts.shift();
            const selected = recipients.slice(0, Math.max(0, 20 - homeworkNoticeStarts.length));
            const result = { status: 'written' as NotificationDeliveryResult['status'], delivered: 0, failed: 0,
                unknown: 0, unattempted: recipients.length, code: undefined as string | undefined };
            for (let index = 0; index < selected.length; index += 2) {
                check();
                if (getAuth().currentUser?.uid !== actor) { result.code = 'notification_actor_changed'; break; }
                const page = selected.slice(index, index + 2);
                inFlight = page.length;
                homeworkNoticeStarts.push(...page.map(() => Date.now()));
                const outcomes = await Promise.all(page.map(uid => notifyHomeworkCommitted('thcs-homework-assigned', sourceId, uid)));
                for (const outcome of outcomes) {
                    result.delivered += outcome.delivered;
                    result.failed += outcome.failed;
                    result.unknown += outcome.unknown;
                    result.unattempted -= outcome.delivered + outcome.failed + outcome.unknown;
                }
                delivered = result.delivered; failed = result.failed; unknown = result.unknown; inFlight = 0;
                const stopped = outcomes.find(outcome => outcome.status !== 'written');
                if (stopped) { result.code = stopped.code; break; }
            }
            if (result.unknown) result.status = 'unknown';
            else if (result.failed || result.unattempted) result.status = 'failed';
            if (result.unattempted && !result.code) result.code = 'notification_rate_limited';
            return result;
        } finally { homeworkNoticeBusy = false; }
    };
    const promise = Promise.race([
        operation().catch(() => ({ status: (unknown || inFlight ? 'unknown' : 'failed') as NotificationDeliveryResult['status'],
            delivered, failed, unknown: unknown + inFlight, unattempted: Math.max(0, intended - delivered - failed - unknown - inFlight), code: 'homework_source_unknown' })),
        new Promise<NotificationDeliveryResult>(resolve => { timer = setTimeout(() => {
            stopped = true;
            resolve({ status: unknown || inFlight ? 'unknown' : 'failed', delivered, failed, unknown: unknown + inFlight,
                unattempted: Math.max(0, intended - delivered - failed - unknown - inFlight), code: 'homework_notification_timeout' });
        }, 15000); }),
    ]).then(result => {
        if (result.status === 'failed' || result.status === 'unknown') {
            try { telemetryAdapter.recordNotificationFailure({ eventId: id, feature: FEATURE_IDS.homework,
                action: 'notification_delivery_failed', route: 'firestore-do', ...result,
                status: result.status as 'failed' | 'unknown',
                code: result.code || result.status,
                recipientCount: result.delivered + result.failed + result.unknown + result.unattempted,
                occurredAt: 0, attemptedAt: Date.now() }); } catch { /* Reporting never changes product success. */ }
        }
        return result;
    }).finally(() => { clearTimeout(timer); activeDeliveries.delete(id); });
    activeDeliveries.set(id, { actor, promise });
    return promise;
}

/** Sole ordinary committed-event port; existing Book/trusted exports remain intact. */
export function notifyCommittedEvent(event: CommittedDomainEvent): Promise<NotificationDeliveryResult> {
    if (event.eventKind === 'writing-submitted') {
        return import('./writingNotificationClient').then(({ notifyWritingCommitted }) => notifyWritingCommitted(event));
    }
    if (event.eventKind === 'homework-submitted' || event.eventKind === 'homework-reset'
        || event.eventKind === 'homework-reminder' || event.eventKind === 'thcs-homework-assigned') return notifyHomeworkEvent(event);
    if (event.eventKind === 'feedback-saved' || event.eventKind === 'result-reviewed' || event.eventKind === 'result-completed'
        || event.eventKind === 'assignment-approved' || event.eventKind === 'course-type-decided') return notifyBoundedEvent(event);
    return notifyOtherEvent(event);
}

async function notifyOtherEvent(event: Exclude<CommittedDomainEvent, BoundedEvent | HomeworkEvent | WritingEvent>): Promise<NotificationDeliveryResult> {
    let result: NotificationDeliveryResult;
    try {
        if (event.eventKind === 'class-membership') result = await notifyClassMembership(event);
        else if (event.eventKind === 'course-request-decided') result = await notifyCourseRequestDecision(event);
        else if (await isRestoreInProgress()) {
            result = { status: 'skipped', delivered: 0, failed: 0, unknown: 0, unattempted: 0, code: 'restore_in_progress' };
        } else {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 30_000);
            try {
                result = await notifyCourseAnnouncementCommitted(event.announcementId, controller.signal);
            } finally {
                clearTimeout(timer);
            }
        }
    } catch {
        result = { status: 'unknown', delivered: 0, failed: 0, unknown: 1, unattempted: 0, code: 'notification_source_unknown' };
    }
    if (result.status === 'failed' || result.status === 'unknown') {
        const classEvent = event.eventKind === 'class-membership';
        const announcement = event.eventKind === 'course-announcement-posted';
        try { telemetryAdapter.recordNotificationFailure({
            eventId: classEvent ? `ordinary_class_${event.action}_${event.classId}_${event.studentId}_${event.occurredAt}`
                : announcement ? `ordinary_course_announcement_${event.announcementId}`
                    : `ordinary_course_request_${event.decision}_${event.requestId}_${event.occurredAt}`,
            feature: classEvent ? FEATURE_IDS.classes : FEATURE_IDS.courses,
            action: classEvent ? 'notification_delivery_failed' : announcement ? 'addAnnouncement'
                : event.decision === 'approved' ? 'approveCourseRequest' : 'denyCourseRequest',
            route: 'firestore-do', status: result.status, code: result.code || result.status,
            occurredAt: announcement ? 0 : event.occurredAt, attemptedAt: Date.now(),
            recipientCount: result.delivered + result.failed + result.unknown + result.unattempted,
            delivered: result.delivered, failed: result.failed, unknown: result.unknown, unattempted: result.unattempted,
        }); } catch { /* Reporting cannot reverse product success. */ }
    }
    return result;
}

const hash32 = (value: string, seed: number): number => {
    let hash = (2166136261 ^ seed) >>> 0;
    for (let index = 0; index < value.length; index += 1) {
        hash = Math.imul(hash ^ value.charCodeAt(index), 16777619) >>> 0;
    }
    return hash;
};

export const notificationOperationId = (operationKey: string): string => {
    const normalized = operationKey.trim();
    if (!normalized) throw new Error('notification_operation_key_required');
    const hex = [0, 1, 2, 3]
        .map((seed) => hash32(`${normalized}:${seed}`, seed).toString(16).padStart(8, '0'))
        .join('');
    const versioned = `${hex.slice(0, 12)}5${hex.slice(13, 16)}8${hex.slice(17)}`;
    return `${versioned.slice(0, 8)}-${versioned.slice(8, 12)}-${versioned.slice(12, 16)}-${versioned.slice(16, 20)}-${versioned.slice(20)}`;
};

const defaultGetIdToken = async (forceRefresh = false): Promise<string> => {
    const user = getAuth().currentUser;
    return user ? user.getIdToken(forceRefresh) : '';
};

const createClient = (options: TrustedProducerClientOptions, requestId?: string) => {
    const workerOrigin = options.workerOrigin?.trim()
        || import.meta.env.VITE_NOTIFICATION_COMMAND_WORKER_URL?.trim();
    if (!workerOrigin) return null;
    const baseFetch = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
    const correlatedFetch: typeof fetch = (input, init) => {
        const targetUrl = typeof input === 'string'
            ? input
            : input instanceof URL
                ? input.toString()
                : input.url;
        const headers = withCorrelatedRequestHeaders(
            targetUrl,
            init?.headers,
            requestId ?? createTelemetryRequestId('notif'),
        );
        return baseFetch(input, { ...init, headers });
    };
    return createNotificationCommandClient({
        workerOrigin,
        getIdToken: options.getIdToken ?? defaultGetIdToken,
        fetchImpl: correlatedFetch,
    });
};

export async function createTrustedNotification(
    input: TrustedProducerNotificationInput,
    options: TrustedProducerClientOptions = {},
): Promise<TrustedProducerNotificationResult> {
    try {
        const requestId = createTelemetryRequestId('notif');
        const client = createClient(options, requestId);
        if (!client) return { success: false, error: 'notification_command_unavailable' };
        const operationId = notificationOperationId(`${input.operationKey}:${input.recipientId}`);
        const result = await client.create({
            schemaVersion: 1,
            commandType: 'create-notification',
            operationId,
            producerFamily: input.producerFamily,
            recipientId: input.recipientId,
            authority: {
                kind: input.producerFamily,
                recordId: input.authorityRecordId,
            },
            notification: {
                type: input.type,
                title: input.title,
                message: input.message,
                ...(input.link === undefined ? {} : { link: input.link }),
            },
        });
        return { success: true, notificationId: result.notificationId };
    } catch (error) {
        return {
            success: false,
            error: error instanceof NotificationCommandClientError
                ? error.code
                : error instanceof Error ? error.message : 'notification_command_failed',
        };
    }
}

export async function createTrustedBulkNotifications(
    recipientIds: readonly string[],
    input: Omit<TrustedProducerNotificationInput, 'recipientId'>,
    options: TrustedProducerClientOptions = {},
): Promise<{ success: boolean; notificationIds?: string[]; error?: string }> {
    const uniqueRecipientIds = [...new Set(recipientIds.filter(Boolean))];
    if (uniqueRecipientIds.length === 0) {
        return { success: false, error: 'notification_recipients_required' };
    }
    const results = await Promise.all(uniqueRecipientIds.map((recipientId) => createTrustedNotification({
        ...input,
        recipientId,
    }, options)));
    const notificationIds = results.flatMap((result) => result.notificationId ? [result.notificationId] : []);
    const failed = results.find((result) => !result.success);
    return failed
        ? { success: false, notificationIds, error: failed.error }
        : { success: true, notificationIds };
}

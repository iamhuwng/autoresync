import {
    ExternalNotificationPolicyError, resolveNotificationPlan,
} from '../../src/services/externalNotifications/policy';
import type { NotificationAudience, NotificationAudienceInput } from '../../src/services/externalNotifications/types';
import { assertEntityAccess } from './connectionService';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import {
    getAudienceEntityRef,
    isSavedGroupMembershipStale,
    isSuperAdmin,
    isTeacherOrAdmin,
    validateStudentIds,
} from './serviceHelpers';
import type { CheckReadinessServiceInput, CreateExternalNotificationServiceOptions } from './serviceTypes';
import type {
    AuthenticatedCaller,
    ExternalNotificationStore,
    HomeworkAuthorityRecord,
    StoredGroupConnection,
} from './storeTypes';
import type { TeacherBotService } from './teacherBotService';
import type { ZaloSendKind } from './zaloAdapter';

function finiteTimestamp(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function resolveAuthoritativeScheduledAvailableFrom(
    homework: HomeworkAuthorityRecord | null | undefined,
    clientScheduledAvailableFrom?: number,
): number | undefined {
    const hwAvail = finiteTimestamp(homework?.scheduledAvailableFrom);
    const clientAvail = finiteTimestamp(clientScheduledAvailableFrom);
    if (hwAvail !== undefined && clientAvail !== undefined) return Math.max(hwAvail, clientAvail);
    return hwAvail ?? clientAvail;
}

export function assertCommittedTimingReady(
    homework: HomeworkAuthorityRecord | null | undefined,
    eventKind: string,
    now: number,
    clientScheduledAvailableFrom?: number,
): void {
    const availableFrom = resolveAuthoritativeScheduledAvailableFrom(homework, clientScheduledAvailableFrom);
    if (availableFrom !== undefined && now < availableFrom) {
        throw new ServiceHttpError(
            409,
            'NOT_YET_AVAILABLE',
            'Homework is not yet available; scheduled notification cannot be dispatched early.',
        );
    }
    if (eventKind === 'homework_deadline_reminder') {
        const committedDeadline = finiteTimestamp(homework?.dueAt);
        if (committedDeadline === undefined) {
            throw new ServiceHttpError(
                409,
                'HOMEWORK_DEADLINE_UNKNOWN',
                'The committed homework deadline is unavailable.',
            );
        }
        if (now >= committedDeadline || now < committedDeadline - 24 * 60 * 60 * 1000) {
            throw new ServiceHttpError(
                409,
                'REMINDER_NOT_DUE',
                'Homework deadline reminder is outside the 24-hour reminder window.',
            );
        }
    }
}

export async function assertTeacherAuthorityOverStudents(
    store: ExternalNotificationStore,
    caller: AuthenticatedCaller,
    ownerTeacherId: string | undefined,
    studentIds: readonly string[],
): Promise<void> {
    if (isSuperAdmin(caller) || studentIds.length === 0 || !store.readTeacherStudentIds) return;
    const teacherId = ownerTeacherId ?? caller.uid;
    const teacherStudents = await store.readTeacherStudentIds(teacherId);
    if (teacherStudents === null) return;
    const allowed = new Set<string>(teacherStudents);
    if (studentIds.some(studentId => !allowed.has(studentId))) {
        throw new ServiceHttpError(
            403,
            'UNAUTHORIZED_RECIPIENTS',
            'One or more selected students do not belong to your active classes.',
        );
    }
}

export async function assertHomeworkAudienceAuthorized(
    store: ExternalNotificationStore,
    caller: AuthenticatedCaller,
    homework: HomeworkAuthorityRecord | null | undefined,
    audience: NotificationAudience,
    explicitStudentIds?: readonly string[],
    options?: {
        readonly requireGroupSendAuthority?: boolean;
        readonly teacherBotConnectionId?: string | null;
    },
): Promise<{ readonly authorizedGroupConnection?: StoredGroupConnection | null }> {
    const target = homework?.target;
    if (!target) {
        throw new ServiceHttpError(403, 'HOMEWORK_AUDIENCE_UNKNOWN', 'Homework recipients could not be verified.');
    }

    let authorizedStudentIds: ReadonlySet<string>;
    let authorizedGroupConnection: StoredGroupConnection | null | undefined;
    if (target.type === 'class') {
        const classOwner = await assertEntityAccess(store, caller, 'class', target.classId);
        if (homework.ownerTeacherId && classOwner !== homework.ownerTeacherId && !isSuperAdmin(caller)) {
            throw new ServiceHttpError(403, 'HOMEWORK_AUDIENCE_MISMATCH', 'Homework class ownership could not be verified.');
        }
        const liveClassStudents = await store.readClassStudentIds(target.classId);
        if (audience.kind === 'class') {
            if (target.classId !== audience.classId) {
                throw new ServiceHttpError(403, 'HOMEWORK_AUDIENCE_MISMATCH', 'Notification audience does not match the assigned class.');
            }
            authorizedStudentIds = new Set(liveClassStudents ?? audience.studentIds);
        } else if (audience.kind === 'students') {
            if (!liveClassStudents) {
                throw new ServiceHttpError(403, 'HOMEWORK_AUDIENCE_UNKNOWN', 'Homework class roster could not be verified.');
            }
            authorizedStudentIds = new Set(liveClassStudents);
            if (audience.studentIds.some(studentId => !authorizedStudentIds.has(studentId))) {
                throw new ServiceHttpError(403, 'UNAUTHORIZED_RECIPIENTS', 'One or more selected students are not assigned to this homework.');
            }
        } else {
            throw new ServiceHttpError(403, 'HOMEWORK_AUDIENCE_MISMATCH', 'Notification audience does not match the assigned class.');
        }
    } else if (audience.kind === 'class') {
        if (homework.isBookHomework !== true || target.type !== 'students') {
            throw new ServiceHttpError(403, 'HOMEWORK_AUDIENCE_MISMATCH', 'Notification audience does not match the assigned homework recipients.');
        }
        const classOwner = await assertEntityAccess(store, caller, 'class', audience.classId);
        if (homework.ownerTeacherId && classOwner !== homework.ownerTeacherId && !isSuperAdmin(caller)) {
            throw new ServiceHttpError(403, 'HOMEWORK_AUDIENCE_MISMATCH', 'Homework class ownership could not be verified.');
        }
        const liveClassStudents = await store.readClassStudentIds(audience.classId) ?? [];
        const assignedSet = new Set(target.studentIds);
        if (
            liveClassStudents.length === 0 ||
            liveClassStudents.some(studentId => !assignedSet.has(studentId))
        ) {
            throw new ServiceHttpError(403, 'UNAUTHORIZED_RECIPIENTS', 'One or more students in this class are not assigned to this Book homework.');
        }
        authorizedStudentIds = new Set(liveClassStudents);
    } else if (audience.kind === 'saved_group') {
        const livePersisted = await store.readSavedGroupStudentIds(audience.groupId);
        if (livePersisted === null) {
            throw new ServiceHttpError(403, 'SAVED_GROUP_UNAVAILABLE', 'This saved group no longer exists.');
        }
        const groupOwner = await assertEntityAccess(store, caller, 'saved_group', audience.groupId);
        if (homework.ownerTeacherId && groupOwner !== homework.ownerTeacherId && !isSuperAdmin(caller)) {
            throw new ServiceHttpError(403, 'HOMEWORK_AUDIENCE_MISMATCH', 'Saved group ownership could not be verified.');
        }
        if (target.type === 'group' && target.groupId && target.groupId !== audience.groupId) {
            throw new ServiceHttpError(403, 'HOMEWORK_AUDIENCE_MISMATCH', 'Notification saved group does not match the assigned homework group.');
        }
        authorizedStudentIds = new Set(target.studentIds);
        if (audience.selectedStudentIds.some(studentId => !authorizedStudentIds.has(studentId))) {
            throw new ServiceHttpError(403, 'UNAUTHORIZED_RECIPIENTS', 'One or more selected students are not assigned to this homework.');
        }
        await assertTeacherAuthorityOverStudents(store, caller, homework.ownerTeacherId, audience.selectedStudentIds);
        if (!audience.detachedFromZaloGroup || options?.requireGroupSendAuthority) {
            if (livePersisted.some(studentId => !authorizedStudentIds.has(studentId))) {
                throw new ServiceHttpError(403, 'UNAUTHORIZED_RECIPIENTS', 'The saved Zalo group includes students not assigned to this homework.');
            }
            await assertTeacherAuthorityOverStudents(store, caller, homework.ownerTeacherId, livePersisted);
            if (options?.requireGroupSendAuthority) {
                const groupConn = options.teacherBotConnectionId
                    ? await store.getGroupConnection(
                          options.teacherBotConnectionId,
                          'saved_group',
                          audience.groupId,
                      )
                    : null;
                authorizedGroupConnection = isSavedGroupMembershipStale(groupConn, livePersisted) ? null : groupConn;
            }
        }
    } else {
        authorizedStudentIds = new Set(target.studentIds);
        if (audience.studentIds.some(studentId => !authorizedStudentIds.has(studentId))) {
            throw new ServiceHttpError(403, 'UNAUTHORIZED_RECIPIENTS', 'One or more selected students are not assigned to this homework.');
        }
        await assertTeacherAuthorityOverStudents(store, caller, homework.ownerTeacherId, audience.studentIds);
    }

    if (explicitStudentIds && explicitStudentIds.some(studentId => !authorizedStudentIds.has(studentId))) {
        throw new ServiceHttpError(403, 'UNAUTHORIZED_RECIPIENTS', 'One or more students are not assigned to this homework.');
    }
    if (explicitStudentIds && target.type !== 'class') {
        await assertTeacherAuthorityOverStudents(store, caller, homework.ownerTeacherId, explicitStudentIds);
    }
    return { authorizedGroupConnection };
}

export function assertHomeworkOwner(caller: AuthenticatedCaller, owner?: string | null): string {
    if (!isTeacherOrAdmin(caller)) {
        throw new ServiceHttpError(403, 'FORBIDDEN', 'Only teachers or super admins may access homework deliveries.');
    }
    if (!owner) {
        throw new ServiceHttpError(403, 'HOMEWORK_OWNERSHIP_UNKNOWN', 'Homework ownership could not be verified.');
    }
    if (owner !== caller.uid && !isSuperAdmin(caller)) {
        throw new ServiceHttpError(403, 'FORBIDDEN', 'You do not own this homework assignment.');
    }
    return owner;
}

export async function assertHomeworkAccess(store: ExternalNotificationStore, caller: AuthenticatedCaller, homeworkId: string) {
    if (!isTeacherOrAdmin(caller)) return assertHomeworkOwner(caller);
    return assertHomeworkOwner(caller, await store.readHomeworkOwner(homeworkId));
}

function validateAudience(audience: NotificationAudienceInput): NotificationAudience {
    switch (audience?.kind) {
        case 'class':
            return {
                kind: 'class',
                classId: assertSafeId(audience.classId, 'classId'),
                className: audience.className,
                studentIds: validateStudentIds(audience.studentIds),
            };
        case 'saved_group':
            return {
                kind: 'saved_group',
                groupId: assertSafeId(audience.groupId, 'groupId'),
                groupName: audience.groupName,
                selectedStudentIds: validateStudentIds(audience.selectedStudentIds),
                persistedStudentIds: [],
                detachedFromZaloGroup: audience.detachedFromZaloGroup === true,
            };
        case 'students':
            return { kind: 'students', studentIds: validateStudentIds(audience.studentIds) };
        case 'course':
            throw new ServiceHttpError(400, 'COURSE_TARGET_UNSUPPORTED', 'Course-level homework notification targets are not supported.');
        default:
            throw new ServiceHttpError(400, 'INVALID_AUDIENCE', 'Select a class, a saved group, or individual students.');
    }
}

export async function resolvePlanServerSide(
    store: ExternalNotificationStore,
    caller: AuthenticatedCaller,
    input: CheckReadinessServiceInput,
    now: number,
    assignedAt?: number,
    teacherBotConnectionId?: string | null,
) {
    if (!isTeacherOrAdmin(caller)) {
        throw new ServiceHttpError(403, 'FORBIDDEN', 'Only teachers or super admins may plan homework notifications.');
    }
    let audience = validateAudience(input.audience);
    const ref = getAudienceEntityRef(audience);
    const owner = ref ? await assertEntityAccess(store, caller, ref.entityKind, ref.entityId) : null;
    const teacherDefaults = ref && owner ? await store.getTeacherPreference(owner, ref.entityKind, ref.entityId) : null;
    if (audience.kind === 'class') {
        const studentIds = await store.readClassStudentIds(audience.classId);
        audience = { ...audience, studentIds: studentIds ?? audience.studentIds };
    } else if (audience.kind === 'saved_group') {
        const [persistedStudentIds, groupConnection] = await Promise.all([
            store.readSavedGroupStudentIds(audience.groupId),
            teacherBotConnectionId
                ? store.getGroupConnection(teacherBotConnectionId, 'saved_group', audience.groupId)
                : Promise.resolve(null),
        ]);
        const staleConnection = persistedStudentIds !== null && isSavedGroupMembershipStale(groupConnection, persistedStudentIds);
        audience = {
            ...audience,
            persistedStudentIds: persistedStudentIds ?? [],
            detachedFromZaloGroup: audience.detachedFromZaloGroup || persistedStudentIds === null || staleConnection,
        };
    }
    try {
        return resolveNotificationPlan({ ...input, audience, now, assignedAt, teacherDefaults: teacherDefaults ?? undefined });
    } catch (error) {
        if (error instanceof ExternalNotificationPolicyError) {
            throw new ServiceHttpError(400, error.code, error.message);
        }
        throw error;
    }
}

export type ServiceDependencies = CreateExternalNotificationServiceOptions & {
    readonly nowFn: () => number;
    readonly teacherBotService: TeacherBotService;
    readonly isDestinationAllowed: (kind: ZaloSendKind, chatId: string) => boolean;
};

import {
    ExternalNotificationPolicyError, resolveNotificationPlan,
} from '../../src/services/externalNotifications/policy';
import type { NotificationAudience, NotificationAudienceInput } from '../../src/services/externalNotifications/types';
import { assertEntityAccess } from './connectionService';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import { getAudienceEntityRef, isSuperAdmin, isTeacherOrAdmin, validateStudentIds } from './serviceHelpers';
import type { CheckReadinessServiceInput, CreateExternalNotificationServiceOptions } from './serviceTypes';
import type { AuthenticatedCaller, ExternalNotificationStore } from './storeTypes';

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
        const persistedStudentIds = await store.readSavedGroupStudentIds(audience.groupId);
        audience = {
            ...audience,
            persistedStudentIds: persistedStudentIds ?? [],
            detachedFromZaloGroup: audience.detachedFromZaloGroup || persistedStudentIds === null,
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

export type ServiceDependencies = CreateExternalNotificationServiceOptions & { readonly nowFn: () => number };

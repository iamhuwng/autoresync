import type {
    DeliveryOutcomeRecord,
    NotificationAudience,
    StudentRecipientProfile,
} from '../../src/services/externalNotifications/types';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import type {
    AuthenticatedCaller,
    ExternalNotificationStore,
    GroupEntityKind,
    StoredDeliveryRun,
    StoredGroupConnection,
} from './storeTypes';

export function isSuperAdmin(caller: AuthenticatedCaller): boolean {
    return caller.role === 'super_admin';
}

export function isTeacherOrAdmin(caller: AuthenticatedCaller): boolean {
    return caller.role === 'teacher' || caller.role === 'super_admin';
}

export function getPlannedStudentIds(audience: NotificationAudience): string[] {
    const raw =
        audience.kind === 'saved_group' ? audience.selectedStudentIds : audience.studentIds;
    return validateStudentIds(raw ?? []);
}

export function defaultGenerateId(prefix: string): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function sanitizeDeliveryOutcome(outcome: DeliveryOutcomeRecord): DeliveryOutcomeRecord {
    if (outcome.destinationKind === 'zalo_group' || outcome.destinationKind === 'zalo_private') {
        const { destinationId: _stripped, ...rest } = outcome;
        return rest;
    }
    return outcome;
}

export function sanitizeDeliveryRun(run: StoredDeliveryRun): StoredDeliveryRun {
    return {
        ...run,
        outcomes: run.outcomes.map(sanitizeDeliveryOutcome),
    };
}

export async function loadAuthoritativeStudentProfiles(
    store: ExternalNotificationStore,
    teacherBotConnectionId: string | null | undefined,
    studentIds: readonly string[],
    options?: { readonly includeUserInfo?: boolean },
): Promise<StudentRecipientProfile[]> {
    const uniqueIds = validateStudentIds(studentIds);
    const includeUserInfo = options?.includeUserInfo !== false;
    return Promise.all(
        uniqueIds.map(async (studentId): Promise<StudentRecipientProfile> => {
            const [conn, prefs, userInfo] = await Promise.all([
                teacherBotConnectionId
                    ? store.getStudentConnection(teacherBotConnectionId, studentId)
                    : Promise.resolve(null),
                store.getStudentPreference(studentId),
                includeUserInfo ? store.readStudentUserInfo(studentId) : Promise.resolve(null),
            ]);
            return {
                studentId,
                displayName: userInfo?.displayName,
                privateConnection: conn ?? undefined,
                verifiedEmail: userInfo?.verifiedEmail,
                preferences: prefs ?? undefined,
            };
        }),
    );
}

export function normalizeSortedMemberIds(studentIds: readonly string[]): string[] {
    return Array.from(new Set(studentIds)).sort();
}

export function isSavedGroupMembershipStale(
    connection: StoredGroupConnection | null | undefined,
    persistedStudentIds: readonly string[],
): boolean {
    if (!connection || connection.entityKind !== 'saved_group' || connection.status !== 'verified') {
        return false;
    }
    if (!Array.isArray(connection.verifiedMemberIds)) {
        return true;
    }
    const current = normalizeSortedMemberIds(persistedStudentIds);
    const verified = normalizeSortedMemberIds(connection.verifiedMemberIds);
    if (current.length !== verified.length) return true;
    return current.some((id, index) => id !== verified[index]);
}

export async function loadAuthoritativeGroupConnection(
    store: ExternalNotificationStore,
    teacherBotConnectionId: string | null | undefined,
    audience: NotificationAudience,
): Promise<StoredGroupConnection | null> {
    if (!teacherBotConnectionId) return null;
    if (audience.kind === 'class') {
        return store.getGroupConnection(teacherBotConnectionId, 'class', audience.classId);
    }
    if (audience.kind === 'saved_group') {
        return store.getGroupConnection(teacherBotConnectionId, 'saved_group', audience.groupId);
    }
    return null;
}

export function getAudienceEntityRef(
    audience: NotificationAudience,
): { entityKind: GroupEntityKind; entityId: string } | null {
    if (audience.kind === 'class') {
        return { entityKind: 'class', entityId: audience.classId };
    }
    if (audience.kind === 'saved_group') {
        return { entityKind: 'saved_group', entityId: audience.groupId };
    }
    return null;
}

export function validateStudentIds(ids: readonly string[]): string[] {
    if (!Array.isArray(ids)) {
        throw new ServiceHttpError(400, 'INVALID_AUDIENCE', 'Student IDs must be an array.');
    }
    return Array.from(new Set(ids.map(id => assertSafeId(id, 'studentId'))));
}

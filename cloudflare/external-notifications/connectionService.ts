/**
 * Server-Authoritative Connection & Preference Operations
 *
 * Enforces:
 * - Entity ownership (`teacherId` or `super_admin`) for class/saved-group connections.
 * - Student self-service for private Zalo consent (`confirmedByStudentAt`).
 * - `super_admin` may audit/revoke connections, may NEVER force-confirm student consent.
 * - Any `super_admin` edit to a teacher's class/saved-group connection writes an
 *   audit record AND records an owning-teacher notification trigger.
 */

import type {
    ConnectionStatus,
    ContactDetail,
    NotificationPreference,
    StudentNotificationPreferences,
} from '../../src/services/externalNotifications/types';
import { ROUTES } from '../../src/constants/routes';
import { getCustomTemplateSaveError } from '../../src/services/externalNotifications/templates';
import {
    isSuperAdmin,
    isTeacherOrAdmin,
    normalizeSortedMemberIds,
} from './serviceHelpers';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import type {
    AuthenticatedCaller,
    ExternalNotificationStore,
    GroupEntityKind,
    StoredAlertDedupeRecord,
    StoredGroupConnection,
    StoredStudentConnection,
} from './storeTypes';

export interface UpsertGroupConnectionInput {
    readonly targetKind: GroupEntityKind;
    readonly entityId: string;
    readonly destinationId: string;
    readonly status: ConnectionStatus;
    readonly displayName?: string;
    readonly expiresAt?: number;
}

export interface UpsertStudentConnectionInput {
    readonly targetKind: 'student';
    readonly studentId: string;
    readonly destinationId?: string;
    readonly status: ConnectionStatus;
    readonly contactDetail?: ContactDetail;
    readonly confirmedByStudentAt?: number;
    readonly expiresAt?: number;
}

export type UpsertConnectionInput = UpsertGroupConnectionInput | UpsertStudentConnectionInput;

export interface ConnectionServiceDeps {
    readonly store: ExternalNotificationStore;
    readonly nowFn: () => number;
    readonly genId: (prefix: string) => string;
    readonly isStudentDestinationAllowed: (destinationId: string) => boolean;
    readonly isGroupDestinationAllowed: (destinationId: string) => boolean;
}

const VALID_CONNECTION_STATUSES: ReadonlySet<string> = new Set([
    'unlinked',
    'pending_confirmation',
    'verified',
    'expired',
    'revoked',
]);

export async function assertEntityAccess(
    store: ExternalNotificationStore,
    caller: AuthenticatedCaller,
    entityKind: GroupEntityKind,
    entityId: string,
): Promise<string> {
    if (entityKind !== 'class' && entityKind !== 'saved_group') {
        throw new ServiceHttpError(400, 'INVALID_ENTITY_KIND', 'entityKind must be class or saved_group.');
    }
    if (!isTeacherOrAdmin(caller)) {
        throw new ServiceHttpError(
            403,
            'FORBIDDEN',
            'Only teachers or super admins may access group entities.',
        );
    }
    const owner = await store.readEntityOwner(entityKind, entityId);
    if (!owner) {
        if (!isSuperAdmin(caller)) {
            throw new ServiceHttpError(
                403,
                'ENTITY_OWNERSHIP_UNKNOWN',
                'Class or saved group ownership could not be verified.',
            );
        }
        return caller.uid;
    }
    if (owner !== caller.uid && !isSuperAdmin(caller)) {
        throw new ServiceHttpError(403, 'FORBIDDEN', 'You do not own this class or saved group.');
    }
    return owner;
}

async function upsertStudentConnection(
    deps: ConnectionServiceDeps,
    caller: AuthenticatedCaller,
    input: UpsertStudentConnectionInput,
    now: number,
) {
    const { store, genId, isStudentDestinationAllowed } = deps;
    const studentId = assertSafeId(input.studentId, 'studentId');
    const isSelf = caller.uid === studentId;
    if (!isSelf && !isSuperAdmin(caller)) {
        throw new ServiceHttpError(
            403,
            'FORBIDDEN',
            'Only the student or super_admin may update this connection.',
        );
    }
    if (!isSelf && isSuperAdmin(caller)) {
        if (input.status === 'verified' || input.confirmedByStudentAt !== undefined) {
            throw new ServiceHttpError(
                403,
                'FORBIDDEN_STUDENT_CONSENT_BYPASS',
                'super_admin cannot force-confirm a student private Zalo connection.',
            );
        }
        if (input.status !== 'revoked' && input.status !== 'unlinked') {
            throw new ServiceHttpError(
                403,
                'FORBIDDEN_ADMIN_ACTION',
                'super_admin may only revoke or unlink a student private connection.',
            );
        }
    }
    if (input.status === 'verified' && caller.role !== 'student') {
        throw new ServiceHttpError(403, 'FORBIDDEN_STUDENT_CONSENT_BYPASS', 'Only a student can confirm their own private Zalo connection.');
    }
    const destinationId = typeof input.destinationId === 'string' ? input.destinationId.trim() : '';
    if (input.status === 'verified' && (!destinationId || !isStudentDestinationAllowed(destinationId))) {
        throw new ServiceHttpError(400, 'PILOT_DESTINATION_DENIED', 'The student Zalo destination is not on the pilot allowlist.');
    }
    const record: StoredStudentConnection = {
        studentId,
        destinationId:
            input.status === 'revoked' || input.status === 'unlinked'
                ? undefined
                : destinationId || undefined,
        status: input.status,
        contactDetail: input.contactDetail,
        confirmedByStudentAt: isSelf && input.status === 'verified' ? now : undefined,
        expiresAt: input.expiresAt,
        updatedAt: now,
        updatedBy: caller.uid,
    };
    await store.saveStudentConnection(studentId, record);
    const auditId = genId('audit');
    await store.appendAudit(auditId, {
        auditId,
        action: isSelf
            ? `student_connection_${input.status}`
            : `admin_student_connection_${input.status}`,
        actorUid: caller.uid,
        actorRole: caller.role,
        targetType: 'student_connection',
        targetId: studentId,
        details: { status: input.status },
        createdAt: now,
    });
    return { connection: record, auditId };
}

async function recordAdminConnectionNotice(
    store: ExternalNotificationStore,
    record: StoredGroupConnection,
    auditId: string,
): Promise<{ teacherNoticeStatus: 'recorded' | 'failed'; teacherNotice?: StoredAlertDedupeRecord }> {
    const { entityKind, entityId, ownerTeacherId, status, updatedBy, updatedAt } = record;
    const dedupeKey = `admin-conn-notice:${entityKind}:${entityId}:${auditId}`;
    const message = `An administrator updated the Zalo group connection for ${entityKind} ${entityId} (status: ${status}).`;
    const teacherNotice: StoredAlertDedupeRecord = {
        dedupeKey,
        kind: 'admin_connection_change_notice',
        teacherId: ownerTeacherId,
        actorUid: updatedBy,
        entityKind,
        entityId,
        message,
        createdAt: updatedAt,
    };
    try {
        await store.claimAlertDedupe(dedupeKey, teacherNotice);
        if (!store.writeTeacherBellNotification) return { teacherNoticeStatus: 'failed' };
        await store.writeTeacherBellNotification(ownerTeacherId, auditId, {
            id: auditId,
            type: 'warning',
            title: 'Zalo group connection updated',
            message,
            read: false,
            createdAt: updatedAt,
            link: ROUTES.PROFILE,
        });
        return { teacherNoticeStatus: 'recorded', teacherNotice };
    } catch {
        return { teacherNoticeStatus: 'failed' };
    }
}

async function upsertGroupConnection(
    { store, genId, isGroupDestinationAllowed }: ConnectionServiceDeps,
    caller: AuthenticatedCaller,
    input: UpsertGroupConnectionInput,
    now: number,
) {
    const entityId = assertSafeId(input.entityId, 'entityId');
    const ownerTeacherId = await assertEntityAccess(store, caller, input.targetKind, entityId);
    const destinationId = String(input.destinationId ?? '').trim();
    if (input.status === 'verified' && (!destinationId || !isGroupDestinationAllowed(destinationId))) {
        throw new ServiceHttpError(400, 'PILOT_DESTINATION_DENIED', 'The Zalo group destination is not on the pilot allowlist.');
    }
    const adminEditedTeacherEntity = isSuperAdmin(caller) && ownerTeacherId !== caller.uid;
    if (adminEditedTeacherEntity && await store.isRestoreInProgress()) {
        throw new ServiceHttpError(409, 'RESTORE_IN_PROGRESS', 'Connection changes are paused during database restore.');
    }
    const verifiedMemberIds =
        input.targetKind === 'saved_group' && input.status === 'verified'
            ? await store.readSavedGroupStudentIds(entityId)
            : null;
    if (input.targetKind === 'saved_group' && input.status === 'verified' && verifiedMemberIds === null) {
        throw new ServiceHttpError(
            409,
            'SAVED_GROUP_ROSTER_UNAVAILABLE',
            'Saved group membership must be readable before verifying its Zalo group connection.',
        );
    }
    const record: StoredGroupConnection = {
        entityKind: input.targetKind,
        entityId,
        ownerTeacherId,
        destinationId,
        status: input.status,
        displayName: input.displayName?.trim() || undefined,
        ...(verifiedMemberIds ? { verifiedMemberIds: normalizeSortedMemberIds(verifiedMemberIds) } : {}),
        linkedByTeacherId: ownerTeacherId,
        verifiedAt: input.status === 'verified' ? now : undefined,
        expiresAt: input.expiresAt,
        updatedAt: now,
        updatedBy: caller.uid,
    };
    await store.saveGroupConnection(input.targetKind, entityId, record);

    const auditId = genId('audit');
    await store.appendAudit(auditId, {
        auditId,
        action: adminEditedTeacherEntity
            ? `admin_group_connection_${input.status}`
            : `teacher_group_connection_${input.status}`,
        actorUid: caller.uid,
        actorRole: caller.role,
        targetType: 'group_connection',
        targetId: `${input.targetKind}_${entityId}`,
        ownerTeacherId,
        details: { status: input.status, destinationId: record.destinationId },
        createdAt: now,
    });

    const noticeOutcome = adminEditedTeacherEntity ? await recordAdminConnectionNotice(store, record, auditId) : {};
    return { connection: record, auditId, ...noticeOutcome };
}

function createPreferenceOperations(store: ExternalNotificationStore) {
    return {
        async getTeacherPreference(
            caller: AuthenticatedCaller,
            query: { teacherId: string; entityKind: GroupEntityKind; entityId: string },
        ): Promise<NotificationPreference | null> {
            const teacherId = assertSafeId(query.teacherId, 'teacherId');
            const entityId = assertSafeId(query.entityId, 'entityId');
            if (caller.uid !== teacherId && !isSuperAdmin(caller)) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Cannot read another teacher preferences.');
            }
            if (await assertEntityAccess(store, caller, query.entityKind, entityId) !== teacherId) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Preferences must belong to the entity owner.');
            }
            return store.getTeacherPreference(teacherId, query.entityKind, entityId);
        },

        async saveTeacherPreference(
            caller: AuthenticatedCaller,
            input: {
                teacherId: string;
                entityKind: GroupEntityKind;
                entityId: string;
                preference: NotificationPreference;
            },
        ): Promise<NotificationPreference> {
            const teacherId = assertSafeId(input.teacherId, 'teacherId');
            const entityId = assertSafeId(input.entityId, 'entityId');
            if (caller.uid !== teacherId && !isSuperAdmin(caller)) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Cannot modify another teacher preferences.');
            }
            if (await assertEntityAccess(store, caller, input.entityKind, entityId) !== teacherId) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Preferences must belong to the entity owner.');
            }
            const templateError = getCustomTemplateSaveError(input.preference.customTemplate);
            if (templateError) throw new ServiceHttpError(400, 'INVALID_TEMPLATE', templateError);
            await store.saveTeacherPreference(teacherId, input.entityKind, entityId, input.preference);
            return input.preference;
        },

        async getStudentPreference(
            caller: AuthenticatedCaller,
            studentIdRaw: string,
        ): Promise<StudentNotificationPreferences | null> {
            const studentId = assertSafeId(studentIdRaw, 'studentId');
            if (caller.uid !== studentId && !isSuperAdmin(caller)) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Cannot read another student preferences.');
            }
            return store.getStudentPreference(studentId);
        },

        async saveStudentPreference(
            caller: AuthenticatedCaller,
            studentIdRaw: string,
            preference: StudentNotificationPreferences,
        ): Promise<StudentNotificationPreferences> {
            const studentId = assertSafeId(studentIdRaw, 'studentId');
            if (caller.uid !== studentId) {
                throw new ServiceHttpError(
                    403,
                    'FORBIDDEN_STUDENT_PREFERENCE_OVERRIDE',
                    'Only the student may modify their own notification opt-out or mute preferences.',
                );
            }
            await store.saveStudentPreference(studentId, preference);
            return preference;
        },
    };
}

export function createConnectionAndPreferenceOperations(deps: ConnectionServiceDeps) {
    const { store, nowFn } = deps;
    return {
        ...createPreferenceOperations(store),
        async getConnection(
            caller: AuthenticatedCaller,
            query: { entityKind: 'class' | 'saved_group' | 'student'; entityId: string },
        ): Promise<StoredGroupConnection | StoredStudentConnection | null> {
            const entityId = assertSafeId(query.entityId, 'entityId');
            if (query.entityKind === 'student') {
                if (caller.uid !== entityId && !isSuperAdmin(caller)) {
                    throw new ServiceHttpError(403, 'FORBIDDEN', 'Cannot read another student connection.');
                }
                return store.getStudentConnection(entityId);
            }
            await assertEntityAccess(store, caller, query.entityKind, entityId);
            return store.getGroupConnection(query.entityKind, entityId);
        },

        async upsertConnection(caller: AuthenticatedCaller, input: UpsertConnectionInput): Promise<{
            connection: StoredStudentConnection | StoredGroupConnection;
            auditId: string;
            teacherNotice?: StoredAlertDedupeRecord;
            teacherNoticeStatus?: 'recorded' | 'failed';
        }> {
            if (!VALID_CONNECTION_STATUSES.has(input.status)) {
                throw new ServiceHttpError(400, 'INVALID_STATUS', 'Invalid connection status.');
            }
            const now = nowFn();
            return input.targetKind === 'student'
                ? upsertStudentConnection(deps, caller, input, now)
                : upsertGroupConnection(deps, caller, input, now);
        },
    };
}

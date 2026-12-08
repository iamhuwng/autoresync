/**
 * Server-Authoritative Connection & Preference Operations (BYO Bot-Scoped)
 *
 * Enforces:
 * - Raw Zalo `destinationId` / `chatId` is NEVER returned to the browser and
 *   NEVER accepted from browser clients (linking happens exclusively via the
 *   2-step link code + webhook capture flow in `linkClaimService.ts`).
 * - Entity ownership (`teacherId` or `super_admin`) for class/saved-group connections.
 * - Student self-service for private Zalo disconnect and per-teacher link listing.
 * - `super_admin` may audit/revoke connections, may NEVER force-confirm student consent.
 * - Any `super_admin` disconnect of a teacher's class/saved-group connection writes an
 *   audit record AND records an owning-teacher notification trigger.
 */

import type {
    ConnectionStatus,
    NotificationPreference,
    StudentNotificationPreferences,
} from '../../src/services/externalNotifications/types';
import { ROUTES } from '../../src/constants/routes';
import { getCustomTemplateSaveError } from '../../src/services/externalNotifications/templates';
import { isSuperAdmin, isTeacherOrAdmin } from './serviceHelpers';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import type {
    AuthenticatedCaller,
    ExternalNotificationStore,
    GroupEntityKind,
    StoredAlertDedupeRecord,
    StoredGroupConnection,
    StoredStudentConnection,
} from './storeTypes';
import type { TeacherBotService } from './teacherBotService';

export type SanitizedGroupConnection = Omit<StoredGroupConnection, 'destinationId'>;
export type SanitizedStudentConnection = Omit<StoredStudentConnection, 'destinationId'>;

export interface DisconnectGroupConnectionInput {
    readonly targetKind: GroupEntityKind;
    readonly entityId: string;
    readonly teacherBotConnectionId?: string;
    readonly status?: 'revoked' | 'unlinked';
}

export interface DisconnectStudentConnectionInput {
    readonly targetKind: 'student';
    readonly studentId: string;
    readonly teacherBotConnectionId?: string;
    readonly status?: 'revoked' | 'unlinked';
}

export type DisconnectConnectionInput =
    | DisconnectGroupConnectionInput
    | DisconnectStudentConnectionInput;

/**
 * Kept for route compatibility on `PUT /external-notifications/connections`:
 * only disconnect (`revoked` / `unlinked`) is permitted; any attempt to supply
 * raw `destinationId` or set `verified` is rejected.
 */
export interface UpsertConnectionInput {
    readonly targetKind: GroupEntityKind | 'student';
    readonly entityId?: string;
    readonly studentId?: string;
    readonly teacherBotConnectionId?: string;
    readonly destinationId?: string;
    readonly status: ConnectionStatus;
    readonly displayName?: string;
    readonly confirmedByStudentAt?: number;
    readonly expiresAt?: number;
}

export interface StudentTeacherLinkRow {
    readonly teacherId: string;
    readonly teacherDisplayName?: string;
    readonly classNames: readonly string[];
    readonly currentlyEnrolled: boolean;
    readonly teacherBotConnectionId?: string;
    readonly botDisplayName?: string;
    readonly botLink?: string;
    readonly botConnected: boolean;
    readonly status: ConnectionStatus;
    readonly destinationRevision?: number;
    readonly confirmedByStudentAt?: number;
    readonly updatedAt?: number;
}

export interface ConnectionServiceDeps {
    readonly store: ExternalNotificationStore;
    readonly teacherBotService: TeacherBotService;
    readonly nowFn: () => number;
    readonly genId: (prefix: string) => string;
}

export function sanitizeGroupConnection(record: StoredGroupConnection): SanitizedGroupConnection {
    const { destinationId: _stripped, ...rest } = record;
    return rest;
}

export function sanitizeStudentConnection(
    record: StoredStudentConnection,
): SanitizedStudentConnection {
    const { destinationId: _stripped, ...rest } = record;
    return rest;
}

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

export async function recordAdminConnectionNotice(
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

async function disconnectStudentConnection(
    { store, genId }: ConnectionServiceDeps,
    caller: AuthenticatedCaller,
    input: DisconnectStudentConnectionInput,
    now: number,
) {
    const studentId = assertSafeId(input.studentId, 'studentId');
    const isSelf = caller.uid === studentId;
    if (!isSelf && !isSuperAdmin(caller)) {
        throw new ServiceHttpError(
            403,
            'FORBIDDEN',
            'Only the student or super_admin may disconnect this connection.',
        );
    }
    const status: 'revoked' | 'unlinked' = input.status === 'unlinked' ? 'unlinked' : 'revoked';

    let targetConn: StoredStudentConnection | null = null;
    if (input.teacherBotConnectionId) {
        const botConnId = assertSafeId(input.teacherBotConnectionId, 'teacherBotConnectionId');
        targetConn = await store.getStudentConnection(botConnId, studentId);
    } else {
        const all = await store.listStudentConnections(studentId);
        targetConn = all.find((c) => c.status === 'verified') ?? all[0] ?? null;
    }

    if (!targetConn) {
        throw new ServiceHttpError(404, 'CONNECTION_NOT_FOUND', 'No student Zalo connection found to disconnect.');
    }

    const updated: StoredStudentConnection = {
        studentId,
        teacherId: targetConn.teacherId,
        teacherBotConnectionId: targetConn.teacherBotConnectionId,
        destinationRevision: (targetConn.destinationRevision ?? 0) + 1,
        status,
        updatedAt: now,
        updatedBy: caller.uid,
    };
    await store.saveStudentConnection(targetConn.teacherBotConnectionId, studentId, updated);

    const auditId = genId('audit');
    await store.appendAudit(auditId, {
        auditId,
        action: isSelf ? `student_connection_${status}` : `admin_student_connection_${status}`,
        actorUid: caller.uid,
        actorRole: caller.role,
        targetType: 'student_connection',
        targetId: `${targetConn.teacherBotConnectionId}:${studentId}`,
        ownerTeacherId: targetConn.teacherId,
        details: { status, teacherBotConnectionId: targetConn.teacherBotConnectionId },
        createdAt: now,
    });
    return { connection: sanitizeStudentConnection(updated), auditId };
}

async function disconnectGroupConnection(
    { store, teacherBotService, genId }: ConnectionServiceDeps,
    caller: AuthenticatedCaller,
    input: DisconnectGroupConnectionInput,
    now: number,
) {
    const entityId = assertSafeId(input.entityId, 'entityId');
    const ownerTeacherId = await assertEntityAccess(store, caller, input.targetKind, entityId);
    const adminEditedTeacherEntity = isSuperAdmin(caller) && ownerTeacherId !== caller.uid;

    const botConnId = input.teacherBotConnectionId
        ? assertSafeId(input.teacherBotConnectionId, 'teacherBotConnectionId')
        : (await teacherBotService.getActiveTeacherBotMetadata(ownerTeacherId))?.connectionId;
    if (!botConnId) {
        throw new ServiceHttpError(404, 'CONNECTION_NOT_FOUND', 'No teacher Zalo Bot connection found.');
    }

    const existing = await store.getGroupConnection(botConnId, input.targetKind, entityId);
    const status: 'revoked' | 'unlinked' = input.status === 'unlinked' ? 'unlinked' : 'revoked';
    const record: StoredGroupConnection = {
        entityKind: input.targetKind,
        entityId,
        ownerTeacherId,
        teacherBotConnectionId: botConnId,
        destinationRevision: (existing?.destinationRevision ?? 0) + 1,
        status,
        ...(existing?.displayName ? { displayName: existing.displayName } : {}),
        linkedByTeacherId: ownerTeacherId,
        updatedAt: now,
        updatedBy: caller.uid,
    };
    await store.saveGroupConnection(botConnId, input.targetKind, entityId, record);

    const auditId = genId('audit');
    await store.appendAudit(auditId, {
        auditId,
        action: adminEditedTeacherEntity
            ? `admin_group_connection_${status}`
            : `teacher_group_connection_${status}`,
        actorUid: caller.uid,
        actorRole: caller.role,
        targetType: 'group_connection',
        targetId: `${botConnId}:${input.targetKind}_${entityId}`,
        ownerTeacherId,
        details: { status, teacherBotConnectionId: botConnId },
        createdAt: now,
    });

    const noticeOutcome = adminEditedTeacherEntity
        ? await recordAdminConnectionNotice(store, record, auditId)
        : {};
    return { connection: sanitizeGroupConnection(record), auditId, ...noticeOutcome };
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
            if ((await assertEntityAccess(store, caller, query.entityKind, entityId)) !== teacherId) {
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
            if ((await assertEntityAccess(store, caller, input.entityKind, entityId)) !== teacherId) {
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
    const { store, teacherBotService, nowFn } = deps;

    async function disconnectConnection(
        caller: AuthenticatedCaller,
        input: DisconnectConnectionInput,
    ) {
        if (await store.isRestoreInProgress()) {
            throw new ServiceHttpError(409, 'RESTORE_IN_PROGRESS', 'Connection changes are paused during database restore.');
        }
        const now = nowFn();
        return input.targetKind === 'student'
            ? disconnectStudentConnection(deps, caller, input, now)
            : disconnectGroupConnection(deps, caller, input, now);
    }

    return {
        ...createPreferenceOperations(store),
        disconnectConnection,

        async getConnection(
            caller: AuthenticatedCaller,
            query: {
                entityKind: 'class' | 'saved_group' | 'student';
                entityId: string;
                teacherBotConnectionId?: string;
            },
        ): Promise<SanitizedGroupConnection | SanitizedStudentConnection | null> {
            const entityId = assertSafeId(query.entityId, 'entityId');
            if (query.entityKind === 'student') {
                if (caller.uid !== entityId && !isSuperAdmin(caller)) {
                    throw new ServiceHttpError(403, 'FORBIDDEN', 'Cannot read another student connection.');
                }
                if (query.teacherBotConnectionId) {
                    const botConnId = assertSafeId(query.teacherBotConnectionId, 'teacherBotConnectionId');
                    const conn = await store.getStudentConnection(botConnId, entityId);
                    return conn ? sanitizeStudentConnection(conn) : null;
                }
                const all = await store.listStudentConnections(entityId);
                const best = all.find((c) => c.status === 'verified') ?? all[0] ?? null;
                return best ? sanitizeStudentConnection(best) : null;
            }
            const ownerTeacherId = await assertEntityAccess(store, caller, query.entityKind, entityId);
            const botConnId = query.teacherBotConnectionId
                ? assertSafeId(query.teacherBotConnectionId, 'teacherBotConnectionId')
                : (await teacherBotService.getActiveTeacherBotMetadata(ownerTeacherId))?.connectionId;
            if (!botConnId) return null;
            const conn = await store.getGroupConnection(botConnId, query.entityKind, entityId);
            return conn ? sanitizeGroupConnection(conn) : null;
        },

        async listStudentTeacherLinks(
            caller: AuthenticatedCaller,
            targetStudentId?: string,
        ): Promise<StudentTeacherLinkRow[]> {
            const studentId = assertSafeId(targetStudentId ?? caller.uid, 'studentId');
            if (caller.uid !== studentId && !isSuperAdmin(caller)) {
                throw new ServiceHttpError(403, 'FORBIDDEN', 'Cannot read another student teacher links.');
            }
            const [enrolledTeachers, existingConns] = await Promise.all([
                store.readStudentTeachers ? store.readStudentTeachers(studentId) : Promise.resolve([]),
                store.listStudentConnections(studentId),
            ]);

            const connByBotId = new Map(existingConns.map((c) => [c.teacherBotConnectionId, c]));
            const seenBotIds = new Set<string>();
            const rows: StudentTeacherLinkRow[] = [];

            for (const teacher of enrolledTeachers) {
                const activeBot = await teacherBotService
                    .getActiveTeacherBotMetadata(teacher.teacherId)
                    .catch(() => null);
                const conn = activeBot ? connByBotId.get(activeBot.connectionId) : undefined;
                if (activeBot && conn) seenBotIds.add(activeBot.connectionId);
                rows.push({
                    teacherId: teacher.teacherId,
                    ...(teacher.teacherDisplayName ? { teacherDisplayName: teacher.teacherDisplayName } : {}),
                    classNames: teacher.classNames,
                    currentlyEnrolled: true,
                    ...(activeBot
                        ? {
                              teacherBotConnectionId: activeBot.connectionId,
                              botDisplayName: activeBot.botDisplayName,
                              ...(activeBot.botLink ? { botLink: activeBot.botLink } : {}),
                              botConnected: true,
                          }
                        : { botConnected: false }),
                    status: conn?.status ?? 'unlinked',
                    ...(conn?.destinationRevision !== undefined
                        ? { destinationRevision: conn.destinationRevision }
                        : {}),
                    ...(conn?.confirmedByStudentAt !== undefined
                        ? { confirmedByStudentAt: conn.confirmedByStudentAt }
                        : {}),
                    ...(conn?.updatedAt !== undefined ? { updatedAt: conn.updatedAt } : {}),
                });
            }

            // Include any existing linked connections even after enrollment ends so students can disconnect.
            const historicalTeacherNames = new Map<string, string | undefined>();
            for (const conn of existingConns) {
                if (seenBotIds.has(conn.teacherBotConnectionId)) continue;
                if (conn.status === 'unlinked' || conn.status === 'revoked') continue;
                const [activeBot, teacherDisplayName] = await Promise.all([
                    teacherBotService.getActiveTeacherBotMetadata(conn.teacherId).catch(() => null),
                    historicalTeacherNames.has(conn.teacherId)
                        ? historicalTeacherNames.get(conn.teacherId)
                        : store.readStudentUserInfo(conn.teacherId)
                              .then((info) => info?.displayName?.trim())
                              .catch(() => undefined),
                ]);
                historicalTeacherNames.set(conn.teacherId, teacherDisplayName);
                rows.push({
                    teacherId: conn.teacherId,
                    ...(teacherDisplayName && teacherDisplayName !== conn.teacherId ? { teacherDisplayName } : {}),
                    classNames: [],
                    currentlyEnrolled: false,
                    teacherBotConnectionId: conn.teacherBotConnectionId,
                    ...(activeBot?.connectionId === conn.teacherBotConnectionId
                        ? {
                              botDisplayName: activeBot.botDisplayName,
                              ...(activeBot.botLink ? { botLink: activeBot.botLink } : {}),
                              botConnected: true,
                          }
                        : { botConnected: false }),
                    status: conn.status,
                    destinationRevision: conn.destinationRevision,
                    ...(conn.confirmedByStudentAt !== undefined
                        ? { confirmedByStudentAt: conn.confirmedByStudentAt }
                        : {}),
                    updatedAt: conn.updatedAt,
                });
            }

            return rows;
        },

        async upsertConnection(caller: AuthenticatedCaller, input: UpsertConnectionInput) {
            if (input.status !== 'revoked' && input.status !== 'unlinked') {
                throw new ServiceHttpError(
                    400,
                    'RAW_DESTINATION_ID_DISALLOWED',
                    'Direct raw Zalo destination linking is disabled. Use the 2-step link code flow instead.',
                );
            }
            if (typeof input.destinationId === 'string' && input.destinationId.trim().length > 0) {
                throw new ServiceHttpError(
                    400,
                    'RAW_DESTINATION_ID_DISALLOWED',
                    'Raw Zalo destination IDs are not accepted by this endpoint.',
                );
            }
            if (input.targetKind === 'student') {
                return disconnectConnection(caller, {
                    targetKind: 'student',
                    studentId: input.studentId ?? '',
                    teacherBotConnectionId: input.teacherBotConnectionId,
                    status: input.status,
                });
            }
            return disconnectConnection(caller, {
                targetKind: input.targetKind,
                entityId: input.entityId ?? '',
                teacherBotConnectionId: input.teacherBotConnectionId,
                status: input.status,
            });
        },
    };
}

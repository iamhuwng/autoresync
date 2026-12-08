import type { NotificationPreference, StudentNotificationPreferences } from '../../src/services/externalNotifications/types';
import { createAuthorityReaders } from './firebaseAuthority';
import { createFirebaseRest, type CreateFirebaseRtdbStoreOptions } from './firebaseRest';
import type { LinkTargetType, RateLimitWindowState } from './linkCodeCrypto';
import { assertSafeId } from './serviceErrors';
import { createDeliveryRunStore } from './runHistory';
import type {
    ExternalNotificationStore,
    GroupEntityKind,
    StoredGroupConnection,
    StoredLinkSession,
    StoredStudentConnection,
    StoredWebhookDedupeRecord,
} from './storeTypes';

export type { CreateFirebaseRtdbStoreOptions } from './firebaseRest';

function groupKey(kind: GroupEntityKind, id: string): string {
    if (kind !== 'class' && kind !== 'saved_group') throw new Error('Invalid group entity kind.');
    return `${kind}_${assertSafeId(id, 'entityId')}`;
}

function linkTargetKey(targetType: LinkTargetType, targetId: string): string {
    if (targetType !== 'class_group' && targetType !== 'saved_group' && targetType !== 'student_dm') {
        throw new Error('Invalid link target type.');
    }
    return `${targetType}_${assertSafeId(targetId, 'targetId')}`;
}

export function createFirebaseRtdbExternalNotificationStore(
    options: CreateFirebaseRtdbStoreOptions,
): ExternalNotificationStore {
    const rest = createFirebaseRest(options);
    const { rtdbGet } = rest;
    const rtdbPut = async (path: string, data: unknown) => { await rest.rtdbPut(path, data); };

    return {
        ...createAuthorityReaders(rest),
        ...createDeliveryRunStore(rest),

        getGroupConnection: (botConnId, kind, id) =>
            rtdbGet<StoredGroupConnection>(
                `external_notifications/connections/groups/${assertSafeId(botConnId, 'teacherBotConnectionId')}/${groupKey(kind, id)}`,
            ),

        saveGroupConnection: (botConnId, entityKind, entityId, record) =>
            rtdbPut(
                `external_notifications/connections/groups/${assertSafeId(botConnId, 'teacherBotConnectionId')}/${groupKey(entityKind, entityId)}`,
                record,
            ),

        getStudentConnection: (botConnId, studentId) =>
            rtdbGet<StoredStudentConnection>(
                `external_notifications/connections/students/${assertSafeId(studentId, 'studentId')}/${assertSafeId(botConnId, 'teacherBotConnectionId')}`,
            ),

        async listStudentConnections(studentId) {
            const raw = await rtdbGet<Record<string, StoredStudentConnection>>(
                `external_notifications/connections/students/${assertSafeId(studentId, 'studentId')}`,
            );
            return raw ? Object.values(raw).filter((item): item is StoredStudentConnection => Boolean(item && typeof item === 'object')) : [];
        },

        saveStudentConnection: (botConnId, studentId, record) =>
            rtdbPut(
                `external_notifications/connections/students/${assertSafeId(studentId, 'studentId')}/${assertSafeId(botConnId, 'teacherBotConnectionId')}`,
                record,
            ),

        getLinkSession: (codeSessionId) =>
            rtdbGet<StoredLinkSession>(
                `external_notifications/link_sessions/by_id/${assertSafeId(codeSessionId, 'codeSessionId')}`,
            ),

        saveLinkSession: (session) =>
            rtdbPut(
                `external_notifications/link_sessions/by_id/${assertSafeId(session.codeSessionId, 'codeSessionId')}`,
                session,
            ),

        async replacePendingLinkCapture(expectedClaimId, session) {
            const path = `external_notifications/link_sessions/by_id/${assertSafeId(session.codeSessionId, 'codeSessionId')}`;
            const { data, etag } = await rest.readWithEtag<StoredLinkSession>(path);
            if (data?.status !== 'pending_message' || data.captureClaimId !== expectedClaimId) {
                return false;
            }
            return rest.rtdbPut(path, session, etag);
        },

        getActiveTargetLinkSessionId: (botConnId, targetType, targetId) =>
            rtdbGet<string>(
                `external_notifications/link_sessions/by_bot_target/${assertSafeId(botConnId, 'teacherBotConnectionId')}/${linkTargetKey(targetType, targetId)}`,
            ),

        setActiveTargetLinkSessionId: (botConnId, targetType, targetId, codeSessionId) =>
            rtdbPut(
                `external_notifications/link_sessions/by_bot_target/${assertSafeId(botConnId, 'teacherBotConnectionId')}/${linkTargetKey(targetType, targetId)}`,
                codeSessionId,
            ),

        getLinkSessionIdByHash: (botConnId, codeHash) =>
            rtdbGet<string>(
                `external_notifications/link_sessions/by_bot_hash/${assertSafeId(botConnId, 'teacherBotConnectionId')}/${assertSafeId(codeHash, 'codeHash')}`,
            ),

        setLinkSessionIdByHash: (botConnId, codeHash, codeSessionId) =>
            rtdbPut(
                `external_notifications/link_sessions/by_bot_hash/${assertSafeId(botConnId, 'teacherBotConnectionId')}/${assertSafeId(codeHash, 'codeHash')}`,
                codeSessionId,
            ),

        claimWebhookMessage: (dedupeKey, payload: StoredWebhookDedupeRecord) =>
            rest.rtdbPut(
                `external_notifications/webhook_dedupe/${assertSafeId(dedupeKey, 'dedupeKey')}`,
                payload,
                'null_etag',
            ),

        getRateLimitState: (bucketKey) =>
            rtdbGet<RateLimitWindowState>(
                `external_notifications/rate_limits/${assertSafeId(bucketKey, 'bucketKey')}`,
            ),

        saveRateLimitState: (bucketKey, state) =>
            rtdbPut(
                `external_notifications/rate_limits/${assertSafeId(bucketKey, 'bucketKey')}`,
                state,
            ),

        getTeacherPreference: (teacherId, entityKind, entityId) =>
            rtdbGet<NotificationPreference>(
                `external_notifications/preferences/teachers/${assertSafeId(teacherId, 'teacherId')}/${groupKey(entityKind, entityId)}`,
            ),

        saveTeacherPreference: (teacherId, entityKind, entityId, preference) =>
            rtdbPut(
                `external_notifications/preferences/teachers/${assertSafeId(teacherId, 'teacherId')}/${groupKey(entityKind, entityId)}`,
                preference,
            ),

        getStudentPreference: (studentId) =>
            rtdbGet<StudentNotificationPreferences>(
                `external_notifications/preferences/students/${assertSafeId(studentId, 'studentId')}`,
            ),

        saveStudentPreference: (studentId, preference) =>
            rtdbPut(
                `external_notifications/preferences/students/${assertSafeId(studentId, 'studentId')}`,
                preference,
            ),

        appendAudit: (auditId, record) =>
            rtdbPut(`external_notifications/audit/${assertSafeId(auditId, 'auditId')}`, record),

        writeTeacherBellNotification: rest.writeTeacherBellNotification,

        writePilotEmailOutbox: (outboxId, record) =>
            rtdbPut(`external_notifications/pilot_email_outbox/${assertSafeId(outboxId, 'outboxId')}`, record),

        async isRestoreInProgress(): Promise<boolean> {
            const flag = await rtdbGet<boolean | { active?: boolean }>('system_flags/restore_in_progress');
            return flag === true || (typeof flag === 'object' && flag?.active === true);
        },
    };
}

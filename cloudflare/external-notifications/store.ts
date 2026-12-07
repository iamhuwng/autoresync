import type { NotificationPreference, StudentNotificationPreferences } from '../../src/services/externalNotifications/types';
import { createAuthorityReaders } from './firebaseAuthority';
import { createFirebaseRest, type CreateFirebaseRtdbStoreOptions } from './firebaseRest';
import { assertSafeId } from './serviceErrors';
import { createDeliveryRunStore } from './runHistory';
import type {
    ExternalNotificationStore, GroupEntityKind, StoredGroupConnection, StoredStudentConnection,
} from './storeTypes';

export type { CreateFirebaseRtdbStoreOptions } from './firebaseRest';

function groupKey(kind: GroupEntityKind, id: string): string {
    if (kind !== 'class' && kind !== 'saved_group') throw new Error('Invalid group entity kind.');
    return `${kind}_${assertSafeId(id, 'entityId')}`;
}

export function createFirebaseRtdbExternalNotificationStore(
    options: CreateFirebaseRtdbStoreOptions,
): ExternalNotificationStore {
    const rest = createFirebaseRest(options);
    const { rtdbGet } = rest;
    const rtdbPut = async (path: string, data: unknown) => { await rest.rtdbPut(path, data); };
    const getGroupConnection = (kind: GroupEntityKind, id: string) =>
        rtdbGet<StoredGroupConnection>(`external_notifications/connections/groups/${groupKey(kind, id)}`);

    return {
        ...createAuthorityReaders(rest, getGroupConnection),
        ...createDeliveryRunStore(rest),
        getGroupConnection,

        saveGroupConnection: (entityKind, entityId, record) =>
            rtdbPut(
                `external_notifications/connections/groups/${groupKey(entityKind, entityId)}`,
                record,
            ),

        getStudentConnection: (studentId) =>
            rtdbGet<StoredStudentConnection>(
                `external_notifications/connections/students/${assertSafeId(studentId, 'studentId')}`,
            ),

        saveStudentConnection: (studentId, record) =>
            rtdbPut(
                `external_notifications/connections/students/${assertSafeId(studentId, 'studentId')}`,
                record,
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

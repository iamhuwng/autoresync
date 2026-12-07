import { mergeRunSnapshots } from '../external-notifications/runHistory';
import {
    ZALO_DISPOSABLE_PROJECT_ID,
    type AuthenticatedCaller,
    type ExternalNotificationStore,
    type GroupEntityKind,
    type HomeworkAuthorityTarget,
    type PersistedStudentUserInfo,
    type PilotDestinationAllowlist,
    type PilotEmailOutboxRecord,
    type StoredAlertDedupeRecord,
    type StoredAuditRecord,
    type StoredClaimRecord,
    type StoredDeliveryRun,
    type StoredGroupConnection,
    type StoredStudentConnection,
    type TeacherBellNotification,
} from '../external-notifications/index';
import type {
    DeliveryOutcomeRecord,
    NotificationPreference,
    StudentNotificationPreferences,
} from '../../src/services/externalNotifications/types';
export const TEST_ALLOWLIST: PilotDestinationAllowlist = {
    schemaVersion: 1,
    environment: 'disposable-spare',
    project: ZALO_DISPOSABLE_PROJECT_ID,
    policy: 'deny-by-default',
    emailAllowlist: ['sky4@hocthem.net', 'sky5@hocthem.net'],
    zaloUserIdAllowlist: ['zalo-stu-1', 'zalo-stu-2'],
    zaloGroupIdAllowlist: ['zgr-class-1'],
    blockedEmailDomains: ['test.com'],
    blockedEmailAddresses: ['student@test.com'],
};
export const TEACHER: AuthenticatedCaller = { uid: 'teacher-1', role: 'teacher' };
export const OTHER_TEACHER: AuthenticatedCaller = { uid: 'teacher-2', role: 'teacher' };
export const SUPER_ADMIN: AuthenticatedCaller = { uid: 'admin-1', role: 'super_admin' };
export const STUDENT_1: AuthenticatedCaller = { uid: 'stu-1', role: 'student' };
interface Seed {
    entityOwners?: Record<string, string>;
    homeworkOwners?: Record<string, string>;
    homeworkTargets?: Record<string, HomeworkAuthorityTarget>;
    homeworkBookFlags?: Record<string, boolean>;
    homeworkTimes?: Record<string, { assignedAt?: number; scheduledAvailableFrom?: number; dueAt?: number | null }>;
    classStudents?: Record<string, string[]>;
    savedGroupStudents?: Record<string, string[]>;
    teacherStudents?: Record<string, string[]>;
    users?: Record<string, PersistedStudentUserInfo>;
    restoreInProgress?: boolean;
}
export function createMemoryStore(seed?: Seed) {
    const groupConns = new Map<string, StoredGroupConnection>();
    const studentConns = new Map<string, StoredStudentConnection>();
    const teacherPrefs = new Map<string, NotificationPreference>();
    const studentPrefs = new Map<string, StudentNotificationPreferences>();
    const runs = new Map<string, StoredDeliveryRun>();
    const outcomeLogs = new Map<string, Map<string, DeliveryOutcomeRecord>>();
    const claims = new Map<string, StoredClaimRecord>();
    const alerts = new Map<string, StoredAlertDedupeRecord>();
    const audits: StoredAuditRecord[] = [];
    const teacherBellNotifications = new Map<string, TeacherBellNotification>();
    const emailOutbox: PilotEmailOutboxRecord[] = [];
    const entityOwners = new Map(Object.entries(seed?.entityOwners ?? {}));
    const homeworkOwners = new Map(Object.entries(seed?.homeworkOwners ?? {}));
    const users = new Map(Object.entries(seed?.users ?? {}));
    const restoreState = { active: seed?.restoreInProgress ?? false };
    const store: ExternalNotificationStore = {
        async getGroupConnection(kind: GroupEntityKind, id: string) {
            return groupConns.get(`${kind}_${id}`) ?? null;
        },
        async saveGroupConnection(kind, id, record) {
            groupConns.set(`${kind}_${id}`, record);
        },
        async getStudentConnection(studentId) {
            return studentConns.get(studentId) ?? null;
        },
        async saveStudentConnection(studentId, record) {
            studentConns.set(studentId, record);
        },
        async getTeacherPreference(teacherId, kind, id) {
            return teacherPrefs.get(`${teacherId}:${kind}_${id}`) ?? null;
        },
        async saveTeacherPreference(teacherId, kind, id, pref) {
            teacherPrefs.set(`${teacherId}:${kind}_${id}`, pref);
        },
        async getStudentPreference(studentId) {
            return studentPrefs.get(studentId) ?? null;
        },
        async saveStudentPreference(studentId, pref) {
            studentPrefs.set(studentId, pref);
        },
        async getDeliveryRun(homeworkId, runId) {
            return runs.get(`${homeworkId}:${runId}`) ?? null;
        },
        async listDeliveryRuns(homeworkId) {
            return Array.from(runs.values()).filter((r) => r.homeworkId === homeworkId);
        },
        async createDeliveryRun(run) {
            const key = `${run.homeworkId}:${run.runId}`;
            if (runs.has(key)) return false;
            runs.set(key, run);
            return true;
        },
        async saveDeliveryRun(run) {
            const key = `${run.homeworkId}:${run.runId}`;
            const merged = mergeRunSnapshots(runs.get(key) ?? null, run);
            runs.set(key, merged);
            return merged;
        },
        async appendDeliveryOutcome(homeworkId, runId, outcomeKey, outcome) {
            const key = `${homeworkId}:${runId}`;
            let log = outcomeLogs.get(key);
            if (!log) {
                log = new Map();
                outcomeLogs.set(key, log);
            }
            if (!log.has(outcomeKey)) log.set(outcomeKey, outcome);
        },
        async listDeliveryOutcomes(homeworkId, runId) {
            return Array.from(outcomeLogs.get(`${homeworkId}:${runId}`)?.values() ?? []);
        },
        async claimDeliverySlot(claimKey, payload) {
            if (claims.has(claimKey)) return false;
            claims.set(claimKey, payload);
            return true;
        },
        async claimAlertDedupe(dedupeKey, payload) {
            if (alerts.has(dedupeKey)) return false;
            alerts.set(dedupeKey, payload);
            return true;
        },
        async appendAudit(_auditId, record) {
            audits.push(record);
        },
        async writeTeacherBellNotification(teacherId, notificationId, record) {
            const key = `${teacherId}:${notificationId}`;
            if (!teacherBellNotifications.has(key)) teacherBellNotifications.set(key, record);
        },
        async writePilotEmailOutbox(_outboxId, record) {
            emailOutbox.push(record);
        },
        async readEntityOwner(kind, id) {
            return entityOwners.get(`${kind}_${id}`) ?? groupConns.get(`${kind}_${id}`)?.ownerTeacherId ?? null;
        },
        async readClassStudentIds(classId) {
            return seed?.classStudents?.[classId] ?? null;
        },
        async readSavedGroupStudentIds(groupId) {
            return seed?.savedGroupStudents?.[groupId] ?? null;
        },
        async readTeacherStudentIds(teacherId) {
            return seed?.teacherStudents?.[teacherId] ?? null;
        },
        async readHomework(homeworkId) {
            const ownerTeacherId = homeworkOwners.get(homeworkId);
            const target = seed?.homeworkTargets?.[homeworkId];
            const isBookHomework = seed?.homeworkBookFlags?.[homeworkId];
            return ownerTeacherId
                ? {
                    ownerTeacherId,
                    assignedAt: 1,
                    ...seed?.homeworkTimes?.[homeworkId],
                    ...(target ? { target } : {}),
                    ...(isBookHomework ? { isBookHomework: true } : {}),
                }
                : null;
        },
        async readHomeworkOwner(homeworkId) {
            return homeworkOwners.get(homeworkId) ?? null;
        },
        async readStudentUserInfo(studentId) {
            return users.get(studentId) ?? null;
        },
        async isRestoreInProgress() {
            return restoreState.active;
        },
    };
    return {
        store,
        audits,
        teacherBellNotifications,
        alerts,
        claims,
        emailOutbox,
        setRestoreInProgress: (v: boolean) => { restoreState.active = v; },
    };
}

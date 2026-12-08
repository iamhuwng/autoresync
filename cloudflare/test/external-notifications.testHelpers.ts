import { mergeRunSnapshots } from '../external-notifications/runHistory';
import {
    createZaloEnvelopeCipher,
    generateWebhookSecret,
    hashWebhookSecret,
    parseZaloKeyring,
    ZALO_DISPOSABLE_PROJECT_ID,
    ZaloCredentialStoreError,
    type AuthenticatedCaller,
    type BotConnectionIndexRecord,
    type BotIdClaimRecord,
    type ExternalNotificationStore,
    type GroupEntityKind,
    type HomeworkAuthorityTarget,
    type LinkTargetType,
    type PersistedStudentUserInfo,
    type PilotDestinationAllowlist,
    type PilotEmailOutboxRecord,
    type RateLimitWindowState,
    type StoredAlertDedupeRecord,
    type StoredAuditRecord,
    type StoredClaimRecord,
    type StoredDeliveryRun,
    type StoredGroupConnection,
    type StoredLinkSession,
    type StoredStudentConnection,
    type StoredTeacherBotConnection,
    type StoredWebhookDedupeRecord,
    type StudentEnrolledTeacherInfo,
    type TeacherBellNotification,
    type TeacherBotOwnerRecord,
    type TeacherBotOwnerSnapshot,
    type ZaloCredentialStore,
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

export const TEST_WEBHOOK_BASE_URL = 'https://notifications.hocthem.net';
export const TEST_BOT_TOKEN_1 = '1111111111:TEST_TEACHER_BOT_TOKEN_ALPHA_12345';
export const TEST_BOT_TOKEN_2 = '2222222222:TEST_TEACHER_BOT_TOKEN_BETA_67890';

export const TEACHER: AuthenticatedCaller = { uid: 'teacher-1', role: 'teacher' };
export const OTHER_TEACHER: AuthenticatedCaller = { uid: 'teacher-2', role: 'teacher' };
export const SUPER_ADMIN: AuthenticatedCaller = { uid: 'admin-1', role: 'super_admin' };
export const STUDENT_1: AuthenticatedCaller = { uid: 'stu-1', role: 'student' };

const TEST_KEY_BYTES_B64 = Buffer.from(
    Array.from({ length: 32 }, (_, idx) => (idx * 7 + 13) & 0xff),
).toString('base64');

export function createMemoryCredentialStore(): ZaloCredentialStore & {
    readonly owners: Map<string, { value: TeacherBotOwnerRecord; etag: string }>;
    readonly claims: Map<string, { value: BotIdClaimRecord; etag: string }>;
    readonly index: Map<string, BotConnectionIndexRecord>;
} {
    const keyring = parseZaloKeyring(
        JSON.stringify({
            environment: 'local',
            active: 'v1',
            keys: { v1: TEST_KEY_BYTES_B64 },
        }),
        'local',
    );
    const cipher = createZaloEnvelopeCipher({
        environment: 'local',
        storeOrigin: 'https://test-zalo-local-default-rtdb.firebaseio.com',
        keyring,
    });

    const owners = new Map<string, { value: TeacherBotOwnerRecord; etag: string }>();
    const claims = new Map<string, { value: BotIdClaimRecord; etag: string }>();
    const index = new Map<string, BotConnectionIndexRecord>();
    let seq = 1;
    const nextEtag = () => `etag-${seq++}`;

    return {
        owners,
        claims,
        index,
        async readOwner(teacherId): Promise<TeacherBotOwnerSnapshot> {
            const entry = owners.get(teacherId);
            if (!entry) return { value: { generation: 0 }, etag: 'null_etag' };
            return { value: structuredClone(entry.value), etag: entry.etag };
        },
        async replaceOwner(teacherId, previous, next): Promise<void> {
            const current = owners.get(teacherId);
            const currentEtag = current?.etag ?? 'null_etag';
            if (currentEtag !== previous.etag) {
                throw new ZaloCredentialStoreError('ZALO_CREDENTIAL_GENERATION_CONFLICT');
            }
            if (next.generation !== previous.value.generation + 1) {
                throw new ZaloCredentialStoreError('ZALO_CREDENTIAL_GENERATION_CONFLICT');
            }
            owners.set(teacherId, { value: structuredClone(next), etag: nextEtag() });
        },
        async readBotIdClaim(providerBotId) {
            const entry = claims.get(providerBotId);
            if (!entry) return { value: null, etag: 'null_etag' };
            return { value: structuredClone(entry.value), etag: entry.etag };
        },
        async reserveBotId(claim) {
            if (claims.has(claim.providerBotId)) return false;
            claims.set(claim.providerBotId, { value: structuredClone(claim), etag: nextEtag() });
            return true;
        },
        async releaseBotIdClaim(providerBotId, expectedConnectionId) {
            const current = claims.get(providerBotId);
            if (!current || current.value.connectionId !== expectedConnectionId) return false;
            claims.delete(providerBotId);
            return true;
        },
        async readConnectionIndex(connectionId) {
            return index.get(connectionId) ? structuredClone(index.get(connectionId)!) : null;
        },
        async writeConnectionIndex(record) {
            index.set(record.connectionId, structuredClone(record));
        },
        sealBotToken: (input) => cipher.seal(input),
        openBotToken: (input) => cipher.open(input),
    };
}

export async function seedActiveTeacherBot(
    credentialStore: ZaloCredentialStore,
    options: {
        teacherId?: string;
        connectionId?: string;
        providerBotId?: string;
        botDisplayName?: string;
        botLink?: string;
        botToken?: string;
        webhookSecret?: string;
        now?: number;
    } = {},
) {
    const teacherId = options.teacherId ?? TEACHER.uid;
    const connectionId = options.connectionId ?? 'zbot_teacher1';
    const providerBotId = options.providerBotId ?? 'bot-provider-1';
    const botDisplayName = options.botDisplayName ?? 'Teacher 1 Bot';
    const botToken = options.botToken ?? TEST_BOT_TOKEN_1;
    const webhookSecret = options.webhookSecret ?? generateWebhookSecret();
    const now = options.now ?? 1_000;

    const webhookSecretHash = await hashWebhookSecret(webhookSecret, { connectionId, providerBotId });
    const envelope = await credentialStore.sealBotToken({
        teacherId,
        connectionId,
        providerBotId,
        botToken,
    });
    await credentialStore.reserveBotId({ providerBotId, teacherId, connectionId, reservedAt: now });
    const snap = await credentialStore.readOwner(teacherId);
    const conn: StoredTeacherBotConnection = {
        connectionId,
        teacherId,
        providerBotId,
        botDisplayName,
        ...(options.botLink ? { botLink: options.botLink } : {}),
        webhookUrl: `${TEST_WEBHOOK_BASE_URL}/zalo/webhook/${connectionId}`,
        webhookState: 'verified',
        webhookSecretHash,
        health: 'healthy',
        state: 'active',
        envelope,
        createdAt: now,
        updatedAt: now,
        checkedAt: now,
        lastSuccessfulAt: now,
    };
    await credentialStore.replaceOwner(teacherId, snap, {
        generation: snap.value.generation + 1,
        activeConnectionId: connectionId,
        connections: { ...(snap.value.connections ?? {}), [connectionId]: conn },
    });
    await credentialStore.writeConnectionIndex({
        connectionId,
        teacherId,
        providerBotId,
        state: 'active',
        updatedAt: now,
    });
    return { connectionId, providerBotId, webhookSecret, webhookSecretHash, botToken, botDisplayName };
}

interface Seed {
    entityOwners?: Record<string, string>;
    homeworkOwners?: Record<string, string>;
    homeworkTargets?: Record<string, HomeworkAuthorityTarget>;
    homeworkBookFlags?: Record<string, boolean>;
    homeworkTimes?: Record<string, { assignedAt?: number; scheduledAvailableFrom?: number; dueAt?: number | null }>;
    classStudents?: Record<string, string[]>;
    savedGroupStudents?: Record<string, string[]>;
    teacherStudents?: Record<string, string[]>;
    studentTeachers?: Record<string, StudentEnrolledTeacherInfo[]>;
    users?: Record<string, PersistedStudentUserInfo>;
    restoreInProgress?: boolean;
}

export function createMemoryStore(seed?: Seed) {
    const groupConns = new Map<string, StoredGroupConnection>();
    const studentConns = new Map<string, Map<string, StoredStudentConnection>>();
    const linkSessions = new Map<string, StoredLinkSession>();
    const activeTargetSessions = new Map<string, string>();
    const hashSessions = new Map<string, string>();
    const webhookDedupe = new Map<string, StoredWebhookDedupeRecord>();
    const rateLimits = new Map<string, RateLimitWindowState>();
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
        async getGroupConnection(botConnId: string, kind: GroupEntityKind, id: string) {
            return groupConns.get(`${botConnId}:${kind}_${id}`) ?? null;
        },
        async saveGroupConnection(botConnId, kind, id, record) {
            groupConns.set(`${botConnId}:${kind}_${id}`, record);
        },
        async getStudentConnection(botConnId, studentId) {
            return studentConns.get(studentId)?.get(botConnId) ?? null;
        },
        async listStudentConnections(studentId) {
            return Array.from(studentConns.get(studentId)?.values() ?? []);
        },
        async saveStudentConnection(botConnId, studentId, record) {
            let map = studentConns.get(studentId);
            if (!map) {
                map = new Map();
                studentConns.set(studentId, map);
            }
            map.set(botConnId, record);
        },
        async getLinkSession(codeSessionId) {
            return linkSessions.get(codeSessionId) ?? null;
        },
        async saveLinkSession(session) {
            linkSessions.set(session.codeSessionId, session);
        },
        async replacePendingLinkCapture(expectedClaimId, session) {
            const current = linkSessions.get(session.codeSessionId);
            if (current?.status !== 'pending_message' || current.captureClaimId !== expectedClaimId) {
                return false;
            }
            linkSessions.set(session.codeSessionId, session);
            return true;
        },
        async getActiveTargetLinkSessionId(botConnId, targetType: LinkTargetType, targetId) {
            return activeTargetSessions.get(`${botConnId}:${targetType}_${targetId}`) ?? null;
        },
        async setActiveTargetLinkSessionId(botConnId, targetType: LinkTargetType, targetId, codeSessionId) {
            const key = `${botConnId}:${targetType}_${targetId}`;
            if (codeSessionId === null) activeTargetSessions.delete(key);
            else activeTargetSessions.set(key, codeSessionId);
        },
        async getLinkSessionIdByHash(botConnId, codeHash) {
            return hashSessions.get(`${botConnId}:${codeHash}`) ?? null;
        },
        async setLinkSessionIdByHash(botConnId, codeHash, codeSessionId) {
            const key = `${botConnId}:${codeHash}`;
            if (codeSessionId === null) hashSessions.delete(key);
            else hashSessions.set(key, codeSessionId);
        },
        async claimWebhookMessage(dedupeKey, payload) {
            if (webhookDedupe.has(dedupeKey)) return false;
            webhookDedupe.set(dedupeKey, payload);
            return true;
        },
        async getRateLimitState(bucketKey) {
            return rateLimits.get(bucketKey) ?? null;
        },
        async saveRateLimitState(bucketKey, state) {
            rateLimits.set(bucketKey, state);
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
            return entityOwners.get(`${kind}_${id}`) ?? null;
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
        async readStudentTeachers(studentId) {
            return seed?.studentTeachers?.[studentId] ?? [];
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

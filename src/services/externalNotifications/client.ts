import { createClientTransport } from './clientTransport';
import { createDeliveryClient } from './deliveryClient';
import type {
    ClientDeliveryRun, ClientEvaluateRemindersRequest, ClientGroupEntityKind, ClientLookupResult, ClientReadinessRequest,
    ClientUpsertConnectionInput, CreateExternalNotificationClientOptions, ExternalNotificationCapabilities,
} from './clientTypes';
import type {
    ConnectionStatus, DeadlineReminderEvaluation, ExternalNotificationPort, GroupConnection, NotificationPreference,
    ReadinessReport, ResolvedNotificationPlan, StudentNotificationPreferences, StudentPrivateConnection,
} from './types';

export type * from './clientTypes';

type EntityKind = ClientGroupEntityKind | 'student';
type Connection = GroupConnection | StudentPrivateConnection;
type ReminderPreview = Omit<DeadlineReminderEvaluation, 'individualActions'> & {
    readonly individualActions: readonly Omit<DeadlineReminderEvaluation['individualActions'][number], 'destinationId' | 'emailAddress'>[];
};

export function createExternalNotificationClient(options: CreateExternalNotificationClientOptions = {}) {
    const transport = createClientTransport(options);
    const { isEnabled, requestJson } = transport;

    async function getConnectionResult(entityKind: EntityKind, entityId: string): Promise<ClientLookupResult<Connection>> {
        const qs = new URLSearchParams({ entityKind, entityId });
        const res = await requestJson<{ connection: Connection | null }>('GET', `/external-notifications/connections?${qs}`);
        if (!res.ok) return { status: res.status, error: res.error };
        const { connection } = res.data;
        if (connection === null) return { status: 'empty' };
        if (!connection || typeof connection !== 'object' || typeof connection.status !== 'string') {
            return { status: 'error', error: 'External notification worker returned an invalid connection.' };
        }
        return { status: 'ok', data: connection };
    }

    async function getConnection(entityKind: EntityKind, entityId: string) {
        const result = await getConnectionResult(entityKind, entityId);
        return result.status === 'ok' ? result.data : null;
    }

    async function getStudentPreferenceResult(studentId?: string): Promise<ClientLookupResult<StudentNotificationPreferences>> {
        const qs = studentId ? `?${new URLSearchParams({ studentId })}` : '';
        const res = await requestJson<{ preference: StudentNotificationPreferences | null }>(
            'GET', `/external-notifications/student-preferences${qs}`,
        );
        if (!res.ok) return { status: res.status, error: res.error, ...(res.code ? { code: res.code } : {}) };
        const { preference } = res.data;
        if (preference === null) return { status: 'empty' };
        if (!preference || typeof preference !== 'object' || Array.isArray(preference)) {
            return { status: 'error', error: 'External notification worker returned invalid student preferences.' };
        }
        return { status: 'ok', data: preference };
    }

    async function getTeacherPreferenceResult(
        teacherId: string, entityKind: ClientGroupEntityKind, entityId: string,
    ): Promise<ClientLookupResult<NotificationPreference>> {
        const qs = new URLSearchParams({ teacherId, entityKind, entityId });
        const res = await requestJson<{
            preference: NotificationPreference | null;
            capabilities?: ExternalNotificationCapabilities;
        }>(
            'GET', `/external-notifications/preferences?${qs}`,
        );
        if (!res.ok) return { status: res.status, error: res.error, ...(res.code ? { code: res.code } : {}) };
        const { preference, capabilities } = res.data;
        if (preference === null) return { status: 'empty', ...(capabilities ? { capabilities } : {}) };
        if (!preference || typeof preference !== 'object' || Array.isArray(preference)) {
            return { status: 'error', error: 'External notification worker returned invalid teacher preferences.' };
        }
        return { status: 'ok', data: preference, ...(capabilities ? { capabilities } : {}) };
    }

    async function getDeliveriesResult(homeworkId: string): Promise<ClientLookupResult<ClientDeliveryRun[]>> {
        const res = await requestJson<{ runs: ClientDeliveryRun[] }>(
            'GET', `/external-notifications/deliveries/${encodeURIComponent(homeworkId)}`,
        );
        if (!res.ok) return { status: res.status, error: res.error };
        if (!Array.isArray(res.data.runs)) return { status: 'error', error: 'External notification worker returned invalid delivery history.' };
        return res.data.runs.length ? { status: 'ok', data: res.data.runs } : { status: 'empty' };
    }

    const client = {
        isEnabled,
        ...createDeliveryClient(transport),
        async checkConnection(
            entityKind: 'class' | 'saved_group' | 'student',
            entityId: string,
        ): Promise<ConnectionStatus> {
            const conn = await getConnection(entityKind, entityId);
            return conn?.status ?? 'unlinked';
        },

        getConnection,
        getConnectionResult,

        async upsertConnection(input: ClientUpsertConnectionInput) {
            const res = await requestJson<{
                connection: Connection;
                teacherNoticeStatus?: 'recorded' | 'failed';
            }>(
                'PUT',
                '/external-notifications/connections',
                input,
            );
            if (!res.ok) return { ok: false as const, error: res.error, code: res.code };
            return {
                ok: true as const,
                connection: res.data.connection,
                ...(res.data.teacherNoticeStatus ? { teacherNoticeStatus: res.data.teacherNoticeStatus } : {}),
            };
        },

        getTeacherPreferenceResult,

        async getTeacherPreference(teacherId: string, entityKind: ClientGroupEntityKind, entityId: string) {
            const result = await getTeacherPreferenceResult(teacherId, entityKind, entityId);
            return result.status === 'ok' ? result.data : null;
        },

        async saveTeacherPreference(input: {
            teacherId?: string; entityKind: ClientGroupEntityKind; entityId: string; preference: NotificationPreference;
        }) {
            const res = await requestJson<{ preference: NotificationPreference }>(
                'PUT',
                '/external-notifications/preferences',
                input,
            );
            if (!res.ok) return { ok: false as const, error: res.error };
            return { ok: true as const, preference: res.data.preference };
        },

        getStudentPreferenceResult,

        async getStudentPreference(studentId?: string) {
            const result = await getStudentPreferenceResult(studentId);
            return result.status === 'ok' ? result.data : null;
        },

        async saveStudentPreference(preference: StudentNotificationPreferences, studentId?: string) {
            const res = await requestJson<{ preference: StudentNotificationPreferences }>(
                'PUT',
                '/external-notifications/student-preferences',
                { studentId, preference },
            );
            if (!res.ok) return { ok: false, error: res.error };
            return { ok: true, preference: res.data.preference };
        },

        async checkReadiness(input: ClientReadinessRequest) {
            const res = await requestJson<{
                plan: ResolvedNotificationPlan;
                readiness: ReadinessReport;
                zaloConfigured: boolean;
                emailFallbackConfigured?: boolean;
                automatedRemindersConfigured?: boolean;
            }>(
                'POST', '/external-notifications/readiness', input,
            );
            return res.ok ? { ok: true as const, ...res.data } : { ok: false as const, error: res.error };
        },

        getDeliveriesResult,
        async getDeliveries(homeworkId: string) {
            const result = await getDeliveriesResult(homeworkId);
            return result.status === 'ok' ? result.data : [];
        },

        async evaluateReminders(input: ClientEvaluateRemindersRequest) {
            const res = await requestJson<{ plan: ResolvedNotificationPlan; evaluation: ReminderPreview }>(
                'POST', '/external-notifications/reminders/evaluate', input,
            );
            return res.ok ? { ok: true, ...res.data } : { ok: false, error: res.error };
        },
    } satisfies ExternalNotificationPort & Record<string, unknown>;
    return client;
}

export const externalNotificationClient = createExternalNotificationClient();

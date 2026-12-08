import { summarizeDeliveryOutcomes } from '../../src/services/externalNotifications/outcomes';
import type { DeliveryOutcomeRecord } from '../../src/services/externalNotifications/types';
import type { FirebaseRest } from './firebaseRest';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import type { StoredDeliveryRun } from './storeTypes';

function encodeRtdbKey(raw: string): string {
    return raw.replace(/[^A-Za-z0-9_-]/gu, ch => `_${ch.charCodeAt(0).toString(16)}_`);
}

function homeworkPath(homeworkId: string) {
    return `external_notifications/deliveries/${assertSafeId(homeworkId, 'homeworkId')}`;
}

function runPath(homeworkId: string, runId: string) {
    return `${homeworkPath(homeworkId)}/runs/${assertSafeId(runId, 'runId')}`;
}

function outcomePath(homeworkId: string, runId: string) {
    return `${homeworkPath(homeworkId)}/outcome_logs/${assertSafeId(runId, 'runId')}`;
}

export function mergeDeliveryOutcomes(
    snapshot: readonly DeliveryOutcomeRecord[] = [],
    log: readonly DeliveryOutcomeRecord[] = [],
): DeliveryOutcomeRecord[] {
    const records = new Map<string, DeliveryOutcomeRecord>();
    for (const record of [...snapshot, ...log]) {
        const attempt = record.attemptNumber ?? JSON.stringify([
            record.attemptedAt, record.status, record.providerMessageId, record.reason,
        ]);
        records.set(`${record.destinationKey}:${attempt}`, record);
    }
    return Array.from(records.values()).sort((a, b) =>
        a.attemptedAt - b.attemptedAt || (a.attemptNumber ?? 0) - (b.attemptNumber ?? 0),
    );
}

export function mergeRunSnapshots(existing: StoredDeliveryRun | null, next: StoredDeliveryRun): StoredDeliveryRun {
    const outcomes = mergeDeliveryOutcomes(existing?.outcomes, next.outcomes);
    const useNextSnapshot = !existing || next.updatedAt >= existing.updatedAt;
    const base = existing ?? next;
    return {
        ...base,
        ...(useNextSnapshot
            ? {
                plan: next.plan,
                templateValuesCaptured: next.templateValuesCaptured ?? base.templateValuesCaptured,
                templateValues: next.templateValues ?? base.templateValues,
                renderedGroupMessage: next.renderedGroupMessage,
                renderedGroupStyles: next.renderedGroupStyles,
                renderedIndividualMessage: next.renderedIndividualMessage,
                renderedIndividualStyles: next.renderedIndividualStyles,
                renderedIndividualMessagesByStudent: next.renderedIndividualMessagesByStudent,
            }
            : {}),
        outcomes,
        summary: summarizePilotOutcomes(outcomes),
        updatedAt: Math.max(existing?.updatedAt ?? next.updatedAt, next.updatedAt),
    };
}

export function summarizePilotOutcomes(outcomes: readonly DeliveryOutcomeRecord[]) {
    return summarizeDeliveryOutcomes(outcomes, 'queued in pilot email outbox');
}

export function createDeliveryRunStore(rest: FirebaseRest) {
    return {
        async getDeliveryRun(homeworkId: string, runId: string) {
            const run = await rest.rtdbGet<StoredDeliveryRun>(runPath(homeworkId, runId));
            return run ? { ...run, outcomes: run.outcomes ?? [] } : null;
        },

        async listDeliveryRuns(homeworkId: string) {
            const raw = await rest.rtdbGet<Record<string, StoredDeliveryRun>>(`${homeworkPath(homeworkId)}/runs`);
            return Object.values(raw ?? {}).map(run => ({ ...run, outcomes: run.outcomes ?? [] }))
                .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
        },

        createDeliveryRun: (run: StoredDeliveryRun) =>
            rest.rtdbPut(runPath(run.homeworkId, run.runId), run, 'null_etag'),

        async saveDeliveryRun(run: StoredDeliveryRun) {
            const path = runPath(run.homeworkId, run.runId);
            for (let attempt = 0; attempt < 3; attempt += 1) {
                const { data, etag } = await rest.readWithEtag<StoredDeliveryRun>(path);
                const merged = mergeRunSnapshots(data, run);
                if (await rest.rtdbPut(path, merged, etag)) return merged;
            }
            throw new ServiceHttpError(503, 'RUN_UPDATE_CONFLICT', 'Delivery history is being updated. Try again.');
        },

        async appendDeliveryOutcome(homeworkId: string, runId: string, key: string, outcome: DeliveryOutcomeRecord) {
            await rest.rtdbPut(`${outcomePath(homeworkId, runId)}/${encodeRtdbKey(key)}`, outcome, 'null_etag');
        },

        async listDeliveryOutcomes(homeworkId: string, runId: string) {
            const raw = await rest.rtdbGet<Record<string, DeliveryOutcomeRecord>>(outcomePath(homeworkId, runId));
            return Object.values(raw ?? {});
        },

        claimDeliverySlot: (key: string, record: unknown) =>
            rest.rtdbPut(`external_notifications/claims/${encodeRtdbKey(key)}`, record, 'null_etag'),

        claimAlertDedupe: (key: string, record: unknown) =>
            rest.rtdbPut(`external_notifications/alert_dedupe/${encodeRtdbKey(key)}`, record, 'null_etag'),
    };
}

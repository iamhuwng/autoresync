import { createConnectionAndPreferenceOperations } from './connectionService';
import { dispatch } from './dispatchService';
import { checkReadiness } from './readinessService';
import { evaluateReminders } from './reminderService';
import { retryRun } from './retryService';
import { mergeDeliveryOutcomes, mergeRunSnapshots } from './runHistory';
import { assertSafeId } from './serviceErrors';
import { defaultGenerateId } from './serviceHelpers';
import { assertHomeworkAccess } from './servicePlans';
import type { CreateExternalNotificationServiceOptions } from './serviceTypes';

import type { AuthenticatedCaller } from './storeTypes';

export type * from './serviceTypes';
export type { UpsertConnectionInput, UpsertGroupConnectionInput, UpsertStudentConnectionInput } from './connectionService';

export function createExternalNotificationService(options: CreateExternalNotificationServiceOptions) {
    const { store, zaloAdapter } = options;
    const deps = { ...options, nowFn: options.now ?? Date.now };
    return {
        ...createConnectionAndPreferenceOperations({
            store, nowFn: deps.nowFn, genId: options.generateId ?? defaultGenerateId,
            isStudentDestinationAllowed: destinationId => zaloAdapter.isDestinationAllowed('zalo-user', destinationId),
            isGroupDestinationAllowed: destinationId => zaloAdapter.isDestinationAllowed('zalo-group', destinationId),
        }),
        isZaloConfigured: () => zaloAdapter.isConfigured(),
        getCapabilities: () => ({
            emailFallbackConfigured: options.emailAdapter.isConfigured ? options.emailAdapter.isConfigured() : true,
            automatedRemindersConfigured: options.automatedRemindersConfigured !== false,
        }),
        dispatch: dispatch.bind(undefined, deps),
        retryRun: retryRun.bind(undefined, deps),
        checkReadiness: checkReadiness.bind(undefined, deps),
        evaluateReminders: evaluateReminders.bind(undefined, deps),
        async getDeliveries(caller: AuthenticatedCaller, rawHomeworkId: string) {
            const id = assertSafeId(rawHomeworkId, 'homeworkId');
            await assertHomeworkAccess(store, caller, id);
            const runs = await store.listDeliveryRuns(id);
            return Promise.all(runs.map(async run => mergeRunSnapshots(run, {
                ...run, outcomes: mergeDeliveryOutcomes(run.outcomes, await store.listDeliveryOutcomes(id, run.runId)),
            })));
        },
    };
}

export type ExternalNotificationService = ReturnType<typeof createExternalNotificationService>;

import { isPilotDestinationAllowed, isValidProductionZaloChatId, validatePilotAllowlist, type PilotDestinationAllowlist } from './allowlist';
import { createConnectionAndPreferenceOperations } from './connectionService';
import { dispatch } from './dispatchService';
import { createLinkClaimService } from './linkClaimService';
import { checkReadiness } from './readinessService';
import { evaluateReminders } from './reminderService';
import { retryRun } from './retryService';
import { mergeDeliveryOutcomes, mergeRunSnapshots } from './runHistory';
import { assertSafeId } from './serviceErrors';
import { defaultGenerateId, sanitizeDeliveryRun } from './serviceHelpers';
import { assertHomeworkAccess } from './servicePlans';
import type { CreateExternalNotificationServiceOptions } from './serviceTypes';
import type { AuthenticatedCaller } from './storeTypes';
import { createTeacherBotService } from './teacherBotService';
import type { ZaloSendKind } from './zaloAdapter';

export type * from './serviceTypes';
export type {
    DisconnectConnectionInput,
    DisconnectGroupConnectionInput,
    DisconnectStudentConnectionInput,
    SanitizedGroupConnection,
    SanitizedStudentConnection,
    StudentTeacherLinkRow,
    UpsertConnectionInput,
} from './connectionService';
export type {
    ConnectTeacherBotInput,
    RotateTeacherBotTokenInput,
    SanitizedTeacherBotStatus,
} from './teacherBotService';
export type {
    IssuedLinkCodeResponse,
    IssueLinkCodeInput,
    SanitizedLinkSessionView,
    WebhookHandleResult,
} from './linkClaimService';

export function createExternalNotificationService(options: CreateExternalNotificationServiceOptions) {
    const { store, credentialStore, webhookBaseUrl } = options;
    const nowFn = options.now ?? Date.now;
    const genId = options.generateId ?? defaultGenerateId;
    const runtimeMode = options.runtimeMode ?? 'production';
    const allowlist =
        runtimeMode === 'production'
            ? null
            : validatePilotAllowlist(options.allowlist as PilotDestinationAllowlist);
    const isDestinationAllowed = (kind: ZaloSendKind, chatId: string) =>
        allowlist ? isPilotDestinationAllowed(kind, chatId, allowlist) : isValidProductionZaloChatId(chatId);

    const teacherBotService = createTeacherBotService({
        store,
        credentialStore,
        webhookBaseUrl,
        runtimeMode,
        allowlist: options.allowlist,
        fetchImpl: options.fetchImpl,
        zaloApiBase: options.zaloApiBase,
        nowFn,
        genId,
    });

    const linkClaimService = createLinkClaimService({
        store,
        teacherBotService,
        nowFn,
        genId,
    });

    const deps = {
        ...options,
        nowFn,
        teacherBotService,
        isDestinationAllowed,
    };

    return {
        ...createConnectionAndPreferenceOperations({
            store,
            teacherBotService,
            nowFn,
            genId,
        }),
        getTeacherBotStatus: teacherBotService.getTeacherBotStatus,
        connectTeacherBot: teacherBotService.connectTeacherBot,
        recheckTeacherBot: teacherBotService.recheckTeacherBot,
        rotateTeacherBotToken: teacherBotService.rotateTeacherBotToken,
        disconnectTeacherBot: teacherBotService.disconnectTeacherBot,

        issueLinkCode: linkClaimService.issueLinkCode,
        getLinkCodeSession: linkClaimService.getLinkCodeSession,
        confirmLinkCodeSession: linkClaimService.confirmLinkCodeSession,
        cancelLinkCodeSession: linkClaimService.cancelLinkCodeSession,
        verifyZaloWebhookAuth: linkClaimService.verifyZaloWebhookAuth,
        handleZaloWebhook: linkClaimService.handleZaloWebhook,

        isZaloConfigured: () => true,
        getCapabilities: () => ({
            emailFallbackConfigured: options.emailAdapter.isConfigured ? options.emailAdapter.isConfigured() : true,
            automatedRemindersConfigured: options.automatedRemindersConfigured !== false,
            byoTeacherBotMode: true,
        }),
        dispatch: dispatch.bind(undefined, deps),
        retryRun: retryRun.bind(undefined, deps),
        checkReadiness: checkReadiness.bind(undefined, deps),
        evaluateReminders: evaluateReminders.bind(undefined, deps),
        async getDeliveries(caller: AuthenticatedCaller, rawHomeworkId: string) {
            const id = assertSafeId(rawHomeworkId, 'homeworkId');
            await assertHomeworkAccess(store, caller, id);
            const runs = await store.listDeliveryRuns(id);
            return Promise.all(
                runs.map(async (run) =>
                    sanitizeDeliveryRun(
                        mergeRunSnapshots(run, {
                            ...run,
                            outcomes: mergeDeliveryOutcomes(
                                run.outcomes,
                                await store.listDeliveryOutcomes(id, run.runId),
                            ),
                        }),
                    ),
                ),
            );
        },
    };
}

export type ExternalNotificationService = ReturnType<typeof createExternalNotificationService>;

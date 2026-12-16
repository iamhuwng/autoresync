import { summarizeDeliveryOutcomes } from '../../src/services/externalNotifications/outcomes';
import {
    buildHomeworkAppUrl, containsForbiddenLiteralLink, FORBIDDEN_LITERAL_LINK_ERROR,
    renderNotificationTemplate, type TemplateValues,
} from '../../src/services/externalNotifications/templates';
import type { ResolvedNotificationPlan } from '../../src/services/externalNotifications/types';
import { ZALO_DISPOSABLE_PROJECT_ID } from './allowlist';
import { assignmentTargets, completeDeliveryRun, processDeliveryTargets, readRunOutcomes } from './deliveryRuns';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import { isTeacherOrAdmin } from './serviceHelpers';
import {
    assertCommittedTimingReady,
    assertHomeworkAudienceAuthorized,
    assertHomeworkOwner,
    resolveAuthoritativeScheduledAvailableFrom,
    resolvePlanServerSide,
    type ServiceDependencies,
} from './servicePlans';
import type { DispatchServiceInput, DispatchServiceResult } from './serviceTypes';
import type { AuthenticatedCaller, HomeworkAuthorityRecord, StoredDeliveryRun, StoredGroupConnection } from './storeTypes';

const APP_ORIGIN = `https://${ZALO_DISPOSABLE_PROJECT_ID}.web.app`;

function templateText(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || containsForbiddenLiteralLink(value)) {
        throw new ServiceHttpError(400, 'INVALID_TEMPLATE', FORBIDDEN_LITERAL_LINK_ERROR);
    }
    return value;
}

const EMPTY_PLACEHOLDER_ONLY = /^[\s\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]*$/u;

function nonEmptyTemplateText(value: unknown): string | undefined {
    const raw = templateText(value);
    return raw && !EMPTY_PLACEHOLDER_ONLY.test(raw) ? raw : undefined;
}

function safeChangeSummary(value: unknown): string | undefined {
    const text = nonEmptyTemplateText(value);
    return text ? text.slice(0, 280).trim() : undefined;
}

export function renderMessages(
    plan: ResolvedNotificationPlan,
    input: Pick<DispatchServiceInput, 'homeworkTitle' | 'templateValues'>,
    homeworkId: string,
    appOrigin: string,
) {
    const { eventKind, audience, effectiveDeliveryMode } = plan;
    if (eventKind !== 'homework_assigned' && eventKind !== 'homework_deadline_reminder' && eventKind !== 'homework_updated') {
        throw new ServiceHttpError(400, 'INVALID_EVENT_KIND', 'Unsupported homework notification event.');
    }
    if (input.templateValues !== undefined &&
        (!input.templateValues || typeof input.templateValues !== 'object' || Array.isArray(input.templateValues))) {
        throw new ServiceHttpError(400, 'INVALID_TEMPLATE', 'Template values must be a JSON object.');
    }
    const dueDate = plan.effectiveDeadlineAt === null ? null : new Date(plan.effectiveDeadlineAt);
    if (dueDate && !Number.isFinite(dueDate.getTime())) {
        throw new ServiceHttpError(400, 'INVALID_DEADLINE', 'The homework deadline is invalid.');
    }
    const values: TemplateValues = {
        className: nonEmptyTemplateText(input.templateValues?.className)
            ?? nonEmptyTemplateText(audience.kind === 'class' ? audience.className : undefined),
        groupName: nonEmptyTemplateText(input.templateValues?.groupName)
            ?? nonEmptyTemplateText(audience.kind === 'saved_group' ? audience.groupName : undefined),
        homeworkTitle: nonEmptyTemplateText(input.templateValues?.homeworkTitle)
            ?? nonEmptyTemplateText(input.homeworkTitle),
        dueDate: dueDate ? dueDate.toISOString() : 'No deadline',
        homeworkLink: buildHomeworkAppUrl(homeworkId, appOrigin),
        changeSummary: safeChangeSummary(input.templateValues?.changeSummary),
    };
    const customTemplate = templateText(plan.customTemplate);
    const render = (scope: 'group_class' | 'group_saved' | 'individual') => {
        const result = renderNotificationTemplate({
            eventKind, scope, values, customTemplate, includesGroupDestination: scope !== 'individual',
        });
        if (!result.isValid) throw new ServiceHttpError(400, 'INVALID_TEMPLATE', result.errors.join(' '));
        return result;
    };
    const groupRendered = effectiveDeliveryMode === 'group' || effectiveDeliveryMode === 'both'
        ? render(audience.kind === 'saved_group' ? 'group_saved' : 'group_class')
        : undefined;
    const individualRendered = effectiveDeliveryMode === 'individual' || effectiveDeliveryMode === 'both'
        ? render('individual')
        : undefined;
    return {
        renderedGroupMessage: groupRendered?.text,
        ...(groupRendered && groupRendered.textStyles.length > 0 ? { renderedGroupStyles: groupRendered.textStyles } : {}),
        renderedIndividualMessage: individualRendered?.text,
        ...(individualRendered && individualRendered.textStyles.length > 0 ? { renderedIndividualStyles: individualRendered.textStyles } : {}),
    };
}

async function loadOrCreateRun(
    deps: ServiceDependencies,
    caller: AuthenticatedCaller,
    input: DispatchServiceInput,
    homeworkId: string,
    runId: string,
    teacherId: string,
    homework: HomeworkAuthorityRecord,
    now: number,
): Promise<{ readonly run: StoredDeliveryRun; readonly created: boolean }> {
    const { store } = deps;
    if (input.runType !== undefined && !['assignment', 'deadline_reminder', 'update'].includes(input.runType)) {
        throw new ServiceHttpError(400, 'INVALID_RUN_TYPE', 'Unsupported notification delivery run type.');
    }
    if (input.eventKind === 'homework_updated' && input.runType !== undefined && input.runType !== 'update') {
        throw new ServiceHttpError(400, 'INVALID_RUN_TYPE', 'Homework updates require an update delivery run type.');
    }
    const existing = await store.getDeliveryRun(homeworkId, runId);
    if (existing) return { run: existing, created: false };
    const { customTemplate, ...deliveryOverrides } = input.overrides ?? {};
    const overrides = customTemplate === undefined
        ? deliveryOverrides
        : { ...deliveryOverrides, customTemplate: customTemplate ?? undefined };
    const authoritativeScheduledAvailableFrom = resolveAuthoritativeScheduledAvailableFrom(
        homework,
        input.scheduledAvailableFrom,
    );
    const assignedAt = homework.assignedAt ?? homework.scheduledAvailableFrom;
    if (input.eventKind === 'homework_deadline_reminder' && assignedAt === undefined) {
        throw new ServiceHttpError(409, 'HOMEWORK_TIMING_UNKNOWN', 'The committed homework assignment time is unavailable.');
    }
    const deadlineOverride =
        input.eventKind === 'homework_deadline_reminder' || homework.dueAt !== undefined
            ? (input.homeworkFlow === 'book'
                ? { finalDueAt: homework.dueAt ?? null, dueAt: undefined }
                : { dueAt: homework.dueAt ?? null, finalDueAt: undefined })
            : {};
    const plan = await resolvePlanServerSide(
        store,
        caller,
        {
            ...input,
            ...deadlineOverride,
            scheduledAvailableFrom: authoritativeScheduledAvailableFrom,
            overrides,
        },
        now,
        assignedAt,
    );
    await assertHomeworkAudienceAuthorized(store, caller, homework, plan.audience);

    const skipped =
        plan.effectiveDeliveryMode === 'none' ||
        ((plan.eventKind === 'homework_assigned' || plan.eventKind === 'homework_updated') && !plan.sendOnAssignment);
    if (!skipped || plan.eventKind === 'homework_assigned') {
        assertCommittedTimingReady(
            homework,
            plan.eventKind,
            now,
            authoritativeScheduledAvailableFrom,
        );
    }
    if (plan.eventKind === 'homework_deadline_reminder' && !skipped && !plan.send24hReminder) {
        throw new ServiceHttpError(
            409,
            'REMINDER_NOT_DUE',
            'Homework deadline reminder is disabled or outside the 24-hour reminder window.',
        );
    }
    const appOrigin = deps.appOrigin ?? APP_ORIGIN;
    const classNameVal = nonEmptyTemplateText(input.templateValues?.className);
    const groupNameVal = nonEmptyTemplateText(input.templateValues?.groupName);
    const titleVal = nonEmptyTemplateText(input.templateValues?.homeworkTitle);
    const changeSummaryVal = safeChangeSummary(input.templateValues?.changeSummary);
    const sanitizedTemplateValues = {
        ...(classNameVal !== undefined ? { className: classNameVal } : {}),
        ...(groupNameVal !== undefined ? { groupName: groupNameVal } : {}),
        ...(titleVal !== undefined ? { homeworkTitle: titleVal } : {}),
        ...(changeSummaryVal !== undefined ? { changeSummary: changeSummaryVal } : {}),
    };
    const hasTemplateValues = Object.keys(sanitizedTemplateValues).length > 0;
    const run: StoredDeliveryRun = {
        runId, eventId: runId, eventKind: plan.eventKind,
        runType: input.runType ?? (plan.eventKind === 'homework_deadline_reminder' ? 'deadline_reminder' : plan.eventKind === 'homework_updated' ? 'update' : 'assignment'),
        homeworkId, homeworkTitle: nonEmptyTemplateText(input.homeworkTitle) || homeworkId, teacherId, plan,
        templateValuesCaptured: true,
        ...(hasTemplateValues ? { templateValues: sanitizedTemplateValues } : {}),
        ...(skipped ? {} : renderMessages(plan, input, homeworkId, appOrigin)),
        outcomes: [], summary: summarizeDeliveryOutcomes([]), createdAt: now, updatedAt: now,
    };
    if (await store.createDeliveryRun(run)) return { run, created: true };
    const winner = await store.getDeliveryRun(homeworkId, runId);
    if (winner) return { run: winner, created: false };
    throw new ServiceHttpError(503, 'RUN_UPDATE_CONFLICT', 'Delivery history is being updated. Try again.');
}

export function refreshRunForCommittedDeadline(
    run: StoredDeliveryRun,
    homework: HomeworkAuthorityRecord | null | undefined,
    appOrigin?: string,
): StoredDeliveryRun {
    const nextDeadline: number | null =
        homework?.dueAt === null
            ? null
            : typeof homework?.dueAt === 'number' && Number.isFinite(homework.dueAt)
                ? homework.dueAt
                : run.plan.effectiveDeadlineAt;
    const updatedPlan: ResolvedNotificationPlan =
        nextDeadline === run.plan.effectiveDeadlineAt
            ? run.plan
            : { ...run.plan, effectiveDeadlineAt: nextDeadline };
    const skipped =
        updatedPlan.effectiveDeliveryMode === 'none' ||
        ((updatedPlan.eventKind === 'homework_assigned' || updatedPlan.eventKind === 'homework_updated') && !updatedPlan.sendOnAssignment);
    if (skipped) {
        return updatedPlan === run.plan ? run : { ...run, plan: updatedPlan };
    }
    const isLegacyUnrecordedRun = run.templateValuesCaptured !== true && run.templateValues === undefined;
    if (isLegacyUnrecordedRun) {
        const effectiveTemplate = updatedPlan.customTemplate ?? '';
        const needsClassName = /\{\{\s*className\s*\}\}/u.test(effectiveTemplate);
        const needsGroupName = /\{\{\s*groupName\s*\}\}/u.test(effectiveTemplate);
        const hasClassName = Boolean(
            updatedPlan.audience.kind === 'class' && nonEmptyTemplateText(updatedPlan.audience.className),
        );
        const hasGroupName = Boolean(
            updatedPlan.audience.kind === 'saved_group' && nonEmptyTemplateText(updatedPlan.audience.groupName),
        );
        if ((needsClassName && !hasClassName) || (needsGroupName && !hasGroupName)) {
            throw new ServiceHttpError(
                409,
                'RUN_TEMPLATE_VALUES_UNAVAILABLE',
                'Stored notification template values are unavailable for re-rendering this delivery run.',
            );
        }
    }
    const rendered = renderMessages(
        updatedPlan,
        {
            homeworkTitle: run.homeworkTitle,
            ...(run.templateValues ? { templateValues: run.templateValues } : {}),
        },
        run.homeworkId,
        appOrigin ?? APP_ORIGIN,
    );
    return {
        ...run,
        plan: updatedPlan,
        renderedGroupMessage: rendered.renderedGroupMessage,
        renderedGroupStyles: rendered.renderedGroupStyles,
        renderedIndividualMessage: rendered.renderedIndividualMessage,
        renderedIndividualStyles: rendered.renderedIndividualStyles,
        renderedIndividualMessagesByStudent: undefined,
    };
}

export async function dispatch(
    deps: ServiceDependencies,
    caller: AuthenticatedCaller,
    input: DispatchServiceInput,
): Promise<DispatchServiceResult> {
    const homeworkId = assertSafeId(input.homeworkId, 'homeworkId');
    const runId = assertSafeId(input.eventId, 'eventId');
    if (!isTeacherOrAdmin(caller)) assertHomeworkOwner(caller);
    const homework = await deps.store.readHomework(homeworkId);
    const teacherId = assertHomeworkOwner(caller, homework?.ownerTeacherId);
    if (await deps.store.isRestoreInProgress()) {
        throw new ServiceHttpError(409, 'RESTORE_IN_PROGRESS', 'External notification dispatch is blocked during database restore.');
    }
    const now = deps.nowFn();
    const { run: loadedRun, created } = await loadOrCreateRun(deps, caller, input, homeworkId, runId, teacherId, homework!, now);
    const existingOutcomes = await readRunOutcomes(deps, loadedRun);
    const pendingBeforeRefresh = assignmentTargets(loadedRun, existingOutcomes);
    const run = !created && pendingBeforeRefresh.length > 0
        ? refreshRunForCommittedDeadline(loadedRun, homework, deps.appOrigin)
        : loadedRun;
    const targets = assignmentTargets(run, existingOutcomes);
    let authResult: { readonly authorizedGroupConnection?: StoredGroupConnection | null } | undefined;
    if (targets.length > 0) {
        assertCommittedTimingReady(
            homework,
            run.plan.eventKind,
            now,
            run.plan.scheduledAvailableFrom,
        );
        const pendingStudentIds = targets.flatMap(target => target.studentId ? [target.studentId] : []);
        const requireGroupSendAuthority = targets.some(target => !target.studentId);
        authResult = await assertHomeworkAudienceAuthorized(
            deps.store,
            caller,
            homework,
            run.plan.audience,
            pendingStudentIds,
            { requireGroupSendAuthority },
        );
    }
    const recordedAny = await processDeliveryTargets(deps, caller, run, targets, now, authResult);
    return completeDeliveryRun(deps, run, recordedAny, now);
}

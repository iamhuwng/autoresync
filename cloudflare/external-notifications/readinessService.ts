import { evaluateReadiness } from '../../src/services/externalNotifications/policy';
import type { ReadinessWarning } from '../../src/services/externalNotifications/types';
import { ServiceHttpError } from './serviceErrors';
import {
    getPlannedStudentIds,
    isSuperAdmin,
    loadAuthoritativeGroupConnection,
    loadAuthoritativeStudentProfiles,
} from './serviceHelpers';
import { resolvePlanServerSide, type ServiceDependencies } from './servicePlans';
import type { CheckReadinessServiceInput } from './serviceTypes';
import type { AuthenticatedCaller } from './storeTypes';

export async function checkReadiness(deps: ServiceDependencies, caller: AuthenticatedCaller, input: CheckReadinessServiceInput) {
    const { store, zaloAdapter, emailAdapter, nowFn } = deps;
    const now = nowFn();
    const plan = await resolvePlanServerSide(store, caller, input, now);
    const plannedStudentIds = getPlannedStudentIds(plan.audience);

    if (!isSuperAdmin(caller) && plannedStudentIds.length > 0 && store.readTeacherStudentIds) {
        const needsTeacherStudentCheck =
            plan.audience.kind === 'students' ||
            (plan.audience.kind === 'saved_group' &&
                plannedStudentIds.some(id => !plan.audience.persistedStudentIds.includes(id)));
        if (needsTeacherStudentCheck) {
            const teacherStudents = await store.readTeacherStudentIds(caller.uid);
            if (teacherStudents !== null) {
                const allowed = new Set<string>(teacherStudents);
                if (plan.audience.kind === 'saved_group') {
                    for (const id of plan.audience.persistedStudentIds) allowed.add(id);
                }
                if (plannedStudentIds.some(id => !allowed.has(id))) {
                    throw new ServiceHttpError(
                        403,
                        'UNAUTHORIZED_RECIPIENTS',
                        'One or more selected students do not belong to your classes.',
                    );
                }
            }
        }
    }

    const emailFallbackConfigured = emailAdapter.isConfigured ? emailAdapter.isConfigured() : true;
    const automatedRemindersConfigured = deps.automatedRemindersConfigured !== false;
    const effectivePlan = emailFallbackConfigured
        ? plan
        : { ...plan, emailFallbackEnabled: false };

    const usesGroup = effectivePlan.effectiveDeliveryMode === 'group' || effectivePlan.effectiveDeliveryMode === 'both';
    const usesPrivate = effectivePlan.effectiveDeliveryMode === 'individual' || effectivePlan.effectiveDeliveryMode === 'both';
    const [group, students] = await Promise.all([
        usesGroup ? loadAuthoritativeGroupConnection(store, effectivePlan.audience) : null,
        usesPrivate
            ? loadAuthoritativeStudentProfiles(store, plannedStudentIds, {
                includeUserInfo: emailFallbackConfigured && effectivePlan.emailFallbackEnabled,
            })
            : [],
    ]);
    const zaloConfigured = zaloAdapter.isConfigured();
    const deniedGroup = group?.destinationId && !zaloAdapter.isDestinationAllowed('zalo-group', group.destinationId);
    const deniedStudents: string[] = [];
    const profiles = students.map(student => {
        const chat = student.privateConnection?.destinationId;
        const denied = chat && !zaloAdapter.isDestinationAllowed('zalo-user', chat);
        if (denied) deniedStudents.push(student.studentId);
        const cleaned = emailFallbackConfigured ? student : { ...student, verifiedEmail: undefined };
        return denied || !zaloConfigured ? { ...cleaned, privateConnection: undefined } : cleaned;
    });
    const readiness = evaluateReadiness({
        plan: effectivePlan,
        groupConnection: zaloConfigured && !deniedGroup ? group ?? undefined : undefined,
        students: profiles,
        now,
    });

    const warnings: ReadinessWarning[] = [];
    if ((usesGroup || usesPrivate) && !zaloConfigured) warnings.push({
        code: 'zalo_unconfigured', severity: 'warning', message: 'The Zalo Bot token is not configured.',
    });
    if (deniedGroup) warnings.push({
        code: 'pilot_destination_denied', severity: 'warning', message: 'The linked Zalo group is blocked by the pilot allowlist.',
    });
    if (deniedStudents.length) warnings.push({
        code: 'pilot_destination_denied', severity: 'warning',
        message: 'Some linked student Zalo destinations are blocked by the pilot allowlist.', studentIds: deniedStudents,
    });
    return {
        plan: effectivePlan,
        zaloConfigured,
        emailFallbackConfigured,
        automatedRemindersConfigured,
        readiness: warnings.length
            ? { ...readiness, ready: false, compactSummary: warnings[0].message, warnings: [...warnings, ...readiness.warnings] }
            : readiness,
    };
}

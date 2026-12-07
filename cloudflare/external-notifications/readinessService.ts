import { evaluateReadiness } from '../../src/services/externalNotifications/policy';
import type { ReadinessWarning } from '../../src/services/externalNotifications/types';
import {
    getPlannedStudentIds, loadAuthoritativeGroupConnection, loadAuthoritativeStudentProfiles,
} from './serviceHelpers';
import { resolvePlanServerSide, type ServiceDependencies } from './servicePlans';
import type { CheckReadinessServiceInput } from './serviceTypes';
import type { AuthenticatedCaller } from './storeTypes';

export async function checkReadiness(deps: ServiceDependencies, caller: AuthenticatedCaller, input: CheckReadinessServiceInput) {
    const { store, zaloAdapter, nowFn } = deps;
    const now = nowFn();
    const plan = await resolvePlanServerSide(store, caller, input, now);
    const usesGroup = plan.effectiveDeliveryMode === 'group' || plan.effectiveDeliveryMode === 'both';
    const usesPrivate = plan.effectiveDeliveryMode === 'individual' || plan.effectiveDeliveryMode === 'both';
    const [group, students] = await Promise.all([
        usesGroup ? loadAuthoritativeGroupConnection(store, plan.audience) : null,
        usesPrivate ? loadAuthoritativeStudentProfiles(store, getPlannedStudentIds(plan.audience)) : [],
    ]);
    const zaloConfigured = zaloAdapter.isConfigured();
    const deniedGroup = group?.destinationId && !zaloAdapter.isDestinationAllowed('zalo-group', group.destinationId);
    const deniedStudents: string[] = [];
    const profiles = students.map(student => {
        const chat = student.privateConnection?.destinationId;
        const denied = chat && !zaloAdapter.isDestinationAllowed('zalo-user', chat);
        if (denied) deniedStudents.push(student.studentId);
        return denied || !zaloConfigured ? { ...student, privateConnection: undefined } : student;
    });
    const readiness = evaluateReadiness({
        plan, groupConnection: zaloConfigured && !deniedGroup ? group ?? undefined : undefined, students: profiles, now,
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
        plan,
        zaloConfigured,
        readiness: warnings.length
            ? { ...readiness, ready: false, compactSummary: warnings[0].message, warnings: [...warnings, ...readiness.warnings] }
            : readiness,
    };
}

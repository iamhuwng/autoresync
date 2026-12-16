/**
 * Shared External Notification Outcomes, Safe Retry & Teacher Failure Alerts
 *
 * Summarizes per-destination delivery outcomes into canonical glossary statuses,
 * selects safe idempotent retry targets (only `failed` or `skipped`, never
 * resending to destinations that already succeeded or opted out), and builds
 * at most one summary bell alert per assignment dispatch or reminder run.
 */

import { buildRoute } from '@/constants/routes';
import type {
    AssignmentNotificationSummary,
    AssignmentNotificationSummaryStatus,
    DeliveryOutcomeRecord,
    DeliveryOutcomeStatus,
    TeacherFailureAlert,
} from './types';

const TERMINAL_NON_RETRYABLE_STATUSES: ReadonlySet<DeliveryOutcomeStatus> = new Set([
    'accepted',
    'fallback_email',
    'opted_out',
]);

/** Canonical logical key for a Zalo group destination in a run. */
export function buildGroupDestinationKey(destinationId: string): string {
    return `group:${destinationId.trim()}`;
}

/**
 * Canonical logical key for a student's individual delivery slot in a run.
 * Using one logical key per student prevents separate Zalo-failure and
 * email-fallback keys from double-counting or double-sending on retry.
 */
export function buildStudentDestinationKey(studentId: string): string {
    return `student:${studentId.trim()}`;
}

function createEmptyCounts(): Record<DeliveryOutcomeStatus, number> {
    return {
        accepted: 0,
        fallback_email: 0,
        skipped: 0,
        failed: 0,
        unavailable: 0,
        opted_out: 0,
    };
}

/**
 * Collapses historical attempts per `destinationKey` to the effective outcome:
 * once a destination reaches a terminal non-retryable state (`accepted`,
 * `fallback_email`, `opted_out`), stale/out-of-order `failed` or `skipped`
 * records cannot overwrite that terminal state.
 */
export function getLatestOutcomesByDestination(
    outcomes: readonly DeliveryOutcomeRecord[],
): DeliveryOutcomeRecord[] {
    const latestMap = new Map<string, DeliveryOutcomeRecord>();

    for (const record of outcomes) {
        const existing = latestMap.get(record.destinationKey);
        if (!existing) {
            latestMap.set(record.destinationKey, record);
            continue;
        }
        const existingTerminal = TERMINAL_NON_RETRYABLE_STATUSES.has(existing.status);
        const nextTerminal = TERMINAL_NON_RETRYABLE_STATUSES.has(record.status);

        if (existingTerminal && !nextTerminal) {
            continue;
        }
        if ((!existingTerminal && nextTerminal) || record.attemptedAt >= existing.attemptedAt) {
            latestMap.set(record.destinationKey, record);
        }
    }

    return Array.from(latestMap.values());
}

function buildTruthfulNote(
    status: AssignmentNotificationSummaryStatus,
    counts: Readonly<Record<DeliveryOutcomeStatus, number>>,
    emailFallbackNote: string,
): string {
    if (status === 'skipped') {
        return 'No external notifications were sent for this run.';
    }

    const parts: string[] = [];
    if (counts.accepted > 0) {
        parts.push(
            `${counts.accepted} accepted by external API (acceptance does not guarantee recipient read or delivery)`,
        );
    }
    if (counts.fallback_email > 0) {
        parts.push(`${counts.fallback_email} ${emailFallbackNote}`);
    }
    if (counts.failed > 0) {
        parts.push(`${counts.failed} failed`);
    }
    if (counts.unavailable > 0) {
        parts.push(`${counts.unavailable} unavailable`);
    }
    if (counts.skipped > 0) {
        parts.push(`${counts.skipped} skipped`);
    }
    if (counts.opted_out > 0) {
        parts.push(`${counts.opted_out} opted out`);
    }

    if (status === 'failed') {
        return `External delivery failed (${parts.join(', ')}). The homework assignment remains unaffected.`;
    }

    return `${parts.join('; ')}.`;
}

/**
 * Summarizes per-destination outcomes into an `AssignmentNotificationSummary`
 * using canonical GLOSSARY.md statuses (`completed`, `partial`, `skipped`, `failed`).
 */
export function summarizeDeliveryOutcomes(
    outcomes: readonly DeliveryOutcomeRecord[],
    emailFallbackNote = 'accepted by email fallback',
): AssignmentNotificationSummary {
    const latest = getLatestOutcomesByDestination(outcomes);
    const counts = createEmptyCounts();

    for (const record of latest) {
        counts[record.status] += 1;
    }

    const deliveredCount = counts.accepted + counts.fallback_email;
    const problemCount = counts.failed + counts.unavailable;
    const hasRetryableTargets = counts.failed > 0 || counts.skipped > 0;

    let status: AssignmentNotificationSummaryStatus;
    if (latest.length === 0) {
        status = 'skipped';
    } else if (deliveredCount === 0 && problemCount === 0) {
        status = 'skipped';
    } else if (deliveredCount > 0 && problemCount === 0 && counts.skipped === 0) {
        status = 'completed';
    } else if (deliveredCount > 0) {
        status = 'partial';
    } else {
        status = 'failed';
    }

    return {
        status,
        totalTargets: latest.length,
        counts,
        hasRetryableTargets,
        truthfulNote: buildTruthfulNote(status, counts, emailFallbackNote),
    };
}

/**
 * Safe idempotent retry selector.
 * Returns ONLY destinations whose effective outcome is `failed` or `skipped`,
 * guaranteeing we never double-send to destinations that ever reached
 * `accepted`, `fallback_email`, or `opted_out`.
 */
export function selectRetryTargets(
    outcomes: readonly DeliveryOutcomeRecord[],
): DeliveryOutcomeRecord[] {
    const latest = getLatestOutcomesByDestination(outcomes);
    const terminalStudentIds = new Set<string>();
    for (const record of latest) {
        if (record.studentId && TERMINAL_NON_RETRYABLE_STATUSES.has(record.status)) {
            terminalStudentIds.add(record.studentId);
        }
    }
    return latest.filter(record => {
        if (record.status !== 'failed' && record.status !== 'skipped') {
            return false;
        }
        if (record.studentId && terminalStudentIds.has(record.studentId)) {
            return false;
        }
        return true;
    });
}

export interface BuildTeacherFailureAlertInput {
    readonly homeworkId: string;
    readonly homeworkTitle: string;
    readonly runType: 'assignment' | 'deadline_reminder' | 'update';
    readonly runId?: string;
    readonly summary: AssignmentNotificationSummary;
    /** Set true if a summary alert was already emitted for this dispatch/reminder run. */
    readonly existingAlertSent?: boolean;
}

/**
 * Builds at most ONE summary bell alert per assignment dispatch or reminder run
 * when actual delivery failures or unavailable destinations occur, linking to
 * Teacher Homework Detail. Provides a deterministic `dedupeKey` for persistence.
 */
export function buildTeacherFailureAlert(
    input: BuildTeacherFailureAlertInput,
): TeacherFailureAlert | null {
    if (input.existingAlertSent) {
        return null;
    }

    if (input.summary.status !== 'partial' && input.summary.status !== 'failed') {
        return null;
    }

    const { failed, skipped, unavailable } = input.summary.counts;
    if (failed === 0 && unavailable === 0) {
        return null;
    }

    const trimmedId = input.homeworkId.trim();
    if (!trimmedId) {
        throw new Error('homeworkId is required to build a teacher failure alert.');
    }

    const title =
        input.runType === 'deadline_reminder'
            ? 'Homework reminder delivery issue'
            : input.runType === 'update'
                ? 'Homework update notification delivery issue'
                : 'Homework notification delivery issue';

    const label = input.homeworkTitle.trim() || 'Homework';
    const outcomeLabel =
        input.summary.status === 'failed' ? 'failed to send' : 'partially sent';

    const detailParts: string[] = [];
    if (failed > 0) detailParts.push(`${failed} failed`);
    if (unavailable > 0) detailParts.push(`${unavailable} unavailable`);
    if (skipped > 0) detailParts.push(`${skipped} skipped`);

    const details = detailParts.length > 0 ? ` (${detailParts.join(', ')})` : '';
    const message = `External notifications for "${label}" ${outcomeLabel}${details}. Open Homework Detail to review outcomes or retry.`;
    const dedupeKey = input.runId
        ? `ext-notif-alert:${trimmedId}:${input.runType}:${input.runId}`
        : `ext-notif-alert:${trimmedId}:${input.runType}`;

    return {
        dedupeKey,
        homeworkId: trimmedId,
        runType: input.runType,
        summaryStatus: input.summary.status,
        title,
        message,
        link: buildRoute('TEACHER_HOMEWORK_DETAIL', { homeworkId: trimmedId }),
        failedCount: failed,
        skippedCount: skipped,
        unavailableCount: unavailable,
    };
}

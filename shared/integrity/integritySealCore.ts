import type {
    FrozenIntegrityPolicy,
    IntegrityCounters,
    IntegrityLedgerEvent,
    IntegrityLevel,
    IntegritySkill,
    IntegritySummaryV2,
} from './assessmentIntegrity.types';

export const INTEGRITY_THRESHOLD_VERSION = 1 as const;

type EvaluationOptions = Pick<FrozenIntegrityPolicy, 'timed' | 'thresholdVersion'>;
type SummaryOptions = EvaluationOptions & { readonly telemetryIncomplete?: boolean };

function isCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function count(value: unknown): number {
    return isCount(value) ? value : 0;
}

export function classifyExitDuration(durationMs: number) {
    return {
        ignored: !Number.isFinite(durationMs) || durationMs < 1_500,
        extended: Number.isFinite(durationMs) && durationMs >= 10_000,
    };
}

function rangeLevel(value: number, notice: number, high: number): IntegrityLevel {
    if (value >= high) return 'High';
    if (value >= notice) return 'Notice';
    return 'Clear';
}

export function maxIntegrityLevel(...levels: readonly IntegrityLevel[]): IntegrityLevel {
    if (levels.includes('High')) return 'High';
    return levels.includes('Notice') ? 'Notice' : 'Clear';
}

export function evaluateIntegrityLevel(
    counters: Partial<IntegrityCounters>,
    { timed, thresholdVersion }: EvaluationOptions,
): IntegrityLevel {
    if (thresholdVersion !== INTEGRITY_THRESHOLD_VERSION) {
        throw new Error('Unsupported integrity threshold version');
    }
    const blockedInputs = count(counters.blockedPasteCount)
        + count(counters.blockedDropCount)
        + count(counters.bulkInputDetectedCount);
    return maxIntegrityLevel(
        rangeLevel(blockedInputs, 1, 2),
        rangeLevel(count(counters.extendedExitCount), 3, 6),
        rangeLevel(count(counters.totalExitCount), 6, 11),
        timed ? rangeLevel(count(counters.totalAwayMs), 60_000, 180_001) : 'Clear',
    );
}

/** Seal from the durable server counters, independent of the capped, expiring timeline. */
export function buildIntegritySummaryV2(
    source: Partial<IntegrityCounters>,
    options: SummaryOptions,
): IntegritySummaryV2 {
    // Explicit allowlist: never persist input text, arbitrary event data or a supplied level.
    const counters: IntegrityCounters = {
        blockedPasteCount: count(source.blockedPasteCount),
        blockedDropCount: count(source.blockedDropCount),
        bulkInputDetectedCount: count(source.bulkInputDetectedCount),
        blockedCopyOutCount: count(source.blockedCopyOutCount),
        extendedExitCount: count(source.extendedExitCount),
        totalExitCount: count(source.totalExitCount),
        totalAwayMs: count(source.totalAwayMs),
        resumeCount: count(source.resumeCount),
    };
    return {
        ...counters,
        level: evaluateIntegrityLevel(counters, options),
        thresholdVersion: INTEGRITY_THRESHOLD_VERSION,
        telemetryIncomplete: options.telemetryIncomplete === true,
        timed: options.timed,
    };
}

/** Fold a complete ordered stream, after sequencing and deduplication. Never replay a truncated timeline at seal. */
export function summarizeIntegrityLedger(
    events: readonly IntegrityLedgerEvent[],
    options: SummaryOptions,
): IntegritySummaryV2 {
    const exits = new Map<string, number>();
    const counters = {
        blockedPasteCount: 0, blockedDropCount: 0, bulkInputDetectedCount: 0, blockedCopyOutCount: 0,
        extendedExitCount: 0, totalExitCount: 0, totalAwayMs: 0, resumeCount: 0,
    };
    let telemetryIncomplete = options.telemetryIncomplete === true;
    for (const event of events) {
        const client = event.clientId ?? '';
        if (!isCount(event.at)) {
            telemetryIncomplete = true;
            continue;
        }
        switch (event.type) {
            case 'blocked_paste': counters.blockedPasteCount++; break;
            case 'blocked_drop': counters.blockedDropCount++; break;
            case 'bulk_input_detected': counters.bulkInputDetectedCount++; break;
            case 'blocked_copy_out': counters.blockedCopyOutCount++; break;
            case 'exit_started':
                if (!exits.has(client)) exits.set(client, event.at);
                break;
            case 'session_resume':
            case 'exit_ended': {
                const start = exits.get(client);
                exits.delete(client);
                if (event.type === 'session_resume') {
                    counters.resumeCount++;
                    // An untimed draft can stay closed for days. Never count that gap.
                    if (!options.timed || start === undefined) break;
                }
                if (start === undefined || start > event.at) {
                    telemetryIncomplete = true;
                    break;
                }
                const duration = event.at - start;
                const { ignored, extended } = classifyExitDuration(duration);
                if (ignored) break;
                counters.totalExitCount++;
                counters.totalAwayMs += duration;
                if (extended) counters.extendedExitCount++;
                break;
            }
        }
    }
    return buildIntegritySummaryV2(counters, { ...options, telemetryIncomplete });
}

/** Historical aggregates lack full exit durations. Never infer them from legacy penalties or risk labels. */
export function adaptLegacyIntegrityToV2(input: {
    readonly integrity?: unknown;
    readonly pasteAttemptCount?: unknown;
    readonly integrityMode?: FrozenIntegrityPolicy['mode'];
    readonly timed?: boolean;
}): IntegritySummaryV2 | null {
    if (input.integrityMode === 'open') return null;
    const legacy = input.integrity && typeof input.integrity === 'object'
        ? input.integrity as Record<string, unknown>
        : {};
    if (![legacy.tabSwitchCount, legacy.totalTimeAwayMs, legacy.pasteAttempts,
        legacy.copyAttempts, input.pasteAttemptCount].some(isCount)) return null;
    return buildIntegritySummaryV2({
        // The Writing and Homework records can describe the same paste.
        blockedPasteCount: Math.max(count(input.pasteAttemptCount), count(legacy.pasteAttempts)),
        blockedCopyOutCount: count(legacy.copyAttempts),
        totalExitCount: count(legacy.tabSwitchCount),
        totalAwayMs: count(legacy.totalTimeAwayMs),
    }, { timed: input.timed === true, telemetryIncomplete: true, thresholdVersion: INTEGRITY_THRESHOLD_VERSION });
}

export async function sha256HexUtf8(value: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Listening keeps its existing version-specific result IDs. */
export async function buildCanonicalHomeworkResultId(
    skill: Exclude<IntegritySkill, 'listening'>,
    attemptId: string,
): Promise<string> {
    if (!['writing', 'reading', 'thcs'].includes(skill) || !/^[A-Za-z0-9_-]{1,128}$/u.test(attemptId)) {
        throw new Error('Invalid homework result identity');
    }
    const digest = await sha256HexUtf8(skill + ':' + attemptId);
    return skill + '_hw_' + digest.slice(0, 32);
}

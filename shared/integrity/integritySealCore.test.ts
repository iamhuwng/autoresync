import { describe, expect, it } from 'vitest';
import { deriveIntegrityAttemptTokenKey } from './attemptTokenCrypto';
import {
    adaptLegacyIntegrityToV2,
    buildCanonicalHomeworkResultId,
    buildIntegritySummaryV2,
    classifyExitDuration,
    evaluateIntegrityLevel,
    summarizeIntegrityLedger,
} from './integritySealCore';

const timed = { timed: true, thresholdVersion: 1 } as const;
const untimed = { timed: false, thresholdVersion: 1 } as const;

describe('Integrity Level v1', () => {
    it.each([
        [{}, 'Clear'],
        [{ blockedPasteCount: 0 }, 'Clear'],
        [{ blockedPasteCount: 1 }, 'Notice'],
        [{ blockedPasteCount: 2 }, 'High'],
        [{ blockedDropCount: 1 }, 'Notice'],
        [{ blockedDropCount: 2 }, 'High'],
        [{ bulkInputDetectedCount: 1 }, 'Notice'],
        [{ bulkInputDetectedCount: 2 }, 'High'],
        [{ blockedPasteCount: 1, blockedDropCount: 1 }, 'High'],
        [{ blockedDropCount: 1, bulkInputDetectedCount: 1 }, 'High'],
        [{ blockedCopyOutCount: 100 }, 'Clear'],
        [{ extendedExitCount: 2 }, 'Clear'],
        [{ extendedExitCount: 3 }, 'Notice'],
        [{ extendedExitCount: 5 }, 'Notice'],
        [{ extendedExitCount: 6 }, 'High'],
        [{ totalExitCount: 5 }, 'Clear'],
        [{ totalExitCount: 6 }, 'Notice'],
        [{ totalExitCount: 10 }, 'Notice'],
        [{ totalExitCount: 11 }, 'High'],
        [{ totalAwayMs: 59_999 }, 'Clear'],
        [{ totalAwayMs: 60_000 }, 'Notice'],
        [{ totalAwayMs: 180_000 }, 'Notice'],
        [{ totalAwayMs: 180_001 }, 'High'],
    ] as const)('evaluates %j as %s', (counters, expected) => {
        expect(evaluateIntegrityLevel(counters, timed)).toBe(expected);
    });

    it('uses the maximum across dimensions without adding independent Notice levels', () => {
        const notices = { blockedPasteCount: 1, extendedExitCount: 3, totalExitCount: 6, totalAwayMs: 60_000 };
        expect(evaluateIntegrityLevel(notices, timed)).toBe('Notice');
        for (const high of [{ blockedPasteCount: 2 }, { extendedExitCount: 6 }, { totalExitCount: 11 }, { totalAwayMs: 180_001 }]) {
            expect(evaluateIntegrityLevel({ ...notices, ...high }, timed)).toBe('High');
        }
        expect(evaluateIntegrityLevel({ ...notices, totalAwayMs: 180_001 }, untimed)).toBe('Notice');
    });

    it('refuses an unrecognized frozen threshold version', () => {
        expect(() => evaluateIntegrityLevel({}, { timed: true, thresholdVersion: 2 as 1 })).toThrow(/version/);
    });

    it('seals only normalized server counters and completeness, never arbitrary payloads', () => {
        const counters = {
            level: 'High', telemetryIncomplete: false, essay: 'draft', accommodated: true,
            totalAwayMs: Number.NaN, totalExitCount: -4, blockedPasteCount: 0.1,
        };
        expect(buildIntegritySummaryV2(counters, { ...timed, telemetryIncomplete: true })).toEqual({
            ...timed, level: 'Clear', telemetryIncomplete: true,
            totalAwayMs: 0, totalExitCount: 0, extendedExitCount: 0, resumeCount: 0,
            blockedPasteCount: 0, blockedDropCount: 0, blockedCopyOutCount: 0, bulkInputDetectedCount: 0,
        });
        expect(buildIntegritySummaryV2({ blockedDropCount: 2 }, timed)).toMatchObject({
            level: 'High', telemetryIncomplete: false,
        });
    });
});

describe('Integrity Ledger boundaries', () => {
    it.each([
        [1_499, true, false], [1_500, false, false],
        [9_999, false, false], [10_000, false, true],
    ] as const)('classifies an exit of %d ms', (duration, ignored, extended) => {
        expect(classifyExitDuration(duration)).toEqual({ ignored, extended });
        expect(summarizeIntegrityLedger([
            { type: 'exit_started', at: 0, duringAudio: true },
            { type: 'exit_ended', at: duration },
        ], timed)).toMatchObject({
            totalExitCount: ignored ? 0 : 1, extendedExitCount: extended ? 1 : 0,
            totalAwayMs: ignored ? 0 : duration,
        });
    });

    it('discards only the offline gap on untimed resume and keeps prior and later in-session evidence', () => {
        const tomorrow = 86_400_000;
        const events = [
            { type: 'exit_started', at: 0 },
            { type: 'exit_ended', at: 190_000 },
            { type: 'exit_started', at: 195_000 },
            { type: 'session_resume', at: tomorrow },
            { type: 'exit_started', at: tomorrow + 1_000 },
            { type: 'exit_ended', at: tomorrow + 2_500 },
        ] as const;
        expect(summarizeIntegrityLedger(events, untimed)).toMatchObject({
            level: 'Clear', resumeCount: 1, totalAwayMs: 191_500, totalExitCount: 2, extendedExitCount: 1,
        });
        expect(summarizeIntegrityLedger(events, timed)).toMatchObject({
            level: 'High', resumeCount: 1, totalAwayMs: tomorrow - 3_500, totalExitCount: 3, extendedExitCount: 2,
        });
        expect(summarizeIntegrityLedger([...events, { type: 'blocked_drop', at: tomorrow + 3_000 }], untimed).level).toBe('Notice');
        expect(evaluateIntegrityLevel({ extendedExitCount: 6 }, untimed)).toBe('High');
        expect(evaluateIntegrityLevel({ totalExitCount: 11 }, untimed)).toBe('High');
    });

    it('does not pair exits across clients, double count overlapping starts or invent missing time', () => {
        expect(summarizeIntegrityLedger([
            { type: 'exit_started', at: 10, clientId: 'a' },
            { type: 'exit_started', at: 20, clientId: 'a' },
            { type: 'exit_ended', at: 30, clientId: 'b' },
            { type: 'exit_ended', at: 10_010, clientId: 'a' },
            { type: 'blocked_copy_out', at: 10_011 },
            { type: 'blocked_paste', at: 10_012 },
            { type: 'bulk_input_detected', at: 10_013 },
        ], timed)).toMatchObject({
            level: 'High', totalAwayMs: 10_000, totalExitCount: 1, extendedExitCount: 1,
            blockedCopyOutCount: 1, blockedPasteCount: 1, bulkInputDetectedCount: 1, telemetryIncomplete: true,
        });
    });
});

describe('Legacy teacher display adapter', () => {
    it('maps the real HomeworkIntegrity fields without inventing extended exits or counting Writing twice', () => {
        const integrity = {
            tabSwitchCount: 6, totalTimeAwayMs: 200_000, copyAttempts: 9, pasteAttempts: 1,
            violationCount: 99, forceSubmitted: true, riskLevel: 'high', eventSummary: 'historical',
        };
        const result = adaptLegacyIntegrityToV2({ integrity, pasteAttemptCount: 1, timed: false });
        expect(result).toMatchObject({
            level: 'Notice', blockedPasteCount: 1, totalExitCount: 6, extendedExitCount: 0,
            totalAwayMs: 200_000, blockedCopyOutCount: 9, telemetryIncomplete: true,
        });
        expect(result).not.toHaveProperty('eventSummary');
        expect(adaptLegacyIntegrityToV2({ integrity, timed: true })?.level).toBe('High');
    });

    it('distinguishes recorded zeroes from Open, absent and malformed history', () => {
        expect(adaptLegacyIntegrityToV2({ pasteAttemptCount: 0 })?.level).toBe('Clear');
        expect(adaptLegacyIntegrityToV2({ pasteAttemptCount: 1 })?.level).toBe('Notice');
        expect(adaptLegacyIntegrityToV2({ pasteAttemptCount: 2 })?.level).toBe('High');
        expect(adaptLegacyIntegrityToV2({ integrityMode: 'open', pasteAttemptCount: 2 })).toBeNull();
        expect(adaptLegacyIntegrityToV2({ integrity: { pasteAttempts: '2', tabSwitchCount: -1 } })).toBeNull();
        expect(adaptLegacyIntegrityToV2({})).toBeNull();
    });
});

describe('Worker identity contracts', () => {
    it.each([
        ['writing', 'writing_hw_1cc2465b2b3cadfd9dc67c3659e54900'],
        ['reading', 'reading_hw_f5c5a6400d400d5c54110ae1a031e299'],
        ['thcs', 'thcs_hw_6a8115bbd66f9f6e798d9307904e112f'],
    ] as const)('pins the exact %s resultId and preserves retries', async (skill, expected) => {
        expect(await buildCanonicalHomeworkResultId(skill, 'hw_att_123')).toBe(expected);
        expect(await buildCanonicalHomeworkResultId(skill, 'hw_att_123')).toBe(expected);
        expect(await buildCanonicalHomeworkResultId(skill, 'hw_att_124')).not.toBe(expected);
    });

    it('does not coerce an invalid attempt ID or replace the Listening formula', async () => {
        await expect(buildCanonicalHomeworkResultId('writing', ' hw_att_123')).rejects.toThrow();
        await expect(buildCanonicalHomeworkResultId('listening' as 'writing', 'hw_att_123')).rejects.toThrow();
    });

    it('derives a non-exportable HMAC key matching an independent HKDF-SHA256 golden vector', async () => {
        const key = await deriveIntegrityAttemptTokenKey('test-secret');
        expect(key.extractable).toBe(false);
        expect(key.usages).toEqual(['sign', 'verify']);
        expect(key.algorithm).toMatchObject({ name: 'HMAC', length: 256, hash: { name: 'SHA-256' } });
        const message = new TextEncoder().encode('hw_att_123:1700000000000');
        const signature = await crypto.subtle.sign('HMAC', key, message);
        // Node hkdfSync + createHmac, independent of the Worker Web Crypto implementation.
        expect(Buffer.from(signature).toString('hex')).toBe('1a34b27b2d1b01c4660479c6f5e276022bffc6ba2aeaf13b728bdadada2d9f84');
        expect(await crypto.subtle.verify('HMAC', key, signature, message)).toBe(true);
        expect(await crypto.subtle.verify('HMAC', key, signature, new Uint8Array([0]))).toBe(false);
        await expect(deriveIntegrityAttemptTokenKey('')).rejects.toThrow();
    });
});

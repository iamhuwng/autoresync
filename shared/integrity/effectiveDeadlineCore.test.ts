import { describe, expect, it } from 'vitest';
import { evaluateEffectiveDeadline, resolveEffectiveDeadline } from './effectiveDeadlineCore';

describe('Effective Homework deadline', () => {
    const assignment = { availableFrom: 100, dueAt: 200 };
    it.each([
        [99, false, false], [100, true, false], [200, true, false], [201, false, true],
    ] as const)('evaluates availability and lateness at %d', (at, canSubmit, isLate) => {
        expect(evaluateEffectiveDeadline(assignment, at)).toMatchObject({ canSubmit, isLate });
    });

    it('uses a student extension inclusively, even when the base deadline passed', () => {
        const extended = { ...assignment, overrideDueAt: 300 };
        expect(evaluateEffectiveDeadline(extended, 300)).toMatchObject({ canSubmit: true, isLate: false });
        expect(evaluateEffectiveDeadline(extended, 301)).toMatchObject({ canSubmit: false, isLate: true });
        expect(resolveEffectiveDeadline({ ...assignment, overrideDueAt: null })).toBe(200);
        expect(resolveEffectiveDeadline({ ...assignment, overrideDueAt: 0 })).toBe(0);
    });

    it('late permission never bypasses availability or exemption', () => {
        const flexible = { ...assignment, lateSubmissionAllowed: true };
        expect(evaluateEffectiveDeadline(flexible, 201)).toMatchObject({ canSubmit: true, isLate: true });
        expect(evaluateEffectiveDeadline(flexible, 99).canSubmit).toBe(false);
        expect(evaluateEffectiveDeadline({ ...flexible, exempted: true }, 201)).toMatchObject({
            canSubmit: false, exempted: true, eligible: false,
        });
        expect(evaluateEffectiveDeadline({ dueAt: 100 }, 0).canSubmit).toBe(true);
    });

    it.each([null, undefined, '', '200', false, -1, Infinity, Number.NaN])('fails closed for invalid due time %s', value => {
        expect(evaluateEffectiveDeadline({ dueAt: value, lateSubmissionAllowed: true }, 101).eligible).toBe(false);
    });

    it('does not silently discard malformed overrides or grant an invalid clock or opening time', () => {
        expect(evaluateEffectiveDeadline({ ...assignment, overrideDueAt: '250' }, 101).canSubmit).toBe(false);
        expect(evaluateEffectiveDeadline(assignment, Number.NaN).canSubmit).toBe(false);
        expect(evaluateEffectiveDeadline({ ...assignment, availableFrom: '50' }, 101).canSubmit).toBe(false);
    });
});

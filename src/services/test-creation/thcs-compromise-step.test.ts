/**
 * Unit tests for thcs-compromise-step.ts
 */
import { describe, it, expect, vi } from 'vitest';
import type { AiPortResult } from '../ai-port';
import type { ModelId } from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import { executeCompromiseStep } from './thcs-compromise-step';
import type { CompromiseGatewayCallFn } from './thcs-compromise-step';
import type { UnsupportedTypeEntry } from './thcs-structural-audit';
import { createRetrySession } from './thcs-retry-manager';

// ── Helpers ───────────────────────────────────────────────────

const MOCK_COMPROMISE_RESPONSE = `[COMPROMISED: matching → mcq-vocabulary]
Question 1. The word "Happy" is closest in meaning to:
A. Sad
B. Large
C. Small
D. Angry

--- REASONING ---
ORIGINAL_TYPE: matching
CONVERTED_TYPE: mcq-vocabulary
PRESERVED: vocabulary pairs
LOST: column format
CONFIDENCE: high
TEACHER_NOTES: Review distractors for appropriateness`;

function okReply(text: string, model: ModelId = 'groq/qwen3.8-27b'): AiPortResult<string> {
    return {
        ok: true,
        data: text,
        text,
        meta: {
            provider: model.startsWith('groq/') ? 'groq' : model.startsWith('cf/') ? 'workers-ai' : 'gemini',
            model,
            taskVersion: 1,
            attempts: [{ model, outcome: 'ok' }],
        },
    };
}

function unavailableReply(): AiPortResult<string> {
    return {
        ok: false,
        error: 'unavailable',
        status: 503,
        meta: { attempts: [] },
    };
}

function makeEntry(type: string, canCompromise: boolean, sectionIndex = 0): UnsupportedTypeEntry {
    return { type: type as UnsupportedTypeEntry['type'], sectionIndex, canCompromise };
}

// ── Tests ─────────────────────────────────────────────────────

describe('executeCompromiseStep', () => {
    // ── Uncompromisable Skips ──────────────────────────────

    it('skips listening sections with teacher warning', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn();

        const result = await executeCompromiseStep(
            [makeEntry('listening', false)],
            'some text', 'original', session, callGateway,
        );

        expect(result.skippedSections).toHaveLength(1);
        expect(result.skippedSections[0]!.type).toBe('listening');
        expect(result.skippedSections[0]!.reason).toContain('audio');
        expect(callGateway).not.toHaveBeenCalled();
    });

    it('skips speaking sections with teacher warning', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn();

        const result = await executeCompromiseStep(
            [makeEntry('speaking', false)],
            'some text', 'original', session, callGateway,
        );

        expect(result.skippedSections).toHaveLength(1);
        expect(result.skippedSections[0]!.reason).toContain('oral');
    });

    it('skips essay sections with teacher warning', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn();

        const result = await executeCompromiseStep(
            [makeEntry('essay', false)],
            'some text', 'original', session, callGateway,
        );

        expect(result.skippedSections).toHaveLength(1);
        expect(result.skippedSections[0]!.reason).toContain('manual grading');
    });

    it('skips composition sections with teacher warning', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn();

        const result = await executeCompromiseStep(
            [makeEntry('composition', false)],
            'some text', 'original', session, callGateway,
        );

        expect(result.skippedSections).toHaveLength(1);
        expect(result.skippedSections[0]!.reason).toContain('manual grading');
    });

    // ── Compromise Routes ─────────────────────────────────

    it('compromises matching → mcq-vocabulary', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn().mockResolvedValue(okReply(MOCK_COMPROMISE_RESPONSE));

        const result = await executeCompromiseStep(
            [makeEntry('matching', true)],
            'Match column A with B', 'original text', session, callGateway,
        );

        expect(result.compromisedSections).toHaveLength(1);
        expect(result.compromisedSections[0]!.originalType).toBe('matching');
        expect(result.compromisedSections[0]!.convertedType).toBe('mcq-vocabulary');
        expect(callGateway).toHaveBeenCalledWith(
            { route: 'matching', sectionText: 'Match column A with B', originalContextLength: 'original text'.length },
            [],
        );
    });

    it('compromises true-false → reading-comprehension', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn().mockResolvedValue(okReply(MOCK_COMPROMISE_RESPONSE));

        const result = await executeCompromiseStep(
            [makeEntry('true-false', true)],
            'Statement: True or False', 'original', session, callGateway,
        );

        expect(result.compromisedSections).toHaveLength(1);
        expect(result.compromisedSections[0]!.convertedType).toBe('reading-comprehension');
    });

    it('compromises translation → sentence-rewrite', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn().mockResolvedValue(okReply(MOCK_COMPROMISE_RESPONSE));

        const result = await executeCompromiseStep(
            [makeEntry('translation', true)],
            'Dịch câu sau', 'original', session, callGateway,
        );

        expect(result.compromisedSections).toHaveLength(1);
        expect(result.compromisedSections[0]!.convertedType).toBe('sentence-rewrite');
    });

    // ── Mixed Processing ──────────────────────────────────

    it('handles mix of compromisable and uncompromisable types', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn().mockResolvedValue(okReply(MOCK_COMPROMISE_RESPONSE));

        const result = await executeCompromiseStep(
            [
                makeEntry('listening', false, 0),
                makeEntry('matching', true, 1),
                makeEntry('speaking', false, 2),
            ],
            'Section text', 'original', session, callGateway,
        );

        expect(result.skippedSections).toHaveLength(2);
        expect(result.compromisedSections).toHaveLength(1);
        expect(result.skippedSections.map(s => s.type)).toContain('listening');
        expect(result.skippedSections.map(s => s.type)).toContain('speaking');
    });

    // ── Failure Handling ──────────────────────────────────

    it('falls back to raw-text-fallback when gateway returns unavailable for all routes', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn().mockResolvedValue(unavailableReply());

        const result = await executeCompromiseStep(
            [makeEntry('matching', true)],
            'Match column A with B', 'original', session, callGateway,
        );

        expect(result.compromisedSections).toHaveLength(1);
        expect(result.compromisedSections[0]!.convertedType).toBe('raw-text-fallback');
        expect(result.compromisedSections[0]!.reasoning.teacherNotes).toContain('could not be auto-converted');
        expect(result.skippedSections).toHaveLength(0);
    });

    // ── Empty Input ───────────────────────────────────────

    it('returns empty results when no unsupported types', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn();

        const result = await executeCompromiseStep(
            [], 'text', 'original', session, callGateway,
        );

        expect(result.compromisedSections).toHaveLength(0);
        expect(result.skippedSections).toHaveLength(0);
        expect(callGateway).not.toHaveBeenCalled();
    });

    // ── Picture Description Split ─────────────────────────

    it('routes picture-description-open (no options) to skip', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn();

        const result = await executeCompromiseStep(
            [makeEntry('picture-description', true)],
            'Describe the picture below.',
            'original', session, callGateway,
        );

        expect(result.skippedSections).toHaveLength(1);
        expect(result.skippedSections[0]!.reason).toContain('auto-graded');
        expect(callGateway).not.toHaveBeenCalled();
    });

    it('routes picture-description with MCQ options to compromise', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn().mockResolvedValue(okReply(MOCK_COMPROMISE_RESPONSE));

        const result = await executeCompromiseStep(
            [makeEntry('picture-description', true)],
            'Look at the picture.\nA. Something\nB. Other',
            'original', session, callGateway,
        );

        expect(result.compromisedSections).toHaveLength(1);
        expect(result.compromisedSections[0]!.convertedType).toBe('mcq-sign-notice');
    });

    // ── Alternate Strategy (FR-11 Task 5.2) ───────────────

    it('matching → primary fails → alternate (verb-form) succeeds with fresh exclude list', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn().mockImplementation(async (input) => {
            if (input.route === 'matching') return unavailableReply();
            return okReply(MOCK_COMPROMISE_RESPONSE);
        });

        const result = await executeCompromiseStep(
            [makeEntry('matching', true)],
            'Match: 1. library - A. a place to borrow books',
            'original', session, callGateway,
        );

        expect(result.compromisedSections).toHaveLength(1);
        expect(result.compromisedSections[0]!.convertedType).toBe('verb-form');
        expect(result.skippedSections).toHaveLength(0);
        expect(callGateway).toHaveBeenNthCalledWith(1, expect.objectContaining({ route: 'matching' }), []);
        expect(callGateway).toHaveBeenNthCalledWith(2, expect.objectContaining({ route: 'matching-alt' }), []);
    });

    it('true-false → both strategies fail → raw-text-fallback created', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn().mockResolvedValue(unavailableReply());

        const result = await executeCompromiseStep(
            [makeEntry('true-false', true)],
            'Question 1. The earth is round.\nTrue / False',
            'original', session, callGateway,
        );

        expect(result.compromisedSections).toHaveLength(1);
        expect(result.compromisedSections[0]!.convertedType).toBe('raw-text-fallback');
        expect(result.compromisedSections[0]!.extractedQuestions).toBeDefined();
        expect(result.compromisedSections[0]!.extractedQuestions!.length).toBeGreaterThanOrEqual(1);
        expect(result.skippedSections).toHaveLength(0);
    });

    it('listening → skipped (no fallback, just warning)', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn();

        const result = await executeCompromiseStep(
            [makeEntry('listening', false)],
            'Listen to the audio clip.',
            'original', session, callGateway,
        );

        expect(result.compromisedSections).toHaveLength(0);
        expect(result.skippedSections).toHaveLength(1);
        expect(result.skippedSections[0]!.reason).toContain('audio');
    });

    it('raw-text-fallback preserves original section text', async () => {
        const session = createRetrySession();
        const callGateway: CompromiseGatewayCallFn = vi.fn().mockResolvedValue(unavailableReply());
        const sectionText = 'Question 1. What is your name?\nQuestion 2. How old are you?';

        const result = await executeCompromiseStep(
            [makeEntry('gap-fill-open', true)],
            sectionText, 'original', session, callGateway,
        );

        expect(result.compromisedSections).toHaveLength(1);
        const section = result.compromisedSections[0]!;
        expect(section.convertedType).toBe('raw-text-fallback');
        expect(section.convertedText).toBe(sectionText);
        expect(section.extractedQuestions).toHaveLength(2);
    });
});

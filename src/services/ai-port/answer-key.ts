import type {
  AnswerKeyInferInput,
  AnswerKeyParseInput,
  SuggestAlternativesInput,
} from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import {
  run,
  type AiPortResult,
  type OutputValidatorResult,
} from './client';

export interface ParsedAnswerKeyResult {
  readonly answerKey: Record<number, string | string[]>;
  readonly confidence: number;
}

export interface InferredAnswerKeyResult {
  readonly answerKey: Record<number, string>;
  readonly confidence: number;
}

export interface SuggestedAlternative {
  readonly answer: string;
  readonly confidence: number;
}

export interface AnswerKeyPortCallOptions {
  readonly signal?: AbortSignal;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clampConfidence(value: unknown, fallback: number): OutputValidatorResult<number> {
  if (value === undefined) {
    return { ok: true, value: fallback };
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, message: 'confidence must be a finite number' };
  }
  return {
    ok: true,
    value: Math.max(0, Math.min(100, Math.round(value))),
  };
}

function normalizeAnswerValue(raw: unknown): string | null {
  if (typeof raw === 'string') {
    return raw.trim();
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return String(raw);
  }
  return null;
}

function normalizeParsedAnswerValue(raw: unknown): string | string[] | null {
  if (!Array.isArray(raw)) return normalizeAnswerValue(raw);
  if (raw.length === 0 || raw.some((answer) => typeof answer !== 'string' || !answer.trim())) {
    return null;
  }
  return raw.map((answer) => answer.trim());
}

function parseQuestionNumberKey(rawKey: string): number | null {
  const match = /^(?:q\.?\s*)?(\d+)$/i.exec(rawKey.trim());
  if (!match) {
    return null;
  }
  const questionNumber = Number(match[1]);
  return Number.isSafeInteger(questionNumber) && questionNumber >= 1 ? questionNumber : null;
}

export function validateParsedAnswerKey(
  parsed: unknown,
  bounds: { readonly startQuestion: number; readonly endQuestion: number },
): OutputValidatorResult<ParsedAnswerKeyResult> {
  if (!isPlainObject(parsed)) {
    return { ok: false, message: 'Parsed answer key response must be a JSON object' };
  }

  const rawMap = parsed.answerKey !== undefined ? parsed.answerKey : parsed.answers;
  if (!isPlainObject(rawMap)) {
    return { ok: false, message: 'Response must contain an answerKey or answers object' };
  }

  const confidenceResult = clampConfidence(parsed.confidence, 80);
  if (!confidenceResult.ok) {
    return confidenceResult;
  }

  const entries = Object.entries(rawMap);
  const answerKey: ParsedAnswerKeyResult['answerKey'] = {};

  for (const [rawKey, rawVal] of entries) {
    const normalizedVal = normalizeParsedAnswerValue(rawVal);
    if (normalizedVal === null) {
      return { ok: false, message: `Invalid answer value for key "${rawKey}"` };
    }
    const questionNumber = parseQuestionNumberKey(rawKey);
    if (questionNumber === null) {
      continue;
    }
    if (
      questionNumber >= bounds.startQuestion
      && questionNumber <= bounds.endQuestion
      && normalizedVal.length > 0
    ) {
      answerKey[questionNumber] = normalizedVal;
    }
  }

  if (entries.length > 0 && Object.keys(answerKey).length === 0) {
    return {
      ok: false,
      message: `No valid answers found within questions ${bounds.startQuestion}-${bounds.endQuestion}`,
    };
  }

  return {
    ok: true,
    value: {
      answerKey,
      confidence: confidenceResult.value,
    },
  };
}

export function validateInferredAnswerKey(
  parsed: unknown,
  expectedQuestionNumbers?: readonly number[],
): OutputValidatorResult<InferredAnswerKeyResult> {
  if (!isPlainObject(parsed)) {
    return { ok: false, message: 'Inferred answer key response must be a JSON object' };
  }

  const rawMap = parsed.answerKey !== undefined ? parsed.answerKey : parsed.answers;
  if (!isPlainObject(rawMap)) {
    return { ok: false, message: 'Response must contain an answerKey object' };
  }

  const confidenceResult = clampConfidence(parsed.confidence, 80);
  if (!confidenceResult.ok) {
    return confidenceResult;
  }

  const allowedNumbers = expectedQuestionNumbers ? new Set(expectedQuestionNumbers) : null;
  const entries = Object.entries(rawMap);
  const answerKey: Record<number, string> = {};

  for (const [rawKey, rawVal] of entries) {
    const normalizedVal = normalizeAnswerValue(rawVal);
    if (normalizedVal === null) {
      return { ok: false, message: `Invalid inferred answer value for key "${rawKey}"` };
    }
    const questionNumber = parseQuestionNumberKey(rawKey);
    if (questionNumber === null) {
      continue;
    }
    if (allowedNumbers && !allowedNumbers.has(questionNumber)) {
      continue;
    }
    if (normalizedVal.length > 0) {
      answerKey[questionNumber] = normalizedVal;
    }
  }

  if (entries.length > 0 && Object.keys(answerKey).length === 0) {
    return {
      ok: false,
      message: 'Inferred answers did not match any requested questions',
    };
  }

  return {
    ok: true,
    value: {
      answerKey,
      confidence: confidenceResult.value,
    },
  };
}

export function validateSuggestedAlternatives(
  parsed: unknown,
  existingAnswers: readonly string[] = [],
): OutputValidatorResult<SuggestedAlternative[]> {
  let rawList: unknown[];
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (isPlainObject(parsed) && Array.isArray(parsed.suggestions)) {
    rawList = parsed.suggestions;
  } else {
    return {
      ok: false,
      message: 'Suggestions response must be an array or an object with a suggestions array',
    };
  }

  const seen = new Set<string>(
    existingAnswers
      .map((answer) => answer.trim().toLowerCase())
      .filter(Boolean),
  );
  const suggestions: SuggestedAlternative[] = [];

  for (const item of rawList) {
    if (!isPlainObject(item) || typeof item.answer !== 'string') {
      return { ok: false, message: 'Each suggestion must be an object with a string answer' };
    }
    const { confidence } = item;
    if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 100) {
      return { ok: false, message: 'Each suggestion must have a finite confidence between 0 and 100' };
    }

    const answer = item.answer.trim();
    if (!answer) {
      continue;
    }
    const key = answer.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    suggestions.push({
      answer,
      confidence,
    });
  }

  return {
    ok: true,
    value: suggestions,
  };
}

export function formatAnswerKeyPortError(
  result: Extract<AiPortResult<unknown>, { ok: false }>,
  fallbackMessage = 'AI request failed. Please enter answers manually.',
): string {
  switch (result.error) {
    case 'rate_limited':
      return result.retryAfter
        ? `AI service is busy. Please wait ${result.retryAfter}s and try again, or enter answers manually.`
        : 'AI service is temporarily rate-limited. Please try again shortly or enter answers manually.';
    case 'too_large':
      return 'The text is too large for AI processing. Please shorten it or enter answers manually.';
    case 'truncated':
      return 'AI response was cut off before finishing. Please enter answers manually.';
    case 'invalid_output':
      return 'AI returned an unexpected format. Please check your input or enter answers manually.';
    case 'blocked':
      return 'AI could not complete this request. Please enter answers manually.';
    case 'denied':
      return 'You do not have permission to use this AI tool.';
    case 'invalid_request':
      return 'Invalid input provided for AI processing. Please check your input and try again.';
    case 'unavailable':
      return 'AI service is currently unavailable. Please enter answers manually.';
    default:
      return fallbackMessage;
  }
}

/**
 * Parse raw pasted answer key text via `answerKey.parse` (no automatic retry loop per §6).
 */
export async function parseAnswerKeyViaPort(
  input: AnswerKeyParseInput,
  opts: AnswerKeyPortCallOptions = {},
): Promise<AiPortResult<ParsedAnswerKeyResult>> {
  return run<ParsedAnswerKeyResult>('answerKey.parse', input, {
    responseFormat: 'json',
    signal: opts.signal,
    validate: (parsed) => validateParsedAnswerKey(parsed, {
      startQuestion: input.startQuestion,
      endQuestion: input.endQuestion,
    }),
  });
}

/**
 * Infer answers from passage content and questions via `answerKey.infer` (no automatic retry loop per §6).
 */
export async function inferAnswerKeyViaPort(
  input: AnswerKeyInferInput,
  opts: AnswerKeyPortCallOptions = {},
): Promise<AiPortResult<InferredAnswerKeyResult>> {
  const expectedNumbers = input.questions.map((q) => q.number);
  return run<InferredAnswerKeyResult>('answerKey.infer', input, {
    responseFormat: 'json',
    signal: opts.signal,
    validate: (parsed) => validateInferredAnswerKey(parsed, expectedNumbers),
  });
}

/**
 * Suggest alternative answers for THCS fill-in/writing blocks via `answerKey.suggestAlternatives`
 * (no automatic retry loop per §6).
 */
export async function suggestAlternativesViaPort(
  input: SuggestAlternativesInput,
  opts: AnswerKeyPortCallOptions = {},
): Promise<AiPortResult<SuggestedAlternative[]>> {
  return run<SuggestedAlternative[]>('answerKey.suggestAlternatives', input, {
    responseFormat: 'json',
    signal: opts.signal,
    validate: (parsed) => validateSuggestedAlternatives(parsed, input.existingAnswers),
  });
}

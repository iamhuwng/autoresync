import type { z } from 'zod';
import {
  WRITING_SUGGESTION_GRAMMAR_FAMILIES,
  WRITING_SUGGESTION_VOCABULARY_FAMILIES,
  gradeOutput,
  progressiveOutput,
  suggestionOutput,
  type GradeInput,
  type ProgressiveInput,
  type SuggestionInput,
} from '../../../cloudflare/src/ai-gateway/tasks/learning.ts';
import type { FormativeInput } from '../../../cloudflare/src/ai-gateway/tasks/formative.ts';
import type { ListeningImportInput } from '../../../cloudflare/src/ai-gateway/tasks/app-wide.ts';
import { run, type AiPortResult, type OutputValidatorResult } from './client';

export type WritingGradeResult = z.infer<typeof gradeOutput>;
export type ProgressiveFeedbackResult = z.infer<typeof progressiveOutput>;
export type WritingSuggestionsResult = z.infer<typeof suggestionOutput>;

type WritingSuggestionFindingResult = WritingSuggestionsResult['findings'][number];
type WritingSuggestionIssueFamily = WritingSuggestionFindingResult['issueFamily'];

const GRAMMAR_FAMILY_SET = new Set<string>(WRITING_SUGGESTION_GRAMMAR_FAMILIES);
const VOCABULARY_FAMILY_SET = new Set<string>(WRITING_SUGGESTION_VOCABULARY_FAMILIES);
const DEFAULT_SUGGESTION_CONFIDENCE = 50;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeSuggestionConfidence(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.min(100, Math.round(value)));
  }
  return DEFAULT_SUGGESTION_CONFIDENCE;
}

function normalizeSuggestionFinding(raw: unknown): WritingSuggestionFindingResult | null {
  if (!isPlainObject(raw)) {
    return null;
  }

  const rawFamily = typeof raw.issueFamily === 'string' ? raw.issueFamily.trim().toLowerCase() : '';
  let focus: WritingSuggestionFindingResult['focus'];
  if (GRAMMAR_FAMILY_SET.has(rawFamily)) {
    focus = 'grammar';
  } else if (VOCABULARY_FAMILY_SET.has(rawFamily)) {
    focus = 'vocabulary-expression';
  } else {
    return null;
  }
  const issueFamily = rawFamily as WritingSuggestionIssueFamily;

  const rawKind = typeof raw.kind === 'string' ? raw.kind.trim().toLowerCase() : '';
  if (rawKind !== 'comment' && rawKind !== 'correction') {
    return null;
  }
  const kind: WritingSuggestionFindingResult['kind'] = rawKind;

  if (
    typeof raw.sentenceIndex !== 'number'
    || !Number.isInteger(raw.sentenceIndex)
    || raw.sentenceIndex < 0
    || raw.sentenceIndex > 10000
  ) {
    return null;
  }

  if (typeof raw.anchorText !== 'string' || raw.anchorText.length > 2000 || !raw.anchorText.trim()) {
    return null;
  }

  if (typeof raw.title !== 'string') {
    return null;
  }
  const title = raw.title.trim().slice(0, 300);
  if (!title) {
    return null;
  }

  if (typeof raw.reason !== 'string') {
    return null;
  }
  const reason = raw.reason.trim().slice(0, 2000);
  if (!reason) {
    return null;
  }

  let replacementText: string | undefined;
  if (raw.replacementText === undefined || raw.replacementText === null) {
    replacementText = undefined;
  } else if (typeof raw.replacementText === 'string') {
    const trimmed = raw.replacementText.trim();
    if (!trimmed) {
      replacementText = undefined;
    } else if (trimmed.length > 1000) {
      return null;
    } else {
      replacementText = trimmed;
    }
  } else {
    return null;
  }

  if (kind === 'correction' && !replacementText) {
    return null;
  }

  return {
    focus,
    kind,
    sentenceIndex: raw.sentenceIndex,
    anchorText: raw.anchorText,
    issueFamily,
    title,
    reason,
    confidence: normalizeSuggestionConfidence(raw.confidence),
    ...(replacementText !== undefined ? { replacementText } : {}),
  };
}

export function validateWritingSuggestionsOutput(
  value: unknown,
  maxFindings: number,
): OutputValidatorResult<WritingSuggestionsResult> {
  if (!isPlainObject(value) || !Array.isArray(value.findings)) {
    return { ok: false, message: 'Writing suggestions response must contain a findings array' };
  }

  const validFindings: WritingSuggestionFindingResult[] = [];
  for (const rawFinding of value.findings) {
    const normalized = normalizeSuggestionFinding(rawFinding);
    if (normalized) {
      validFindings.push(normalized);
    }
  }

  if (value.findings.length > 0 && validFindings.length === 0) {
    return { ok: false, message: 'Writing suggestions response contained no valid findings' };
  }

  const cap = Number.isInteger(maxFindings) && maxFindings > 0 ? maxFindings : 64;
  return {
    ok: true,
    value: {
      findings: validFindings.slice(0, cap),
      hasMorePotential: typeof value.hasMorePotential === 'boolean' ? value.hasMorePotential : false,
    },
  };
}

function validate<T>(schema: z.ZodType<T>) {
  return (value: unknown): OutputValidatorResult<T> => {
    const result = schema.safeParse(value);
    return result.success ? { ok: true, value: result.data } : { ok: false };
  };
}

export function runWritingGrade(input: GradeInput, signal = AbortSignal.timeout(60000)) {
  return run('thcs.writing.grade', input, { responseFormat: 'json', signal, validate: validate(gradeOutput) });
}

export function runWritingSuggestions(input: SuggestionInput, signal = AbortSignal.timeout(90000)) {
  return run('writing.suggestions', input, {
    responseFormat: 'json',
    signal,
    validate: (value) => validateWritingSuggestionsOutput(value, input.maxFindings),
  });
}

export function runFormativeFeedback<T>(input: FormativeInput,
  validate: (value: unknown) => OutputValidatorResult<T>, signal = AbortSignal.timeout(90000)) {
  return run<T>('feedback.formative', input, { responseFormat: 'json', signal, validate });
}

export function runProgressiveFeedback(input: ProgressiveInput, signal = AbortSignal.timeout(60000)) {
  return run('feedback.progressive', input, { responseFormat: 'json', signal, validate: validate(progressiveOutput) });
}

export function runListeningImport(input: ListeningImportInput, signal?: AbortSignal): Promise<AiPortResult<string>> {
  return run('listening.import', input, { responseFormat: 'text', signal });
}

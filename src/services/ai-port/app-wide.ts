import { run, type AiPortResult, type OutputValidatorResult } from './client';

export interface WritingGradeResult { readonly score: number; readonly feedback: string }
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function validateWritingGrade(value: unknown): OutputValidatorResult<WritingGradeResult> {
  if (!object(value) || typeof value.score !== 'number' || !Number.isFinite(value.score) || typeof value.feedback !== 'string') return { ok: false, message: 'Writing grade must contain score and feedback' };
  return { ok: true, value: { score: Math.max(0, Math.min(100, Math.round(value.score))), feedback: value.feedback.trim() } };
}
export function runWritingGrade(input: Record<string, unknown>, signal?: AbortSignal): Promise<AiPortResult<WritingGradeResult>> { return run('thcs.writing.grade', input, { responseFormat: 'json', signal, validate: validateWritingGrade }); }
export function runWritingSuggestions<T = unknown>(input: Record<string, unknown>, validate?: (value: unknown) => OutputValidatorResult<T>, signal?: AbortSignal): Promise<AiPortResult<T>> { return run<T>('writing.suggestions', input, { responseFormat: 'json', signal, validate }); }
export function runFormativeFeedback<T = unknown>(input: Record<string, unknown>, validate?: (value: unknown) => OutputValidatorResult<T>, signal?: AbortSignal): Promise<AiPortResult<T>> { return run<T>('feedback.formative', input, { responseFormat: 'json', signal, validate }); }
export interface ProgressiveFeedbackResult { readonly summary: string; readonly progression: string; readonly regression: string; readonly repetition: string; readonly advice: string }
function validateProgressive(value: unknown): OutputValidatorResult<ProgressiveFeedbackResult> {
  if (!object(value)) return { ok: false, message: 'Progressive feedback must be an object' };
  const fields = ['summary', 'progression', 'regression', 'repetition', 'advice'] as const;
  if (fields.some((field) => typeof value[field] !== 'string')) return { ok: false, message: 'Progressive feedback fields are invalid' };
  return { ok: true, value: Object.fromEntries(fields.map((field) => [field, String(value[field]).trim()])) as unknown as ProgressiveFeedbackResult };
}
export function runProgressiveFeedback(input: Record<string, unknown>, signal?: AbortSignal): Promise<AiPortResult<ProgressiveFeedbackResult>> { return run('feedback.progressive', input, { responseFormat: 'json', signal, validate: validateProgressive }); }
export function runListeningImport(input: Record<string, unknown>, signal?: AbortSignal): Promise<AiPortResult<string>> { return run('listening.import', input, { responseFormat: 'text', signal }); }

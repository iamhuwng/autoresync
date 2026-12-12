import type { z } from 'zod';
import {
  gradeOutput, progressiveOutput, suggestionOutput,
  type GradeInput, type ProgressiveInput, type SuggestionInput,
} from '../../../cloudflare/src/ai-gateway/tasks/learning.ts';
import type { FormativeInput } from '../../../cloudflare/src/ai-gateway/tasks/formative.ts';
import type { ListeningImportInput } from '../../../cloudflare/src/ai-gateway/tasks/app-wide.ts';
import { run, type AiPortResult, type OutputValidatorResult } from './client';

export type WritingGradeResult = z.infer<typeof gradeOutput>;
export type ProgressiveFeedbackResult = z.infer<typeof progressiveOutput>;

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
    responseFormat: 'json', signal, validate: validate(suggestionOutput.refine(
      value => value.findings.length <= input.maxFindings,
    )),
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

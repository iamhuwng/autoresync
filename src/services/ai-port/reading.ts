import {
  readingPassagesTask,
  readingQuestionsTask,
  type ReadingExtractionInput,
} from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import type { AIPassagesOnlyResult, AIQuestionsAndAnswersResult } from '../ai/ai.service';
import {
  normalizeAnswer,
  normalizeQuestionType,
  validatePassagesOnly,
  validateQuestionsAndAnswers,
} from '../ai/response.validator';
import { aiPort, type AiPortResult, type AiPortRunOptions, type OutputValidatorResult } from './client';

type ReadingPortOptions = Pick<AiPortRunOptions, 'gatewaySession'>;

function validatePassages(parsed: unknown): OutputValidatorResult<AIPassagesOnlyResult> {
  const result = validatePassagesOnly(parsed);
  return result.success ? { ok: true, value: result.data } : { ok: false, message: result.error };
}

function validateQuestions(parsed: unknown): OutputValidatorResult<AIQuestionsAndAnswersResult> {
  const result = validateQuestionsAndAnswers(parsed);
  if (!result.success) return { ok: false, message: result.error };

  return {
    ok: true,
    value: {
      ...result.data,
      questions: result.data.questions.map((question) => ({
        ...question,
        type: normalizeQuestionType(question.type),
        answer: normalizeAnswer(question.answer, question.type),
      })),
    },
  };
}

export function runReadingPassagesViaPort(
  text: string,
  options?: ReadingPortOptions,
): Promise<AiPortResult<AIPassagesOnlyResult>> {
  return aiPort.run(readingPassagesTask.id, { text } satisfies ReadingExtractionInput, {
    ...options,
    responseFormat: readingPassagesTask.responseFormat,
    validate: validatePassages,
  });
}

export function runReadingQuestionsViaPort(
  text: string,
  options?: ReadingPortOptions,
): Promise<AiPortResult<AIQuestionsAndAnswersResult>> {
  return aiPort.run(readingQuestionsTask.id, { text } satisfies ReadingExtractionInput, {
    ...options,
    responseFormat: readingQuestionsTask.responseFormat,
    validate: validateQuestions,
  });
}

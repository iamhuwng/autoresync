import { listeningImportTask, listeningPdfOcrTask } from './app-wide.ts';
export { listeningImportTask, listeningPdfOcrTask } from './app-wide.ts';
export type { ListeningImportInput, ListeningPdfOcrInput } from './app-wide.ts';
import type { TaskDefinition } from './types.ts';
import {
  answerKeyInferTask,
  answerKeyParseTask,
  answerKeySuggestAlternativesTask,
} from './answer-key.ts';
import { readingPassagesTask, readingQuestionsTask } from './reading.ts';
import {
  thcsAnswerInferenceTask,
  thcsCompromiseTask,
  thcsRepairTask,
} from './thcs.ts';
import {
  formativeFeedbackTask,
  progressiveFeedbackTask,
  thcsWritingGradeTask,
  writingSuggestionsTask,
} from './learning.ts';

export {
  answerKeyInferTask,
  answerKeyParseTask,
  answerKeySuggestAlternativesTask,
} from './answer-key.ts';
export { readingPassagesTask, readingQuestionsTask } from './reading.ts';
export {
  formativeFeedbackTask,
  progressiveFeedbackTask,
  thcsWritingGradeTask,
  writingSuggestionsTask,
} from './learning.ts';
export type { ReadingExtractionInput } from './reading.ts';

export {
  THCS_COMPROMISE_TEMPLATES,
  isKnownThcsCompromiseRoute,
  thcsAnswerInferenceTask,
  thcsCompromiseTask,
  thcsRepairTask,
} from './thcs.ts';

export type {
  AnswerKeyInferInput,
  AnswerKeyInferQuestion,
  AnswerKeyParseInput,
  SuggestAlternativesContext,
  SuggestAlternativesInput,
  SuggestAlternativesQuestionType,
} from './answer-key.ts';

export type {
  ThcsAnswerInferenceInput,
  ThcsAnswerInferenceOption,
  ThcsAnswerInferenceQuestion,
  ThcsAnswerInferenceSection,
  ThcsCompromiseInput,
  ThcsCompromiseRoute,
  ThcsCompromiseTemplate,
  ThcsRepairDefectInput,
  ThcsRepairInput,
  ThcsRepairScope,
} from './thcs.ts';

export type {
  AiRunErrorCode,
  AiRunErrorResponse,
  AiRunMetaError,
  AiRunMetaSuccess,
  AiRunResponse,
  AiRunSuccessResponse,
  AiUserRole,
  AttemptOutcome,
  AttemptRecord,
  PromptImage,
  RenderedPrompt,
  ResponseFormat,
  TaskDefinition,
  TaskInputValidationResult,
  TokenUsage,
} from './types.ts';


export {
  INBOUND_MAX_BYTES,
  INBOUND_MULTIMODAL_MAX_BYTES,
  MODEL_IDS,
  RELAY_MAX_BYTES,
  TOKENS_PER_BYTE,
  isKnownModelId,
  models,
  routes,
  utf8ByteLength,
} from './routing.ts';

export type {
  DailyResetWindow,
  ModelId,
  ModelProfile,
  ProviderName,
  RouteName,
} from './routing.ts';

/**
 * Named v1 task registry.
 * Populated incrementally in Slices 3 (answerKey.*), 4 (thcs.*), and 5 (reading.*).
 */
export const TASK_REGISTRY: Readonly<Record<string, TaskDefinition<unknown>>> = Object.freeze({
  [answerKeyParseTask.id]: answerKeyParseTask as TaskDefinition<unknown>,
  [answerKeyInferTask.id]: answerKeyInferTask as TaskDefinition<unknown>,
  [answerKeySuggestAlternativesTask.id]: answerKeySuggestAlternativesTask as TaskDefinition<unknown>,
  [thcsRepairTask.id]: thcsRepairTask as TaskDefinition<unknown>,
  [thcsCompromiseTask.id]: thcsCompromiseTask as TaskDefinition<unknown>,
  [thcsAnswerInferenceTask.id]: thcsAnswerInferenceTask as TaskDefinition<unknown>,
  [readingPassagesTask.id]: readingPassagesTask as TaskDefinition<unknown>,
  [readingQuestionsTask.id]: readingQuestionsTask as TaskDefinition<unknown>,
  [thcsWritingGradeTask.id]: thcsWritingGradeTask as TaskDefinition<unknown>,
  [writingSuggestionsTask.id]: writingSuggestionsTask as TaskDefinition<unknown>,
  [formativeFeedbackTask.id]: formativeFeedbackTask as TaskDefinition<unknown>,
  [progressiveFeedbackTask.id]: progressiveFeedbackTask as TaskDefinition<unknown>,
  [listeningImportTask.id]: listeningImportTask as TaskDefinition<unknown>,
  [listeningPdfOcrTask.id]: listeningPdfOcrTask as TaskDefinition<unknown>,
});

export function getTask(
  taskId: string,
  registry: Readonly<Record<string, TaskDefinition<unknown>>> = TASK_REGISTRY,
): TaskDefinition<unknown> | null {
  if (!taskId || !Object.prototype.hasOwnProperty.call(registry, taskId)) {
    return null;
  }
  return registry[taskId] ?? null;
}

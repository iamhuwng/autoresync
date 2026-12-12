import type { RenderedPrompt, TaskDefinition, TaskInputValidationResult } from './types.ts';

type JsonRecord = Record<string, unknown>;

function isObject(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateObject<T extends JsonRecord>(raw: unknown, name: string): TaskInputValidationResult<T> {
  return isObject(raw) ? { ok: true, value: raw as T } : { ok: false, message: `${name} input must be an object` };
}

function prompt(system: string, input: JsonRecord): RenderedPrompt {
  return { system, user: JSON.stringify(input) };
}

const writingGradeSystem = 'Grade the supplied IELTS writing answer against the supplied model answers. Return ONLY valid JSON with numeric score 0-100 and a concise feedback string. Do not invent facts or mention providers.';
const writingSuggestionsSystem = 'Find useful, actionable writing corrections and improvements in the supplied essay. Return ONLY valid JSON matching the requested suggestion response shape. Preserve sentence text exactly where supplied.';
const formativeSystem = 'Generate formative learning feedback from the supplied grading result. Return ONLY valid JSON matching the requested feedback response shape. Explain mistakes accurately and preserve unanswered-answer state.';
const progressiveSystem = 'Generate progressive learning feedback from the supplied recent performance snapshots. Return ONLY valid JSON with keys summary, progression, regression, repetition, advice.';
const listeningSystem = 'Extract the supplied IELTS Listening part into the requested structured text. Return only the requested extraction text and preserve question numbering and answer-key evidence.';

export type AppWideTaskInput = JsonRecord;

export const thcsWritingGradeTask: TaskDefinition<AppWideTaskInput> = {
  id: 'thcs.writing.grade', version: 1, roles: ['student', 'teacher', 'super_admin'], route: 'light',
  responseFormat: 'json', minOutputTokens: 64, requestedOutputTokens: 2_048,
  validateInput: (raw) => validateObject<AppWideTaskInput>(raw, 'thcs.writing.grade'),
  buildPrompt: (input) => prompt(writingGradeSystem, input),
};

export const writingSuggestionsTask: TaskDefinition<AppWideTaskInput> = {
  id: 'writing.suggestions', version: 1, roles: ['student', 'teacher', 'super_admin'], route: 'light',
  responseFormat: 'json', minOutputTokens: 64, requestedOutputTokens: 4_096,
  validateInput: (raw) => validateObject<AppWideTaskInput>(raw, 'writing.suggestions'),
  buildPrompt: (input) => prompt(writingSuggestionsSystem, input),
};

export const formativeFeedbackTask: TaskDefinition<AppWideTaskInput> = {
  id: 'feedback.formative', version: 1, roles: ['student', 'teacher', 'super_admin'], route: 'heavyThenLight',
  responseFormat: 'json', minOutputTokens: 128, requestedOutputTokens: 8_192,
  validateInput: (raw) => validateObject<AppWideTaskInput>(raw, 'feedback.formative'),
  buildPrompt: (input) => prompt(formativeSystem, input),
};

export const progressiveFeedbackTask: TaskDefinition<AppWideTaskInput> = {
  id: 'feedback.progressive', version: 1, roles: ['student', 'teacher', 'super_admin'], route: 'light',
  responseFormat: 'json', minOutputTokens: 64, requestedOutputTokens: 2_048,
  validateInput: (raw) => validateObject<AppWideTaskInput>(raw, 'feedback.progressive'),
  buildPrompt: (input) => prompt(progressiveSystem, input),
};

export const aiStatusTask: TaskDefinition<AppWideTaskInput> = {
  id: 'ai.status', version: 1, roles: ['student', 'teacher', 'super_admin'], route: 'light',
  responseFormat: 'json', minOutputTokens: 16, requestedOutputTokens: 128,
  validateInput: (raw) => validateObject<AppWideTaskInput>(raw, 'ai.status'),
  buildPrompt: (input) => prompt('Return a JSON health summary for the AI service.', input),
};

export const listeningImportTask: TaskDefinition<AppWideTaskInput> = {
  id: 'listening.import', version: 1, roles: ['teacher', 'super_admin'], route: 'heavy',
  responseFormat: 'text', minOutputTokens: 128, requestedOutputTokens: 16_384,
  validateInput: (raw) => validateObject<AppWideTaskInput>(raw, 'listening.import'),
  buildPrompt: (input) => prompt(listeningSystem, input),
};

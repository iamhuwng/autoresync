import type { RenderedPrompt, TaskDefinition, TaskInputValidationResult } from './types.ts';

export interface AnswerKeyParseInput {
  readonly answerKeyText: string;
  readonly startQuestion: number;
  readonly endQuestion: number;
}

export interface AnswerKeyInferQuestion {
  readonly number: number;
  readonly questionText: string;
  readonly type?: string;
  readonly options?: readonly (string | { readonly label: string; readonly text: string })[];
  readonly labeledOptions?: Readonly<Record<string, string>>;
}

export interface AnswerKeyInferInput {
  readonly passagesText: string;
  readonly questions: readonly AnswerKeyInferQuestion[];
}

export type SuggestAlternativesQuestionType =
  | 'fill-in'
  | 'writing'
  | 'rewrite'
  | 'sentence-building'
  | (string & {});

export interface SuggestAlternativesContext {
  readonly sentenceTemplate?: string;
  readonly sentenceStarter?: string;
  readonly keyword?: string;
}

export interface SuggestAlternativesInput {
  readonly originalSentence: string;
  readonly existingAnswers: readonly string[];
  readonly questionType: SuggestAlternativesQuestionType;
  readonly context?: SuggestAlternativesContext;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function validateParseInput(raw: unknown): TaskInputValidationResult<AnswerKeyParseInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: 'Input must be an object' };
  }
  if (typeof raw.answerKeyText !== 'string' || raw.answerKeyText.trim().length === 0) {
    return { ok: false, message: 'answerKeyText must be a non-empty string' };
  }
  if (!isPositiveInteger(raw.startQuestion)) {
    return { ok: false, message: 'startQuestion must be an integer >= 1' };
  }
  if (!isPositiveInteger(raw.endQuestion) || raw.endQuestion < raw.startQuestion) {
    return { ok: false, message: 'endQuestion must be an integer >= startQuestion' };
  }
  return {
    ok: true,
    value: {
      answerKeyText: raw.answerKeyText.trim(),
      startQuestion: raw.startQuestion,
      endQuestion: raw.endQuestion,
    },
  };
}

function buildParsePrompt(input: AnswerKeyParseInput): RenderedPrompt {
  return {
    system:
      'You are an answer key parser. Extract question-number-to-answer mappings and return only a valid JSON object with no markdown fences or commentary.',
    user: `Extract the answer key for Questions ${input.startQuestion}-${input.endQuestion} from the text below.

ANSWER KEY (Questions ${input.startQuestion}-${input.endQuestion}):
"""
${input.answerKeyText}
"""

INSTRUCTIONS:
1. Map each question number in the range ${input.startQuestion} to ${input.endQuestion} to its exact answer.
2. Support numbered formats (1. A, Q1: TRUE, 1-A, | 1 | A |), line-by-line lists, and comma-separated lists (assign unnumbered sequential answers starting from ${input.startQuestion}).
3. Preserve exact answer text and casing where meaningful (e.g. TRUE, FALSE, NOT GIVEN, exact completion words).
4. Ignore any question numbers outside ${input.startQuestion}-${input.endQuestion}.
5. If no answers are found, return an empty "answerKey" object.
6. For a question with multiple correct selections, preserve them as an array of strings (e.g. ["B", "D"]). Use a string for a single answer.

OUTPUT (JSON object only, no markdown):
{
  "answerKey": {
    "${input.startQuestion}": "A"
  },
  "confidence": 95
}`,
  };
}

function normalizeLabeledOptions(
  raw: unknown,
): TaskInputValidationResult<Readonly<Record<string, string>>> {
  if (Array.isArray(raw)) {
    const normalized: Record<string, string> = {};
    for (let i = 0; i < raw.length; i += 1) {
      const item = raw[i];
      if (!isPlainObject(item) || typeof item.label !== 'string' || typeof item.text !== 'string') {
        return { ok: false, message: 'labeledOptions array entries must have string label and text' };
      }
      const label = item.label.trim() || String.fromCharCode(65 + i);
      normalized[label] = item.text.trim();
    }
    return { ok: true, value: normalized };
  }

  if (!isPlainObject(raw)) {
    return { ok: false, message: 'labeledOptions must be a record of string labels to option text' };
  }

  const normalized: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw)) {
    const label = key.trim();
    if (!label || typeof val !== 'string') {
      return { ok: false, message: 'labeledOptions keys must be non-empty and values must be strings' };
    }
    normalized[label] = val.trim();
  }
  return { ok: true, value: normalized };
}

function validateInferInput(raw: unknown): TaskInputValidationResult<AnswerKeyInferInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: 'Input must be an object' };
  }
  if (typeof raw.passagesText !== 'string' || raw.passagesText.trim().length === 0) {
    return { ok: false, message: 'passagesText must be a non-empty string' };
  }
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
    return { ok: false, message: 'questions must be a non-empty array' };
  }

  const questions: AnswerKeyInferQuestion[] = [];
  for (const item of raw.questions) {
    if (!isPlainObject(item)) {
      return { ok: false, message: 'Each question must be an object' };
    }
    if (!isPositiveInteger(item.number)) {
      return { ok: false, message: 'Each question number must be an integer >= 1' };
    }
    if (typeof item.questionText !== 'string' || item.questionText.trim().length === 0) {
      return { ok: false, message: 'Each question must have non-empty questionText' };
    }

    let type: string | undefined;
    if (item.type !== undefined) {
      if (typeof item.type !== 'string') {
        return { ok: false, message: 'question type must be a string when provided' };
      }
      const trimmedType = item.type.trim();
      if (trimmedType) type = trimmedType;
    }

    let options: AnswerKeyInferQuestion['options'];
    if (item.options !== undefined) {
      if (!Array.isArray(item.options)) {
        return { ok: false, message: 'question options must be an array when provided' };
      }
      const cleaned: NonNullable<AnswerKeyInferQuestion['options']>[number][] = [];
      for (const option of item.options) {
        if (typeof option === 'string' && option.trim()) {
          cleaned.push(option.trim());
        } else if (
          isPlainObject(option) && typeof option.label === 'string' && option.label.trim()
          && typeof option.text === 'string'
        ) {
          cleaned.push({ label: option.label.trim(), text: option.text.trim() });
        } else {
          return { ok: false, message: 'Each option must be a non-empty string or have a label and string text' };
        }
      }
      if (cleaned.length > 0) options = cleaned;
    }

    let labeledOptions: Readonly<Record<string, string>> | undefined;
    if (item.labeledOptions !== undefined) {
      const normalized = normalizeLabeledOptions(item.labeledOptions);
      if (!normalized.ok) {
        return normalized;
      }
      if (Object.keys(normalized.value).length > 0) {
        labeledOptions = normalized.value;
      }
    }

    questions.push({
      number: item.number,
      questionText: item.questionText.trim(),
      ...(type !== undefined ? { type } : {}),
      ...(options !== undefined ? { options } : {}),
      ...(labeledOptions !== undefined ? { labeledOptions } : {}),
    });
  }

  return {
    ok: true,
    value: {
      passagesText: raw.passagesText.trim(),
      questions,
    },
  };
}

function buildInferPrompt(input: AnswerKeyInferInput): RenderedPrompt {
  const questionsFormatted = input.questions
    .map((q) => {
      let text = `Q${q.number}: ${q.questionText}`;
      if (q.type) {
        text += ` [Type: ${q.type}]`;
      }

      const labeledEntries = q.labeledOptions ? Object.entries(q.labeledOptions) : [];
      if (labeledEntries.length > 0) {
        const formatted = labeledEntries
          .map(([label, optText]) => (optText ? `${label}. ${optText}` : label))
          .filter(Boolean);
        if (formatted.length > 0) {
          text += `\n   Options: ${formatted.join(' | ')}`;
        }
      } else if (q.options && q.options.length > 0) {
        const formatted = q.options.map((option) => {
          if (typeof option === 'string') return option;
          return option.text ? `${option.label}. ${option.text}` : option.label;
        });
        text += `\n   Options: ${formatted.join(' | ')}`;
      }
      return text;
    })
    .join('\n\n');

  return {
    system:
      'You are an expert test answer generator. Solve each question using the provided passage content and return only a valid JSON object with no markdown fences or commentary.',
    user: `Based on the passage content below, determine the CORRECT answers for each question.

**PASSAGE CONTENT:**
"""
${input.passagesText}
"""

**QUESTIONS TO ANSWER:**
${questionsFormatted}

**INSTRUCTIONS:**
1. Read the passage carefully
2. For each question, find the correct answer based on the passage content
3. For multiple-choice: Choose the best option (A, B, C, D, etc.)
4. For True/False/Not Given: Answer "TRUE", "FALSE", or "NOT GIVEN" based on passage
5. For Yes/No/Not Given: Answer "YES", "NO", or "NOT GIVEN" based on passage
6. For completion: Provide the exact word(s) from the passage that fill the blank
7. For matching: Provide the correct option letter/number
8. Be precise - use exact wording from passage where applicable

**OUTPUT (JSON object only, no markdown):**
{
  "answerKey": {
    "1": "A",
    "2": "TRUE",
    "3": "rivers"
  },
  "confidence": 85
}

Generate answers for ALL ${input.questions.length} questions listed above.`,
  };
}

function validateSuggestAlternativesInput(
  raw: unknown,
): TaskInputValidationResult<SuggestAlternativesInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: 'Input must be an object' };
  }
  if (typeof raw.originalSentence !== 'string' || raw.originalSentence.trim().length === 0) {
    return { ok: false, message: 'originalSentence must be a non-empty string' };
  }
  if (!Array.isArray(raw.existingAnswers) || raw.existingAnswers.some((item) => typeof item !== 'string')) {
    return { ok: false, message: 'existingAnswers must be an array of strings' };
  }
  if (typeof raw.questionType !== 'string' || raw.questionType.trim().length === 0) {
    return { ok: false, message: 'questionType must be a non-empty string' };
  }

  let context: SuggestAlternativesContext | undefined;
  if (raw.context !== undefined) {
    if (!isPlainObject(raw.context)) {
      return { ok: false, message: 'context must be an object when provided' };
    }
    const { sentenceTemplate, sentenceStarter, keyword } = raw.context;
    if (sentenceTemplate !== undefined && typeof sentenceTemplate !== 'string') {
      return { ok: false, message: 'context.sentenceTemplate must be a string when provided' };
    }
    if (sentenceStarter !== undefined && typeof sentenceStarter !== 'string') {
      return { ok: false, message: 'context.sentenceStarter must be a string when provided' };
    }
    if (keyword !== undefined && typeof keyword !== 'string') {
      return { ok: false, message: 'context.keyword must be a string when provided' };
    }
    const cleanedContext: {
      sentenceTemplate?: string;
      sentenceStarter?: string;
      keyword?: string;
    } = {};
    if (sentenceTemplate?.trim()) cleanedContext.sentenceTemplate = sentenceTemplate.trim();
    if (sentenceStarter?.trim()) cleanedContext.sentenceStarter = sentenceStarter.trim();
    if (keyword?.trim()) cleanedContext.keyword = keyword.trim();
    if (Object.keys(cleanedContext).length > 0) {
      context = cleanedContext;
    }
  }

  return {
    ok: true,
    value: {
      originalSentence: raw.originalSentence.trim(),
      existingAnswers: raw.existingAnswers.map((item) => item.trim()).filter(Boolean),
      questionType: raw.questionType.trim(),
      ...(context !== undefined ? { context } : {}),
    },
  };
}

function buildSuggestAlternativesPrompt(input: SuggestAlternativesInput): RenderedPrompt {
  const contextLines: string[] = [];
  if (input.context?.sentenceTemplate && input.context.sentenceTemplate !== input.originalSentence) {
    contextLines.push(`Sentence template: "${input.context.sentenceTemplate}".`);
  }
  if (input.context?.sentenceStarter) {
    contextLines.push(`Sentence starter: "${input.context.sentenceStarter}".`);
  }
  if (input.context?.keyword) {
    contextLines.push(`Keyword to use: "${input.context.keyword}".`);
  }

  const existingFormatted = input.existingAnswers.length > 0
    ? input.existingAnswers.map((a) => `"${a}"`).join(', ')
    : '(none yet)';

  const contextBlock = contextLines.length > 0 ? `\n${contextLines.join('\n')}` : '';

  return {
    system:
      'You are an English teacher. Suggest grammatically correct, semantically equivalent alternative answers and return only a valid JSON object with no markdown fences or commentary.',
    user: `Given this sentence: "${input.originalSentence}"
And these existing correct answers: ${existingFormatted}${contextBlock}

Suggest 2-3 additional plausible correct answers for a ${input.questionType} English grammar question.
Only suggest answers that are grammatically correct, semantically equivalent, and not duplicates of the existing answers.

Respond with a JSON object only (no markdown):
{
  "suggestions": [
    {"answer": "suggested answer", "confidence": 85}
  ]
}`,
  };
}

export const answerKeyParseTask: TaskDefinition<AnswerKeyParseInput> = Object.freeze({
  id: 'answerKey.parse',
  version: 1,
  roles: Object.freeze(['teacher', 'super_admin'] as const),
  route: 'light',
  responseFormat: 'json',
  minOutputTokens: 512,
  requestedOutputTokens: 4_096,
  validateInput: validateParseInput,
  buildPrompt: buildParsePrompt,
});

export const answerKeyInferTask: TaskDefinition<AnswerKeyInferInput> = Object.freeze({
  id: 'answerKey.infer',
  version: 1,
  roles: Object.freeze(['teacher', 'super_admin'] as const),
  route: 'heavyThenLight',
  responseFormat: 'json',
  minOutputTokens: 1_024,
  requestedOutputTokens: 8_192,
  validateInput: validateInferInput,
  buildPrompt: buildInferPrompt,
});

export const answerKeySuggestAlternativesTask: TaskDefinition<SuggestAlternativesInput> = Object.freeze({
  id: 'answerKey.suggestAlternatives',
  version: 1,
  roles: Object.freeze(['teacher', 'super_admin'] as const),
  route: 'light',
  responseFormat: 'json',
  minOutputTokens: 256,
  requestedOutputTokens: 2_048,
  validateInput: validateSuggestAlternativesInput,
  buildPrompt: buildSuggestAlternativesPrompt,
});

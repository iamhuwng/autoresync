import type { RenderedPrompt, TaskDefinition, TaskInputValidationResult } from './types.ts';

// ── Shared Types ──────────────────────────────────────────────

export type ThcsRepairScope = 'section' | 'document';

export interface ThcsRepairDefectInput {
  readonly code: string;
  readonly message: string;
}

export interface ThcsRepairInput {
  readonly scope: ThcsRepairScope;
  readonly text: string;
  readonly defects: readonly ThcsRepairDefectInput[];
}

export type ThcsCompromiseRoute =
  | 'matching'
  | 'true-false'
  | 'translation'
  | 'matching-headings'
  | 'gap-fill-open'
  | 'word-ordering'
  | 'picture-description-mcq'
  | 'matching-alt'
  | 'true-false-alt'
  | 'gap-fill-alt'
  | 'translation-alt'
  | 'word-ordering-alt';

export interface ThcsCompromiseTemplate {
  readonly sourceType: ThcsCompromiseRoute;
  readonly targetType: string;
  readonly instruction: string;
  readonly example: string;
  readonly constraint: string;
  readonly preserveFields: readonly string[];
}

export interface ThcsCompromiseInput {
  readonly route: ThcsCompromiseRoute;
  readonly sectionText: string;
  readonly originalContextLength: number;
}

export interface ThcsAnswerInferenceOption {
  readonly letter: string;
  readonly text: string;
}

export interface ThcsAnswerInferenceQuestion {
  readonly number: number;
  readonly text: string;
  readonly options: readonly ThcsAnswerInferenceOption[];
  /** Starts a new passage context for this question and the ones that follow it. */
  readonly passageContext?: string;
}

export interface ThcsAnswerInferenceSection {
  readonly name: string;
  readonly passageText?: string;
  readonly questions: readonly ThcsAnswerInferenceQuestion[];
}

export interface ThcsAnswerInferenceInput {
  readonly sections: readonly ThcsAnswerInferenceSection[];
}

// ── Helpers ───────────────────────────────────────────────────

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

// ── Task 1: thcs.repair ───────────────────────────────────────

const THCS_REPAIR_SYSTEM_MESSAGE =
  'You are a strict formatting repair assistant for Vietnamese THCS/THPT English tests. Fix ONLY the structural formatting issues listed without altering content, answers, or [TYPE: ...] tags. Return plain text only.';

function validateRepairInput(raw: unknown): TaskInputValidationResult<ThcsRepairInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: 'Input must be an object' };
  }
  if (raw.scope !== 'section' && raw.scope !== 'document') {
    return { ok: false, message: 'scope must be "section" or "document"' };
  }
  if (typeof raw.text !== 'string' || raw.text.trim().length === 0) {
    return { ok: false, message: 'text must be a non-empty string' };
  }
  if (!Array.isArray(raw.defects) || raw.defects.length === 0) {
    return { ok: false, message: 'defects must be a non-empty array' };
  }

  const defects: ThcsRepairDefectInput[] = [];
  for (const item of raw.defects) {
    if (
      !isPlainObject(item)
      || typeof item.code !== 'string'
      || item.code.trim().length === 0
      || typeof item.message !== 'string'
      || item.message.trim().length === 0
    ) {
      return { ok: false, message: 'Each defect must have non-empty string code and message' };
    }
    defects.push({
      code: item.code.trim(),
      message: item.message.trim(),
    });
  }

  return {
    ok: true,
    value: {
      scope: raw.scope,
      text: raw.text,
      defects,
    },
  };
}

function buildRepairPrompt(input: ThcsRepairInput): RenderedPrompt {
  const defectLines = input.defects
    .map((d, idx) => `${idx + 1}. [${d.code}] ${d.message}`)
    .join('\n');

  if (input.scope === 'section') {
    return {
      system: THCS_REPAIR_SYSTEM_MESSAGE,
      user: `Repair ONLY the formatting defects in this Vietnamese English test section so it follows Step 0 plain-text grammar.

=== DEFECTS TO FIX ===
${defectLines}

=== REQUIRED STEP 0 GRAMMAR ===
- Keep the exact section header and any [TYPE: ...] tag UNCHANGED (do NOT remove, split, or merge sections).
- Put reading passage text after a line containing only "PASSAGE:" and before the first "Question N.".
- Start every question on its own line: "Question N. <question text>" (keep original question numbers and wording verbatim).
- Put every MCQ option on its own line with contiguous labels: "A. ...", "B. ...", "C. ...", "D. ...".
- Preserve all markers (**bold**, __underline__, {{braces}}, [WORD BANK: ...], [Figure: ...]) and all Vietnamese diacritics verbatim.
- Do NOT invent, rewrite, or drop questions, options, or passages; output plain text only with no markdown code fences.

=== SECTION TEXT ===
${input.text}`,
    };
  }

  return {
    system: THCS_REPAIR_SYSTEM_MESSAGE,
    user: `Repair ONLY the formatting defects in this Vietnamese English test document so it follows Step 0 plain-text grammar.

=== DEFECTS TO FIX ===
${defectLines}

=== REQUIRED STEP 0 GRAMMAR ===
- Keep metadata lines (TITLE:, GRADE:, DURATION:, EXAM TYPE:) and every [TYPE: ...] tag UNCHANGED.
- Keep the exact same section structure — do NOT add, remove, or reorder sections.
- Start every reading passage with a standalone "PASSAGE:" line before its questions.
- Start every question on its own line: "Question N. <text>" (preserve all original question numbers and wording verbatim).
- Put every MCQ option on its own line with contiguous labels: "A. ...", "B. ...", "C. ...", "D. ...".
- Do NOT invent or change answers.
- Preserve all markers (**bold**, __underline__, {{braces}}, [WORD BANK: ...], [Figure: ...]) and all Vietnamese diacritics verbatim.
- Output plain text only, with no markdown code fences and no commentary.

=== DOCUMENT TEXT ===
${input.text}`,
  };
}

export const thcsRepairTask: TaskDefinition<ThcsRepairInput> = Object.freeze({
  id: 'thcs.repair',
  version: 1,
  roles: Object.freeze(['teacher', 'super_admin'] as const),
  route: 'light',
  responseFormat: 'text',
  minOutputTokens: 1_024,
  requestedOutputTokens: 16_384,
  validateInput: validateRepairInput,
  buildPrompt: buildRepairPrompt,
});

// ── Task 2: thcs.compromise ───────────────────────────────────

const THCS_COMPROMISE_SYSTEM_MESSAGE =
  'You are an expert at converting Vietnamese THCS English test question types.';

export const THCS_COMPROMISE_TEMPLATES: Readonly<Record<ThcsCompromiseRoute, ThcsCompromiseTemplate>> = Object.freeze({
  'matching': Object.freeze({
    sourceType: 'matching',
    targetType: 'mcq-vocabulary',
    instruction: 'Convert matching pairs into MCQ format. Each item in column A becomes a question; column B items become options.',
    example: 'Question 1. The word "Happy" is closest in meaning to:\nA. Sad\nB. Large\nC. Small\nD. Angry',
    constraint: 'Generate plausible distractors if fewer than 4 options.',
    preserveFields: Object.freeze(['questionNumber', 'originalPairs']),
  }),
  'true-false': Object.freeze({
    sourceType: 'true-false',
    targetType: 'reading-comprehension',
    instruction: 'Convert True/False/Not Given into MCQ. Each statement becomes a question with A. True, B. False, and (only if Not Given applies) C. Not Given.',
    example: 'Question 1. Minh lives in Hue.\nA. True\nB. False\nC. Not Given',
    constraint: 'Preserve the original statement verbatim. Do not invent duplicate options.',
    preserveFields: Object.freeze(['passage', 'statements']),
  }),
  'translation': Object.freeze({
    sourceType: 'translation',
    targetType: 'sentence-rewrite',
    instruction: 'Convert translation exercises into sentence rewrite format.',
    example: 'Question 1. Tôi thích đọc sách.\n=> I like ...',
    constraint: 'Keep original Vietnamese sentence. Use => separator.',
    preserveFields: Object.freeze(['originalSentence', 'questionNumber']),
  }),
  'matching-headings': Object.freeze({
    sourceType: 'matching-headings',
    targetType: 'reading-comprehension',
    instruction: 'Convert heading-matching into MCQ. Each paragraph becomes a "What is the main idea?" question with heading options.',
    example: 'Question 1. What is the main idea of paragraph 1?\nA. Heading 1\nB. Heading 2\nC. Heading 3\nD. Heading 4',
    constraint: 'Keep passage text intact. Use headings as MCQ options.',
    preserveFields: Object.freeze(['passage', 'headings']),
  }),
  'gap-fill-open': Object.freeze({
    sourceType: 'gap-fill-open',
    targetType: 'verb-form',
    instruction: 'Convert open gap-fill into verb-form or word-form. Use the answer key to infer bracket content.',
    example: 'Question 1. He ______ (go) to school.',
    constraint: 'Preserve original sentence and question numbers.',
    preserveFields: Object.freeze(['questionText', 'answerKey']),
  }),
  'word-ordering': Object.freeze({
    sourceType: 'word-ordering',
    targetType: 'sentence-arrangement',
    instruction: 'Convert word ordering into sentence arrangement format.',
    example: 'Question 1. school / to / I / go',
    constraint: 'Keep the word list separator consistent.',
    preserveFields: Object.freeze(['words', 'questionNumber']),
  }),
  'picture-description-mcq': Object.freeze({
    sourceType: 'picture-description-mcq',
    targetType: 'mcq-sign-notice',
    instruction: 'Convert picture-based MCQ to sign/notice interpretation. Add [Figure: description] tag.',
    example: 'Question 1. [Figure: A road sign showing speed limit 60]\nA. You must drive at 60 km/h\nB. You must not exceed 60 km/h',
    constraint: 'Describe the picture content in [Figure:] tag. Keep MCQ options unchanged.',
    preserveFields: Object.freeze(['options', 'questionNumber']),
  }),
  'matching-alt': Object.freeze({
    sourceType: 'matching-alt',
    targetType: 'verb-form',
    instruction: 'Convert matching exercise into fill-in-the-blank questions.',
    example: 'Question 1. A ______ is a place to borrow books. (library)',
    constraint: 'Preserve ALL original content items.',
    preserveFields: Object.freeze(['questionNumber', 'correctAnswer']),
  }),
  'true-false-alt': Object.freeze({
    sourceType: 'true-false-alt',
    targetType: 'closest-meaning',
    instruction: 'Convert each True/False statement into a 4-option MCQ paraphrase question.',
    example: 'Question 1. Which sentence has the closest meaning?\nA. ...\nB. ...\nC. ...\nD. ...',
    constraint: 'The correct option must reflect the TRUE version of the statement.',
    preserveFields: Object.freeze(['questionNumber']),
  }),
  'gap-fill-alt': Object.freeze({
    sourceType: 'gap-fill-alt',
    targetType: 'mcq-grammar',
    instruction: 'Convert open-ended gap-fill into 4-option MCQ format.',
    example: 'Question 1. She ______ to school every day.\nA. go\nB. goes\nC. going\nD. gone',
    constraint: 'Include the expected answer among the 4 options.',
    preserveFields: Object.freeze(['questionNumber', 'correctAnswer', 'questionText']),
  }),
  'translation-alt': Object.freeze({
    sourceType: 'translation-alt',
    targetType: 'sentence-rewrite',
    instruction: 'Convert translation exercise into sentence-rewrite format.',
    example: 'Question 1. She goes to school every day.\n=> ...',
    constraint: 'Preserve original sentence.',
    preserveFields: Object.freeze(['questionNumber']),
  }),
  'word-ordering-alt': Object.freeze({
    sourceType: 'word-ordering-alt',
    targetType: 'sentence-arrangement',
    instruction: 'Re-tag word-ordering exercise as [TYPE: sentence-arrangement].',
    example: '',
    constraint: 'Preserve all original content verbatim.',
    preserveFields: Object.freeze(['questionNumber', 'options', 'correctAnswer', 'questionText']),
  }),
});

export function isKnownThcsCompromiseRoute(value: string): value is ThcsCompromiseRoute {
  return Object.prototype.hasOwnProperty.call(THCS_COMPROMISE_TEMPLATES, value);
}

function validateCompromiseInput(raw: unknown): TaskInputValidationResult<ThcsCompromiseInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: 'Input must be an object' };
  }
  if (typeof raw.route !== 'string' || !isKnownThcsCompromiseRoute(raw.route)) {
    return { ok: false, message: 'route must be a supported convertible compromise route' };
  }
  if (typeof raw.sectionText !== 'string' || raw.sectionText.trim().length === 0) {
    return { ok: false, message: 'sectionText must be a non-empty string' };
  }
  const len = raw.originalContextLength;
  if (typeof len !== 'number' || !Number.isInteger(len) || len < 0) {
    return { ok: false, message: 'originalContextLength must be a non-negative integer' };
  }

  return {
    ok: true,
    value: {
      route: raw.route,
      sectionText: raw.sectionText,
      originalContextLength: len,
    },
  };
}

function buildCompromisePrompt(input: ThcsCompromiseInput): RenderedPrompt {
  const template = THCS_COMPROMISE_TEMPLATES[input.route];
  return {
    system: THCS_COMPROMISE_SYSTEM_MESSAGE,
    user: `Convert this ${input.route} section into ${template.targetType} format for a Vietnamese THCS English test.
Put [TYPE: ${template.targetType}] at the end of the section header line.

=== SECTION TO CONVERT ===
${input.sectionText}

=== CONVERSION RULES ===
${template.instruction}

=== EXAMPLE ===
${template.example}

=== CONSTRAINTS ===
${template.constraint}
Fields to preserve: ${template.preserveFields.join(', ')}
Keep original question numbers. Output plain text only (no markdown code blocks).

=== OUTPUT FORMAT ===
[Converted section text with [TYPE: ${template.targetType}] on header]

--- REASONING ---
ORIGINAL_TYPE: ${input.route}
CONVERTED_TYPE: ${template.targetType}
PRESERVED: [what was kept]
LOST: [what was adapted/dropped]
CONFIDENCE: [high/medium/low]
TEACHER_NOTES: [suggestions for teacher review]

(Original context length: ${input.originalContextLength} chars)`,
  };
}

export const thcsCompromiseTask: TaskDefinition<ThcsCompromiseInput> = Object.freeze({
  id: 'thcs.compromise',
  version: 1,
  roles: Object.freeze(['teacher', 'super_admin'] as const),
  route: 'light',
  responseFormat: 'text',
  minOutputTokens: 1_024,
  requestedOutputTokens: 8_192,
  validateInput: validateCompromiseInput,
  buildPrompt: buildCompromisePrompt,
});

// ── Task 3: thcs.answerInference ──────────────────────────────

const THCS_ANSWER_INFERENCE_SYSTEM_MESSAGE =
  'You are an expert English teacher grading a Vietnamese THCS/THPT English test. Answer each multiple-choice question accurately.';

const MAX_PASSAGE_CONTEXT_CHARS = 2_500;

export function truncateThcsPassageContext(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_PASSAGE_CONTEXT_CHARS
    ? `${trimmed.substring(0, MAX_PASSAGE_CONTEXT_CHARS)}...`
    : trimmed;
}

function validateAnswerInferenceInput(
  raw: unknown,
): TaskInputValidationResult<ThcsAnswerInferenceInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: 'Input must be an object' };
  }
  if (!Array.isArray(raw.sections) || raw.sections.length === 0) {
    return { ok: false, message: 'sections must be a non-empty array' };
  }

  const sections: ThcsAnswerInferenceSection[] = [];
  for (const rawSection of raw.sections) {
    if (!isPlainObject(rawSection)) {
      return { ok: false, message: 'Each section must be an object' };
    }
    if (typeof rawSection.name !== 'string' || rawSection.name.trim().length === 0) {
      return { ok: false, message: 'Each section must have a non-empty string name' };
    }
    if (rawSection.passageText !== undefined && typeof rawSection.passageText !== 'string') {
      return { ok: false, message: 'section passageText must be a string when provided' };
    }
    if (!Array.isArray(rawSection.questions) || rawSection.questions.length === 0) {
      return { ok: false, message: 'Each section must have a non-empty questions array' };
    }

    const questions: ThcsAnswerInferenceQuestion[] = [];
    for (const rawQuestion of rawSection.questions) {
      if (!isPlainObject(rawQuestion)) {
        return { ok: false, message: 'Each question must be an object' };
      }
      if (!isNonNegativeInteger(rawQuestion.number)) {
        return { ok: false, message: 'Each question number must be an integer >= 0' };
      }
      if (typeof rawQuestion.text !== 'string') {
        return { ok: false, message: 'Each question text must be a string' };
      }
      if (rawQuestion.passageContext !== undefined && typeof rawQuestion.passageContext !== 'string') {
        return { ok: false, message: 'question passageContext must be a string when provided' };
      }
      if (!Array.isArray(rawQuestion.options) || rawQuestion.options.length < 2) {
        return { ok: false, message: 'Each question must have at least 2 options' };
      }

      const options: ThcsAnswerInferenceOption[] = [];
      for (const rawOption of rawQuestion.options) {
        if (
          !isPlainObject(rawOption)
          || typeof rawOption.letter !== 'string'
          || !/^[A-Ha-h]$/.test(rawOption.letter.trim())
          || typeof rawOption.text !== 'string'
          || rawOption.text.trim().length === 0
        ) {
          return { ok: false, message: 'Each option must have a letter A-H and non-empty string text' };
        }
        options.push({
          letter: rawOption.letter.trim().toUpperCase(),
          text: rawOption.text.trim(),
        });
      }

      const trimmedContext = rawQuestion.passageContext?.trim();
      questions.push({
        number: rawQuestion.number,
        text: rawQuestion.text,
        options,
        ...(trimmedContext ? { passageContext: trimmedContext } : {}),
      });
    }

    const trimmedPassage = rawSection.passageText?.trim();
    sections.push({
      name: rawSection.name.trim(),
      ...(trimmedPassage ? { passageText: trimmedPassage } : {}),
      questions,
    });
  }

  return {
    ok: true,
    value: { sections },
  };
}

function buildAnswerInferencePrompt(input: ThcsAnswerInferenceInput): RenderedPrompt {
  const lines: string[] = [
    'Below are multiple-choice questions from a Vietnamese THCS/THPT English test.',
    'For each question, identify the CORRECT answer using ONLY one of the option letters shown for that question.',
    '',
    'Output format — one line per question, nothing else:',
    '  <number>. <letter> [<confidence>]',
    '  confidence = HIGH | MEDIUM | LOW',
    '',
    'RULES:',
    '- Only answer questions listed below',
    '- If you cannot determine the answer confidently, output: <number>. ? [LOW]',
    '- Do NOT add explanations or commentary — only the answer lines',
    '',
    '--- QUESTIONS ---',
    '',
  ];

  for (const section of input.sections) {
    const hasQuestionSpecificContext = section.questions.some((q) => Boolean(q.passageContext));
    if (!hasQuestionSpecificContext && section.passageText) {
      lines.push(`[Passage: ${section.name}]`);
      lines.push(truncateThcsPassageContext(section.passageText));
      lines.push('');
    }

    for (const q of section.questions) {
      if (q.passageContext) {
        lines.push(`[Context for Question ${q.number}]`);
        lines.push(truncateThcsPassageContext(q.passageContext));
        lines.push('');
      }

      lines.push(`Question ${q.number}. ${q.text}`);
      for (const opt of q.options) {
        lines.push(`  ${opt.letter}. ${opt.text}`);
      }
      lines.push('');
    }
  }

  return {
    system: THCS_ANSWER_INFERENCE_SYSTEM_MESSAGE,
    user: lines.join('\n'),
  };
}

export const thcsAnswerInferenceTask: TaskDefinition<ThcsAnswerInferenceInput> = Object.freeze({
  id: 'thcs.answerInference',
  version: 1,
  roles: Object.freeze(['teacher', 'super_admin'] as const),
  route: 'heavyThenLight',
  responseFormat: 'text',
  minOutputTokens: 512,
  requestedOutputTokens: 4_096,
  validateInput: validateAnswerInferenceInput,
  buildPrompt: buildAnswerInferencePrompt,
});

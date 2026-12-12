import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import {
  LISTENING_V2_WORD_LIMIT_SPECS,
  type ListeningV2WordLimitRule,
} from '../../../types/listeningV2Taxonomy.ts';
import {
  LISTENING_V2_IMPORT_SCHEMA,
  LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA,
  LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA,
} from './listeningV2Import.types.ts';
import {
  LISTENING_V2_IMPORT_PROMPT_VERSION,
  PROMPT_ANSWER_KEY_RULES,
  PROMPT_FORMATTING_EXTRACTION_RULES,
  PROMPT_GROUP_SHAPES,
  PROMPT_INVENTORY_FIRST,
  PROMPT_MINI_EXAMPLES,
  PROMPT_PREFLIGHT_CHECKLIST,
  PROMPT_ROLE_AND_FIDELITY_EXTERNAL,
  PROMPT_ROLE_AND_FIDELITY_WORKER,
  PROMPT_TASK_RECOGNITION_TABLE,
  PROMPT_TEXT_RULES,
  PROMPT_UNCERTAINTY_RULES,
} from './listeningV2ImportPromptSpec.ts';

export { LISTENING_V2_IMPORT_PROMPT_VERSION };

export interface ListeningV2ImportPromptOptions {
  readonly profile?: 'external' | 'worker';
  readonly mode: 'full-test' | 'single-part';
  readonly partNumber?: ListeningV2PartNumber;
  readonly includeTranscript?: boolean;
  readonly expectedQuestions?: { readonly start: number; readonly end: number };
  readonly suppliedAnswerKeyCount?: number;
  readonly extraNotes?: string;
}

export interface ListeningV2TranscriptPromptOptions {
  readonly mode?: 'single-part' | 'all-parts';
  readonly partNumber?: ListeningV2PartNumber;
  readonly displayPartNumber?: ListeningV2PartNumber;
  readonly extraNotes?: string;
}

function formatWordLimitRules(): string {
  const rules = Object.keys(LISTENING_V2_WORD_LIMIT_SPECS) as ListeningV2WordLimitRule[];
  return rules
    .map((rule) => `- "${rule}": ${LISTENING_V2_WORD_LIMIT_SPECS[rule].instructionText}`)
    .join('\n');
}

function buildScopeInstruction(options: ListeningV2ImportPromptOptions): string {
  if (options.mode === 'full-test') {
    return 'Transcribe ALL IELTS Listening Parts present in the provided source (Parts 1-4) into a single JSON object.';
  }
  if (options.partNumber) {
    return `Transcribe ONLY IELTS Listening Part ${options.partNumber} into "parts" (a 1-element array with "partNumber": ${options.partNumber}). Preserve the printed question numbers from the source (e.g. 21-30 for Part 3).`;
  }
  return 'Transcribe ONLY the single IELTS Listening Part into "parts" (a 1-element array with its printed "partNumber": 1 | 2 | 3 | 4). Preserve the printed question numbers from the source.';
}

function buildSourceExpectationsBlock(options: ListeningV2ImportPromptOptions): readonly string[] {
  const lines: string[] = [];
  if (options.partNumber) {
    lines.push(`- Target Part: Part ${options.partNumber}`);
  }
  if (options.expectedQuestions) {
    const { start, end } = options.expectedQuestions;
    lines.push(`- Expected printed question range from source headings: Questions ${start}-${end} (${end - start + 1} questions).`);
  }
  if (typeof options.suppliedAnswerKeyCount === 'number') {
    lines.push(
      options.suppliedAnswerKeyCount > 0
        ? `- Supplied teacher answer-key rows for this Part: ${options.suppliedAnswerKeyCount} row(s). Bind every supplied row in this Part's range; omit any question without a supplied key.`
        : '- Supplied teacher answer-key rows: 0. Leave "answerKey": {} unless an explicit answer key is printed inside the source.',
    );
  }
  return lines.length > 0 ? ['', 'SOURCE_EXPECTATIONS:', ...lines] : [];
}

/**
 * Single unified browser-independent prompt builder for Listening V2 import (§7 v3.1).
 * Builds both the `external` (ChatGPT/Claude/Gemini) and `worker` (Gemma 4 26B) profiles
 * from `listeningV2ImportPromptSpec.ts` so they cannot drift.
 */
export function buildListeningV2ImportPrompt(options: ListeningV2ImportPromptOptions): string {
  const profile = options.profile ?? 'external';
  const roleLines = profile === 'worker' ? PROMPT_ROLE_AND_FIDELITY_WORKER : PROMPT_ROLE_AND_FIDELITY_EXTERNAL;
  const transcriptInstruction = options.includeTranscript
    ? 'If a spoken audioscript is provided for the Part, include "transcript": [{ "startSeconds": 0, "endSeconds"?: number, "speaker"?: string, "text": string }]; otherwise omit "transcript".'
    : 'Omit "transcript" unless the source explicitly includes a spoken audioscript for the Part.';

  const lines: string[] = [
    ...roleLines,
    buildScopeInstruction(options),
    `Prompt-Version: ${LISTENING_V2_IMPORT_PROMPT_VERSION}`,
    ...buildSourceExpectationsBlock(options),
    '',
    ...PROMPT_INVENTORY_FIRST,
    '',
    'RETURN ONLY VALID JSON (no commentary before or after). Top-level schema:',
    '{',
    `  "schema": "${LISTENING_V2_IMPORT_SCHEMA}",`,
    '  "title": "Optional descriptive title",',
    '  "difficulty": "Beginner" | "Intermediate" | "Advanced",',
    '  "durationMinutes": 32,',
    '  "parts": [{ "partNumber": 1 | 2 | 3 | 4, "title": "Optional part title", "groups": [] }],',
    '  "answerKey": { "1": { "accepted": ["canonical", "variant"], "raw": "verbatim source row" } },',
    '  "notes": ["Q14: Optional located uncertainty note"]',
    '}',
    '',
    ...PROMPT_TASK_RECOGNITION_TABLE,
    '',
    'EXACT GROUP SHAPES (13 canonical types):',
    ...PROMPT_GROUP_SHAPES,
    '',
    'OFFICIAL WORD LIMIT RULES (use ONLY these 7 exact slugs for text-entry groups):',
    formatWordLimitRules(),
    '',
    ...PROMPT_MINI_EXAMPLES,
    '',
    ...PROMPT_ANSWER_KEY_RULES,
    '',
    ...PROMPT_TEXT_RULES,
    `- ${transcriptInstruction}`,
    '',
    ...PROMPT_FORMATTING_EXTRACTION_RULES,
    '',
    ...PROMPT_UNCERTAINTY_RULES,
    '',
    ...PROMPT_PREFLIGHT_CHECKLIST,
  ];

  if (options.extraNotes?.trim()) {
    lines.push('', `TEACHER NOTES: ${options.extraNotes.trim()}`);
  }

  if (profile === 'external') {
    lines.push('', '--- PASTE OR ATTACH YOUR IELTS LISTENING SOURCE MATERIAL BELOW THIS LINE ---');
  }

  return lines.join('\n');
}

/**
 * Browser-independent prompt generator for standalone Part or Full-Test (Parts 1–4) transcript paste.
 */
export function buildListeningV2TranscriptPrompt(
  options: ListeningV2TranscriptPromptOptions = {},
): string {
  const mode = options.mode ?? 'single-part';

  if (mode === 'all-parts') {
    const lines: string[] = [
      'You are an exact audioscript transcriber for LuyenTap Listening V2 Studio (Full IELTS Listening Test — Parts 1 to 4).',
      'Convert the provided full-test audioscript/transcript into clean structured JSON segments grouped by Part (1, 2, 3, 4) without inventing or rewriting dialogue.',
      '',
      'RETURN ONLY VALID JSON (no commentary before or after). Use this exact schema:',
      '{',
      `  "schema": "${LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA}",`,
      '  "parts": [',
      '    {',
      '      "partNumber": 1,',
      '      "segments": [',
      '        { "startSeconds": 0, "endSeconds": 14, "speaker": "Receptionist", "text": "Good morning, Westside Sports Centre. How can I help you?" }',
      '      ]',
      '    },',
      '    {',
      '      "partNumber": 2,',
      '      "segments": [',
      '        { "startSeconds": 0, "speaker": "Guide", "text": "Welcome everyone to the city museum tour." }',
      '      ]',
      '    }',
      '  ]',
      '}',
      '',
      'RULES:',
      '- Include an entry in "parts" for each Listening Part (partNumber 1, 2, 3, or 4) that is actually present in the pasted source. Omit any Part not present — NEVER invent dialogue.',
      '- Each "partNumber" must appear at most once (1, 2, 3, or 4) and contain a non-empty "segments" array.',
      '- "startSeconds" must be a finite number >= 0 (relative to that Part\'s recording). If timestamps are not in the source, set "startSeconds": 0 for every line and preserve the exact spoken order.',
      '- Include "endSeconds" only when known (must be a finite number >= startSeconds).',
      '- Include "speaker" when identifiable; omit or leave empty if unknown.',
      '- Omit blank lines and stage headers that have no spoken text.',
    ];

    if (options.extraNotes?.trim()) {
      lines.push('', `TEACHER NOTES: ${options.extraNotes.trim()}`);
    }

    lines.push('', '--- PASTE OR ATTACH YOUR FULL-TEST AUDIOSCRIPT BELOW THIS LINE ---');
    return lines.join('\n');
  }

  const effectivePartNumber = options.displayPartNumber ?? options.partNumber;
  const partLabel = effectivePartNumber ? `Listening Part ${effectivePartNumber}` : 'this Listening Part';
  const lines: string[] = [
    `You are an exact audioscript transcriber for LuyenTap Listening V2 Studio (${partLabel}).`,
    'Convert the provided audioscript/transcript into clean structured JSON segments without inventing or rewriting dialogue.',
    '',
    'RETURN ONLY VALID JSON (no commentary before or after). Use this exact schema:',
    '{',
    `  "schema": "${LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA}",`,
    '  "segments": [',
    '    { "startSeconds": 0, "endSeconds": 14, "speaker": "Receptionist", "text": "Good morning, Westside Sports Centre. How can I help you?" }',
    '  ]',
    '}',
    '',
    'RULES:',
    '- "startSeconds" must be a finite number >= 0. If timestamps are not in the source, set "startSeconds": 0 for every line and preserve the exact spoken order.',
    '- Include "endSeconds" only when known (must be a finite number >= startSeconds).',
    '- Include "speaker" when identifiable; omit or leave empty if unknown.',
    '- Omit blank lines and stage headers that have no spoken text.',
  ];

  if (options.extraNotes?.trim()) {
    lines.push('', `TEACHER NOTES: ${options.extraNotes.trim()}`);
  }

  lines.push('', '--- PASTE OR ATTACH YOUR AUDIOSCRIPT BELOW THIS LINE ---');
  return lines.join('\n');
}

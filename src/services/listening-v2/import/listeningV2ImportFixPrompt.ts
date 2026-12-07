import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { LISTENING_V2_IMPORT_SCHEMA, type ListeningV2ImportIssue } from './listeningV2Import.types';

const MAX_REPAIR_LINES = 10;
const MAX_LINE_CHARS = 280;

function describeLocation(issue: ListeningV2ImportIssue): string {
  if (issue.questionNumbers && issue.questionNumbers.length > 0) {
    const first = issue.questionNumbers[0]!;
    const last = issue.questionNumbers[issue.questionNumbers.length - 1]!;
    return first === last ? `Question ${first}` : `Questions ${first}-${last}`;
  }
  const partLabel = issue.partNumber ? `Part ${issue.partNumber}` : '';
  const groupMatch = /\.groups\[(\d+)\]/.exec(issue.path);
  const itemMatch = /\.(?:rows|blocks|items|steps|paragraphs)\[(\d+)\]/.exec(issue.path);
  const parts: string[] = [];
  if (partLabel) parts.push(partLabel);
  if (groupMatch) parts.push(`Group ${Number(groupMatch[1]) + 1}`);
  if (itemMatch) parts.push(`Item ${Number(itemMatch[1]) + 1}`);
  return parts.length > 0 ? parts.join(' ') : 'Top-level JSON';
}

/**
 * Formats located validation/evidence issues into concise, redacted source-term lines
 * shared by both In-App `repairErrors` and External AI "Copy fix prompt" (§4.2, §8.3).
 */
export function formatSourceTermImportErrors(
  issues: readonly ListeningV2ImportIssue[],
  maxLines: number = MAX_REPAIR_LINES,
): readonly string[] {
  return issues.slice(0, maxLines).map((issue) => {
    if (issue.code === 'invalid_json') {
      return 'JSON syntax: previous output was not a complete valid JSON object. Return ONLY one complete lisv2-import-v1 JSON object with no prose or truncation.';
    }
    const loc = describeLocation(issue);
    const cleanMsg = issue.message
      .replace(/\$\.parts\[\d+\]\.groups\[\d+\][^\s,:]*/g, 'that group')
      .replace(/\["[^"]*"\]/g, '[key]');
    return `${loc} (${issue.code}): ${cleanMsg}`.slice(0, MAX_LINE_CHARS);
  });
}

/**
 * Builds the External AI "Copy fix prompt" for a single failing Part (§8.3).
 * Asks the teacher's existing chat to return ONLY the corrected Part JSON at $0 Workers AI cost.
 */
export function buildListeningV2FixPrompt(input: {
  readonly partNumber?: ListeningV2PartNumber;
  readonly issues: readonly ListeningV2ImportIssue[];
  readonly expectedQuestions?: { readonly start: number; readonly end: number };
}): string {
  const partLabel = input.partNumber ? `Part ${input.partNumber}` : 'the failing Part';
  const errorLines = formatSourceTermImportErrors(input.issues);
  const lines: string[] = [
    `Your previous "${LISTENING_V2_IMPORT_SCHEMA}" JSON for ${partLabel} had validation issues. Fix ONLY ${partLabel} using the same source material and return ONE complete valid "${LISTENING_V2_IMPORT_SCHEMA}" JSON object containing only ${partLabel} (with its answerKey entries).`,
  ];
  if (input.expectedQuestions) {
    lines.push(
      `Expected printed question range for ${partLabel}: Questions ${input.expectedQuestions.start}-${input.expectedQuestions.end}.`,
    );
  }
  lines.push('', 'ISSUES TO FIX:');
  errorLines.forEach((line, idx) => lines.push(`${idx + 1}. ${line}`));
  lines.push(
    '',
    'REQUIREMENTS:',
    '- Return ONLY valid JSON (no prose, no commentary).',
    '- Preserve every printed question number exactly once in contiguous order.',
    '- Use {{N}} blanks (never underscores), in visible template text only. In note completion, use a bullet block for every line that contains a scored blank. Headings and subheadings are unscored.',
    '- Preserve formatting only where the provided source contains visual or style cues. Keep plain extracted text neutral. Use canonical tags (<strong>, <em>, <u>, <s>, <span data-fs="sm|lg|xl">, <p data-align="center|right|justify">) only in completion titles and templates.',
    '- Omit answers absent from the source answer key.',
  );
  return lines.join('\n');
}

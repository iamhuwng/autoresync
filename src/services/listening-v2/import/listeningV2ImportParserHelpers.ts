import type { ListeningV2WordLimitRule } from '../../../types/listeningV2Taxonomy';
import { LISTENING_V2_WORD_LIMIT_SPECS } from '../../../types/listeningV2Taxonomy';
import type {
  ListeningV2ImportIssue,
  ListeningV2ImportOptionItem,
  ListeningV2ImportTranscriptSegment,
} from './listeningV2Import.types';

const ANY_BRACE_TOKEN = /\{\{([^}]*)\}\}/g;
const UNAMBIGUOUS_Q_TOKEN = /^\s*(?:[Qq]\s*)?([1-9]\d*)\s*$/;
const FENCED_BLOCK_GLOBAL_RE = /```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```/gi;

export function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

export function isPosInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1;
}

export function addImportError(
  errors: ListeningV2ImportIssue[],
  path: string,
  code: string,
  message: string,
): void {
  errors.push({ path, code, message, severity: 'error' });
}

/**
 * Canonicalizes ONLY unambiguous blank-token variants (`{{ 4 }}`, `{{Q4}}`, `{{q4}}`) -> `{{4}}`.
 * Never guesses underscores (`____`) or bare `(4)` (§2.4 rule 3).
 */
export function canonicalizeBlankTokens(template: string): string {
  return template.replace(ANY_BRACE_TOKEN, (full, inner: string) => {
    const m = UNAMBIGUOUS_Q_TOKEN.exec(inner);
    return m ? `{{${Number(m[1])}}}` : full;
  });
}

/**
 * String-aware delimiter quote repair: converts curly quotes ONLY when outside an already-open
 * ASCII JSON string literal, preserving curly quotes like `The “North” Library` inside values.
 */
function normalizeSmartQuoteDelimitersAware(input: string): string {
  let out = '';
  let stringQuote: '"' | 'curly' | null = null;
  let escaped = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (stringQuote === '"') {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') stringQuote = null;
      continue;
    }
    if (stringQuote === 'curly') {
      if (escaped) { out += ch; escaped = false; continue; }
      if (ch === '\\') { out += ch; escaped = true; continue; }
      if (ch === '\u201D' || ch === '\u201C') {
        const nextNonWs = input.slice(i + 1).match(/^\s*([^\s])/)?.[1];
        if (!nextNonWs || nextNonWs === ',' || nextNonWs === ':' || nextNonWs === '}' || nextNonWs === ']') {
          out += '"';
          stringQuote = null;
          continue;
        }
      }
      out += ch;
      continue;
    }
    if (ch === '"') { stringQuote = '"'; out += ch; continue; }
    if (ch === '\u201C' || ch === '\u201D') { stringQuote = 'curly'; out += '"'; continue; }
    out += ch;
  }
  return out;
}

function stripTrailingCommasOutsideStrings(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (ch === ',') {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j]!)) j += 1;
      if (input[j] === '}' || input[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function extractBalancedObjects(input: string): { readonly objects: readonly string[]; readonly hasTruncated: boolean } {
  const objects: string[] = [];
  let hasTruncated = false;
  let i = 0;
  while (i < input.length) {
    const start = input.indexOf('{', i);
    if (start === -1) break;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let closedAt = -1;
    for (let j = start; j < input.length; j += 1) {
      const ch = input[j]!;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) { closedAt = j; break; }
      }
    }
    if (closedAt === -1) { hasTruncated = true; break; }
    objects.push(input.slice(start, closedAt + 1));
    i = closedAt + 1;
  }
  return { objects, hasTruncated };
}

function tryParseCandidateObject(raw: string): Record<string, unknown> | null {
  for (const variant of [
    raw,
    stripTrailingCommasOutsideStrings(raw),
    stripTrailingCommasOutsideStrings(normalizeSmartQuoteDelimitersAware(raw)),
  ]) {
    try {
      const parsed: unknown = JSON.parse(variant);
      if (isRecord(parsed)) return parsed;
    } catch { /* try next variant */ }
  }
  return null;
}

/**
 * Tolerant JSON envelope extractor (§3.5):
 * 1. Tries unchanged `JSON.parse` first (preserves valid strings containing curly quotes).
 * 2. Scans all fenced blocks and balanced `{...}` objects; selects the unique schema-matching object.
 * 3. Uses string-aware delimiter repair and trailing-comma stripping as fallbacks.
 * 4. Fails truncated objects with a clear `"response looks cut off"` hint.
 */
export function parseTolerantJsonObject(
  raw: string,
  errors: ListeningV2ImportIssue[],
  expectedSchema?: string,
): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    addImportError(errors, '$', 'empty_input', 'Paste a JSON payload before validating.');
    return null;
  }

  // Step 1: Parse unchanged JSON first so valid values like `The “North” Library` never get altered
  try {
    const direct: unknown = JSON.parse(trimmed);
    if (isRecord(direct)) return direct;
    addImportError(errors, '$', 'invalid_root', 'Root JSON value must be an object.');
    return null;
  } catch { /* fall through to tolerant envelope extraction */ }

  // Step 2: Gather candidate texts from fenced blocks + full text
  const sources: string[] = [];
  for (const m of trimmed.matchAll(FENCED_BLOCK_GLOBAL_RE)) {
    if (m[1]?.trim()) sources.push(m[1].trim());
  }
  sources.push(trimmed);

  const parsedCandidates: Record<string, unknown>[] = [];
  const seenSerialized = new Set<string>();
  let truncatedDetected = false;

  for (const src of sources) {
    const directCandidate = tryParseCandidateObject(src);
    if (directCandidate) {
      const sig = JSON.stringify(directCandidate);
      if (!seenSerialized.has(sig)) { seenSerialized.add(sig); parsedCandidates.push(directCandidate); }
    }
    const normalizedSrc = normalizeSmartQuoteDelimitersAware(src);
    const { objects, hasTruncated } = extractBalancedObjects(normalizedSrc);
    if (hasTruncated) truncatedDetected = true;
    for (const objStr of objects) {
      const parsed = tryParseCandidateObject(objStr);
      if (parsed) {
        const sig = JSON.stringify(parsed);
        if (!seenSerialized.has(sig)) { seenSerialized.add(sig); parsedCandidates.push(parsed); }
      }
    }
  }

  if (parsedCandidates.length > 0) {
    if (expectedSchema) {
      const matching = parsedCandidates.filter((c) => c.schema === expectedSchema);
      if (matching.length === 1) return matching[0]!;
      if (matching.length > 1) {
        addImportError(errors, '$', 'ambiguous_json_payload', `Found ${matching.length} "${expectedSchema}" JSON objects; paste only one payload.`);
        return null;
      }
    }
    if (parsedCandidates.length === 1) return parsedCandidates[0]!;
    const withSchemaKey = parsedCandidates.filter((c) => typeof c.schema === 'string');
    if (withSchemaKey.length === 1) return withSchemaKey[0]!;
    return parsedCandidates[parsedCandidates.length - 1]!;
  }

  if (truncatedDetected) {
    addImportError(
      errors,
      '$',
      'invalid_json',
      'Invalid JSON: response looks cut off before closing "}". Ask your AI to continue or return the complete JSON.',
    );
    return null;
  }

  try {
    JSON.parse(trimmed);
  } catch (err) {
    addImportError(errors, '$', 'invalid_json', err instanceof Error ? `Invalid JSON: ${err.message}` : 'Invalid JSON.');
  }
  return null;
}

export function parseWordLimit(val: unknown, path: string, errors: ListeningV2ImportIssue[]): ListeningV2WordLimitRule | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val !== 'string' || !Object.prototype.hasOwnProperty.call(LISTENING_V2_WORD_LIMIT_SPECS, val)) {
    addImportError(errors, path, 'invalid_word_limit', `Invalid wordLimitRule "${String(val)}".`);
    return undefined;
  }
  return val as ListeningV2WordLimitRule;
}

export function parseOptions(val: unknown, path: string, errors: ListeningV2ImportIssue[]): ListeningV2ImportOptionItem[] {
  if (!Array.isArray(val) || val.length === 0) {
    addImportError(errors, path, 'empty_options', 'Options must be a non-empty array.');
    return [];
  }
  const seen = new Set<string>();
  const out: ListeningV2ImportOptionItem[] = [];
  val.forEach((item, idx) => {
    const p = `${path}[${idx}]`;
    if (!isRecord(item) || typeof item.label !== 'string' || typeof item.text !== 'string') {
      addImportError(errors, p, 'invalid_option', 'Option must have string "label" and "text".');
      return;
    }
    const label = item.label.trim().toUpperCase();
    const text = item.text.trim();
    if (!label) { addImportError(errors, `${p}.label`, 'blank_option_label', 'Option label cannot be blank.'); return; }
    if (seen.has(label)) { addImportError(errors, `${p}.label`, 'duplicate_option_label', `Duplicate option label "${label}".`); return; }
    seen.add(label);
    out.push({ label, text });
  });
  return out;
}

export function extractTemplateQuestions(template: string, path: string, errors: ListeningV2ImportIssue[]): number[] {
  const nums: number[] = [];
  for (const match of template.matchAll(ANY_BRACE_TOKEN)) {
    const inner = match[1] ?? '';
    const m = UNAMBIGUOUS_Q_TOKEN.exec(inner);
    if (!m) {
      addImportError(errors, path, 'invalid_template_token', `Template token "{{${inner}}}" must be a positive integer question number.`);
      continue;
    }
    nums.push(Number(m[1]));
  }
  return nums;
}

export function claimQuestionNumber(q: number, path: string, owners: Map<number, string>, partQuestions: number[], errors: ListeningV2ImportIssue[]): void {
  const existing = owners.get(q);
  if (existing !== undefined) {
    addImportError(errors, path, 'duplicate_question_number', `Question ${q} is already owned by ${existing}.`);
    return;
  }
  owners.set(q, path);
  partQuestions.push(q);
}

export function parseTranscriptSegments(raw: unknown, path: string, errors: ListeningV2ImportIssue[], requireNonEmpty: boolean): ListeningV2ImportTranscriptSegment[] {
  if (!Array.isArray(raw)) {
    addImportError(errors, path, 'invalid_transcript', 'Transcript segments must be an array.');
    return [];
  }
  const startErrors = errors.length;
  const out: ListeningV2ImportTranscriptSegment[] = [];
  raw.forEach((seg, idx) => {
    const p = `${path}[${idx}]`;
    if (!isRecord(seg)) { addImportError(errors, p, 'invalid_segment', 'Transcript segment must be an object.'); return; }
    if (typeof seg.startSeconds !== 'number' || !Number.isFinite(seg.startSeconds) || seg.startSeconds < 0) {
      addImportError(errors, `${p}.startSeconds`, 'invalid_start_seconds', 'startSeconds must be a finite number >= 0.');
      return;
    }
    let endSeconds: number | undefined;
    if (seg.endSeconds !== undefined && seg.endSeconds !== null) {
      if (typeof seg.endSeconds !== 'number' || !Number.isFinite(seg.endSeconds) || seg.endSeconds < seg.startSeconds) {
        addImportError(errors, `${p}.endSeconds`, 'invalid_end_seconds', 'endSeconds must be a finite number >= startSeconds.');
        return;
      }
      endSeconds = seg.endSeconds;
    }
    if (typeof seg.text !== 'string') { addImportError(errors, `${p}.text`, 'invalid_segment_text', 'Transcript segment text must be a string.'); return; }
    const text = seg.text.trim();
    if (!text) return;
    const speaker = typeof seg.speaker === 'string' && seg.speaker.trim() ? seg.speaker.trim() : undefined;
    out.push({ startSeconds: seg.startSeconds, ...(endSeconds !== undefined ? { endSeconds } : {}), ...(speaker !== undefined ? { speaker } : {}), text });
  });
  if (requireNonEmpty && out.length === 0 && errors.length === startErrors) {
    addImportError(errors, path, 'empty_transcript', 'Transcript must contain at least one non-blank spoken segment.');
  }
  return out;
}

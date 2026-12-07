import type { ListeningV2Difficulty, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import {
  LISTENING_V2_IMPORT_SCHEMA,
  LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA,
  LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA,
  type ListeningV2ImportAnswerEntry,
  type ListeningV2ImportGroup,
  type ListeningV2ImportIRv1,
  type ListeningV2ImportIssue,
  type ListeningV2ImportParseResult,
  type ListeningV2ImportPart,
  type ListeningV2ImportPartParseResult,
  type ListeningV2MultiPartTranscriptImportIRv1,
  type ListeningV2MultiPartTranscriptPartEntry,
  type ListeningV2TranscriptImportIRv1,
  type ListeningV2TranscriptImportPayload,
} from './listeningV2Import.types';
import { parseListeningV2ImportGroup } from './listeningV2ImportGroupParser';
import {
  addImportError,
  isPosInt,
  isRecord,
  parseTolerantJsonObject,
  parseTranscriptSegments,
} from './listeningV2ImportParserHelpers';

const VALID_DIFFICULTIES = new Set<ListeningV2Difficulty>(['Beginner', 'Intermediate', 'Advanced']);

export function stripMarkdownJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```/i.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

function parseAnswerKey(
  raw: unknown,
  warnings: ListeningV2ImportIssue[],
): Record<string, ListeningV2ImportAnswerEntry> {
  if (raw === undefined || raw === null) return {};
  if (!isRecord(raw)) {
    warnings.push({
      path: '$.answerKey',
      code: 'invalid_answer_key',
      message: '"answerKey" was not an object; all answers were cleared for review in Studio.',
      severity: 'warning',
    });
    return {};
  }
  const out: Record<string, ListeningV2ImportAnswerEntry> = {};
  const duplicatedKeys = new Set<string>();

  for (const [key, entry] of Object.entries(raw)) {
    const ep = `$.answerKey["${key}"]`;
    const trimmedKey = key.trim();
    if (Object.prototype.hasOwnProperty.call(out, trimmedKey) || duplicatedKeys.has(trimmedKey)) {
      duplicatedKeys.add(trimmedKey);
      delete out[trimmedKey];
      warnings.push({
        path: ep,
        code: 'duplicate_answer_key',
        message: `Duplicate answer key "${trimmedKey}" cleared for review.`,
        severity: 'warning',
      });
      continue;
    }
    if (!isRecord(entry)) {
      warnings.push({
        path: ep,
        code: 'invalid_answer_entry',
        message: `Answer entry "${trimmedKey}" is not an object and was cleared for review.`,
        severity: 'warning',
      });
      continue;
    }
    let accepted: string[] | undefined;
    if (entry.accepted !== undefined) {
      if (!Array.isArray(entry.accepted) || !entry.accepted.every((v) => typeof v === 'string')) {
        warnings.push({
          path: `${ep}.accepted`,
          code: 'invalid_accepted',
          message: `Answer entry "${trimmedKey}" has invalid "accepted" field and was cleared for review.`,
          severity: 'warning',
        });
        continue;
      }
      accepted = entry.accepted as string[];
    }
    let groups: string[][] | undefined;
    if (entry.groups !== undefined) {
      if (
        !Array.isArray(entry.groups)
        || !entry.groups.every((g) => Array.isArray(g) && g.every((v) => typeof v === 'string'))
      ) {
        warnings.push({
          path: `${ep}.groups`,
          code: 'invalid_groups',
          message: `Answer entry "${trimmedKey}" has invalid "groups" field and was cleared for review.`,
          severity: 'warning',
        });
        continue;
      }
      groups = entry.groups as string[][];
    }
    const rawText = typeof entry.raw === 'string' ? entry.raw : undefined;
    out[trimmedKey] = {
      ...(accepted !== undefined ? { accepted } : {}),
      ...(groups !== undefined ? { groups } : {}),
      ...(rawText !== undefined ? { raw: rawText } : {}),
    };
  }
  return out;
}

function keyOverlapsQuestionSet(rawKey: string, owned: ReadonlySet<number>): boolean {
  const trimmed = rawKey.trim();
  const single = /^(\d+)$/.exec(trimmed);
  if (single) {
    const n = Number(single[1]);
    return Number.isSafeInteger(n) && n >= 1 && n <= 40 && owned.has(n);
  }
  const range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(trimmed);
  if (range) {
    const start = Number(range[1]);
    const end = Number(range[2]);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > 40) {
      return false;
    }
    for (const q of owned) {
      if (q >= start && q <= end) return true;
    }
  }
  return false;
}

function parseSinglePartEntry(
  rawPart: unknown,
  pi: number,
  seenPartNums: Set<number>,
  globalOwners: Map<number, string>,
): ListeningV2ImportPartParseResult {
  const pp = `$.parts[${pi}]`;
  const issues: ListeningV2ImportIssue[] = [];
  if (!isRecord(rawPart)) {
    addImportError(issues, pp, 'invalid_part', 'Part must be an object.');
    return { ok: false, questionNumbers: [], issues };
  }
  const rawPartNumber = rawPart.partNumber;
  if (rawPartNumber !== 1 && rawPartNumber !== 2 && rawPartNumber !== 3 && rawPartNumber !== 4) {
    addImportError(issues, `${pp}.partNumber`, 'invalid_part_number', 'partNumber must be 1, 2, 3, or 4.');
    return { ok: false, questionNumbers: [], issues };
  }
  const partNumber: ListeningV2PartNumber = rawPartNumber;
  if (seenPartNums.has(partNumber)) {
    addImportError(issues, `${pp}.partNumber`, 'duplicate_part_number', `Duplicate Part ${partNumber}.`);
    return { partNumber, ok: false, questionNumbers: [], issues };
  }
  seenPartNums.add(partNumber);

  if (!Array.isArray(rawPart.groups) || rawPart.groups.length === 0) {
    addImportError(issues, `${pp}.groups`, 'empty_groups', `Part ${partNumber} must contain at least one task group.`);
    return { partNumber, ok: false, questionNumbers: [], issues };
  }

  const partOwners = new Map<number, string>();
  const partQuestions: number[] = [];
  const groups: ListeningV2ImportGroup[] = [];

  rawPart.groups.forEach((g, gi) => {
    const parsedGroup = parseListeningV2ImportGroup(g, `${pp}.groups[${gi}]`, partOwners, partQuestions, issues);
    if (parsedGroup) groups.push(parsedGroup);
  });

  for (const [q, ownerPath] of partOwners.entries()) {
    const existing = globalOwners.get(q);
    if (existing !== undefined) {
      addImportError(issues, ownerPath, 'duplicate_question_number', `Question ${q} is already owned by ${existing}.`);
    }
  }

  for (let i = 1; i < partQuestions.length; i += 1) {
    if (partQuestions[i]! !== partQuestions[i - 1]! + 1) {
      addImportError(
        issues,
        pp,
        'non_contiguous_question_numbers',
        `Part ${partNumber} source question numbers must be contiguous in render order (found ${partQuestions[i - 1]} followed by ${partQuestions[i]}).`,
      );
      break;
    }
  }

  let transcript: ListeningV2ImportPart['transcript'];
  if (rawPart.transcript !== undefined && rawPart.transcript !== null) {
    const parsedSegments = parseTranscriptSegments(rawPart.transcript, `${pp}.transcript`, issues, false);
    if (parsedSegments.length > 0) transcript = parsedSegments;
  }

  const taggedIssues = issues.map((issue) => ({ ...issue, partNumber }));
  if (taggedIssues.length > 0) {
    return { partNumber, ok: false, questionNumbers: partQuestions, issues: taggedIssues };
  }

  for (const [q, ownerPath] of partOwners.entries()) {
    globalOwners.set(q, ownerPath);
  }
  return {
    partNumber,
    ok: true,
    questionNumbers: partQuestions,
    issues: [],
    part: {
      partNumber,
      ...(typeof rawPart.title === 'string' && rawPart.title.trim() ? { title: rawPart.title.trim() } : {}),
      groups,
      ...(transcript !== undefined ? { transcript } : {}),
    },
  };
}

/**
 * Parses `lisv2-import-v1` JSON with tolerant envelope extraction (§3.5) and
 * per-Part isolation (§3.4): valid Parts remain applyable via `partResults` / `partialData`
 * even when another Part contains malformed groups.
 */
export function parseListeningV2ImportJson(
  raw: string,
): ListeningV2ImportParseResult<ListeningV2ImportIRv1> {
  const rootErrors: ListeningV2ImportIssue[] = [];
  const warnings: ListeningV2ImportIssue[] = [];
  const root = parseTolerantJsonObject(raw, rootErrors, LISTENING_V2_IMPORT_SCHEMA);
  if (!root) return { ok: false, errors: rootErrors, rootErrors, warnings, partResults: [] };

  if (root.schema !== LISTENING_V2_IMPORT_SCHEMA) {
    addImportError(
      rootErrors,
      '$.schema',
      'invalid_schema',
      `Expected schema "${LISTENING_V2_IMPORT_SCHEMA}", got "${String(root.schema)}".`,
    );
  }
  if (root.difficulty !== undefined && root.difficulty !== null && !VALID_DIFFICULTIES.has(root.difficulty as ListeningV2Difficulty)) {
    addImportError(rootErrors, '$.difficulty', 'invalid_difficulty', 'difficulty must be Beginner, Intermediate, or Advanced.');
  }
  if (root.durationMinutes !== undefined && root.durationMinutes !== null && (!isPosInt(root.durationMinutes) || root.durationMinutes > 180)) {
    addImportError(rootErrors, '$.durationMinutes', 'invalid_duration', 'durationMinutes must be an integer between 1 and 180.');
  }
  if (!Array.isArray(root.parts) || root.parts.length === 0 || root.parts.length > 4) {
    addImportError(rootErrors, '$.parts', 'invalid_parts', 'parts must be an array of 1 to 4 Listening Parts.');
    return { ok: false, errors: rootErrors, rootErrors, warnings, partResults: [] };
  }

  const answerKey = parseAnswerKey(root.answerKey, warnings);
  const notes = Array.isArray(root.notes) ? root.notes.filter((n): n is string => typeof n === 'string' && n.trim().length > 0) : undefined;

  const seenPartNums = new Set<number>();
  const globalOwners = new Map<number, string>();
  const partResults: ListeningV2ImportPartParseResult[] = root.parts.map((rawPart, pi) =>
    parseSinglePartEntry(rawPart, pi, seenPartNums, globalOwners),
  );

  // Cross-Part boundary check: attaches boundary errors ONLY to the later Part (§3.4)
  const validIndices = partResults
    .map((res, index) => ({ res, index }))
    .filter((entry) => entry.res.ok && entry.res.partNumber !== undefined)
    .sort((a, b) => a.res.partNumber! - b.res.partNumber!);

  for (let i = 1; i < validIndices.length; i += 1) {
    const prev = validIndices[i - 1]!.res;
    const currEntry = validIndices[i]!;
    const curr = currEntry.res;
    const prevLast = prev.questionNumbers[prev.questionNumbers.length - 1];
    const currFirst = curr.questionNumbers[0];
    if (prevLast === undefined || currFirst === undefined) continue;
    const isAdjacentPart = curr.partNumber === prev.partNumber! + 1;
    const brokenBoundary = isAdjacentPart ? currFirst !== prevLast + 1 : currFirst <= prevLast;
    if (brokenBoundary) {
      const boundaryIssue: ListeningV2ImportIssue = {
        path: `$.parts[${currEntry.index}]`,
        code: 'non_contiguous_part_boundary',
        partNumber: curr.partNumber,
        severity: 'error',
        message: `Part ${curr.partNumber} starts at question ${currFirst}, expected ${isAdjacentPart ? prevLast + 1 : `> ${prevLast}`} after Part ${prev.partNumber}.`,
      };
      partResults[currEntry.index] = {
        ...curr,
        ok: false,
        part: undefined,
        issues: [...curr.issues, boundaryIssue],
      };
    }
  }

  const validParts: ListeningV2ImportPart[] = partResults
    .filter((r): r is ListeningV2ImportPartParseResult & { readonly part: ListeningV2ImportPart } => r.ok && Boolean(r.part))
    .map((r) => r.part);

  const baseMeta = {
    schema: LISTENING_V2_IMPORT_SCHEMA,
    ...(typeof root.title === 'string' && root.title.trim() ? { title: root.title.trim() } : {}),
    ...(typeof root.difficulty === 'string' ? { difficulty: root.difficulty as ListeningV2Difficulty } : {}),
    ...(typeof root.durationMinutes === 'number' ? { durationMinutes: root.durationMinutes } : {}),
    ...(notes && notes.length > 0 ? { notes } : {}),
  };

  const partErrors = partResults.flatMap((r) => r.issues);
  const allErrors = [...rootErrors, ...partErrors];

  if (allErrors.length === 0) {
    return {
      ok: true,
      warnings,
      partResults,
      data: { ...baseMeta, parts: validParts, answerKey },
    };
  }

  let partialData: ListeningV2ImportIRv1 | undefined;
  if (rootErrors.length === 0 && validParts.length > 0) {
    const validQuestions = new Set(partResults.filter((r) => r.ok).flatMap((r) => [...r.questionNumbers]));
    const scopedKey: Record<string, ListeningV2ImportAnswerEntry> = {};
    for (const [k, v] of Object.entries(answerKey)) {
      if (keyOverlapsQuestionSet(k, validQuestions)) scopedKey[k] = v;
    }
    partialData = { ...baseMeta, parts: validParts, answerKey: scopedKey };
  }

  return {
    ok: false,
    errors: allErrors,
    rootErrors,
    warnings,
    partResults,
    ...(partialData ? { partialData } : {}),
  };
}

function validateMultiPartTranscriptRoot(
  root: Record<string, unknown>,
  errors: ListeningV2ImportIssue[],
): readonly ListeningV2MultiPartTranscriptPartEntry[] {
  if (!Array.isArray(root.parts) || root.parts.length === 0 || root.parts.length > 4) {
    addImportError(errors, '$.parts', 'invalid_parts', 'parts must be an array of 1 to 4 Listening Parts.');
    return [];
  }

  const seenPartNums = new Set<ListeningV2PartNumber>();
  const parts: ListeningV2MultiPartTranscriptPartEntry[] = [];

  root.parts.forEach((rawEntry, index) => {
    const ep = `$.parts[${index}]`;
    if (!isRecord(rawEntry)) {
      addImportError(errors, ep, 'invalid_part', 'Part transcript entry must be an object.');
      return;
    }
    const rawPartNumber = rawEntry.partNumber;
    if (rawPartNumber !== 1 && rawPartNumber !== 2 && rawPartNumber !== 3 && rawPartNumber !== 4) {
      addImportError(errors, `${ep}.partNumber`, 'invalid_part_number', 'partNumber must be 1, 2, 3, or 4.');
      return;
    }
    if (seenPartNums.has(rawPartNumber)) {
      addImportError(errors, `${ep}.partNumber`, 'duplicate_part_number', `Duplicate Part ${rawPartNumber} in transcript payload.`);
      return;
    }
    seenPartNums.add(rawPartNumber);
    const segments = parseTranscriptSegments(rawEntry.segments, `${ep}.segments`, errors, true);
    if (segments.length > 0) {
      parts.push({ partNumber: rawPartNumber, segments });
    }
  });

  return parts;
}

const TRANSCRIPT_SCHEMAS = [LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA, LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA] as const;

export function parseListeningV2MultiPartTranscriptImportJson(
  raw: string,
): ListeningV2ImportParseResult<ListeningV2MultiPartTranscriptImportIRv1> {
  const errors: ListeningV2ImportIssue[] = [];
  const warnings: ListeningV2ImportIssue[] = [];
  const root = parseTolerantJsonObject(raw, errors, TRANSCRIPT_SCHEMAS);
  if (!root) return { ok: false, errors, warnings };

  if (root.schema !== LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA) {
    addImportError(
      errors,
      '$.schema',
      'invalid_schema',
      `Expected schema "${LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA}", got "${String(root.schema)}".`,
    );
  }
  const parts = validateMultiPartTranscriptRoot(root, errors);
  if (errors.length > 0) return { ok: false, errors, warnings };
  return {
    ok: true,
    warnings,
    data: { schema: LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA, parts },
  };
}

export function parseListeningV2TranscriptImportPayload(
  raw: string,
): ListeningV2ImportParseResult<ListeningV2TranscriptImportPayload> {
  const errors: ListeningV2ImportIssue[] = [];
  const warnings: ListeningV2ImportIssue[] = [];
  const root = parseTolerantJsonObject(raw, errors, TRANSCRIPT_SCHEMAS);
  if (!root) return { ok: false, errors, warnings };

  if (root.schema === LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA) {
    const parts = validateMultiPartTranscriptRoot(root, errors);
    if (errors.length > 0) return { ok: false, errors, warnings };
    return {
      ok: true,
      warnings,
      data: { schema: LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA, parts },
    };
  }

  if (root.schema === LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA) {
    const segments = parseTranscriptSegments(root.segments, '$.segments', errors, true);
    if (errors.length > 0) return { ok: false, errors, warnings };
    return {
      ok: true,
      warnings,
      data: { schema: LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA, segments },
    };
  }

  addImportError(
    errors,
    '$.schema',
    'invalid_schema',
    `Expected schema "${LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA}" or "${LISTENING_V2_TRANSCRIPT_MULTI_IMPORT_SCHEMA}", got "${String(root.schema)}".`,
  );
  return { ok: false, errors, warnings };
}

export function parseListeningV2TranscriptImportJson(
  raw: string,
): ListeningV2ImportParseResult<ListeningV2TranscriptImportIRv1> {
  const errors: ListeningV2ImportIssue[] = [];
  const warnings: ListeningV2ImportIssue[] = [];
  const root = parseTolerantJsonObject(raw, errors, TRANSCRIPT_SCHEMAS);
  if (!root) return { ok: false, errors, warnings };

  if (root.schema !== LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA) {
    addImportError(
      errors,
      '$.schema',
      'invalid_schema',
      `Expected schema "${LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA}", got "${String(root.schema)}".`,
    );
  }
  const segments = parseTranscriptSegments(root.segments, '$.segments', errors, true);
  if (errors.length > 0) return { ok: false, errors, warnings };
  return {
    ok: true,
    warnings,
    data: { schema: LISTENING_V2_TRANSCRIPT_IMPORT_SCHEMA, segments },
  };
}

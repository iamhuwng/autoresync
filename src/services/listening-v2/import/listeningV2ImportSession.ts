import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import { extractTextFromFile, inspectPdfTextLayers } from '../../file-extractor/file.extractor';
import { compileListeningV2ImportAnswers, type ListeningV2ImportAnswerOwner } from './listeningV2ImportAnswerCompiler';
import { checkListeningV2PartEvidence } from './listeningV2ImportEvidence';
import { formatSourceTermImportErrors } from './listeningV2ImportFixPrompt';
import { collectListeningV2ImportGroupOwners } from './listeningV2ImportGroupCompiler';
import { parseListeningV2ImportJson } from './listeningV2ImportParser';
import {
  extractQuestionRangeLedger,
  filterAnswerKeyRowsForRange,
  type ListeningV2SourceChannel,
} from './listeningV2ImportSourceZones';
import { applyListeningV2ImportTextHygiene } from './listeningV2ImportTextHygiene';
import {
  ocrScannedPdfPages,
  type ListeningV2PdfOcrDeps,
  type ListeningV2PdfOcrProgress,
} from './listeningV2PdfOcr';
import { requestListeningV2ImportExtract, type ListeningV2ImportExtractDeps } from './listeningV2ImportWorkerClient';
import {
  LISTENING_V2_IMPORT_SCHEMA,
  type ListeningV2ImportAnswerEntry,
  type ListeningV2ImportAnswerReviewItem,
  type ListeningV2ImportIRv1,
  type ListeningV2ImportIssue,
  type ListeningV2ImportRoutingHint,
  type ListeningV2ImportUsage,
} from './listeningV2Import.types';

export type ListeningV2ImportPartStatus = 'pending' | 'extracting' | 'retrying' | 'ready' | 'failed';

export interface ListeningV2ImportPartCheckpoint {
  readonly cardId?: string;
  readonly partNumber: ListeningV2PartNumber;
  readonly sourceText: string;
  readonly filteredAnswerKey?: string;
  readonly status: ListeningV2ImportPartStatus;
  readonly ir?: ListeningV2ImportIRv1;
  readonly questionCount?: number;
  readonly questionNumbers?: readonly number[];
  readonly missingAnswerCount?: number;
  readonly attempts: number;
  readonly expectedRange?: { readonly start: number; readonly end: number };
  readonly routingHint?: ListeningV2ImportRoutingHint;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly repairable?: boolean;
  readonly issues?: readonly ListeningV2ImportIssue[];
  readonly warnings?: readonly ListeningV2ImportIssue[];
  readonly answerReviews?: readonly ListeningV2ImportAnswerReviewItem[];
  readonly notes?: readonly string[];
  readonly usage?: ListeningV2ImportUsage;
  readonly source?: 'workers-ai' | 'external-json';
}

export interface ExternalPasteSessionResult {
  readonly rootErrors: readonly ListeningV2ImportIssue[];
  readonly checkpoints: readonly ListeningV2ImportPartCheckpoint[];
  readonly warnings: readonly ListeningV2ImportIssue[];
  readonly notes: readonly string[];
  readonly globalNotes: readonly string[];
}

const HALT_SEQUENCE_CODES = new Set<string>(['ai_quota_exhausted', 'rate_limited', 'restore_in_progress', 'teacher_required', 'aborted']);

function detectSourceChannel(fileName: string): ListeningV2SourceChannel {
  const ext = fileName.toLowerCase().split('.').pop();
  return ext === 'pdf' ? 'pdf' : ext === 'docx' ? 'docx' : ext === 'md' || ext === 'markdown' ? 'md' : 'txt';
}

function sumUsage(a?: ListeningV2ImportUsage, b?: ListeningV2ImportUsage): ListeningV2ImportUsage | undefined {
  if (!a && !b) return undefined;
  const promptTokens = (a?.promptTokens ?? 0) + (b?.promptTokens ?? 0);
  const completionTokens = (a?.completionTokens ?? 0) + (b?.completionTokens ?? 0);
  return {
    ...(promptTokens > 0 || a?.promptTokens !== undefined || b?.promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens > 0 || a?.completionTokens !== undefined || b?.completionTokens !== undefined ? { completionTokens } : {}),
  };
}

function collectIrPartQuestions(ir: ListeningV2ImportIRv1): number[] {
  const owners: ListeningV2ImportAnswerOwner[] = [];
  ir.parts.forEach((p, pi) =>
    p.groups.forEach((g, gi) => collectListeningV2ImportGroupOwners(g, `$.parts[${pi}].groups[${gi}]`, owners)),
  );
  return owners.flatMap((o) => [...o.questionNumbers]);
}

export interface ExtractListeningSourceOptions {
  readonly signal?: AbortSignal;
  readonly onOcrProgress?: (progress: ListeningV2PdfOcrProgress) => void;
  readonly ocrDeps?: ListeningV2PdfOcrDeps;
}

/**
 * Extracts text from `.txt`, `.md`, `.docx` (with pipe tables preserved), or `.pdf`
 * (using fast local text-layer extraction when present, or client-driven page-by-page AI OCR for scanned PDFs).
 */
export async function extractListeningSourceFromFile(
  file: File,
  options?: ExtractListeningSourceOptions,
): Promise<
  | {
      readonly ok: true;
      readonly text: string;
      readonly channel: ListeningV2SourceChannel;
      readonly ocrPageCount?: number;
    }
  | { readonly ok: false; readonly error: string; readonly code?: string }
> {
  const channel = detectSourceChannel(file.name);
  if (channel === 'pdf') {
    const inspected = await inspectPdfTextLayers(file);
    if (options?.signal?.aborted) {
      return { ok: false, error: 'PDF OCR cancelled.', code: 'aborted' };
    }
    if (!inspected.success) {
      return { ok: false, error: inspected.error };
    }
    const needsOcr = inspected.data.pages.some((page) => page.needsOcr);
    if (!needsOcr) {
      const localText = inspected.data.pages
        .map((page) => page.text.trim())
        .filter(Boolean)
        .join('\n\n')
        .trim();
      if (localText) {
        return { ok: true, text: localText, channel: 'pdf' };
      }
    }
    const ocrResult = await ocrScannedPdfPages(file, inspected.data, {
      signal: options?.signal,
      onProgress: options?.onOcrProgress,
      deps: options?.ocrDeps,
    });
    if (!ocrResult.ok) {
      return { ok: false, error: ocrResult.error, code: ocrResult.code };
    }
    return {
      ok: true,
      text: ocrResult.text,
      channel: 'pdf-ocr',
      ocrPageCount: ocrResult.ocrPageCount,
    };
  }
  const result = await extractTextFromFile(file, {
    preserveTables: true,
    ...(channel === 'docx' ? { preserveInlineFormatting: true } : {}),
  });
  return result.success
    ? { ok: true, text: result.data, channel }
    : { ok: false, error: result.error };
}

function previewPartAnswersAndHygiene(partIr: ListeningV2ImportIRv1) {
  const hygiene = applyListeningV2ImportTextHygiene(partIr);
  const owners: ListeningV2ImportAnswerOwner[] = [];
  hygiene.ir.parts.forEach((p, pi) =>
    p.groups.forEach((g, gi) => collectListeningV2ImportGroupOwners(g, `$.parts[${pi}].groups[${gi}]`, owners)),
  );
  const compiled = compileListeningV2ImportAnswers(owners, hygiene.ir.answerKey);
  return {
    ir: hygiene.ir,
    missingAnswerCount: compiled.missingCount,
    answerReviews: compiled.answerReviews,
    warnings: [...hygiene.warnings, ...compiled.warnings],
  };
}

/** O(|owned|) bounded scoping of answerKey to a single Part; excludes cross-Part straddling ranges. */
function scopeAnswerKeyToPart(
  fullKey: Readonly<Record<string, ListeningV2ImportAnswerEntry>>,
  questionNumbers: readonly number[],
  partNumber: ListeningV2PartNumber,
): { readonly scoped: Record<string, ListeningV2ImportAnswerEntry>; readonly warnings: readonly ListeningV2ImportIssue[] } {
  const owned = new Set(questionNumbers);
  const scoped: Record<string, ListeningV2ImportAnswerEntry> = {};
  const warnings: ListeningV2ImportIssue[] = [];
  for (const [k, v] of Object.entries(fullKey)) {
    const trimmed = k.trim();
    const single = /^(\d+)$/.exec(trimmed);
    if (single) {
      const n = Number(single[1]);
      if (Number.isSafeInteger(n) && n >= 1 && n <= 40 && owned.has(n)) scoped[k] = v;
      continue;
    }
    const range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(trimmed);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > 40) {
        warnings.push({ path: `$.answerKey["${k}"]`, code: 'invalid_answer_key_format', partNumber, severity: 'warning', message: `Ignored out-of-range answer key "${k}".` });
        continue;
      }
      let overlapCount = 0;
      for (const q of owned) if (q >= start && q <= end) overlapCount += 1;
      if (overlapCount === 0) continue;
      if (overlapCount === end - start + 1) {
        scoped[k] = v;
      } else {
        warnings.push({
          path: `$.answerKey["${k}"]`, code: 'cross_part_answer_key_range', partNumber, severity: 'warning',
          message: `Answer key range "${k}" crosses Part ${partNumber} boundaries and was cleared for review.`,
        });
      }
    }
  }
  return { scoped, warnings };
}

/** Builds unified per-Part checkpoints from a pasted External AI JSON payload (§3.4, §8.3). */
export function buildCheckpointsFromExternalPaste(rawJson: string): ExternalPasteSessionResult {
  const parsed = parseListeningV2ImportJson(rawJson);
  const rootErrors = parsed.ok ? [] : (parsed.rootErrors ?? parsed.errors);
  const partResults = parsed.partResults ?? [];
  if (rootErrors.length > 0 && partResults.length === 0) {
    return { rootErrors, checkpoints: [], warnings: parsed.warnings, notes: [], globalNotes: [] };
  }

  const baseIr = parsed.ok ? parsed.data : parsed.partialData;
  const fullAnswerKey = baseIr?.answerKey ?? {};
  const allNotes = baseIr?.notes ?? [];
  const globalNotes = allNotes.filter((n) => {
    const trimmed = n.trim();
    return !/^Q\s*\d{1,2}\b/i.test(trimmed) && !/^Part\s*[1-4]\b/i.test(trimmed);
  });
  const checkpoints: ListeningV2ImportPartCheckpoint[] = partResults.map((pr, cardIdx) => {
    const partNumber = pr.partNumber ?? 1;
    const cardId = `ext-${cardIdx}-p${partNumber}`;
    if (!pr.ok || !pr.part) {
      return {
        cardId, partNumber, sourceText: '', status: 'failed', attempts: 1, repairable: true, source: 'external-json',
        errorCode: pr.issues[0]?.code ?? 'schema_validation_failed',
        errorMessage: pr.issues[0]?.message ?? `Part ${partNumber} failed validation.`,
        issues: pr.issues,
      };
    }

    const { scoped, warnings: scopeWarnings } = scopeAnswerKeyToPart(fullAnswerKey, pr.questionNumbers, pr.part.partNumber);
    const partNotes = allNotes.filter((n) => {
      const qm = /^Q\s*(\d{1,2})\b/i.exec(n.trim());
      if (qm) return pr.questionNumbers.includes(Number(qm[1]));
      const pm = /^Part\s*([1-4])\b/i.exec(n.trim());
      if (pm) return Number(pm[1]) === pr.part!.partNumber;
      return false;
    });
    const singlePartIr: ListeningV2ImportIRv1 = {
      schema: LISTENING_V2_IMPORT_SCHEMA,
      ...(baseIr?.title ? { title: baseIr.title } : {}),
      ...(baseIr?.difficulty ? { difficulty: baseIr.difficulty } : {}),
      ...(baseIr?.durationMinutes ? { durationMinutes: baseIr.durationMinutes } : {}),
      parts: [pr.part], answerKey: scoped, ...(partNotes.length > 0 ? { notes: partNotes } : {}),
    };
    const evidence = checkListeningV2PartEvidence({ partNumber: pr.part.partNumber, compiledPartIr: singlePartIr, strictSinglePartKeys: false });
    const preview = previewPartAnswersAndHygiene(singlePartIr);

    return {
      cardId, partNumber: pr.part.partNumber, sourceText: '', status: evidence.ok ? 'ready' : 'failed', attempts: 1,
      ir: preview.ir, questionCount: evidence.questionNumbers.length, questionNumbers: evidence.questionNumbers,
      missingAnswerCount: preview.missingAnswerCount, answerReviews: preview.answerReviews,
      warnings: [...scopeWarnings, ...evidence.warnings, ...preview.warnings],
      ...(partNotes.length > 0 ? { notes: partNotes } : {}),
      ...(evidence.ok ? {} : {
        errorCode: evidence.issues[0]?.code ?? 'evidence_check_failed',
        errorMessage: evidence.issues[0]?.message ?? 'Part evidence check failed.',
        issues: evidence.issues, repairable: true,
      }),
      source: 'external-json',
    };
  });

  return { rootErrors, checkpoints, warnings: parsed.warnings, notes: allNotes, globalNotes };
}

export async function extractSingleListeningV2Part(input: {
  readonly checkpoint: ListeningV2ImportPartCheckpoint;
  readonly answerKeyText?: string;
  readonly onProgress?: (next: ListeningV2ImportPartCheckpoint) => void;
  readonly deps?: ListeningV2ImportExtractDeps;
}): Promise<ListeningV2ImportPartCheckpoint> {
  const maxRepairs = Math.min(1, Math.max(0, input.deps?.maxRepairAttempts ?? 1));
  const ledger = input.checkpoint.expectedRange ?? extractQuestionRangeLedger(input.checkpoint.sourceText);
  const expectedQuestions = ledger ? { start: ledger.start, end: ledger.end } : undefined;
  const scopedAnswerKey =
    input.checkpoint.filteredAnswerKey ?? filterAnswerKeyRowsForRange(input.answerKeyText, expectedQuestions ?? null);
  let repairErrors: readonly string[] | undefined;
  let previousOutput: string | undefined;
  let attempts = input.checkpoint.attempts;
  let totalUsage = input.checkpoint.usage;

  for (let pass = 0; pass <= maxRepairs; pass += 1) {
    attempts += 1;
    input.onProgress?.({ ...input.checkpoint, status: pass === 0 ? 'extracting' : 'retrying', attempts, errorCode: undefined, errorMessage: undefined, issues: undefined });

    const res = await requestListeningV2ImportExtract(
      { partNumber: input.checkpoint.partNumber, sourceText: input.checkpoint.sourceText, answerKeyText: scopedAnswerKey, expectedQuestions, repairErrors, previousOutput },
      input.deps,
    );

    if (!res.ok) {
      const canRepair = res.status === 502 && res.code === 'ai_incomplete';
      if (canRepair && pass < maxRepairs) {
        previousOutput = undefined;
        repairErrors = ['Previous response was truncated before completing the JSON. Return ONLY the complete compact lisv2-import-v1 JSON for this Part and omit optional title/notes verbosity.'];
        continue;
      }
      return { ...input.checkpoint, status: 'failed', attempts, errorCode: res.code, errorMessage: res.message, repairable: canRepair, ...(totalUsage ? { usage: totalUsage } : {}) };
    }

    totalUsage = sumUsage(totalUsage, res.usage);
    const parsed = parseListeningV2ImportJson(res.rawText);
    if (!parsed.ok) {
      if (pass < maxRepairs) { repairErrors = formatSourceTermImportErrors(parsed.errors); previousOutput = res.rawText; continue; }
      return { ...input.checkpoint, status: 'failed', attempts, errorCode: 'schema_validation_failed', errorMessage: parsed.errors[0]?.message ?? 'AI output failed Listening V2 JSON validation.', repairable: true, issues: parsed.errors, ...(totalUsage ? { usage: totalUsage } : {}) };
    }

    const evidence = checkListeningV2PartEvidence({
      partNumber: input.checkpoint.partNumber, compiledPartIr: parsed.data,
      sourceText: input.checkpoint.sourceText, expectedRange: expectedQuestions, suppliedAnswerKeyText: scopedAnswerKey ?? input.answerKeyText,
    });
    if (!evidence.ok) {
      if (pass < maxRepairs) { repairErrors = formatSourceTermImportErrors(evidence.issues); previousOutput = res.rawText; continue; }
      return { ...input.checkpoint, status: 'failed', attempts, errorCode: evidence.issues[0]?.code ?? 'evidence_check_failed', errorMessage: evidence.issues[0]?.message ?? 'Part evidence check failed.', repairable: true, issues: evidence.issues, warnings: evidence.warnings, ...(totalUsage ? { usage: totalUsage } : {}) };
    }
    if (evidence.unboundAnswerKeyNumbers.length > 0 && pass < maxRepairs) {
      repairErrors = formatSourceTermImportErrors(evidence.warnings.filter((w) => w.code === 'unbound_supplied_answer_key'));
      previousOutput = res.rawText;
      continue;
    }

    const { scoped, warnings: scopeWarnings } = scopeAnswerKeyToPart(parsed.data.answerKey, evidence.questionNumbers, input.checkpoint.partNumber);
    const preview = previewPartAnswersAndHygiene({ ...parsed.data, answerKey: scoped });
    return {
      ...input.checkpoint, status: 'ready', attempts, ir: preview.ir,
      questionCount: evidence.questionNumbers.length, questionNumbers: evidence.questionNumbers,
      missingAnswerCount: preview.missingAnswerCount, answerReviews: preview.answerReviews,
      warnings: [...scopeWarnings, ...evidence.warnings, ...preview.warnings], notes: parsed.data.notes,
      ...(totalUsage ? { usage: totalUsage } : {}), errorCode: undefined, errorMessage: undefined, issues: undefined, repairable: false, source: 'workers-ai',
    };
  }
  return { ...input.checkpoint, status: 'failed', attempts, ...(totalUsage ? { usage: totalUsage } : {}) };
}

export async function runListeningV2SequentialImport(input: {
  readonly checkpoints: readonly ListeningV2ImportPartCheckpoint[];
  readonly answerKeyText?: string;
  readonly onCheckpointUpdate: (next: readonly ListeningV2ImportPartCheckpoint[]) => void;
  readonly deps?: ListeningV2ImportExtractDeps;
}): Promise<readonly ListeningV2ImportPartCheckpoint[]> {
  let current = [...input.checkpoints];
  for (let i = 0; i < current.length; i += 1) {
    if (input.deps?.signal?.aborted) break;
    const item = current[i]!;
    if (item.status === 'ready' || item.routingHint?.route === 'external-ai') continue;
    const updated = await extractSingleListeningV2Part({
      checkpoint: item, answerKeyText: input.answerKeyText, deps: input.deps,
      onProgress: (progressItem) => { current = current.map((c, idx) => (idx === i ? progressItem : c)); input.onCheckpointUpdate(current); },
    });
    current = current.map((c, idx) => (idx === i ? updated : c));
    input.onCheckpointUpdate(current);
    if (updated.status === 'failed' && updated.errorCode && HALT_SEQUENCE_CODES.has(updated.errorCode)) break;
  }
  return current;
}

export function applyExternalJsonToPartCheckpoint(
  checkpoint: ListeningV2ImportPartCheckpoint,
  rawJson: string,
  suppliedAnswerKeyText?: string,
  otherCheckpoints?: readonly ListeningV2ImportPartCheckpoint[],
): { readonly ok: true; readonly checkpoint: ListeningV2ImportPartCheckpoint } | { readonly ok: false; readonly errors: readonly ListeningV2ImportIssue[] } {
  const parsed = parseListeningV2ImportJson(rawJson);
  if (!parsed.ok) return { ok: false, errors: parsed.errors };
  const evidence = checkListeningV2PartEvidence({
    partNumber: checkpoint.partNumber, compiledPartIr: parsed.data,
    sourceText: checkpoint.sourceText, expectedRange: checkpoint.expectedRange, suppliedAnswerKeyText,
  });
  if (!evidence.ok) return { ok: false, errors: evidence.issues };

  if (otherCheckpoints) {
    const newSet = new Set(evidence.questionNumbers);
    for (const sibling of otherCheckpoints) {
      if (sibling === checkpoint || (checkpoint.cardId && sibling.cardId === checkpoint.cardId)) continue;
      if (sibling.status !== 'ready' || !sibling.ir) continue;
      if (sibling.partNumber === checkpoint.partNumber) {
        return { ok: false, errors: [{ path: '$.parts[0].partNumber', code: 'duplicate_part_number', partNumber: checkpoint.partNumber, severity: 'error', message: `Part ${checkpoint.partNumber} is already ready in another card.` }] };
      }
      const sibQs = sibling.questionNumbers ?? collectIrPartQuestions(sibling.ir);
      const overlap = sibQs.filter((q) => newSet.has(q));
      if (overlap.length > 0) {
        return { ok: false, errors: [{ path: '$.parts[0].groups', code: 'duplicate_question_number', partNumber: checkpoint.partNumber, questionNumbers: overlap, severity: 'error', message: `Replacement Part ${checkpoint.partNumber} reuses question(s) [${overlap.join(', ')}] already owned by Part ${sibling.partNumber}.` }] };
      }
    }
  }

  const { scoped, warnings: scopeWarnings } = scopeAnswerKeyToPart(parsed.data.answerKey, evidence.questionNumbers, checkpoint.partNumber);
  const preview = previewPartAnswersAndHygiene({ ...parsed.data, answerKey: scoped });
  return {
    ok: true,
    checkpoint: {
      ...checkpoint, status: 'ready', ir: preview.ir,
      questionCount: evidence.questionNumbers.length, questionNumbers: evidence.questionNumbers,
      missingAnswerCount: preview.missingAnswerCount, answerReviews: preview.answerReviews,
      warnings: [...scopeWarnings, ...evidence.warnings, ...preview.warnings], notes: parsed.data.notes,
      errorCode: undefined, errorMessage: undefined, issues: undefined, repairable: false, source: 'external-json',
    },
  };
}

export function mergeListeningV2CheckpointsToIR(
  checkpoints: readonly ListeningV2ImportPartCheckpoint[],
  extraGlobalNotes?: readonly string[],
): ListeningV2ImportIRv1 | null {
  const ready = checkpoints
    .filter((c): c is ListeningV2ImportPartCheckpoint & { readonly ir: ListeningV2ImportIRv1 } => c.status === 'ready' && Boolean(c.ir && c.ir.parts.length === 1))
    .sort((a, b) => a.partNumber - b.partNumber);
  if (ready.length === 0) return null;

  const seenPartNumbers = new Set<number>();
  const seenQuestions = new Set<number>();
  const answerKey: Record<string, ListeningV2ImportAnswerEntry> = {};
  const collidingKeys = new Set<string>();
  const notes: string[] = [];
  const seenNotes = new Set<string>();
  const appendUniqueNote = (note: string) => {
    if (!seenNotes.has(note)) {
      seenNotes.add(note);
      notes.push(note);
    }
  };
  if (extraGlobalNotes) {
    for (const note of extraGlobalNotes) appendUniqueNote(note);
  }
  let title: string | undefined;
  let difficulty: ListeningV2ImportIRv1['difficulty'];
  let durationMinutes: number | undefined;

  for (const item of ready) {
    if (seenPartNumbers.has(item.partNumber)) return null;
    seenPartNumbers.add(item.partNumber);
    const qs = item.questionNumbers ?? collectIrPartQuestions(item.ir);
    for (const q of qs) {
      if (seenQuestions.has(q)) return null;
      seenQuestions.add(q);
    }
    const { scoped } = scopeAnswerKeyToPart(item.ir.answerKey, qs, item.partNumber);
    if (!title && item.ir.title) title = item.ir.title;
    if (!difficulty && item.ir.difficulty) difficulty = item.ir.difficulty;
    if (!durationMinutes && item.ir.durationMinutes) durationMinutes = item.ir.durationMinutes;
    for (const [key, entry] of Object.entries(scoped)) {
      if (collidingKeys.has(key) || Object.prototype.hasOwnProperty.call(answerKey, key)) {
        collidingKeys.add(key);
        delete answerKey[key];
      } else {
        answerKey[key] = entry;
      }
    }
    if (item.ir.notes) {
      for (const note of item.ir.notes) appendUniqueNote(note);
    }
  }

  return {
    schema: LISTENING_V2_IMPORT_SCHEMA,
    ...(title ? { title } : {}),
    ...(difficulty ? { difficulty } : {}),
    ...(durationMinutes ? { durationMinutes } : {}),
    parts: ready.map((item) => item.ir.parts[0]!),
    answerKey,
    ...(notes.length > 0 ? { notes } : {}),
  };
}

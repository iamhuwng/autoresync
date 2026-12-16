import type { ListeningV2PartNumber } from '../../../types/listeningV2.types';
import type { ListeningV2CanonicalTaskType } from '../../../types/listeningV2Taxonomy';
import type { ListeningV2ImportRoutingHint } from './listeningV2Import.types';

export type ListeningV2SourceChannel = 'paste' | 'txt' | 'md' | 'docx' | 'pdf' | 'pdf-ocr';

/** Task types disqualified from in-app extraction after §9 structural-fidelity qualification. */
export const LISTENING_V2_IN_APP_UNSUPPORTED_TASK_TYPES: readonly ListeningV2CanonicalTaskType[] = [];

export interface ListeningV2QuestionRangeEntry {
  readonly start: number;
  readonly end: number;
  readonly lineIndex: number;
}

export interface ListeningV2QuestionRangeLedger {
  readonly start: number;
  readonly end: number;
  readonly ranges: readonly ListeningV2QuestionRangeEntry[];
}

export interface ListeningV2AnalyzedPart {
  readonly partNumber: ListeningV2PartNumber;
  readonly text: string;
  readonly expectedRange: ListeningV2QuestionRangeLedger | null;
  readonly filteredAnswerKey?: string;
  readonly suppliedAnswerKeyCount: number;
  readonly routingHint: ListeningV2ImportRoutingHint;
}

export interface ListeningV2SourceZoneAnalysis {
  readonly questionZone: string;
  readonly answerKeyZone?: string;
  readonly audioscriptZone?: string;
  readonly parts: readonly ListeningV2AnalyzedPart[];
  readonly usedExplicitHeadings: boolean;
  readonly sourceChannel: ListeningV2SourceChannel;
}

const ANSWER_KEY_HEADING_RE =
  /^[ \t]*(?:#{1,6}[ \t]*)?(?:IELTS[ \t]+LISTENING[ \t]+)?(?:ANSWER[ \t]*KEY|ANSWERS|KEY[ \t]+TO[ \t]+ANSWERS)[ \t]*:?[ \t]*$/i;

const AUDIOSCRIPT_HEADING_RE =
  /^[ \t]*(?:#{1,6}[ \t]*)?(?:IELTS[ \t]+LISTENING[ \t]+)?(?:AUDIO[ \t]*SCRIPTS?|TAPE[ \t]*SCRIPTS?|TRANSCRIPTS?|LISTENING[ \t]+SCRIPT)[ \t]*:?[ \t]*$/i;

const PART_HEADING_RE =
  /^[ \t]*(?:#{1,6}[ \t]*)?(?:IELTS[ \t]+LISTENING[ \t]+)?(?:PART|SECTION)[ \t]+(1|2|3|4|ONE|TWO|THREE|FOUR)\b[^\r\n]*$/i;

const WORD_TO_PART_NUMBER: Readonly<Record<string, ListeningV2PartNumber>> = {
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
};

const NUMBERED_ANSWER_LINE_RE =
  /^[ \t]*(?:Q\.?[ \t]*)?(\d{1,2})(?:[ \t]*(?:-|–|—|&|and|to)[ \t]*(\d{1,2}))?[ \t]*(?:[.):\-–—][ \t]*|[ \t]+)\S/i;

const QUESTION_RANGE_HEADING_RE =
  /\bQuestions?[ \t]+(\d{1,2})(?:[ \t]*(?:-|–|—|to|&|and)[ \t]*(\d{1,2}))?\b/gi;

const PDF_FLATTENED_GRID_CUE_RE =
  /\b(?:complete\s+the\s+(?:table|flow[\s-]?chart)|(?:table|flow[\s-]?chart)\s+below)\b/i;

const VISUAL_LABELLING_CUE_RE =
  /\blabel\s+the\s+(?:map|plan|diagram)\b/i;

function sourceTextForMatching(text: string): string {
  return text
    .replace(/<\/?(?:strong|em|u|s)>/gi, '')
    .replace(/&amp;/gi, '&')
    .replace(/(?:\*\*|__)(.*?)(?:\*\*|__)/g, '$1')
    .replace(/^\s*(?:\*|`|_)+\s*/g, '')
    .replace(/\s*(?:\*|`|_)+\s*$/g, '');
}

/** Advisory IELTS standard 10-questions-per-Part prior (warning-only when no range heading is printed). */
export function getIeltsPartPriorRange(partNumber: ListeningV2PartNumber): {
  readonly start: number;
  readonly end: number;
} {
  return { start: (partNumber - 1) * 10 + 1, end: partNumber * 10 };
}

/**
 * Deterministically cuts raw pasted/uploaded Listening text into question zone,
 * answer-key zone, and audioscript zone (§4.4 v3.1).
 * Excludes trailing audioscript `PART 1..4` headings from Part 4 / question extraction.
 */
export function splitSourceZones(rawText: string): {
  readonly questionZone: string;
  readonly answerKeyZone?: string;
  readonly audioscriptZone?: string;
} {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const markers: Array<{ kind: 'answerKey' | 'audioscript'; lineIndex: number }> = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = sourceTextForMatching(lines[i]!);
    if (i === 0) continue;
    if (ANSWER_KEY_HEADING_RE.test(line)) {
      const lookahead = lines.slice(i + 1, Math.min(lines.length, i + 12));
      if (lookahead.some((l) => NUMBERED_ANSWER_LINE_RE.test(sourceTextForMatching(l)))) {
        markers.push({ kind: 'answerKey', lineIndex: i });
      }
      continue;
    }
    if (AUDIOSCRIPT_HEADING_RE.test(line)) {
      markers.push({ kind: 'audioscript', lineIndex: i });
    }
  }

  if (markers.length === 0) {
    return { questionZone: rawText.replace(/\r\n/g, '\n').trim() };
  }

  const questionZone = lines.slice(0, markers[0]!.lineIndex).join('\n').trim();
  const answerKeyChunks: string[] = [];
  const audioscriptChunks: string[] = [];

  for (let m = 0; m < markers.length; m += 1) {
    const startLine = markers[m]!.lineIndex + 1;
    const endLine = m + 1 < markers.length ? markers[m + 1]!.lineIndex : lines.length;
    const body = lines.slice(startLine, endLine).join('\n').trim();
    if (!body) continue;
    if (markers[m]!.kind === 'answerKey') answerKeyChunks.push(body);
    else audioscriptChunks.push(body);
  }

  return {
    questionZone,
    ...(answerKeyChunks.length > 0 ? { answerKeyZone: answerKeyChunks.join('\n') } : {}),
    ...(audioscriptChunks.length > 0 ? { audioscriptZone: audioscriptChunks.join('\n\n') } : {}),
  };
}

/** Extracts redacted printed `Questions N-M` ranges and line indexes from a Part's question zone. */
export function extractQuestionRangeLedger(sourceText?: string): ListeningV2QuestionRangeLedger | null {
  if (!sourceText?.trim()) return null;
  const lines = sourceText.replace(/\r\n/g, '\n').split('\n');
  const ranges: ListeningV2QuestionRangeEntry[] = [];
  let min = Infinity;
  let max = -Infinity;

  lines.forEach((line, lineIndex) => {
    for (const match of sourceTextForMatching(line).matchAll(QUESTION_RANGE_HEADING_RE)) {
      const start = Number(match[1]);
      const end = match[2] ? Number(match[2]) : start;
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 1 && end >= start && end <= 40) {
        ranges.push({ start, end, lineIndex });
        if (start < min) min = start;
        if (end > max) max = end;
      }
    }
  });

  if (!Number.isFinite(min) || min > max) return null;
  return { start: min, end: max, ranges };
}

export interface ListeningV2ExplicitMultiSelectRange {
  readonly start: number;
  readonly end: number;
  readonly selectionLimit: 2 | 3;
}

const EXPLICIT_MULTI_SELECT_CUE_RE =
  /\b(?:choose|select)\s+(two|three|2|3)\s+(?:letters?|answers?|options?)\b/i;

/**
 * Finds printed `Questions N-M` headings (span 2 or 3) immediately followed by an explicit
 * `"Choose TWO/THREE letters/answers/options"` cue so evidence verification can catch split items.
 */
export function extractExplicitMultiSelectRanges(
  sourceText?: string,
): readonly ListeningV2ExplicitMultiSelectRange[] {
  const ledger = extractQuestionRangeLedger(sourceText);
  if (!ledger || !sourceText) return [];
  const lines = sourceText.replace(/\r\n/g, '\n').split('\n');
  const results: ListeningV2ExplicitMultiSelectRange[] = [];

  for (let idx = 0; idx < ledger.ranges.length; idx += 1) {
    const entry = ledger.ranges[idx]!;
    const span = entry.end - entry.start + 1;
    if (span !== 2 && span !== 3) continue;
    const nextHeadingLine = ledger.ranges[idx + 1]?.lineIndex ?? lines.length;
    const stopLine = Math.min(nextHeadingLine, entry.lineIndex + 6);
    const windowText = lines.slice(entry.lineIndex, stopLine).join(' ');
    const cue = EXPLICIT_MULTI_SELECT_CUE_RE.exec(sourceTextForMatching(windowText));
    if (!cue) continue;
    const rawCount = cue[1]!.toLowerCase();
    const cueLimit = rawCount === 'two' || rawCount === '2' ? 2 : 3;
    if (cueLimit === span) {
      results.push({ start: entry.start, end: entry.end, selectionLimit: cueLimit });
    }
  }
  return results;
}

/** Extracts printed question numbers referenced in a teacher-supplied Answer Key block. */
export function extractSuppliedAnswerKeyQuestionNumbers(answerKeyText?: string): readonly number[] {
  if (!answerKeyText?.trim()) return [];
  const found = new Set<number>();
  for (const line of answerKeyText.replace(/\r\n/g, '\n').split('\n')) {
    const m = NUMBERED_ANSWER_LINE_RE.exec(sourceTextForMatching(line));
    if (!m) continue;
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    if (!Number.isInteger(start) || start < 1 || start > 40) continue;
    if (Number.isInteger(end) && end >= start && end <= 40 && end - start <= 3) {
      for (let q = start; q <= end; q += 1) found.add(q);
    } else {
      found.add(start);
    }
  }
  return [...found].sort((a, b) => a - b);
}

/** Filters teacher-supplied Answer Key rows to only those overlapping the Part's expected range. */
export function filterAnswerKeyRowsForRange(
  answerKeyText: string | undefined,
  range: { readonly start: number; readonly end: number } | null,
): string | undefined {
  if (!answerKeyText?.trim()) return undefined;
  if (!range) return answerKeyText.trim();
  const kept: string[] = [];
  for (const line of answerKeyText.replace(/\r\n/g, '\n').split('\n')) {
    const m = NUMBERED_ANSWER_LINE_RE.exec(sourceTextForMatching(line));
    if (!m) continue;
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    if (end >= range.start && start <= range.end) kept.push(line.trim());
  }
  return kept.length > 0 ? kept.join('\n') : undefined;
}

export function countSuppliedAnswerKeyRows(answerKeyText?: string): number {
  if (!answerKeyText?.trim()) return 0;
  let count = 0;
  for (const line of answerKeyText.replace(/\r\n/g, '\n').split('\n')) {
    if (NUMBERED_ANSWER_LINE_RE.test(sourceTextForMatching(line))) count += 1;
  }
  return count;
}

/** Closed-vocabulary capability routing cues (§4.6): decides whether to spend an in-app call. */
export function computePartCapabilityRouting(
  partText: string,
  channel: ListeningV2SourceChannel,
): ListeningV2ImportRoutingHint {
  const plainPartText = sourceTextForMatching(partText);
  if (channel === 'pdf' && PDF_FLATTENED_GRID_CUE_RE.test(plainPartText)) {
    return {
      route: 'external-ai',
      code: 'pdf_flattened_grid',
      reason: 'PDF text extraction flattens tables/flow-charts. Pre-marked Use External AI (attach the PDF).',
    };
  }
  if (channel !== 'pdf-ocr' && VISUAL_LABELLING_CUE_RE.test(plainPartText)) {
    return {
      route: 'external-ai',
      code: 'visual_labelling_image_required',
      reason: 'Map/plan/diagram labelling needs the source image. Use External AI with the image or add the image in Studio.',
    };
  }
  return {
    route: 'in-app',
    code: 'in_app_eligible',
    reason: 'Eligible for in-app Workers AI extraction.',
  };
}

/**
 * Full deterministic source analysis (§4.4, §4.6):
 * splits zones (question / answer key / audioscript), splits question zone into Parts 1..4,
 * builds redacted range ledgers, filters per-Part answer rows, and computes routing hints.
 */
export function analyzeListeningV2Source(
  rawText: string,
  options?: {
    readonly defaultPartNumber?: ListeningV2PartNumber;
    readonly sourceChannel?: ListeningV2SourceChannel;
    readonly externalAnswerKeyText?: string;
    readonly scopeSinglePartToPriorRange?: boolean;
  },
): ListeningV2SourceZoneAnalysis {
  const defaultPartNumber = options?.defaultPartNumber ?? 1;
  const sourceChannel = options?.sourceChannel ?? 'paste';
  const zones = splitSourceZones(rawText);
  const combinedKey = options?.externalAnswerKeyText?.trim() || zones.answerKeyZone;

  if (!zones.questionZone) {
    return {
      questionZone: '',
      ...(zones.answerKeyZone ? { answerKeyZone: zones.answerKeyZone } : {}),
      ...(zones.audioscriptZone ? { audioscriptZone: zones.audioscriptZone } : {}),
      parts: [],
      usedExplicitHeadings: false,
      sourceChannel,
    };
  }

  const questionLines = zones.questionZone.split('\n');
  const headings: Array<{ partNumber: ListeningV2PartNumber; lineIndex: number }> = [];
  const seenParts = new Set<number>();
  questionLines.forEach((line, lineIndex) => {
    const match = PART_HEADING_RE.exec(sourceTextForMatching(line));
    if (!match) return;
    const partNum = WORD_TO_PART_NUMBER[match[1]!.toLowerCase()];
    if (!partNum) return;
    if (!seenParts.has(partNum)) {
      seenParts.add(partNum);
      headings.push({ partNumber: partNum, lineIndex });
    }
  });

  // Fallback: when explicit PART/SECTION headings are omitted on a multi-part test,
  // split cleanly on standard IELTS 10-question band transitions (Q1-10, Q11-20, Q21-30, Q31-40).
  let splitMarkers = headings;
  if (splitMarkers.length === 0) {
    const ledger = extractQuestionRangeLedger(zones.questionZone);
    if (ledger && ledger.ranges.length >= 2) {
      const bandMarkers: Array<{ partNumber: ListeningV2PartNumber; lineIndex: number }> = [];
      const seenBands = new Set<ListeningV2PartNumber>();
      for (const entry of ledger.ranges) {
        const band = (Math.min(4, Math.floor((entry.start - 1) / 10) + 1)) as ListeningV2PartNumber;
        if (!seenBands.has(band)) {
          seenBands.add(band);
          bandMarkers.push({ partNumber: band, lineIndex: entry.lineIndex });
        }
      }
      if (bandMarkers.length >= 2) {
        splitMarkers = bandMarkers;
      }
    }
  }

  const rawParts: Array<{ partNumber: ListeningV2PartNumber; text: string }> =
    splitMarkers.length === 0
      ? [{ partNumber: defaultPartNumber, text: zones.questionZone }]
      : splitMarkers.map((heading, idx) => {
          const preamble = idx === 0 ? questionLines.slice(0, heading.lineIndex).join('\n').trim() : '';
          const end = splitMarkers[idx + 1]?.lineIndex ?? questionLines.length;
          const slice = questionLines.slice(heading.lineIndex, end).join('\n').trim();
          return { partNumber: heading.partNumber, text: preamble ? `${preamble}\n\n${slice}` : slice };
        });

  const parts: ListeningV2AnalyzedPart[] = rawParts.map((part) => {
    const expectedRange = extractQuestionRangeLedger(part.text);
    let filteredAnswerKey: string | undefined;
    if (expectedRange) {
      filteredAnswerKey = filterAnswerKeyRowsForRange(combinedKey, expectedRange);
    } else if (rawParts.length > 1) {
      filteredAnswerKey = filterAnswerKeyRowsForRange(combinedKey, getIeltsPartPriorRange(part.partNumber));
    } else if (options?.scopeSinglePartToPriorRange) {
      const priorScoped = filterAnswerKeyRowsForRange(combinedKey, getIeltsPartPriorRange(part.partNumber));
      filteredAnswerKey = priorScoped ?? combinedKey?.trim() ?? undefined;
    } else {
      filteredAnswerKey = filterAnswerKeyRowsForRange(combinedKey, null);
    }
    return {
      partNumber: part.partNumber,
      text: part.text,
      expectedRange,
      ...(filteredAnswerKey ? { filteredAnswerKey } : {}),
      suppliedAnswerKeyCount: countSuppliedAnswerKeyRows(filteredAnswerKey),
      routingHint: computePartCapabilityRouting(part.text, sourceChannel),
    };
  });

  return {
    questionZone: zones.questionZone,
    ...(zones.answerKeyZone ? { answerKeyZone: zones.answerKeyZone } : {}),
    ...(zones.audioscriptZone ? { audioscriptZone: zones.audioscriptZone } : {}),
    parts,
    usedExplicitHeadings: splitMarkers.length > 0,
    sourceChannel,
  };
}

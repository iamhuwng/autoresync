/**
 * THCS Block Parser — Single-Grammar, Context-Aware Step 0 Parser
 *
 * Canonical deterministic parser for Vietnamese THCS/THPT English tests
 * extracted in Step 0 format (see thcs-pdf-extraction-prompt.txt).
 *
 * Key invariants:
 * - Single source of truth for section, passage, question, option, and answer-key grammar.
 * - Context-aware state machine: passage prose ("A place to meet", "A post appears...",
 *   "A Training Course...", "I hope you are well...", "Part 1 of the plan...", "Key benefits...")
 *   NEVER triggers option, section, or answer-key splits.
 * - Preserves source option labels (`optionLabels`) so missing/duplicate labels (e.g. A, C, D)
 *   are detected instead of silently shifting answer letters.
 * - Explicit [TYPE: <slug>] tags are preserved on `section.explicitType` (confidence 99)
 *   and stripped cleanly from `section.name` and `section.instructionText`.
 */

import type { THCSQuestionType } from '../../types/thcs-test.types';

// ── Shared Types ──────────────────────────────────────────────

export interface ParsedQuestion {
    questionNumber: number;
    text: string;
    type: THCSQuestionType;
    options?: string[];
    /** Original option letters as extracted from source (e.g. ['A', 'B', 'C', 'D']). */
    optionLabels?: string[];
    /** Per-question passage/sign context when a PASSAGE: block directly precedes this question. */
    passageContext?: string;
    correctAnswer?: string;
}

export interface ParsedSection {
    name: string;
    instructionText: string;
    startLine: number;
    endLine: number;
    questions: ParsedQuestion[];
    detectedType: THCSQuestionType;
    typeConfidence: number;
    /** Explicit [TYPE: ...] tag from source — authoritative and never overridden by regex. */
    explicitType?: THCSQuestionType;
    /** Extracted [WORD BANK: ...] raw content when present. */
    wordBank?: string;
    passageText?: string;
}

export interface ParsedMetadata {
    title?: string;
    gradeLevel?: number;
    duration?: number;
    examType?: string;
}

export interface ParsedStructure {
    metadata: ParsedMetadata;
    sections: ParsedSection[];
    answerKey: Record<number, string>;
    lines: string[];
    /** Exact line index where the parser transitioned to the answer key (-1 if none). */
    answerKeyStartLine: number;
}

// ── Valid Step 0 Type Slugs ───────────────────────────────────

export const VALID_TYPE_TAGS: ReadonlySet<THCSQuestionType> = new Set<THCSQuestionType>([
    'pronunciation',
    'word-stress',
    'mcq-grammar',
    'mcq-vocabulary',
    'mcq-sign-notice',
    'dialogue-response',
    'reading-cloze-mcq',
    'reading-comprehension',
    'reading-announcement',
    'sentence-arrangement',
    'closest-meaning',
    'error-identification',
    'synonym-mcq',
    'antonym-mcq',
    'word-reference',
    'verb-form',
    'word-form',
    'reading-cloze-wordbank',
    'sentence-rewrite',
    'sentence-rewrite-keyword',
    'raw-text-fallback',
]);

// ── Grammar Primitives (Single Source of Truth) ───────────────

const TYPE_TAG_RE = /\[TYPE:\s*([a-z][a-z0-9_\s-]*)\s*\]/i;
const TYPE_TAG_GLOBAL_RE = /\s*\[TYPE:\s*[^\]]*\]\s*/gi;
const STANDALONE_TYPE_TAG_RE = /^\[TYPE:\s*([a-z][a-z0-9_\s-]*)\s*\]$/i;

const AI_SECTION_MARKER_RE = /^===\s*\d+\.\s*SECTION\s*HEADERS?\s*===$/i;
const AI_ANSWER_KEY_MARKER_RE = /^===\s*\d+\.\s*ANSWER\s*KEY\s*===$/i;
const AI_STRUCTURAL_MARKER_RE = /^===\s*\d+\.\s*(?:METADATA|QUESTIONS\s*FORMAT|SECTION\s*HEADERS?|ANSWER\s*KEY)\s*===$/i;

/**
 * Canonical PART / SECTION / PHẦN header.
 * Rejects prose continuations like "Part 1 of the plan was cancelled." by requiring the remainder
 * after the identifier to be empty, punctuation-delimited (`:`, `.`, `-`, `–`, `—`, `(`, `[`),
 * or a capitalized header phrase (never starting with lowercase words or ending as a sentence).
 */
const PART_HEADER_CAPTURE_RE = /^(?:PART|SECTION|PHẦN|PH[AẦ]N)\s+(?:\d+|[IVXLCDM]+|[A-Z])(?=$|[\s.:()[\]-–—])(.*)$/i;

/** Strict case-sensitive Roman numeral header with required period + capitalized title. */
const ROMAN_HEADER_RE = /^(I{1,3}|IV|V|VI{0,3}|IX|X{1,3})\.\s+(?=[A-ZÀ-Ỹ])(.{3,})$/;

const PASSAGE_MARKER_RE = /^PASSAGE\s*:\s*(.*)$/i;
const WORD_BANK_RE = /^\[WORD\s*BANK\s*[:：]\s*(.+?)\]\s*$/i;
const FIGURE_RE = /^\[Figure\s*[:：]\s*(.+?)\]\s*$/i;

/** Explicit prefixed question: "Question 1.", "Câu 1:", "Q1." — does NOT match plural "Questions 1-2". */
const PREFIXED_QUESTION_RE = /^(?:Question|C[aâ]u|Q\.?)\s*(\d+)\s*[.):]\s*(.*)$/i;

/** Bare numbered question: "1. Text..." (requires dot or paren, never bare space like "100 students"). */
const BARE_QUESTION_RE = /^(\d{1,3})[.)]\s+(.{3,})$/;

/** Strict uppercase MCQ option line: "A. text" or "A) text" (NO bare space, NO colon). */
const OPTION_LINE_RE = /^([A-H])[.)]\s+(.+)$/;

/** Strict standalone answer-key header (anchored end-to-end so prose "Key benefits..." never matches). */
const ANSWER_KEY_STRONG_RE = /^(?:===\s*\d+\.\s*)?(?:(?:I{1,3}|IV|V|VI{0,3}|IX|X{1,3}|\d+)\.\s+)?(?:ANSWER\s*KEY|ĐÁP\s*ÁN|BẢNG\s*ĐÁP\s*ÁN|MÃ\s*Đ[ÊỀ].*ĐÁP\s*ÁN)(?:\s*===)?\s*:?\s*$/i;
const ANSWER_KEY_TYPE_TAG_RE = /^\[TYPE:\s*answer-?key\s*\]$/i;
const ANSWER_KEY_SHORT_RE = /^(?:(?:I{1,3}|IV|V|VI{0,3}|IX|X{1,3}|\d+)\.\s+)?KEYS?\s*:?\s*$/i;
const ANSWER_ENTRY_LOOKAHEAD_RE = /^(?:C[aâ]u\s*)?\d+\s*[.):\-]\s*\S/i;

const METADATA_LINE_RE = /^(?:TITLE|GRADE|DURATION|EXAM\s*TYPE|TIME|SCHOOL|SUBJECT|TEST\s*CODE)\s*:/i;

const EXAM_SECTION_KEYWORD_RE = /(?:^|[\s:.\-–—/(\[])(?:LISTENING|SPEAKING|READING|WRITING|GRAMMAR|VOCABULARY|PHONETICS|PRONUNCIATION|WORD\s*STRESS|USE\s+OF\s+ENGLISH|LANGUAGE|CLOZE|MATCHING|TRUE\s*[/&-]?\s*FALSE|REWRITE|TRANSLATION|ESSAY|COMPOSITION|ERROR|SYNONYM|ANTONYM|DIALOGUE|SIGN|NOTICE|NGHE|NÓI|ĐỌC|VIẾT|NGỮ\s*PHÁP|TỪ\s*VỰNG|NGỮ\s*ÂM|TRỌNG\s*ÂM)(?=$|[\s:.\-–—/)\],;!?])/i;

function isPartHeaderText(line: string): boolean {
    const m = line.match(PART_HEADER_CAPTURE_RE);
    if (!m) return false;
    const rest = (m[1] || '').trim();
    if (!rest) return true;
    // Narrative subheadings ending with '?' or '!' (e.g. "Part 2: What happened next?") are never exam headers
    if (/[!?]$/.test(rest)) return false;
    // Delimited headers ("PART 1: READING", "Part A – Grammar", "PART 1 (2 điểm)")
    if (/^[:.\-–—([]/.test(rest)) return true;
    // Prose sentences like "Part 1 of the plan was cancelled." start lowercase or end with sentence punctuation
    if (/^[a-zà-ỹ]/.test(rest)) return false;
    if (/\.$/.test(rest) && /[a-zà-ỹ]/.test(rest)) return false;
    return true;
}

// ── Public Helpers ────────────────────────────────────────────

/**
 * Extract an explicit [TYPE: <slug>] tag from text.
 * Normalizes underscores/spaces to hyphens and checks against VALID_TYPE_TAGS.
 */
export function extractExplicitTypeTag(text: string): THCSQuestionType | null {
    const match = text.match(TYPE_TAG_RE);
    if (!match || !match[1]) return null;
    const normalized = match[1].trim().toLowerCase().replace(/[\s_]+/g, '-');
    if (VALID_TYPE_TAGS.has(normalized as THCSQuestionType)) {
        return normalized as THCSQuestionType;
    }
    return null;
}

/** Remove all [TYPE: ...] tags from a header/instruction string. */
export function stripExplicitTypeTag(text: string): string {
    return text.replace(TYPE_TAG_GLOBAL_RE, ' ').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Pre-clean pasted text while preserving meaningful markdown (**bold**, __underline__)
 * inside reading passages and {{braces}} inside questions/options.
 */
export function preCleanText(rawText: string): string {
    return rawText
        .replace(/^\uFEFF/, '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/\[cite_start\]/gi, '')
        .replace(/\[cite:\s*[\d,\s]*\]/gi, '')
        .replace(/^```[a-z0-9_-]*\s*$/gim, '')
        .replace(/^\[(?:CONFIDENCE|STATS)\s*:[^\]]*\]\s*$/gim, '')
        .replace(/^#+\s*/gm, '')
        // Normalize markdown-bolded structural prefixes at column 0 without touching passage prose
        .replace(/^\*\*(TITLE|GRADE|DURATION|EXAM\s+TYPE|TEST\s+CODE)\s*:\*\*\s*/gim, '$1: ')
        .replace(/^\*\*(PASSAGE)\s*:\*\*\s*/gim, 'PASSAGE: ')
        .replace(/^\*\*(ANSWER\s+KEY|ĐÁP\s+ÁN|BẢNG\s+ĐÁP\s+ÁN)\*\*\s*:?\s*$/gim, '$1')
        .replace(/^\*\*((?:PART|SECTION|PHẦN|PH[AẦ]N)\s+(?:\d+|[IVXLCDM]+|[A-Z])[^\n*]*)\*\*\s*$/gim, '$1')
        .replace(/^\*\*((?:I{1,3}|IV|V|VI{0,3}|IX|X{1,3})\.\s+[^\n*]+)\*\*\s*$/gm, '$1')
        .replace(/^\*\*(Question\s+\d+\.?|C[aâ]u\s+\d+\.?|Q\.?\s*\d+\.?)\*\*\s*/gim, '$1 ')
        .replace(/^\*\*([A-H][.)])\*\*\s*/gm, '$1 ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * Gate check (FR-1): verify pasted text resembles Step 0 output.
 * Requires at least one metadata marker (Group A) AND one structural marker (Group B).
 */
export function isStep0Output(rawText: string): boolean {
    const text = preCleanText(rawText);

    const hasGroupA =
        /^TITLE\s*:/im.test(text) ||
        /^GRADE\s*:/im.test(text) ||
        /^EXAM\s+TYPE\s*:/im.test(text);

    const hasGroupB =
        /^(?:PART|SECTION|EXERCISE|PHẦN|PH[AẦ]N)\s+(?:\d+|[IVXLCDM]+|[A-Z])(?=$|[\s.:()[\]-–—])/im.test(text) ||
        /^(?:I{1,3}|IV|V|VI{0,3}|IX|X{1,3})\.\s+\S/m.test(text) ||
        TYPE_TAG_RE.test(text);

    return hasGroupA && hasGroupB;
}

/**
 * Determine whether `lines[index]` is an Answer Key section header.
 * Bare "KEY"/"KEYS" requires non-passage context, at least one parsed question when context is known,
 * and the next non-empty line to look like an answer entry (prevents map/diagram legends inside PASSAGE:).
 */
export function isAnswerKeyHeader(
    lines: string[],
    index: number,
    context?: { inPassage?: boolean; hasSeenQuestions?: boolean },
): boolean {
    const trimmed = (lines[index] || '').trim();
    if (!trimmed) return false;
    if (ANSWER_KEY_STRONG_RE.test(trimmed)) return true;
    if (ANSWER_KEY_TYPE_TAG_RE.test(trimmed)) return true;
    if (AI_ANSWER_KEY_MARKER_RE.test(trimmed)) return true;

    if (ANSWER_KEY_SHORT_RE.test(trimmed)) {
        if (context?.inPassage || context?.hasSeenQuestions === false) return false;
        for (let j = index + 1; j < lines.length; j++) {
            const next = (lines[j] || '').trim();
            if (!next) continue;
            return ANSWER_ENTRY_LOOKAHEAD_RE.test(next);
        }
    }
    return false;
}

// ── Inline Option Splitter ────────────────────────────────────

const HONORIFIC_BEFORE_INITIAL_RE = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr)\.\s*$/i;

/**
 * Split inline MCQ options from a question line or wrapped continuation row, e.g.:
 *   "A. {{a}}ccept  B. {{e}}ducate  C. {{a}}chieve  D. {{a}}pply"
 *   or continuation row "C. fish  D. bird" when `existingLabels` already has `['A', 'B']`.
 * Captures ALL [A-H] markers without silently truncating duplicates (A, B, C, C) or 5th+ options (E.)
 * so downstream audit/attention can detect them accurately.
 */
export function splitInlineOptions(
    text: string,
    existingLabels?: readonly string[],
): { stem: string; options: string[]; labels: string[] } | null {
    const hasExisting = Boolean(existingLabels && existingLabels.length > 0);
    let startIdx: number;

    if (hasExisting) {
        // Continuation option rows must start at column 0 with an option marker (no stem text before it)
        const leading = text.match(/^([A-H])[.)]\s+/);
        if (!leading || !leading[1]) return null;
        const firstCode = leading[1].charCodeAt(0);
        const lastLabel = existingLabels![existingLabels!.length - 1]!.toUpperCase();
        const lastCode = lastLabel.charCodeAt(0);
        // Accept expected next label (e.g. 'C' after ['A','B']), duplicate last label, or skipped-1 label ('C' after ['A'])
        if (firstCode < lastCode || firstCode > lastCode + 2) return null;
        startIdx = 0;
    } else {
        const matchA = text.match(/(?:^|\s)A[.)]\s+/);
        if (!matchA || matchA.index === undefined) return null;
        startIdx = matchA.index + (matchA[0].startsWith(' ') || matchA[0].startsWith('\t') ? 1 : 0);
    }

    const tail = text.slice(startIdx);
    const tokenRe = /(?:^|\s)([A-H])[.)]\s+/g;
    const markers: Array<{ letter: string; start: number; contentStart: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(tail)) !== null) {
        const leadingSpace = m[0].length - m[0].trimStart().length;
        const markerStart = m.index + leadingSpace;
        // Avoid splitting initials after honorifics like "C. Mr. D. Smith"
        if (markerStart > 0 && HONORIFIC_BEFORE_INITIAL_RE.test(tail.slice(0, markerStart))) {
            continue;
        }
        markers.push({
            letter: m[1]!,
            start: markerStart,
            contentStart: m.index + m[0].length,
        });
    }

    if (markers.length < 2) return null;
    if (!hasExisting) {
        // Require at least 2 markers starting at A (with B or C present to avoid stray single letters in prose)
        if (markers[0]!.letter !== 'A') return null;
        const hasBOrC = markers.some((mk, idx) => idx > 0 && (mk.letter === 'B' || mk.letter === 'C'));
        if (!hasBOrC) return null;
    } else {
        // Continuation row: second marker must be same (duplicate) or later letter than first marker
        const firstCode = markers[0]!.letter.charCodeAt(0);
        const secondCode = markers[1]!.letter.charCodeAt(0);
        if (secondCode < firstCode || secondCode > firstCode + 2) return null;
    }

    const options: string[] = [];
    const labels: string[] = [];
    for (let i = 0; i < markers.length; i++) {
        const start = markers[i]!.contentStart;
        const end = i + 1 < markers.length ? markers[i + 1]!.start : tail.length;
        const opt = tail.slice(start, end).trim();
        if (!opt) return null;
        options.push(opt);
        labels.push(markers[i]!.letter);
    }

    const stem = text.slice(0, startIdx).trim();
    return { stem, options, labels };
}

// ── Metadata Extraction ───────────────────────────────────────

export function extractMetadata(lines: string[], firstSectionLine: number): ParsedMetadata {
    const metadata: ParsedMetadata = {};
    const limit = Math.min(firstSectionLine > 0 ? firstSectionLine : 20, lines.length);
    const headerLines = lines.slice(0, limit);
    const headerBlock = headerLines.join('\n');

    const titleMatch = headerBlock.match(/^TITLE\s*:\s*(.+)$/im);
    if (titleMatch && titleMatch[1]) {
        metadata.title = titleMatch[1].trim();
    }

    const gradeExplicit = headerBlock.match(/^GRADE\s*:\s*(?:Grade\s*|L[oớ]p\s*|Kh[oố]i\s*)?(\d{1,2})\b/im);
    if (gradeExplicit && gradeExplicit[1]) {
        metadata.gradeLevel = parseInt(gradeExplicit[1], 10);
    } else {
        const gradeFallback = headerBlock.match(/(?:(?:Grade|L[oớ]p|Kh[oố]i)\s*[:.]?\s*(\d{1,2})|(\d{1,2})(?:TH|ST|ND|RD)?\s*GRADE)/i);
        const gNum = gradeFallback?.[1] || gradeFallback?.[2];
        if (gNum) metadata.gradeLevel = parseInt(gNum, 10);
    }

    const durationExplicit = headerBlock.match(/^DURATION\s*:\s*(\d+)\s*(?:minutes?|phút|mins?)?/im);
    if (durationExplicit && durationExplicit[1]) {
        metadata.duration = parseInt(durationExplicit[1], 10);
    } else {
        const durationFallback = headerBlock.match(/(\d+)\s*(?:minutes?|phút|mins?)/i);
        if (durationFallback && durationFallback[1]) {
            metadata.duration = parseInt(durationFallback[1], 10);
        }
    }

    const examTypeExplicit = headerBlock.match(/^EXAM\s*TYPE\s*:\s*(.+)$/im);
    if (examTypeExplicit && examTypeExplicit[1]) {
        metadata.examType = examTypeExplicit[1].trim();
    } else if (/giữa\s*kì|mid[- ]?term|giữa.*học.*kì/i.test(headerBlock)) {
        metadata.examType = 'giữa kì';
    } else if (/cuối\s*kì|final|end[- ]?of|cuối.*học.*kì/i.test(headerBlock)) {
        metadata.examType = 'cuối kì';
    } else if (/thi\s*vào\s*10|entrance|tuyển\s*sinh/i.test(headerBlock)) {
        metadata.examType = 'thi vào 10';
    } else if (/ôn\s*tập|review|practice/i.test(headerBlock)) {
        metadata.examType = 'ôn tập';
    }

    if (!metadata.title) {
        for (const raw of headerLines.slice(0, 10)) {
            const trimmed = raw.trim();
            if (!trimmed || trimmed.length <= 5) continue;
            if (METADATA_LINE_RE.test(trimmed)) continue;
            if (AI_STRUCTURAL_MARKER_RE.test(trimmed)) continue;
            if (isPartHeaderText(trimmed) || ROMAN_HEADER_RE.test(trimmed)) continue;
            metadata.title = trimmed;
            break;
        }
    }

    return metadata;
}

// ── Answer Key Extraction ─────────────────────────────────────

export function extractAnswerKey(lines: string[], answerKeyStartLine?: number): Record<number, string> {
    if (answerKeyStartLine === -1) return {};
    const answers: Record<number, string> = {};
    let inAnswerSection = answerKeyStartLine !== undefined;
    const startIdx = answerKeyStartLine !== undefined ? answerKeyStartLine + 1 : 0;

    for (let i = startIdx; i < lines.length; i++) {
        const trimmed = (lines[i] || '').trim();
        if (!inAnswerSection) {
            if (isAnswerKeyHeader(lines, i)) {
                inAnswerSection = true;
            }
            continue;
        }

        if (!trimmed || /^[-=_~*]{3,}$/.test(trimmed)) continue;
        if (AI_STRUCTURAL_MARKER_RE.test(trimmed)) continue;

        // 1. Canonical single-line MCQ or T/F answer: "1. C", "1: T", "1 - True", "1) C (explanation)"
        const singleMcq = trimmed.match(/^(?:C[aâ]u\s*)?(\d+)\s*[.):\-]\s*(Not\s+Given|True|False|NG|[A-HT])(?:\s*\([^)]*\))?\s*$/i);
        if (singleMcq) {
            const rawVal = singleMcq[2]!.trim();
            answers[parseInt(singleMcq[1]!, 10)] = rawVal.length <= 2 ? rawVal.toUpperCase() : rawVal;
            continue;
        }

        // 2. Multi-entry compact line: "1. B  2. C  3. D", "1. T  2. F  3. B", "1. True  2. False", "1-D, 2-A"
        const compactMatches = [...trimmed.matchAll(/(?:^|[\s,;])(?:C[aâ]u\s*)?(\d+)\s*[.):\-]\s*(Not\s+Given|True|False|NG|[A-HT])(?=$|[\s,;])/gi)];
        if (compactMatches.length >= 2) {
            for (const m of compactMatches) {
                const rawVal = m[2]!.trim();
                answers[parseInt(m[1]!, 10)] = rawVal.length <= 2 ? rawVal.toUpperCase() : rawVal;
            }
            continue;
        }

        // 3. Whitespace-only tabular pairs: "1  B   21  C" or "1  T   2  F"
        const inlinePairs = [...trimmed.matchAll(/(?:^|\s)(\d+)\s+(Not\s+Given|True|False|NG|[A-HT])(?=$|\s)/gi)];
        if (inlinePairs.length >= 2) {
            for (const m of inlinePairs) {
                const rawVal = m[2]!.trim();
                answers[parseInt(m[1]!, 10)] = rawVal.length <= 2 ? rawVal.toUpperCase() : rawVal;
            }
            continue;
        }

        // 4. Compact multi-entry free-text line: "1. apple 2. banana", "1. goes  2. went  3. will go"
        const freeTextMarkers = [...trimmed.matchAll(/(^|\t|[,;]\s*| {2,}|\s)(C[aâ]u\s*)?(\d{1,3})\s*[.):]\s+/gi)];
        if (freeTextMarkers.length >= 2 && freeTextMarkers[0]!.index === 0) {
            const parsedNums = freeTextMarkers.map(m => parseInt(m[3]!, 10));
            const allValidSequence = parsedNums.every((num, idx) => {
                if (num < 1 || num > 200) return false;
                if (idx === 0) return true;
                const prev = parsedNums[idx - 1]!;
                if (num <= prev) return false;
                const sep = freeTextMarkers[idx]![1] || '';
                const hasCauPrefix = Boolean(freeTextMarkers[idx]![2]);
                return num === prev + 1 || hasCauPrefix || /[\t,;]| {2,}/.test(sep);
            });
            if (allValidSequence) {
                const entries: Array<{ num: number; val: string }> = [];
                let allNonEmpty = true;
                for (let idx = 0; idx < freeTextMarkers.length; idx++) {
                    const m = freeTextMarkers[idx]!;
                    const valueStart = (m.index ?? 0) + m[0].length;
                    const valueEnd = idx + 1 < freeTextMarkers.length
                        ? (freeTextMarkers[idx + 1]!.index ?? trimmed.length)
                        : trimmed.length;
                    const val = trimmed.slice(valueStart, valueEnd).replace(/[,;]\s*$/, '').trim();
                    if (!val) {
                        allNonEmpty = false;
                        break;
                    }
                    entries.push({ num: parsedNums[idx]!, val });
                }
                if (allNonEmpty && entries.length >= 2) {
                    for (const entry of entries) {
                        answers[entry.num] = entry.val;
                    }
                    continue;
                }
            }
        }

        // 5. Single free-text answer (verb-form / word-form / sentence-rewrite / word-bank)
        const freeText = trimmed.match(/^(?:C[aâ]u\s*)?(\d+)\s*[.):\-]\s*(.+?)\s*$/i);
        if (freeText) {
            const qNum = parseInt(freeText[1]!, 10);
            const val = freeText[2]!.trim();
            if (val) {
                answers[qNum] = val;
            }
        }
    }

    return answers;
}

// ── Section Header Classification ─────────────────────────────

interface HeaderMatch {
    /**
     * 'tagged': explicit [TYPE: ...] or === SECTION HEADERS === — ALWAYS starts/closes a section.
     * 'untagged-part': untagged PART/SECTION/PHẦN header — always allowed outside PASSAGE; inside
     *   PASSAGE, allowed only when it carries an exam-section keyword or the current section already
     *   has questions / word-bank cloze blanks (preventing narrative passage subheadings from detaching questions).
     * 'moderate': untagged Roman numeral header — only outside PASSAGE and QUESTION_BODY.
     */
    kind: 'tagged' | 'untagged-part' | 'moderate';
    name: string;
    explicitType?: THCSQuestionType;
    inlineInstruction?: string;
    isStandaloneTag?: boolean;
    consumedIndex: number;
}

function cleanSectionName(raw: string): string {
    let name = stripExplicitTypeTag(raw);
    const romanPrefix = name.match(/^(?:I{1,3}|IV|V|VI{0,3}|IX|X{1,3})\.\s+(.+)$/);
    if (romanPrefix && romanPrefix[1]) {
        name = romanPrefix[1].trim();
    }
    return name;
}

function matchSectionHeader(lines: string[], index: number): HeaderMatch | null {
    const line = (lines[index] || '').trim();
    if (!line) return null;

    // 1. AI section marker: "=== 2. SECTION HEADERS ==="
    if (AI_SECTION_MARKER_RE.test(line)) {
        for (let j = index + 1; j < lines.length; j++) {
            const next = (lines[j] || '').trim();
            if (!next) continue;
            if (/^===/.test(next)) return null;
            const explicitType = extractExplicitTypeTag(next) ?? undefined;
            const stripped = stripExplicitTypeTag(next);
            const looksLikePartOrRoman = isPartHeaderText(stripped) || ROMAN_HEADER_RE.test(stripped);
            return {
                kind: 'tagged',
                name: looksLikePartOrRoman ? cleanSectionName(next) : (explicitType ?? stripped.slice(0, 50)),
                explicitType,
                inlineInstruction: looksLikePartOrRoman ? undefined : stripped,
                consumedIndex: j,
            };
        }
        return null;
    }

    // 2. Standalone [TYPE: xxx] line
    const standalone = line.match(STANDALONE_TYPE_TAG_RE);
    if (standalone) {
        const slug = standalone[1]!.toLowerCase();
        if (slug === 'metadata' || slug === 'answer-key' || slug === 'answerkey') return null;
        const explicitType = extractExplicitTypeTag(line);
        if (!explicitType) return null;
        return {
            kind: 'tagged',
            name: explicitType,
            explicitType,
            isStandaloneTag: true,
            consumedIndex: index,
        };
    }

    // 3. Any line containing a valid [TYPE: xxx] tag
    const explicitType = extractExplicitTypeTag(line);
    if (explicitType) {
        const stripped = stripExplicitTypeTag(line);
        const isFormalHeader = isPartHeaderText(stripped) || ROMAN_HEADER_RE.test(stripped);
        if (isFormalHeader) {
            return {
                kind: 'tagged',
                name: cleanSectionName(line) || explicitType,
                explicitType,
                consumedIndex: index,
            };
        }
        return {
            kind: 'tagged',
            name: explicitType,
            explicitType,
            inlineInstruction: stripped,
            consumedIndex: index,
        };
    }

    // 4. Untagged PART / SECTION / PHẦN header (prose continuations rejected by isPartHeaderText)
    if (isPartHeaderText(line)) {
        return {
            kind: 'untagged-part',
            name: line,
            consumedIndex: index,
        };
    }

    // 5. Strict case-sensitive Roman numeral header ("I. PHONETICS", "II. MULTIPLE CHOICE")
    const romanMatch = line.match(ROMAN_HEADER_RE);
    if (romanMatch) {
        return {
            kind: 'moderate',
            name: romanMatch[2]!.trim(),
            consumedIndex: index,
        };
    }

    return null;
}

// ── Cloze Blank Normalization & Passage-Only Word-Bank Derivation ──

const CLOZE_SECTION_TYPES: ReadonlySet<THCSQuestionType> = new Set([
    'reading-cloze-mcq',
    'reading-cloze-wordbank',
]);

/**
 * Derive missing questions from numbered blanks `(1)______` inside a reading-cloze-wordbank passage,
 * whether the source provides zero or only partial `Question N.` rows.
 */
function deriveWordBankClozeQuestions(section: ParsedSection): void {
    if (!section.passageText) return;
    const isWordBankSection =
        section.explicitType === 'reading-cloze-wordbank' ||
        Boolean(section.wordBank) ||
        /\[WORD\s*BANK\s*[:：]/i.test(section.instructionText || '');
    if (!isWordBankSection) return;

    const existingByNum = new Map<number, ParsedQuestion>();
    for (const q of section.questions) existingByNum.set(q.questionNumber, q);

    const blankOrder: number[] = [];
    const seen = new Set<number>();
    // Require 1-3 digit question numbers and ensure underscores/asterisks are NOT opening __underline__/**bold** markdown
    const blankRe = /\((\d{1,3})\)\s*(?:_{2,}(?![\p{L}\p{N}_])|\*{2}(?![\p{L}\p{N}*]))/gu;
    let m: RegExpExecArray | null;
    while ((m = blankRe.exec(section.passageText)) !== null) {
        const num = parseInt(m[1]!, 10);
        if (Number.isFinite(num) && !seen.has(num)) {
            seen.add(num);
            blankOrder.push(num);
        }
    }

    if (blankOrder.length === 0) return;

    let added = false;
    for (const num of blankOrder) {
        if (!existingByNum.has(num)) {
            existingByNum.set(num, {
                questionNumber: num,
                text: '',
                type: 'reading-cloze-wordbank',
                options: [],
            });
            added = true;
        }
    }

    if (added) {
        const ordered: ParsedQuestion[] = [];
        for (const num of blankOrder) {
            const q = existingByNum.get(num);
            if (q) ordered.push(q);
        }
        // Keep any extra explicit questions not tied to a numbered blank at the end
        for (const q of section.questions) {
            if (!seen.has(q.questionNumber)) ordered.push(q);
        }
        section.questions = ordered;
    }
}

/**
 * Normalize degraded markdown blanks like `(9)**`, `(10)**`, `(12)__` -> `(9)______`
 * inside passages when the parenthesized number matches an actual question number in the section.
 */
function normalizeClozePassageBlanks(section: ParsedSection): void {
    if (!section.passageText || section.questions.length === 0) return;
    const isCloze =
        (section.explicitType && CLOZE_SECTION_TYPES.has(section.explicitType)) ||
        Boolean(section.wordBank) ||
        /\(\d+\)\s*(?:_{2,}|\*{2})/.test(section.passageText);
    if (!isCloze) return;

    const qNums = new Set(section.questions.map(q => q.questionNumber));
    section.passageText = section.passageText.replace(
        /\((\d{1,3})\)\s*(?:\*{2}(?![\p{L}\p{N}*])|_{1,5}(?![\p{L}\p{N}_]))/gu,
        (full, numStr: string) => {
            const num = parseInt(numStr, 10);
            return qNums.has(num) ? `(${num})______` : full;
        },
    );
}

// ── Question Continuation Joining ─────────────────────────────

function appendQuestionLine(existing: string, nextLine: string): string {
    if (!existing) return nextLine;
    const preserveNewline =
        existing.includes('\n') ||
        /^[a-f][.)]\s+/i.test(nextLine) ||
        /^[A-Z][a-zA-Z\s]{0,20}:\s/.test(nextLine) ||
        /^(?:Dear\b|Best regards|Sincerely|Yours|Thank you|Class\s+\w|=>|→|⇒)/i.test(nextLine);
    return preserveNewline ? `${existing}\n${nextLine}` : `${existing} ${nextLine}`;
}

function shouldAcceptBareQuestion(_section: ParsedSection, text: string): boolean {
    const trimmed = text.trim();
    if (trimmed.length < 3) return false;
    if (/^[A-H]$/i.test(trimmed)) return false;
    if (/^\d{4}\b/.test(trimmed)) return false;
    return true;
}

// ── Main Context-Aware Block Parser ───────────────────────────

type ParserState = 'PREAMBLE' | 'INSTRUCTION' | 'PASSAGE' | 'QUESTION_BODY' | 'QUESTION_OPTIONS';

interface ParserContext {
    state: ParserState;
    section: ParsedSection | null;
    question: ParsedQuestion | null;
    firstSectionLine: number;
    sectionHeaderLine: number;
    instructionLines: string[];
    passageBlocks: string[];
    currentPassageLines: string[];
    latestPassageBlock: string | null;
    sectionUsesPrefixedQuestions: boolean;
    pendingFigure: string | null;
}

export function parseThcsStructure(rawText: string, alreadyCleaned = false): ParsedStructure {
    const cleaned = alreadyCleaned ? rawText : preCleanText(rawText);
    const lines = cleaned.split('\n');

    const sections: ParsedSection[] = [];
    const ctx: ParserContext = {
        state: 'PREAMBLE',
        section: null,
        question: null,
        firstSectionLine: -1,
        sectionHeaderLine: -1,
        instructionLines: [],
        passageBlocks: [],
        currentPassageLines: [],
        latestPassageBlock: null,
        sectionUsesPrefixedQuestions: false,
        pendingFigure: null,
    };

    const flushPassage = () => {
        if (ctx.currentPassageLines.length === 0) return;
        while (ctx.currentPassageLines.length > 0 && ctx.currentPassageLines[0] === '') ctx.currentPassageLines.shift();
        while (ctx.currentPassageLines.length > 0 && ctx.currentPassageLines[ctx.currentPassageLines.length - 1] === '') ctx.currentPassageLines.pop();
        if (ctx.currentPassageLines.length > 0) {
            const block = ctx.currentPassageLines.join('\n');
            ctx.passageBlocks.push(block);
            ctx.latestPassageBlock = block;
        }
        ctx.currentPassageLines = [];
    };

    const flushQuestion = () => {
        if (!ctx.section || !ctx.question) return;
        ctx.question.text = ctx.question.text.trim();
        ctx.section.questions.push(ctx.question);
        ctx.question = null;
    };

    const freezeInstructionLines = () => {
        if (!ctx.section || ctx.instructionLines.length === 0) return;
        const collected = ctx.instructionLines.join(' ').trim();
        if (collected) {
            ctx.section.instructionText = ctx.section.instructionText
                ? `${ctx.section.instructionText} ${collected}`.trim()
                : collected;
        }
        ctx.instructionLines = [];
    };

    const closeCurrentSection = (endLine: number) => {
        if (!ctx.section) return;
        flushPassage();
        flushQuestion();
        freezeInstructionLines();

        if (ctx.passageBlocks.length > 0) {
            ctx.section.passageText = ctx.passageBlocks.join('\n\n---\n\n');
        }

        ctx.section.endLine = endLine;
        deriveWordBankClozeQuestions(ctx.section);
        normalizeClozePassageBlanks(ctx.section);
        sections.push(ctx.section);

        ctx.section = null;
        ctx.instructionLines = [];
        ctx.passageBlocks = [];
        ctx.currentPassageLines = [];
        ctx.latestPassageBlock = null;
        ctx.sectionUsesPrefixedQuestions = false;
        ctx.question = null;
        ctx.pendingFigure = null;
        ctx.sectionHeaderLine = -1;
    };

    const startSection = (header: HeaderMatch, startLine: number) => {
        if (ctx.firstSectionLine === -1) ctx.firstSectionLine = startLine;
        const initialType: THCSQuestionType = header.explicitType ?? 'mcq-grammar';
        ctx.section = {
            name: header.name || `Section ${sections.length + 1}`,
            instructionText: header.inlineInstruction ?? '',
            startLine,
            endLine: lines.length - 1,
            questions: [],
            detectedType: initialType,
            typeConfidence: header.explicitType ? 99 : 60,
            ...(header.explicitType ? { explicitType: header.explicitType } : {}),
        };
        ctx.sectionHeaderLine = startLine;
        ctx.instructionLines = [];
        ctx.passageBlocks = [];
        ctx.currentPassageLines = [];
        ctx.latestPassageBlock = null;
        ctx.sectionUsesPrefixedQuestions = false;
        ctx.question = null;
        ctx.pendingFigure = null;
        ctx.state = 'INSTRUCTION';
    };

    const ensureDefaultSection = (lineIndex: number) => {
        if (ctx.section) return;
        if (ctx.firstSectionLine === -1) ctx.firstSectionLine = lineIndex;
        ctx.section = {
            name: 'General',
            instructionText: '',
            startLine: lineIndex,
            endLine: lines.length - 1,
            questions: [],
            detectedType: 'mcq-grammar',
            typeConfidence: 50,
        };
        ctx.sectionHeaderLine = lineIndex;
        ctx.state = 'INSTRUCTION';
    };

    const startQuestion = (qNum: number, rawQText: string) => {
        flushPassage();
        flushQuestion();
        if (!ctx.section) return;

        freezeInstructionLines();

        let cleanText = rawQText.trim();
        let inlineOpts: string[] = [];
        let inlineLabels: string[] | undefined;

        const split = splitInlineOptions(cleanText);
        if (split) {
            cleanText = split.stem;
            inlineOpts = split.options;
            inlineLabels = split.labels;
        }

        const hasOwnFigure = Boolean(ctx.pendingFigure);
        if (ctx.pendingFigure) {
            cleanText = cleanText ? `${ctx.pendingFigure}\n${cleanText}` : ctx.pendingFigure;
            ctx.pendingFigure = null;
        }

        ctx.question = {
            questionNumber: qNum,
            text: cleanText,
            type: ctx.section.explicitType ?? ctx.section.detectedType,
            options: inlineOpts,
            ...(inlineLabels ? { optionLabels: inlineLabels } : {}),
            ...(!hasOwnFigure && ctx.latestPassageBlock ? { passageContext: ctx.latestPassageBlock } : {}),
        };
        ctx.state = inlineOpts.length > 0 ? 'QUESTION_OPTIONS' : 'QUESTION_BODY';
    };

    let answerKeyStartLine = -1;

    const IMPERATIVE_EXAM_HEADER_RE = /^(?:Choose|Select|Mark|Circle|Tick|Underline|Read|Rewrite|Complete|Finish|Combine|Give|Supply|Put|Fill|Write|Match|Find|Use|Decide|State|Listen|Translate|Make|Arrange|Order|Identify|Chọn|Đọc|Viết|Hoàn|Chia|Điền|Sắp|Tìm|Nối|Nghe|Dịch)\b/i;

    const isFormalRomanExamHeader = (name: string): boolean => {
        const trimmed = name.trim();
        if (!trimmed) return false;
        // Imperative Vietnamese/English exam instructions ("II. Choose the best answer.", "III. Rewrite...")
        if (IMPERATIVE_EXAM_HEADER_RE.test(trimmed)) return true;
        if (/[.!?]$/.test(trimmed)) return false;
        if (EXAM_SECTION_KEYWORD_RE.test(trimmed)) return true;
        // Predominantly uppercase exam heading like "II. LANGUAGE FOCUS" or "III. USE OF ENGLISH"
        const letters = trimmed.replace(/[^\p{L}]/gu, '');
        return letters.length >= 3 && letters === letters.toUpperCase();
    };

    for (let i = 0; i < lines.length; i++) {
        const line = (lines[i] || '').trim();

        // Blank lines
        if (!line) {
            if (ctx.state === 'PASSAGE') {
                ctx.currentPassageLines.push('');
            }
            continue;
        }

        // Context-aware answer key boundary (prevents map/diagram "KEY" legends inside PASSAGE:)
        const hasSeenQuestions =
            sections.some(s => s.questions.length > 0) ||
            Boolean(ctx.section && (ctx.section.questions.length > 0 || ctx.question));
        if (isAnswerKeyHeader(lines, i, { inPassage: ctx.state === 'PASSAGE', hasSeenQuestions })) {
            answerKeyStartLine = i;
            closeCurrentSection(i - 1);
            break;
        }

        // Skip non-section AI markers
        if (AI_STRUCTURAL_MARKER_RE.test(line) && !AI_SECTION_MARKER_RE.test(line)) {
            continue;
        }

        // Skip metadata lines in preamble
        if (ctx.state === 'PREAMBLE' && METADATA_LINE_RE.test(line)) {
            continue;
        }

        // ── Check for Section Header ──
        const header = matchSectionHeader(lines, i);
        if (header) {
            const currentPassageHasClozeBlanks =
                ctx.section !== null &&
                (ctx.section.explicitType === 'reading-cloze-wordbank' || Boolean(ctx.section.wordBank)) &&
                ctx.currentPassageLines.some(l => /\(\d{1,3}\)\s*(?:_{2,}(?![\p{L}\p{N}_])|\*{2}(?![\p{L}\p{N}*]))/u.test(l));
            const allowUntaggedPartInPassage =
                EXAM_SECTION_KEYWORD_RE.test(header.name) ||
                (ctx.section !== null && ctx.section.questions.length > 0) ||
                currentPassageHasClozeBlanks;
            const allowHeader =
                header.kind === 'tagged' ||
                (header.kind === 'untagged-part' && (ctx.state !== 'PASSAGE' || allowUntaggedPartInPassage)) ||
                (header.kind === 'moderate' &&
                    ctx.state !== 'PASSAGE' &&
                    (ctx.state !== 'QUESTION_BODY' || isFormalRomanExamHeader(header.name)));

            if (allowHeader) {
                // Case A: Tag/instruction immediately following an untagged section header with no content yet
                const isDirectFollower =
                    ctx.section !== null &&
                    !ctx.section.explicitType &&
                    ctx.section.questions.length === 0 &&
                    ctx.passageBlocks.length === 0 &&
                    ctx.currentPassageLines.length === 0 &&
                    ctx.instructionLines.length === 0 &&
                    (header.isStandaloneTag || Boolean(header.inlineInstruction)) &&
                    lines.slice(ctx.sectionHeaderLine + 1, i).every(prev => !prev.trim());

                if (isDirectFollower && ctx.section) {
                    if (header.explicitType) {
                        ctx.section.explicitType = header.explicitType;
                        ctx.section.detectedType = header.explicitType;
                        ctx.section.typeConfidence = 99;
                    }
                    if (header.inlineInstruction) {
                        ctx.section.instructionText = header.inlineInstruction;
                    }
                    i = header.consumedIndex;
                    continue;
                }

                // Case B: Sub-part merge ONLY when BOTH have identical explicit type (or both untagged)
                // and identical base instruction after stripping "(a)"/"(b)"
                if (header.inlineInstruction && ctx.section) {
                    const sameExplicit =
                        (header.explicitType ?? null) === (ctx.section.explicitType ?? null);
                    const stripSub = (s: string) => s.replace(/\s*\([a-z]\)\s*$/i, '').trim().toLowerCase();
                    const curBase = stripSub(ctx.section.instructionText);
                    const newBase = stripSub(header.inlineInstruction);
                    if (sameExplicit && curBase && newBase && curBase === newBase) {
                        i = header.consumedIndex;
                        continue;
                    }
                }

                closeCurrentSection(i - 1);
                startSection(header, header.consumedIndex);
                i = header.consumedIndex;
                continue;
            }
        }

        // ── PASSAGE: marker (allowed before OR between questions in a section) ──
        const passageMatch = line.match(PASSAGE_MARKER_RE);
        if (passageMatch && ctx.state !== 'PASSAGE') {
            ensureDefaultSection(i);
            flushQuestion();
            freezeInstructionLines();
            ctx.state = 'PASSAGE';
            const inlineText = (passageMatch[1] || '').trim();
            if (inlineText) ctx.currentPassageLines.push(inlineText);
            continue;
        }

        // ── Inside PASSAGE ──
        if (ctx.state === 'PASSAGE') {
            if (FIGURE_RE.test(line)) {
                const nextNonEmpty = findNextNonEmptyLine(lines, i + 1);
                if (nextNonEmpty && PREFIXED_QUESTION_RE.test(nextNonEmpty)) {
                    flushPassage();
                    ctx.pendingFigure = line;
                    ctx.state = 'INSTRUCTION';
                    continue;
                }
            }

            const prefixedQ = line.match(PREFIXED_QUESTION_RE);
            if (prefixedQ) {
                ctx.sectionUsesPrefixedQuestions = true;
                startQuestion(parseInt(prefixedQ[1]!, 10), prefixedQ[2] || '');
                continue;
            }

            const bareQ = line.match(BARE_QUESTION_RE);
            if (bareQ && ctx.section && shouldAcceptBareQuestion(ctx.section, bareQ[2]!)) {
                const nextNonEmpty = findNextNonEmptyLine(lines, i + 1);
                if (nextNonEmpty && OPTION_LINE_RE.test(nextNonEmpty)) {
                    startQuestion(parseInt(bareQ[1]!, 10), bareQ[2]!);
                    continue;
                }
            }

            ctx.currentPassageLines.push(line);
            continue;
        }

        // ── [WORD BANK: ...] marker ──
        const wbMatch = line.match(WORD_BANK_RE);
        if (wbMatch && ctx.section && ctx.state === 'INSTRUCTION') {
            ctx.section.wordBank = wbMatch[1]!.trim();
            ctx.instructionLines.push(line);
            continue;
        }

        // ── [Figure: ...] marker ──
        // In INSTRUCTION / QUESTION_OPTIONS it always belongs to the upcoming question.
        // In QUESTION_BODY (e.g. optionless verb-form Q1 followed by [Figure: ...] + Q2),
        // look ahead to see if the next non-empty line is a Question header.
        const figMatch = line.match(FIGURE_RE);
        if (figMatch) {
            if (ctx.state === 'INSTRUCTION' || ctx.state === 'QUESTION_OPTIONS') {
                ensureDefaultSection(i);
                ctx.pendingFigure = line;
                continue;
            }
            if (ctx.state === 'QUESTION_BODY') {
                const nextNonEmpty = findNextNonEmptyLine(lines, i + 1);
                if (nextNonEmpty && PREFIXED_QUESTION_RE.test(nextNonEmpty)) {
                    flushQuestion();
                    ctx.pendingFigure = line;
                    ctx.state = 'INSTRUCTION';
                    continue;
                }
            }
        }

        // ── Prefixed Question ("Question N.", "Câu N.", "Q1.") ──
        const prefixedQ = line.match(PREFIXED_QUESTION_RE);
        if (prefixedQ) {
            ensureDefaultSection(i);
            ctx.sectionUsesPrefixedQuestions = true;
            startQuestion(parseInt(prefixedQ[1]!, 10), prefixedQ[2] || '');
            continue;
        }

        // ── Bare-Numbered Question ("1. Text...") — only if section doesn't use prefixed "Question N." ──
        if (!ctx.sectionUsesPrefixedQuestions && ctx.state !== 'PREAMBLE') {
            const bareQ = line.match(BARE_QUESTION_RE);
            if (bareQ && ctx.section && shouldAcceptBareQuestion(ctx.section, bareQ[2]!)) {
                startQuestion(parseInt(bareQ[1]!, 10), bareQ[2]!);
                continue;
            }
        }

        // ── Option Line ("A. text" / "A) text") — ONLY inside a question ──
        if (ctx.question && (ctx.state === 'QUESTION_BODY' || ctx.state === 'QUESTION_OPTIONS')) {
            // Check inline multi-option row FIRST ("A. cat B. dog" or wrapped continuation "C. fish D. bird")
            const inlineRow = splitInlineOptions(line, ctx.question.optionLabels);
            if (inlineRow && !inlineRow.stem) {
                if (!ctx.question.options) ctx.question.options = [];
                if (!ctx.question.optionLabels) ctx.question.optionLabels = [];
                ctx.question.options.push(...inlineRow.options);
                ctx.question.optionLabels.push(...inlineRow.labels);
                ctx.state = 'QUESTION_OPTIONS';
                continue;
            }
            const optMatch = line.match(OPTION_LINE_RE);
            if (optMatch) {
                if (!ctx.question.options) ctx.question.options = [];
                if (!ctx.question.optionLabels) ctx.question.optionLabels = [];
                ctx.question.optionLabels.push(optMatch[1]!.toUpperCase());
                ctx.question.options.push(optMatch[2]!.trim());
                ctx.state = 'QUESTION_OPTIONS';
                continue;
            }
        }

        // ── Continuation lines by state ──
        if (ctx.state === 'INSTRUCTION') {
            ctx.instructionLines.push(line);
        } else if (ctx.state === 'QUESTION_BODY' && ctx.question) {
            if (!/^[-=_~*]{3,}$/.test(line)) {
                const split = ctx.question.options?.length === 0 ? splitInlineOptions(line) : null;
                if (split) {
                    if (split.stem) ctx.question.text = appendQuestionLine(ctx.question.text, split.stem);
                    ctx.question.options = split.options;
                    ctx.question.optionLabels = split.labels;
                    ctx.state = 'QUESTION_OPTIONS';
                } else {
                    ctx.question.text = appendQuestionLine(ctx.question.text, line);
                }
            }
        } else if (ctx.state === 'QUESTION_OPTIONS' && ctx.question && ctx.question.options && ctx.question.options.length > 0) {
            if (!/^[-=_~*]{3,}$/.test(line)) {
                const lastIdx = ctx.question.options.length - 1;
                ctx.question.options[lastIdx] = `${ctx.question.options[lastIdx]} ${line}`.trim();
            }
        }
    }

    // Close trailing section
    closeCurrentSection(lines.length - 1);

    const metadata = extractMetadata(lines, ctx.firstSectionLine);
    const answerKey = extractAnswerKey(lines, answerKeyStartLine);

    // Count occurrences so duplicate question numbers across sections never silently share one scalar key
    const questionNumCounts = new Map<number, number>();
    for (const section of sections) {
        for (const q of section.questions) {
            questionNumCounts.set(q.questionNumber, (questionNumCounts.get(q.questionNumber) ?? 0) + 1);
        }
    }

    // Apply answer key ONLY to unambiguous question numbers
    for (const section of sections) {
        for (const q of section.questions) {
            if ((questionNumCounts.get(q.questionNumber) ?? 0) > 1) continue;
            if (answerKey[q.questionNumber] && !q.correctAnswer) {
                q.correctAnswer = answerKey[q.questionNumber];
            }
        }
    }

    return { metadata, sections, answerKey, lines, answerKeyStartLine };
}

function findNextNonEmptyLine(lines: string[], startIndex: number): string | null {
    for (let i = startIndex; i < lines.length; i++) {
        const trimmed = (lines[i] || '').trim();
        if (trimmed) return trimmed;
    }
    return null;
}

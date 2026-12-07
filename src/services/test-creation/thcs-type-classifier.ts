/**
 * THCS Type Classifier — Instruction & Content Classification
 *
 * Strict Type Authority Precedence:
 *   Tier 1: Explicit [TYPE: <slug>] tag (`section.explicitType` or in instructionText)
 *           → confidence 99, IMMUTABLE (never overridden by regex or content rules).
 *   Tier 2: Instruction text regex matching (word-boundary safe, [WORD BANK: ...] stripped).
 *   Tier 3: Content-based reclassification (only for untagged sections with confidence < 90).
 */

import type { THCSQuestionType } from '../../types/thcs-test.types';
import { extractExplicitTypeTag } from './thcs-block-parser';
import type { ParsedSection } from './thcs-block-parser';

export { extractExplicitTypeTag };

export interface ReclassificationEvent {
    sectionName: string;
    from: string;
    to: string;
    reason: string;
    questionNumbers: number[];
}

export interface AmbiguousItem {
    id: string;
    sectionIndex: number;
    instructionText: string;
    currentType: THCSQuestionType;
    confidence: number;
}

// ── Instruction-to-Type Regex Table (Untagged Sections Only) ──

export const INSTRUCTION_TYPE_MAP: Array<{ pattern: RegExp; type: THCSQuestionType; confidence: number }> = [
    // Highest confidence: specific instruction keywords (92-97)
    // word-stress MUST outrank pronunciation
    { pattern: /\bstress(?:ed)?\b|trọng âm|nhấn\s*âm|position.*primary.*stress/i, type: 'word-stress', confidence: 97 },
    { pattern: /\bpronunciation\b|phát âm|underlined.*part.*(?:pronounced|differs)/i, type: 'pronunciation', confidence: 95 },
    { pattern: /closest.*meaning.*(?:to|of).*(?:the|each|original).*sentence|sentence.*closest.*meaning|câu.*gần.*nghĩa/i, type: 'closest-meaning', confidence: 93 },
    { pattern: /error.*(?:correction|identification)|(?:tìm|sửa).*lỗi|underlined.*part.*(?:needs|that).*correction/i, type: 'error-identification', confidence: 92 },
    { pattern: /opposite.*meaning|trái.*nghĩa/i, type: 'antonym-mcq', confidence: 92 },

    // Numbered-blank cloze MUST outrank generic sign/notice/announcement
    { pattern: /(?:numbered|each\s+of\s+the\s+numbered)\s+(?:blanks?|gaps?)|best\s+fit(?:s)?.*numbered\s+(?:blank|gap)|(?:read|following).*(?:passage|text|advertisement|announcement|notice).*(?:fill|fit).*(?:blank|gap)|điền.*(?:chỗ\s*trống|đoạn\s*văn)/i, type: 'reading-cloze-mcq', confidence: 92 },

    // Sign / notice: strict word boundaries, never matching "design", "assign", "signal", or cloze passages
    { pattern: /(?:read|look\s+at)\s+(?:the\s+)?(?:following\s+)?(?:sign|notice|poster|billboard)\b(?!.*numbered\s+blank)|biển\s*báo/i, type: 'mcq-sign-notice', confidence: 91 },

    // Paraphrase / synonym
    { pattern: /sentence.*transformation|paraphras/i, type: 'closest-meaning', confidence: 90 },
    { pattern: /\bsynonym\b|closest.*meaning|gần.*nghĩa/i, type: 'synonym-mcq', confidence: 90 },

    // Specific form patterns (89)
    { pattern: /\bverb\s*form\b|chia.*động|correct.*form.*(?:of\s+the\s+)?verb/i, type: 'verb-form', confidence: 89 },
    { pattern: /\bword\s*form\b|dạng.*từ|correct.*form.*(?:of\s+the\s+)?word/i, type: 'word-form', confidence: 89 },

    // Sentence arrangement / cues (88)
    { pattern: /put.*(?:sentence|word|utterance).*(?:in|into).*(?:correct|right).*order|correct.*order|sắp.*xếp.*(?:câu|từ)/i, type: 'sentence-arrangement', confidence: 88 },
    { pattern: /sentence.*(?:made|formed|built).*(?:from|given|following).*cue|(?:from|given).*cue/i, type: 'sentence-arrangement', confidence: 88 },
    { pattern: /\barrange(?:ment)?\b|sắp.*xếp|meaningful.*(?:paragraph|exchange|text)/i, type: 'sentence-arrangement', confidence: 88 },

    // Medium confidence (80-85)
    { pattern: /word(?:s)?\s+(?:in|from)\s+(?:the\s+)?(?:box|bank)|(?:box|bank).*(?:to|and).*fill|\bword\s*bank\b/i, type: 'reading-cloze-wordbank', confidence: 86 },
    { pattern: /\bgrammar\b|ngữ pháp|\btense(?:s)?\b|\bthì\b|correct.*answer.*(?:complete|following)/i, type: 'mcq-grammar', confidence: 85 },
    { pattern: /\bvocabulary\b|từ vựng/i, type: 'mcq-vocabulary', confidence: 85 },
    { pattern: /\bcommunication\b|giao tiếp|\bdialogue\b|\bexchange\b|suitable.*response/i, type: 'dialogue-response', confidence: 85 },
    { pattern: /\bkeyword\b|từ.*khóa|using.*(?:given\s*)?word/i, type: 'sentence-rewrite-keyword', confidence: 83 },
    { pattern: /\brewrite\b|viết.*lại/i, type: 'sentence-rewrite', confidence: 80 },
    { pattern: /\bread\b.*(?:the|following)?\s*(?:passage|text).*(?:answer|choose|question|indicate)|reading.*(?:passage|comprehension)|đọc.*hiểu|\bpassage\b.*(?:mark|answer|question)/i, type: 'reading-comprehension', confidence: 80 },
    { pattern: /\bannouncement\b|\badvertisement\b|thông báo/i, type: 'reading-announcement', confidence: 80 },

    // Lower confidence (75)
    { pattern: /\bcloze\b|fill.*blank|điền.*trống|numbered.*blank/i, type: 'reading-cloze-mcq', confidence: 75 },
    { pattern: /\breference\b|tham.*chiếu|\bpronoun\b|word.*refers.*to/i, type: 'word-reference', confidence: 75 },
    { pattern: /\bsign\b|\bnotice\b/i, type: 'mcq-sign-notice', confidence: 75 },
];

/** Strip [WORD BANK: ...] contents so vocabulary words inside the bank never hijack regex classification. */
function stripWordBankForClassification(text: string): string {
    return text.replace(/\[WORD\s*BANK\s*[:：][^\]]*\]/gi, '').trim();
}

export function classifyQuestionTypes(sections: ParsedSection[]): AmbiguousItem[] {
    const ambiguous: AmbiguousItem[] = [];

    for (let i = 0; i < sections.length; i++) {
        const section = sections[i]!;

        // ── Tier 1: Explicit [TYPE: xxx] tag — highest, immutable authority ──
        const explicitType =
            section.explicitType ??
            extractExplicitTypeTag(section.instructionText || '') ??
            extractExplicitTypeTag(section.name || '');

        if (explicitType) {
            section.explicitType = explicitType;
            section.detectedType = explicitType;
            section.typeConfidence = 99;
            for (const q of section.questions) {
                q.type = explicitType;
            }
            continue;
        }

        // Preserve already-authoritative classification (confidence >= 99)
        if (section.typeConfidence >= 99 && section.detectedType) {
            for (const q of section.questions) {
                q.type = section.detectedType;
            }
            continue;
        }

        // ── Tier 2: Instruction-first regex classification (untagged sections only) ──
        // If section has a word bank marker, strip its word list before keyword matching,
        // and let explicit word-bank detection win cleanly.
        const rawInstruction = (section.instructionText || '').trim();
        const hasWordBankTag = Boolean(section.wordBank) || /\[WORD\s*BANK\s*[:：]/i.test(rawInstruction);
        if (hasWordBankTag) {
            section.detectedType = 'reading-cloze-wordbank';
            section.typeConfidence = 90;
            for (const q of section.questions) q.type = 'reading-cloze-wordbank';
            continue;
        }

        const instructionOnly = stripWordBankForClassification(rawInstruction);
        const combinedText = [instructionOnly, section.name].filter(Boolean).join(' ');

        if (!combinedText.trim()) {
            section.detectedType = 'mcq-grammar';
            section.typeConfidence = 60;
            for (const q of section.questions) q.type = 'mcq-grammar';
            ambiguous.push({
                id: `section-${i}`,
                sectionIndex: i,
                instructionText: section.name,
                currentType: 'mcq-grammar',
                confidence: 60,
            });
            continue;
        }

        // Phase 1: Instruction text ONLY (prevents generic header names from polluting specific instructions)
        let bestMatch: { type: THCSQuestionType; confidence: number } | null = null;
        if (instructionOnly) {
            for (const mapping of INSTRUCTION_TYPE_MAP) {
                if (mapping.pattern.test(instructionOnly)) {
                    if (!bestMatch || mapping.confidence > bestMatch.confidence) {
                        bestMatch = { type: mapping.type, confidence: mapping.confidence };
                    }
                }
            }
        }

        // Phase 2: Fall back to combined instruction + section name if instruction wasn't confident
        if (!bestMatch || bestMatch.confidence < 80) {
            for (const mapping of INSTRUCTION_TYPE_MAP) {
                if (mapping.pattern.test(combinedText)) {
                    if (!bestMatch || mapping.confidence > bestMatch.confidence) {
                        bestMatch = { type: mapping.type, confidence: mapping.confidence };
                    }
                }
            }
        }

        if (bestMatch) {
            section.detectedType = bestMatch.type;
            section.typeConfidence = bestMatch.confidence;
            for (const q of section.questions) {
                q.type = bestMatch.type;
            }
            if (bestMatch.confidence < 75) {
                ambiguous.push({
                    id: `section-${i}`,
                    sectionIndex: i,
                    instructionText: combinedText,
                    currentType: bestMatch.type,
                    confidence: bestMatch.confidence,
                });
            }
        } else {
            section.detectedType = 'mcq-grammar';
            section.typeConfidence = 60;
            for (const q of section.questions) q.type = 'mcq-grammar';
            ambiguous.push({
                id: `section-${i}`,
                sectionIndex: i,
                instructionText: combinedText,
                currentType: 'mcq-grammar',
                confidence: 60,
            });
        }
    }

    return ambiguous;
}

/** Matches ordering option sequences: "a-b-c", "b – a – c", "c - e - d - b - a", "a, b, c, d". */
const ORDERING_OPTION_RE = /^[a-f](?:\s*[-–—,]\s*[a-f]){2,}$/i;

/**
 * Tier 3: Content-based reclassification for untagged sections with confidence < 90.
 * Never overrides explicit [TYPE: xxx] tags.
 */
export function reclassifyByContent(sections: ParsedSection[]): ReclassificationEvent[] {
    const events: ReclassificationEvent[] = [];

    for (const section of sections) {
        if (section.explicitType || section.typeConfidence >= 90) continue;

        const questions = section.questions;
        if (questions.length === 0) continue;

        const qNums = questions.map(q => q.questionNumber);
        const majorityThreshold = Math.ceil(questions.length / 2);

        // ── Pattern 1: Ordering options → sentence-arrangement ──
        const orderingCount = questions.filter(q => {
            const opts = q.options || [];
            return opts.length >= 2 && opts.filter(opt => ORDERING_OPTION_RE.test(opt.trim())).length >= 2;
        }).length;
        if (orderingCount >= majorityThreshold && section.detectedType !== 'sentence-arrangement') {
            const from = section.detectedType;
            section.detectedType = 'sentence-arrangement';
            section.typeConfidence = 88;
            for (const q of questions) q.type = 'sentence-arrangement';
            events.push({ sectionName: section.name, from, to: 'sentence-arrangement', reason: 'ordering options detected', questionNumbers: qNums });
            continue;
        }

        // ── Pattern 2: Word cues ("word / word / word") → sentence-arrangement ──
        // Requires spaces around "/" so dates (12/05/2010) and URLs (https://...) never trigger.
        const cueCount = questions.filter(q => {
            const text = q.text || '';
            if (/https?:\/\//i.test(text)) return false;
            const segments = text.split(/\s+\/\s+/);
            return segments.length >= 3 && text.length < 200;
        }).length;
        if (cueCount >= majorityThreshold && section.detectedType === 'mcq-grammar') {
            const from = section.detectedType;
            section.detectedType = 'sentence-arrangement';
            section.typeConfidence = 85;
            for (const q of questions) q.type = 'sentence-arrangement';
            events.push({ sectionName: section.name, from, to: 'sentence-arrangement', reason: 'cue pattern detected', questionNumbers: qNums });
            continue;
        }

        // ── Pattern 3: Passage + comprehension questions → reading-comprehension ──
        if (section.passageText && section.passageText.length > 100 && section.detectedType === 'mcq-grammar') {
            const compCount = questions.filter(q =>
                /\b(?:according to|what|when|where|which|who|why|how|the (?:passage|text|author|writer))\b/i.test(q.text || ''),
            ).length;
            if (compCount >= majorityThreshold) {
                const from = section.detectedType;
                section.detectedType = 'reading-comprehension';
                section.typeConfidence = 82;
                for (const q of questions) q.type = 'reading-comprehension';
                events.push({ sectionName: section.name, from, to: 'reading-comprehension', reason: 'passage + comprehension questions', questionNumbers: qNums });
                continue;
            }
        }

        // ── Pattern 4: synonym-mcq with full-sentence options → closest-meaning ──
        if (section.detectedType === 'synonym-mcq') {
            const hasFullSentenceOptions = questions.every(q => {
                const nonEmpty = (q.options || []).filter(o => o.trim().length > 0);
                return nonEmpty.length > 0 && nonEmpty.every(
                    o => o.split(/\s+/).length >= 5 || /[.!?]$/.test(o.trim()),
                );
            });
            if (hasFullSentenceOptions) {
                const from = section.detectedType;
                section.detectedType = 'closest-meaning';
                section.typeConfidence = 88;
                for (const q of questions) q.type = 'closest-meaning';
                events.push({ sectionName: section.name, from, to: 'closest-meaning', reason: 'full sentence options', questionNumbers: qNums });
                continue;
            }
        }

        // ── Pattern 5: sentence-rewrite with 2–4 MCQ options → closest-meaning ──
        // Handles 3-option MCQs and answer-keyless tests (not just 4-option with A-D key).
        if (
            (section.detectedType === 'sentence-rewrite' || section.detectedType === 'sentence-rewrite-keyword') &&
            questions.every(q => {
                const nonEmpty = (q.options || []).filter(o => o.trim().length > 0);
                const validOptionCount = nonEmpty.length >= 2 && nonEmpty.length <= 4;
                const answerOk = !q.correctAnswer || /^[A-Da-d]$/.test(q.correctAnswer.trim());
                return validOptionCount && answerOk;
            })
        ) {
            const from = section.detectedType;
            section.detectedType = 'closest-meaning';
            section.typeConfidence = 88;
            for (const q of questions) q.type = 'closest-meaning';
            events.push({ sectionName: section.name, from, to: 'closest-meaning', reason: 'MCQ sentence transformation', questionNumbers: qNums });
            continue;
        }

        // ── Pattern 6: reading-announcement with numbered blanks → reading-cloze-mcq ──
        if (section.detectedType === 'reading-announcement') {
            const contextText = [section.name, section.instructionText, section.passageText || ''].filter(Boolean).join(' ');
            const hasClozeSignal =
                /(?:numbered|each\s+of\s+the\s+numbered).*(?:blank|gap)|best\s+fit(?:s)?.*numbered\s+blank|fill.*(?:blank|gap)|điền.*(?:trống|đoạn\s*văn|chỗ\s*trống)/i.test(contextText) ||
                /\(\d+\)\s*_{2,}/.test(section.passageText || '') ||
                questions.some(q => /_{2,}|\(\s*\d+\s*\)\s*_{2,}/.test(q.text || ''));
            const hasVisualPromptSignal =
                /(?:look\s+at|based\s+on|according\s+to).*(?:sign|notice|poster|billboard|picture|photo|image)|biển.*báo|hình.*ảnh|áp\s*phích/i.test(contextText);

            if (hasClozeSignal && !hasVisualPromptSignal) {
                const from = section.detectedType;
                section.detectedType = 'reading-cloze-mcq';
                section.typeConfidence = 86;
                for (const q of questions) q.type = 'reading-cloze-mcq';
                events.push({ sectionName: section.name, from, to: 'reading-cloze-mcq', reason: 'announcement cloze markers', questionNumbers: qNums });
                continue;
            }
        }

        // ── Pattern 7: reading-cloze-mcq with explicit word bank → reading-cloze-wordbank ──
        if (section.detectedType === 'reading-cloze-mcq') {
            const hasWordBankMarker =
                Boolean(section.wordBank) ||
                /word(?:s)?\s+(?:in|from)\s+(?:the\s+)?(?:box|bank)|fill\s+in.*\bbox\b|\bword\s+bank\b|\[word\s*bank\s*[:：]/i.test(section.instructionText || '') ||
                /\[word\s*bank\s*[:：]/i.test(section.passageText || '');

            if (hasWordBankMarker) {
                const from = section.detectedType;
                section.detectedType = 'reading-cloze-wordbank';
                section.typeConfidence = 85;
                for (const q of questions) {
                    q.type = 'reading-cloze-wordbank';
                    q.options = ['', '', '', ''];
                    delete q.optionLabels;
                }
                events.push({ sectionName: section.name, from, to: 'reading-cloze-wordbank', reason: 'word bank detected', questionNumbers: qNums });
            }
        }
    }

    return events;
}

import {
  LISTENING_V2_WORD_LIMIT_SPECS,
  type ListeningV2WordLimitRule,
} from '../../types/listeningV2Taxonomy';

const TEMPLATE_TOKEN_PATTERN = /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g;
const NUMBER_TOKEN_PATTERN = /^[£$€¥]?\d+(?:[.,:/-]\d+)*(?:%|st|nd|rd|th|am|pm)?$/i;
const THOUSANDS_NUMBER_PATTERN = /\b(\d{1,3}(?:,\d{3})+)(?=$|[^\d,.])/g;
const TRAILING_PUNCTUATION_PATTERN = /[.,;!?]+$/;
/** Hyphens between letters (`part-time` <-> `part time`), preserving numeric hyphens/ranges. */
const LETTER_HYPHEN_PATTERN = /([a-zA-Z])-([a-zA-Z])/g;

export function extractTemplateInteractionIds(template: string): string[] {
  const ids: string[] = [];
  for (const match of template.matchAll(TEMPLATE_TOKEN_PATTERN)) {
    const id = match[1];
    if (id) ids.push(id);
  }
  return ids;
}

export function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * Strips thousands separators (`1,500` -> `1500`) while strictly preserving
 * decimals (`3.5`), fractions/slashes (`1/3`), and units (`km/h`).
 */
export function normalizeThousandsSeparators(value: string): string {
  return value.replace(THOUSANDS_NUMBER_PATTERN, (match) => match.replace(/,/g, ''));
}

/**
 * Normalizes student or canonical Listening text:
 * - trims and collapses whitespace
 * - strips harmless trailing punctuation (`.`, `,`, `;`, `!`, `?`)
 * - treats hyphens between letters equivalently to spaces (`part-time` == `part time`)
 * - optionally normalizes thousands separators (`1,500` == `1500`)
 * - strictly preserves decimals (`3.5`), fractions (`1/3`), and units (`km/h`)
 */
export function normalizeListeningAnswerText(
  value: string,
  options: { caseSensitive?: boolean; allowThousandsNormalization?: boolean } = {},
): string {
  let normalized = normalizeWhitespace(value).replace(TRAILING_PUNCTUATION_PATTERN, '').trim();
  normalized = normalized.replace(LETTER_HYPHEN_PATTERN, '$1 $2');
  if (options.allowThousandsNormalization !== false) {
    normalized = normalizeThousandsSeparators(normalized);
  }
  normalized = normalizeWhitespace(normalized);
  if (!options.caseSensitive) {
    normalized = normalized.toLowerCase();
  }
  return normalized;
}

/**
 * Expands optional parenthetical substrings in a canonical answer key while
 * preserving exact spacing around suffixes/prefixes:
 * - `"bike(s)"` -> `["bike", "bikes"]`
 * - `"(the) library"` -> `["library", "the library"]`
 * - `"(a) (small) dog"` -> `["dog", "small dog", "a dog", "a small dog"]`
 */
export function expandOptionalParentheticals(pattern: string): {
  readonly hasOptional: boolean;
  readonly variants: readonly string[];
} {
  const optionalPattern = /\(([^()]+)\)/g;
  const segments: Array<{ text: string; optional: boolean }> = [];
  let lastIndex = 0;
  let hasOptional = false;

  for (const match of pattern.matchAll(optionalPattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      segments.push({ text: pattern.slice(lastIndex, index), optional: false });
    }
    const inner = match[1] ?? '';
    if (inner.trim().length > 0) {
      hasOptional = true;
      segments.push({ text: inner, optional: true });
    }
    lastIndex = index + match[0].length;
  }

  if (lastIndex < pattern.length) {
    segments.push({ text: pattern.slice(lastIndex), optional: false });
  }

  if (!hasOptional) {
    return { hasOptional: false, variants: [normalizeWhitespace(pattern)] };
  }

  // Cap exponential expansion at 6 optional groups (64 variants) for safety.
  let acc: string[] = [''];
  let optionalCount = 0;
  for (const seg of segments) {
    if (seg.optional && optionalCount < 6) {
      optionalCount += 1;
      const next: string[] = [];
      for (const prefix of acc) {
        next.push(prefix);
        next.push(`${prefix}${seg.text}`);
      }
      acc = next;
    } else {
      acc = acc.map((prefix) => `${prefix}${seg.text}`);
    }
  }

  const unique = Array.from(new Set(acc.map(normalizeWhitespace).filter(Boolean)));
  return { hasOptional: true, variants: unique };
}

export interface IeltsTokenAnalysis {
  readonly wordCount: number;
  readonly numberCount: number;
  readonly totalTokens: number;
}

export function analyzeIeltsTokens(value: string): IeltsTokenAnalysis {
  const cleaned = normalizeWhitespace(value).replace(TRAILING_PUNCTUATION_PATTERN, '').trim();
  if (!cleaned) {
    return { wordCount: 0, numberCount: 0, totalTokens: 0 };
  }

  let wordCount = 0;
  let numberCount = 0;

  for (const rawToken of cleaned.split(' ')) {
    const token = rawToken.replace(/^[.,;:!?'"()[\]]+|[.,;:!?'"()[\]]+$/g, '');
    if (!token) continue;
    if (NUMBER_TOKEN_PATTERN.test(token)) {
      numberCount += 1;
    } else {
      wordCount += 1;
    }
  }

  return {
    wordCount,
    numberCount,
    totalTokens: wordCount + numberCount,
  };
}

export function satisfiesListeningWordLimit(
  value: string,
  rule: ListeningV2WordLimitRule,
): boolean {
  const spec = LISTENING_V2_WORD_LIMIT_SPECS[rule];
  const { wordCount, numberCount, totalTokens } = analyzeIeltsTokens(value);

  if (totalTokens === 0) return false;
  if (spec.numberOnly) {
    return wordCount === 0 && numberCount === 1;
  }
  if (!spec.allowNumber) {
    return numberCount === 0 && wordCount >= 1 && wordCount <= spec.maxWords;
  }
  return wordCount <= spec.maxWords && numberCount <= 1;
}

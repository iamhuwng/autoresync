import {
  LISTENING_V2_WORD_LIMIT_SPECS,
  type ListeningV2WordLimitRule,
} from '../../types/listeningV2Taxonomy';

const TEMPLATE_TOKEN_PATTERN = /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g;
const NUMBER_TOKEN_PATTERN = /^[£$€¥]?\d+(?:[.,:/-]\d+)*(?:%|st|nd|rd|th|am|pm)?$/i;
/** Plain digit blocks (e.g. "87954 82361" crime reference / UK phone number) count as one IELTS number. */
const PURE_DIGITS_PATTERN = /^\d+$/;
/** Matches comma-grouped thousands with optional decimals (`1,500`, `£1,500.50`, `2,000,000`). */
const THOUSANDS_NUMBER_PATTERN = /(?<![\d,.])\b\d{1,3}(?:,\d{3})+(?![\d,])/g;
const TRAILING_PUNCTUATION_PATTERN = /[.,;!?]+$/;
/** Hyphens between letters (`part-time` <-> `part time`), preserving numeric hyphens/ranges. */
const LETTER_HYPHEN_PATTERN = /([a-zA-Z])-([a-zA-Z])/g;
/** Matches a full dotted initialism token (`U.K.`, `U.S.A.`, `a.m.`, `p.m.`, `Ph.D.`). */
const DOTTED_INITIALISM_TOKEN_RE = /^(?:[a-z]{1,2}\.)+[a-z]{1,2}\.?$/i;
/** Matches a standalone or attached meridiem (`a.m.`, `09.30A.M`, `9:30p.m.`). */
const MERIDIEM_TOKEN_RE = /^(?:\d{1,2}(?:[:.]\d{2})?)?[ap]\.?m\.?$/i;
/** Trailing period on a word/title abbreviation (`Mr.`, `St.`, `Sept.`, `Ltd.`). */
const WORD_TRAILING_DOT_RE = /^([a-zA-Z][a-zA-Z'-]*)\.$/;
/** Domain/URL-like token containing no spaces (e.g. `bbc.co.uk`, `example.com`, `info@x.co.uk`). */
const EMAIL_OR_DOMAIN_TOKEN_RE = /@|:\/\/|^www\.|^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}[.,;!?]*$/i;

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
 * Folds Unicode compatibility forms and typographic punctuation to ASCII equivalents:
 * - NFKC normalization (full-width digits/letters, ligatures)
 * - smart apostrophes/quotes (`’` -> `'`, `“`/`”` -> `"`)
 * - typographic dashes (`–`/`—`/`−` -> `-`)
 * - non-breaking and Unicode spaces -> regular ASCII space
 */
export function foldUnicodePunctuation(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ');
}

/**
 * Removes periods inside dotted abbreviations (`U.K.` -> `UK`, `a.m.` -> `am`, `09.30a.m.` -> `09.30am`,
 * `Mr. Smith` -> `Mr Smith`) while strictly preserving decimals (`3.5`, `£15.50`), time dots (`9.30`),
 * and emails/domains (`info@x.co.uk`, `bbc.co.uk`).
 */
export function stripAbbreviationPeriods(value: string): string {
  return value
    .split(' ')
    .map((token) => {
      if (!token || EMAIL_OR_DOMAIN_TOKEN_RE.test(token)) return token;
      if (MERIDIEM_TOKEN_RE.test(token)) {
        // A dot between the hour and minutes belongs to the time.
        return token.replace(/([ap])\.?(m)\.?$/i, '$1$2');
      }
      if (DOTTED_INITIALISM_TOKEN_RE.test(token)) {
        return token.replace(/\./g, '');
      }
      const trailingWord = WORD_TRAILING_DOT_RE.exec(token);
      if (trailingWord) {
        return trailingWord[1]!;
      }
      return token;
    })
    .join(' ');
}

/**
 * Strips thousands separators (`1,500` -> `1500`, `£1,500.50` -> `£1500.50`) while strictly preserving
 * decimals (`3.5`), fractions/slashes (`1/3`), and units (`km/h`).
 */
export function normalizeThousandsSeparators(value: string): string {
  return value.replace(THOUSANDS_NUMBER_PATTERN, (match) => match.replace(/,/g, ''));
}

/**
 * Normalizes student or canonical Listening text:
 * - folds Unicode compatibility forms, smart quotes/apostrophes, and dashes
 * - trims and collapses whitespace
 * - strips harmless trailing punctuation (`.`, `,`, `;`, `!`, `?`) and abbreviation dots (`Mr.`, `U.K.`, `a.m.`)
 * - treats hyphens between letters equivalently to spaces (`part-time` == `part time`)
 * - optionally normalizes thousands separators (`1,500` == `1500`, `£1,500.50` == `£1500.50`)
 * - strictly preserves decimals (`3.5`), fractions (`1/3`), and units (`km/h`)
 */
export function normalizeListeningAnswerText(
  value: string,
  options: { caseSensitive?: boolean; allowThousandsNormalization?: boolean } = {},
): string {
  const cleaned = normalizeWhitespace(foldUnicodePunctuation(value))
    .replace(TRAILING_PUNCTUATION_PATTERN, '')
    .trim();
  const normalized = stripAbbreviationPeriods(cleaned).split(' ').map((token) => {
    if (EMAIL_OR_DOMAIN_TOKEN_RE.test(token)) return token;
    const words = token.replace(LETTER_HYPHEN_PATTERN, '$1 $2');
    return options.allowThousandsNormalization !== false ? normalizeThousandsSeparators(words) : words;
  }).join(' ');
  return options.caseSensitive ? normalized : normalized.toLowerCase();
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

export interface IeltsAnswerToken {
  readonly text: string;
  readonly kind: 'word' | 'number';
}

export interface IeltsTokenAnalysis {
  readonly wordCount: number;
  readonly numberCount: number;
  readonly totalTokens: number;
}

const EDGE_PUNCTUATION_PATTERN = /^[.,;:!?'"()[\]]+|[.,;:!?'"()[\]]+$/g;

/**
 * Tokenizes an IELTS Listening answer into canonical word/number units shared by
 * word-limit validation and Trim repair.
 *
 * - Coalesces a maximal run of 2+ consecutive pure-digit tokens with NO intervening
 *   punctuation (e.g. `"87954 82361"`, `"020 7946 0958"`) into a single number token
 *   when `totalDigits >= 6` and `maxGroupDigits >= 3`.
 * - Preserves internal punctuation (e.g. `"123, 456"`) as a boundary so comma-separated
 *   numbers remain separate tokens, while trailing punctuation on the full answer is allowed.
 */
export function tokenizeIeltsAnswer(value: string): readonly IeltsAnswerToken[] {
  const cleaned = normalizeWhitespace(foldUnicodePunctuation(value))
    .replace(TRAILING_PUNCTUATION_PATTERN, '')
    .trim();
  if (!cleaned) {
    return [];
  }

  const rawTokens = cleaned.split(' ').filter(Boolean);
  const result: IeltsAnswerToken[] = [];
  let idx = 0;

  while (idx < rawTokens.length) {
    const raw = rawTokens[idx]!;
    if (PURE_DIGITS_PATTERN.test(raw)) {
      let runEnd = idx + 1;
      let totalDigits = raw.length;
      let maxGroupDigits = raw.length;
      while (runEnd < rawTokens.length && PURE_DIGITS_PATTERN.test(rawTokens[runEnd]!)) {
        const len = rawTokens[runEnd]!.length;
        totalDigits += len;
        if (len > maxGroupDigits) maxGroupDigits = len;
        runEnd += 1;
      }
      const runLength = runEnd - idx;
      if (runLength >= 2 && totalDigits >= 6 && maxGroupDigits >= 3) {
        result.push({ text: rawTokens.slice(idx, runEnd).join(' '), kind: 'number' });
      } else {
        for (let k = idx; k < runEnd; k += 1) {
          result.push({ text: rawTokens[k]!, kind: 'number' });
        }
      }
      idx = runEnd;
      continue;
    }

    const stripped = raw.replace(EDGE_PUNCTUATION_PATTERN, '');
    if (stripped) {
      result.push({
        text: stripped,
        kind: NUMBER_TOKEN_PATTERN.test(stripAbbreviationPeriods(stripped)) ? 'number' : 'word',
      });
    }
    idx += 1;
  }

  return result;
}

export function analyzeIeltsTokens(value: string): IeltsTokenAnalysis {
  const tokens = tokenizeIeltsAnswer(value);
  let wordCount = 0;
  let numberCount = 0;
  for (const token of tokens) {
    if (token.kind === 'number') numberCount += 1;
    else wordCount += 1;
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

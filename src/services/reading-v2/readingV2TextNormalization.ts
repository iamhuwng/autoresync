// Pure IELTS Reading V2 text normalization and word-limit tokenization.
// Shared by client grading, Studio authoring/validation, and Firebase Functions trusted submission.

export type ReadingV2NumberAllowance = 'none' | 'optional' | 'required' | 'alternative';

export interface ReadingV2WordLimitContext {
  readonly wordLimit: number;
  readonly numberAllowance?: ReadingV2NumberAllowance;
}

export interface ReadingV2NormalizationOptions {
  readonly caseSensitive?: boolean;
  readonly punctuationSensitive?: boolean;
  readonly allowThousandsNormalization?: boolean;
}

export interface ReadingV2AnswerToken {
  readonly text: string;
  readonly kind: 'word' | 'number';
}

export interface ReadingV2TokenAnalysis {
  readonly wordCount: number;
  readonly numberCount: number;
  readonly numberExpressionCount: number;
  readonly totalTokens: number;
}

const THOUSANDS_NUMBER_PATTERN = /(?<![\d,.])\b\d{1,3}(?:,\d{3})+(?![\d,])/g;
const TRAILING_PUNCTUATION_PATTERN = /[.,;!?]+$/;
/** Hyphens between letters (`part-time` -> `part time`, `state-of-the-art` -> `state of the art`). */
const LETTER_HYPHEN_PATTERN = /(\p{L})-(?=\p{L})/gu;
const DOTTED_INITIALISM_TOKEN_RE = /^(?:[a-z]{1,2}\.)+[a-z]{1,2}\.?$/i;
const MERIDIEM_TOKEN_RE = /^(?:\d{1,2}(?:[:.]\d{2})?)?[ap]\.?m\.?$/i;
const WORD_TRAILING_DOT_RE = /^([\p{L}][\p{L}'-]*)\.$/u;
const EMAIL_OR_DOMAIN_TOKEN_RE = /@|:\/\/|^www\.|^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}[.,;!?]*$/i;
const EDGE_PUNCTUATION_PATTERN = /^[.,;:!?'"()[\]]+|[.,;:!?'"()[\]]+$/g;
const DIGIT_NUMBER_TOKEN_RE = /^[£$€¥]?\d+(?:[.,:/-]\d+)*(?:%|st|nd|rd|th|am|pm)?$/i;

const NUMERIC_WORD_TOKENS = new Set([
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
  'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
  'hundred', 'thousand', 'million', 'billion',
]);

export function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * Folds Unicode compatibility forms and typographic punctuation to ASCII equivalents:
 * - NFKC normalization (full-width digits/letters, ligatures)
 * - smart apostrophes/quotes -> ASCII `'` / `"`
 * - typographic dashes -> ASCII `-`
 * - non-breaking and Unicode spaces -> ASCII space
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
 * Removes periods inside dotted abbreviations (`U.K.` -> `UK`, `a.m.` -> `am`, `9.30a.m.` -> `9.30am`,
 * `Mr. Smith` -> `Mr Smith`) while preserving decimals (`3.5`), time dots (`9.30`), and emails/domains.
 */
export function stripAbbreviationPeriods(value: string): string {
  return value
    .split(' ')
    .map((token) => {
      if (!token || EMAIL_OR_DOMAIN_TOKEN_RE.test(token)) return token;
      if (MERIDIEM_TOKEN_RE.test(token)) {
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
 * Strips comma-grouped thousands separators (`1,500` -> `1500`, `£1,500.50` -> `£1500.50`)
 * while strictly preserving decimals (`3.5`), non-thousands commas (`1,5`), fractions (`1/3`), and units (`km/h`).
 */
export function normalizeThousandsSeparators(value: string): string {
  return value.replace(THOUSANDS_NUMBER_PATTERN, (match) => match.replace(/,/g, ''));
}

/**
 * Normalizes student or canonical IELTS Reading text:
 * - folds Unicode compatibility forms, smart quotes/apostrophes, and dashes
 * - trims and collapses whitespace
 * - when `!punctuationSensitive` (default):
 *   - strips harmless trailing punctuation (`.`, `,`, `;`, `!`, `?`) and abbreviation dots (`Mr.`, `U.K.`, `a.m.`)
 *   - treats hyphens between letters equivalently to spaces (`part-time` == `part time`, `state-of-the-art` == `state of the art`)
 *   - preserves decimals (`3.5`), fractions (`1/3`), units (`km/h`), and emails/domains
 * - optionally normalizes thousands separators (`1,500` == `1500`, default `true`)
 */
export function normalizeReadingAnswerText(
  value: string,
  options: ReadingV2NormalizationOptions = {},
): string {
  const folded = normalizeWhitespace(foldUnicodePunctuation(value));
  if (!folded) return '';

  if (options.punctuationSensitive) {
    const withThousands = options.allowThousandsNormalization !== false
      ? normalizeThousandsSeparators(folded)
      : folded;
    return options.caseSensitive ? withThousands : withThousands.toLowerCase();
  }

  const cleaned = folded.replace(TRAILING_PUNCTUATION_PATTERN, '').trim();
  const normalized = stripAbbreviationPeriods(cleaned)
    .split(' ')
    .map((token) => {
      if (!token || EMAIL_OR_DOMAIN_TOKEN_RE.test(token)) return token;
      const stripped = token.replace(EDGE_PUNCTUATION_PATTERN, '');
      if (!stripped) return '';
      const dehyphenated = stripped.replace(LETTER_HYPHEN_PATTERN, '$1 ');
      return options.allowThousandsNormalization !== false
        ? normalizeThousandsSeparators(dehyphenated)
        : dehyphenated;
    })
    .filter(Boolean)
    .join(' ');

  const collapsed = normalizeWhitespace(normalized);
  return options.caseSensitive ? collapsed : collapsed.toLowerCase();
}

/**
 * Expands Cambridge `(optional)` parentheticals in a canonical answer key while
 * preserving exact spacing around prefixes/suffixes:
 * - `"(the) library"` -> `["library", "the library"]`
 * - `"bike(s)"` -> `["bike", "bikes"]`
 * - `"(a) (small) dog"` -> `["dog", "small dog", "a dog", "a small dog"]`
 * Capped at 6 optional groups (64 variants max).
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
    const trimmed = normalizeWhitespace(pattern);
    return { hasOptional: false, variants: trimmed ? [trimmed] : [] };
  }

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

function isNumericIeltsToken(token: string): boolean {
  if (!token) return false;
  const cleaned = stripAbbreviationPeriods(token);
  if (DIGIT_NUMBER_TOKEN_RE.test(cleaned)) {
    return true;
  }
  const parts = cleaned.toLowerCase().split('-').filter(Boolean);
  return parts.length > 0 && parts.every((part) => NUMERIC_WORD_TOKENS.has(part));
}

/**
 * Tokenizes an IELTS Reading answer into official word/number units:
 * - Hyphenated words (`part-time`, `check-in`, `state-of-the-art`) count as 1 word.
 * - Numbers (`15`, `1,500`, `50%`, `£15.50`, `1st`, `fifteen`, `twenty-five`) are classified as `'number'`.
 */
export function tokenizeReadingIeltsAnswer(value: string): readonly ReadingV2AnswerToken[] {
  const cleaned = normalizeWhitespace(foldUnicodePunctuation(value))
    .replace(TRAILING_PUNCTUATION_PATTERN, '')
    .trim();
  if (!cleaned) return [];

  const tokens: ReadingV2AnswerToken[] = [];
  for (const raw of cleaned.split(' ')) {
    const stripped = raw.replace(EDGE_PUNCTUATION_PATTERN, '');
    if (!stripped) continue;
    tokens.push({
      text: stripped,
      kind: isNumericIeltsToken(stripped) ? 'number' : 'word',
    });
  }
  return tokens;
}

export function analyzeReadingIeltsTokens(value: string): ReadingV2TokenAnalysis {
  const tokens = tokenizeReadingIeltsAnswer(value);
  let wordCount = 0;
  let numberCount = 0;
  let numberExpressionCount = 0;

  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index]!.kind === 'word') {
      wordCount += 1;
      continue;
    }
    numberCount += 1;
    numberExpressionCount += 1;
    while (index + 1 < tokens.length && tokens[index + 1]!.kind === 'number') {
      numberCount += 1;
      index += 1;
    }
  }

  return {
    wordCount,
    numberCount,
    numberExpressionCount,
    totalTokens: tokens.length,
  };
}

export function satisfiesReadingWordLimit(
  value: string,
  context: ReadingV2WordLimitContext,
): boolean {
  const { wordLimit, numberAllowance } = context;
  if (!Number.isFinite(wordLimit) || wordLimit < 1) return true;

  const profile = analyzeReadingIeltsTokens(value);
  if (profile.totalTokens === 0) return false;

  if (!numberAllowance || numberAllowance === 'none') {
    return profile.totalTokens <= wordLimit;
  }

  if (profile.wordCount > wordLimit || profile.numberExpressionCount > 1) {
    return false;
  }
  if (numberAllowance === 'required' && profile.numberExpressionCount !== 1) {
    return false;
  }
  if (numberAllowance === 'alternative' && profile.numberExpressionCount > 0 && profile.wordCount > 0) {
    return false;
  }
  return true;
}

// Pure key-driven IELTS Reading auto-variant expansion (6 categories: spelling, number, date, currency, time, percentage).
// Deliberately omits Listening Part 1-only phone and postcode auto-variants.
import type { ReadingV2ScoringRule } from '../../types/readingV2.types';
import {
  expandOptionalParentheticals,
  foldUnicodePunctuation,
  normalizeReadingAnswerText,
  normalizeWhitespace,
  satisfiesReadingWordLimit,
  type ReadingV2WordLimitContext,
} from './readingV2TextNormalization';

export type ReadingV2VariantCategory =
  | 'spelling'
  | 'number'
  | 'date'
  | 'currency'
  | 'time'
  | 'percentage';

export const READING_V2_VARIANT_CATEGORY_LABELS: Readonly<Record<ReadingV2VariantCategory, string>> = {
  spelling: 'UK / US spelling',
  number: 'Number form',
  date: 'Date',
  currency: 'Currency',
  time: 'Time',
  percentage: 'Percentage',
};

export interface ReadingV2AutoVariant {
  readonly text: string;
  readonly category: ReadingV2VariantCategory;
  readonly sourcePattern: string;
  readonly excluded: boolean;
}

export interface ReadingV2ExpandedRuleVariants {
  readonly explicitVariants: readonly string[];
  readonly autoVariants: readonly ReadingV2AutoVariant[];
  readonly detectedCategories: readonly ReadingV2VariantCategory[];
}

interface MonthSpec {
  readonly index: number;
  readonly full: string;
  readonly abbrs: readonly string[];
}

const MONTHS: readonly MonthSpec[] = [
  { index: 1, full: 'January', abbrs: ['Jan'] },
  { index: 2, full: 'February', abbrs: ['Feb'] },
  { index: 3, full: 'March', abbrs: ['Mar'] },
  { index: 4, full: 'April', abbrs: ['Apr'] },
  { index: 5, full: 'May', abbrs: [] },
  { index: 6, full: 'June', abbrs: ['Jun'] },
  { index: 7, full: 'July', abbrs: ['Jul'] },
  { index: 8, full: 'August', abbrs: ['Aug'] },
  { index: 9, full: 'September', abbrs: ['Sept', 'Sep'] },
  { index: 10, full: 'October', abbrs: ['Oct'] },
  { index: 11, full: 'November', abbrs: ['Nov'] },
  { index: 12, full: 'December', abbrs: ['Dec'] },
];

const MONTH_LOOKUP = new Map<string, MonthSpec>();
for (const spec of MONTHS) {
  MONTH_LOOKUP.set(spec.full.toLowerCase(), spec);
  for (const abbr of spec.abbrs) {
    MONTH_LOOKUP.set(abbr.toLowerCase(), spec);
  }
}

/** Strictly unambiguous orthographic UK <-> US pairs (no meaning-changing homographs). */
const UK_US_PAIRS: readonly (readonly [string, string])[] = [
  ['colour', 'color'], ['colours', 'colors'], ['coloured', 'colored'],
  ['centre', 'center'], ['centres', 'centers'],
  ['theatre', 'theater'], ['theatres', 'theaters'],
  ['catalogue', 'catalog'], ['catalogues', 'catalogs'],
  ['neighbour', 'neighbor'], ['neighbours', 'neighbors'], ['neighbourhood', 'neighborhood'],
  ['favourite', 'favorite'], ['favourites', 'favorites'],
  ['harbour', 'harbor'], ['labour', 'labor'], ['flavour', 'flavor'], ['humour', 'humor'],
  ['behaviour', 'behavior'], ['honour', 'honor'],
  ['organisation', 'organization'], ['organisations', 'organizations'],
  ['organise', 'organize'], ['organised', 'organized'], ['organising', 'organizing'],
  ['recognise', 'recognize'], ['realise', 'realize'], ['apologise', 'apologize'],
  ['specialise', 'specialize'], ['modernise', 'modernize'], ['finalise', 'finalize'],
  ['minimise', 'minimize'], ['maximise', 'maximize'], ['emphasise', 'emphasize'],
  ['criticise', 'criticize'], ['memorise', 'memorize'], ['socialise', 'socialize'],
  ['summarise', 'summarize'], ['analyse', 'analyze'],
  ['travelling', 'traveling'], ['travelled', 'traveled'], ['traveller', 'traveler'], ['travellers', 'travelers'],
  ['cancelled', 'canceled'], ['cancelling', 'canceling'],
  ['labelled', 'labeled'], ['modelled', 'modeled'],
  ['jewellery', 'jewelry'],
  ['grey', 'gray'], ['pyjamas', 'pajamas'], ['aluminium', 'aluminum'], ['aeroplane', 'airplane'],
  ['defence', 'defense'], ['offence', 'offense'],
  ['kilometre', 'kilometer'], ['kilometres', 'kilometers'],
  ['centimetre', 'centimeter'], ['centimetres', 'centimeters'], ['millimetre', 'millimeter'],
  ['litre', 'liter'], ['litres', 'liters'], ['fibre', 'fiber'],
  ['sceptical', 'skeptical'], ['manoeuvre', 'maneuver'], ['encyclopaedia', 'encyclopedia'],
  ['dialogue', 'dialog'], ['cosy', 'cozy'], ['yoghurt', 'yogurt'],
  ['acknowledgement', 'acknowledgment'], ['judgement', 'judgment'],
  ['fulfil', 'fulfill'], ['enrol', 'enroll'], ['skilful', 'skillful'],
  ['woollen', 'woolen'], ['marvellous', 'marvelous'],
  ['counsellor', 'counselor'], ['councillor', 'councilor'],
];

const UK_US_MAP = new Map<string, string>();
for (const [uk, us] of UK_US_PAIRS) {
  UK_US_MAP.set(uk, us);
  UK_US_MAP.set(us, uk);
}

const NUMBER_WORD_PAIRS: readonly (readonly [string, string])[] = [
  ['0', 'zero'], ['1', 'one'], ['2', 'two'], ['3', 'three'], ['4', 'four'],
  ['5', 'five'], ['6', 'six'], ['7', 'seven'], ['8', 'eight'], ['9', 'nine'],
  ['10', 'ten'], ['11', 'eleven'], ['12', 'twelve'], ['13', 'thirteen'], ['14', 'fourteen'],
  ['15', 'fifteen'], ['16', 'sixteen'], ['17', 'seventeen'], ['18', 'eighteen'], ['19', 'nineteen'],
  ['20', 'twenty'], ['30', 'thirty'], ['40', 'forty'], ['50', 'fifty'],
  ['60', 'sixty'], ['70', 'seventy'], ['80', 'eighty'], ['90', 'ninety'],
  ['1st', 'first'], ['2nd', 'second'], ['3rd', 'third'], ['4th', 'fourth'],
  ['5th', 'fifth'], ['6th', 'sixth'], ['7th', 'seventh'], ['8th', 'eighth'],
  ['9th', 'ninth'], ['10th', 'tenth'], ['11th', 'eleventh'], ['12th', 'twelfth'],
];

const NUMBER_WORD_MAP = new Map<string, string>();
for (const [digit, word] of NUMBER_WORD_PAIRS) {
  NUMBER_WORD_MAP.set(digit, word);
  NUMBER_WORD_MAP.set(word, digit);
}

const NUMBER_ADJACENCY_WORDS = new Set<string>([
  ...NUMBER_WORD_MAP.keys(),
  'hundred', 'thousand', 'million', 'billion', 'half', 'quarter', 'and',
]);

function isNumericAdjacentToken(token: string): boolean {
  const lower = token.toLowerCase();
  return NUMBER_ADJACENCY_WORDS.has(lower) || /^\d/.test(lower);
}

function maxDaysInMonth(monthIndex: number, year?: number): number {
  if (monthIndex === 2) {
    if (year === undefined) return 29;
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  }
  return monthIndex === 4 || monthIndex === 6 || monthIndex === 9 || monthIndex === 11 ? 30 : 31;
}

function ordinalSuffix(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  switch (day % 10) {
    case 1: return 'st';
    case 2: return 'nd';
    case 3: return 'rd';
    default: return 'th';
  }
}

function matchCasing(source: string, replacement: string): string {
  if (!source) return replacement;
  if (source === source.toUpperCase() && source !== source.toLowerCase()) return replacement.toUpperCase();
  if (source === source.toLowerCase()) return replacement.toLowerCase();
  if (source[0] === source[0]!.toUpperCase() && source.slice(1) === source.slice(1).toLowerCase()) {
    return replacement[0]!.toUpperCase() + replacement.slice(1).toLowerCase();
  }
  return replacement;
}

const DAY_FIRST_DATE_RE = /^(\d{1,2})(st|nd|rd|th)?\s+(?:of\s+)?([a-z]+)\.?(?:[,\s]+(\d{4}))?$/i;
const MONTH_FIRST_DATE_RE = /^([a-z]+)\.?\s+(\d{1,2})(st|nd|rd|th)?(?:[,\s]+(\d{4}))?$/i;

function generateDateVariants(text: string): string[] | null {
  const dayFirst = DAY_FIRST_DATE_RE.exec(text);
  const monthFirst = dayFirst ? null : MONTH_FIRST_DATE_RE.exec(text);
  if (!dayFirst && !monthFirst) return null;

  const dayStr = dayFirst ? dayFirst[1]! : monthFirst![2]!;
  const suffixStr = dayFirst ? dayFirst[2] : monthFirst![3];
  const monthStr = dayFirst ? dayFirst[3]! : monthFirst![1]!;
  const yearStr = dayFirst ? dayFirst[4] : monthFirst![4];

  const month = MONTH_LOOKUP.get(monthStr.toLowerCase());
  if (!month) return null;
  const dayNum = Number(dayStr);
  const yearNum = yearStr ? Number(yearStr) : undefined;
  const suffix = ordinalSuffix(dayNum);
  if (
    dayNum < 1
    || dayNum > maxDaysInMonth(month.index, yearNum)
    || (suffixStr && suffixStr.toLowerCase() !== suffix)
  ) {
    return [];
  }

  const fullMonth = matchCasing(monthStr, month.full);
  const ord = `${dayNum}${suffixStr ?? suffix}`;
  const yearSuffix = yearStr ? ` ${yearStr}` : '';
  const commaYearSuffix = yearStr ? `, ${yearStr}` : '';

  const out: string[] = [
    `${dayNum} ${fullMonth}${yearSuffix}`,
    `${ord} ${fullMonth}${yearSuffix}`,
    `${fullMonth} ${dayNum}${yearSuffix}`,
    `${fullMonth} ${ord}${yearSuffix}`,
    `${ord} of ${fullMonth}${yearSuffix}`,
  ];
  if (yearStr) {
    out.push(`${fullMonth} ${dayNum}${commaYearSuffix}`, `${fullMonth} ${ord}${commaYearSuffix}`);
  }
  for (const abbr of month.abbrs) {
    const casedAbbr = matchCasing(monthStr, abbr);
    out.push(
      `${dayNum} ${casedAbbr}${yearSuffix}`,
      `${ord} ${casedAbbr}${yearSuffix}`,
      `${casedAbbr} ${dayNum}${yearSuffix}`,
      `${casedAbbr} ${ord}${yearSuffix}`,
    );
  }
  return out;
}

const AMPM_TIME_RE = /^(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)$/i;
const OCLOCK_TIME_RE = /^(\d{1,2})\s+o'clock$/i;
const COLON_TIME_RE = /^(\d{1,2}):(\d{2})$/;

function generateTimeVariants(text: string): string[] {
  const ampm = AMPM_TIME_RE.exec(text);
  if (ampm) {
    const hour = Number(ampm[1]);
    const min = ampm[2] ?? '00';
    const minNum = Number(min);
    const meridiem = ampm[3]!.replace(/\./g, '');
    if (hour < 1 || hour > 12 || minNum > 59) return [];
    const hStr = String(hour);
    const padded = hour < 10 ? `0${hour}` : null;
    const out = [
      `${hStr}:${min} ${meridiem}`,
      `${hStr}.${min} ${meridiem}`,
      `${hStr}:${min}${meridiem}`,
      `${hStr}.${min}${meridiem}`,
    ];
    if (padded) {
      out.push(
        `${padded}:${min} ${meridiem}`,
        `${padded}.${min} ${meridiem}`,
        `${padded}:${min}${meridiem}`,
        `${padded}.${min}${meridiem}`,
      );
    }
    if (min === '00') {
      out.push(`${hStr} ${meridiem}`, `${hStr}${meridiem}`);
    }
    return out;
  }

  const oclock = OCLOCK_TIME_RE.exec(text);
  if (oclock) {
    const hour = Number(oclock[1]);
    if (hour < 1 || hour > 12) return [];
    return [`${hour}:00`, `${hour}.00`, `${hour} o'clock`, String(hour)];
  }

  const colon = COLON_TIME_RE.exec(text);
  if (colon) {
    const hour = Number(colon[1]);
    const min = colon[2]!;
    if (hour > 23 || Number(min) > 59) return [];
    const out = [`${hour}:${min}`, `${hour}.${min}`];
    if (hour < 10) out.push(`0${hour}:${min}`, `0${hour}.${min}`);
    return out;
  }

  return [];
}

const CURRENCY_RE = /^([£$€¥])\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

function generateCurrencyVariants(text: string): string[] {
  const match = CURRENCY_RE.exec(text);
  if (!match) return [];

  const symbol = match[1]!;
  const intPart = match[2]!;
  const frac = match[3];
  const numericForms = new Set<string>();

  if (frac === undefined) {
    numericForms.add(intPart);
    numericForms.add(`${intPart}.00`);
  } else {
    numericForms.add(`${intPart}.${frac}`);
    if (frac === '00') {
      numericForms.add(intPart);
    } else if (frac.length === 1) {
      numericForms.add(`${intPart}.${frac}0`);
    } else if (frac.endsWith('0')) {
      numericForms.add(`${intPart}.${frac[0]}`);
    }
  }

  const out: string[] = [];
  for (const num of numericForms) {
    out.push(`${symbol}${num}`, num);
  }
  return out;
}

const PERCENT_SYMBOL_RE = /^(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*%$/;
const PERCENT_WORD_RE = /^(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s+(percent|per\s+cent)$/i;

function generatePercentageVariants(text: string): string[] {
  const symbolMatch = PERCENT_SYMBOL_RE.exec(text);
  if (symbolMatch) {
    const num = symbolMatch[1]!;
    return [`${num}%`, `${num} percent`, `${num} per cent`];
  }
  const wordMatch = PERCENT_WORD_RE.exec(text);
  if (!wordMatch) return [];
  const num = wordMatch[1]!;
  const wordPart = wordMatch[2]!;
  const casedPercent = matchCasing(wordPart, 'percent');
  const casedPerCent = matchCasing(wordPart, 'per cent');
  return [`${num}%`, `${num} ${casedPercent}`, `${num} ${casedPerCent}`];
}

function generateWholeWordSwaps(text: string, dictionary: ReadonlyMap<string, string>): string[] {
  const tokens = text.split(/(\s+)/);
  const out: string[] = [];
  const allCopy = [...tokens];
  let swapCount = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (!token || /^\s+$/.test(token)) continue;
    const swapped = dictionary.get(token.toLowerCase());
    if (!swapped) continue;
    const cased = matchCasing(token, swapped);
    swapCount += 1;
    allCopy[i] = cased;
    const copy = [...tokens];
    copy[i] = cased;
    out.push(copy.join(''));
  }
  if (swapCount >= 2) {
    out.push(allCopy.join(''));
  }
  return out;
}

const ONE_HUNDRED_RE = /^(?:one|a)\s+hundred$/i;

function generateNumberWordVariants(text: string): string[] {
  if (ONE_HUNDRED_RE.test(text)) return ['100'];
  if (text === '100') return ['one hundred', 'a hundred'];

  const tokens = text.split(/(\s+)/);
  const wordIndices: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] && !/^\s+$/.test(tokens[i]!)) wordIndices.push(i);
  }

  const out: string[] = [];
  for (let w = 0; w < wordIndices.length; w += 1) {
    const idx = wordIndices[w]!;
    const token = tokens[idx]!;
    const swapped = NUMBER_WORD_MAP.get(token.toLowerCase());
    if (!swapped) continue;
    const prevWord = w > 0 ? tokens[wordIndices[w - 1]!]! : null;
    const nextWord = w + 1 < wordIndices.length ? tokens[wordIndices[w + 1]!]! : null;
    if ((prevWord && isNumericAdjacentToken(prevWord)) || (nextWord && isNumericAdjacentToken(nextWord))) {
      continue;
    }
    const copy = [...tokens];
    copy[idx] = matchCasing(token, swapped);
    out.push(copy.join(''));
  }
  return out;
}

function detectVariantsForPlainPattern(
  plainText: string,
  punctuationSensitive = false,
): Array<{ readonly text: string; readonly category: ReadingV2VariantCategory }> {
  const cleaned = normalizeWhitespace(foldUnicodePunctuation(plainText));
  if (!cleaned) return [];

  const collected: Array<{ readonly text: string; readonly category: ReadingV2VariantCategory }> = [];

  if (!punctuationSensitive) {
    const dateVariants = generateDateVariants(cleaned);
    if (dateVariants !== null) {
      return dateVariants.map((text) => ({ text, category: 'date' }));
    }

    const timeVariants = generateTimeVariants(cleaned);
    for (const v of timeVariants) collected.push({ text: v, category: 'time' });

    const currencyVariants = generateCurrencyVariants(cleaned);
    for (const v of currencyVariants) collected.push({ text: v, category: 'currency' });

    const percentageVariants = generatePercentageVariants(cleaned);
    for (const v of percentageVariants) collected.push({ text: v, category: 'percentage' });

    for (const v of generateWholeWordSwaps(cleaned, UK_US_MAP)) {
      collected.push({ text: v, category: 'spelling' });
    }

    const hasStructuredNumeric =
      timeVariants.length > 0 || currencyVariants.length > 0 || percentageVariants.length > 0;
    if (!hasStructuredNumeric) {
      for (const v of generateNumberWordVariants(cleaned)) {
        collected.push({ text: v, category: 'number' });
      }
    }

    return collected;
  }

  for (const v of generateWholeWordSwaps(cleaned, UK_US_MAP)) {
    collected.push({ text: v, category: 'spelling' });
  }
  for (const v of generateNumberWordVariants(cleaned)) {
    collected.push({ text: v, category: 'number' });
  }

  return collected;
}

/**
 * Expands a `ReadingV2ScoringRule` into explicit teacher-authored variants plus
 * key-driven IELTS Reading auto-variants, filtered by `wordLimitContext` when provided
 * so auto-variants never bypass the task group's word-limit rule.
 */
export function expandReadingScoringRuleVariants(
  scoringRule: ReadingV2ScoringRule,
  wordLimitContext?: ReadingV2WordLimitContext,
): ReadingV2ExpandedRuleVariants {
  const normOpts = {
    caseSensitive: scoringRule.caseSensitive === true,
    punctuationSensitive: scoringRule.punctuationSensitive === true,
    allowThousandsNormalization: scoringRule.allowThousandsNormalization !== false,
  };

  const excludedKeys = new Set(
    (Array.isArray(scoringRule.excludedAutoVariants) ? scoringRule.excludedAutoVariants : [])
      .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
      .map((entry) => normalizeReadingAnswerText(entry, normOpts))
      .filter(Boolean),
  );

  const explicitByKey = new Map<string, string>();
  const patternPairs: Array<{ readonly expanded: string; readonly sourcePattern: string }> = [];

  for (const pattern of scoringRule.acceptableAnswers ?? []) {
    if (typeof pattern !== 'string' || !pattern.trim()) continue;
    const { variants } = expandOptionalParentheticals(pattern);
    for (const expanded of variants) {
      const key = normalizeReadingAnswerText(expanded, normOpts);
      if (!key) continue;
      patternPairs.push({ expanded, sourcePattern: pattern });
      if (!explicitByKey.has(key)) explicitByKey.set(key, expanded);
    }
  }

  const autoVariants: ReadingV2AutoVariant[] = [];
  const seenAutoKeys = new Set<string>();
  const detectedCategorySet = new Set<ReadingV2VariantCategory>();

  for (const { expanded, sourcePattern } of patternPairs) {
    for (const candidate of detectVariantsForPlainPattern(expanded, normOpts.punctuationSensitive)) {
      if (wordLimitContext && !satisfiesReadingWordLimit(candidate.text, wordLimitContext)) continue;
      const key = normalizeReadingAnswerText(candidate.text, normOpts);
      if (!key || explicitByKey.has(key) || seenAutoKeys.has(key)) continue;
      seenAutoKeys.add(key);
      detectedCategorySet.add(candidate.category);
      autoVariants.push({
        text: candidate.text,
        category: candidate.category,
        sourcePattern,
        excluded: excludedKeys.has(key),
      });
    }
  }

  return {
    explicitVariants: [...explicitByKey.values()],
    autoVariants,
    detectedCategories: Array.from(detectedCategorySet),
  };
}

/**
 * Drops stale `excludedAutoVariants` entries that no longer correspond to any
 * auto-variant generated by the current key (without applying word-limit filtering,
 * so a temporary word-limit change never silently discards an exclusion).
 */
export function pruneStaleExcludedAutoVariants(
  scoringRule: ReadingV2ScoringRule,
): ReadingV2ScoringRule {
  const existing = scoringRule.excludedAutoVariants;
  if (!existing || existing.length === 0) return scoringRule;

  const normOpts = {
    caseSensitive: scoringRule.caseSensitive === true,
    punctuationSensitive: scoringRule.punctuationSensitive === true,
    allowThousandsNormalization: scoringRule.allowThousandsNormalization !== false,
  };
  const activeAutoKeys = new Set(
    expandReadingScoringRuleVariants(scoringRule).autoVariants.map((variant) =>
      normalizeReadingAnswerText(variant.text, normOpts),
    ),
  );
  const kept = existing.filter(
    (entry) =>
      typeof entry === 'string'
      && entry.trim().length > 0
      && activeAutoKeys.has(normalizeReadingAnswerText(entry, normOpts)),
  );
  if (kept.length === existing.length) return scoringRule;

  const { excludedAutoVariants: _dropped, ...rest } = scoringRule;
  return kept.length > 0 ? { ...rest, excludedAutoVariants: kept } : rest;
}

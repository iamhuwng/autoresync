import type { ListeningV2ScoringRule } from '../../types/listeningV2.types';
import type { ListeningV2WordLimitRule } from '../../types/listeningV2Taxonomy';
import {
  expandOptionalParentheticals,
  foldUnicodePunctuation,
  normalizeListeningAnswerText,
  normalizeWhitespace,
  satisfiesListeningWordLimit,
} from './listeningV2TextNormalization';

export type ListeningV2VariantCategory =
  | 'date'
  | 'time'
  | 'currency'
  | 'phone'
  | 'postcode'
  | 'spelling'
  | 'number';

export const LISTENING_V2_VARIANT_CATEGORY_LABELS: Readonly<Record<ListeningV2VariantCategory, string>> = {
  date: 'Date',
  time: 'Time',
  currency: 'Currency',
  phone: 'Phone / Ref',
  postcode: 'Postcode',
  spelling: 'UK / US spelling',
  number: 'Number form',
};

export interface ListeningV2AutoVariant {
  readonly text: string;
  readonly category: ListeningV2VariantCategory;
  readonly sourcePattern: string;
  readonly excluded: boolean;
}

export interface ListeningV2ExpandedRuleVariants {
  /** Distinct expanded forms produced directly from teacher-typed keys and `(optional)` groups. */
  readonly explicitVariants: readonly string[];
  /** Key-driven IELTS Listening auto-variants that are additional within their answer pool. */
  readonly autoVariants: readonly ListeningV2AutoVariant[];
  /** Distinct detected IELTS answer categories present on this key. */
  readonly detectedCategories: readonly ListeningV2VariantCategory[];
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

/** Strictly unambiguous orthographic UK <-> US pairs (no meaning-changing homographs like check/cheque). */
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

const DAY_FIRST_DATE_RE = /^(?<day>\d{1,2})(?<suffix>st|nd|rd|th)?\s+(?:of\s+)?(?<month>[a-z]+)\.?(?:[,\s]+(?<year>\d{4}))?$/i;
const MONTH_FIRST_DATE_RE = /^(?<month>[a-z]+)\.?\s+(?<day>\d{1,2})(?<suffix>st|nd|rd|th)?(?:[,\s]+(?<year>\d{4}))?$/i;

/** A recognized date with invalid fields returns no variants and skips numeric fallback. */
function generateDateVariants(text: string): string[] | null {
  const fields = (DAY_FIRST_DATE_RE.exec(text) ?? MONTH_FIRST_DATE_RE.exec(text))?.groups;
  if (!fields) return null;
  const month = MONTH_LOOKUP.get(fields.month!.toLowerCase());
  if (!month) return null;
  const dayNum = Number(fields.day);
  const yearStr = fields.year;
  const yearNum = yearStr ? Number(yearStr) : undefined;
  const suffix = ordinalSuffix(dayNum);
  if (dayNum < 1 || dayNum > maxDaysInMonth(month.index, yearNum)
    || (fields.suffix && fields.suffix.toLowerCase() !== suffix)) {
    return [];
  }

  const fullMonth = matchCasing(fields.month!, month.full);
  const ord = `${dayNum}${fields.suffix ?? suffix}`;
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
    const casedAbbr = matchCasing(fields.month!, abbr);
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
    // Preserve teacher's meridiem casing (`AM` vs `am`) for strict case-sensitive keys.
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

  // Explicit colon `9:30` is unambiguously a time; bare `9.30` stays decimal-only.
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

const GROUPED_PHONE_RE = /^(\+?)(\d+(?:[\s-]\d+)+)$/;
const YEAR_RANGE_RE = /^\d{4}\s*-\s*\d{4}$/;
const UK_POSTCODE_RE = /^([A-Za-z]{1,2}\d[A-Za-z\d]?)\s*(\d[A-Za-z]{2})$/;

function generatePhoneVariants(text: string): string[] {
  if (YEAR_RANGE_RE.test(text)) return [];
  const grouped = GROUPED_PHONE_RE.exec(text);
  if (!grouped) return [];
  const prefix = grouped[1] ?? '';
  const groups = grouped[2]!.split(/[\s-]+/).filter(Boolean);
  const compact = groups.join('');
  if (compact.length < 6) return [];
  return [`${prefix}${compact}`, `${prefix}${groups.join('-')}`, `${prefix}${groups.join(' ')}`];
}

function generatePostcodeVariants(text: string): string[] {
  const match = UK_POSTCODE_RE.exec(text);
  if (!match) return [];
  const outward = match[1]!;
  const inward = match[2]!;
  return [`${outward} ${inward}`, `${outward}${inward}`];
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
    // Skip compound numbers (`twenty five`, `two hundred`, `one thousand`) so we never emit `20 five` or `1 100`.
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
): Array<{ readonly text: string; readonly category: ListeningV2VariantCategory }> {
  const cleaned = normalizeWhitespace(foldUnicodePunctuation(plainText));
  if (!cleaned) return [];

  const collected: Array<{ readonly text: string; readonly category: ListeningV2VariantCategory }> = [];
  const dateVariants = generateDateVariants(cleaned);
  if (dateVariants !== null) {
    return dateVariants.map((text) => ({ text, category: 'date' }));
  }

  const timeVariants = generateTimeVariants(cleaned);
  for (const v of timeVariants) collected.push({ text: v, category: 'time' });

  const currencyVariants = generateCurrencyVariants(cleaned);
  for (const v of currencyVariants) collected.push({ text: v, category: 'currency' });

  const hasStructuredNumeric = timeVariants.length > 0 || currencyVariants.length > 0;
  const phoneVariants = hasStructuredNumeric ? [] : generatePhoneVariants(cleaned);
  for (const v of phoneVariants) collected.push({ text: v, category: 'phone' });

  const postcodeVariants =
    hasStructuredNumeric || phoneVariants.length > 0 ? [] : generatePostcodeVariants(cleaned);
  for (const v of postcodeVariants) collected.push({ text: v, category: 'postcode' });

  for (const v of generateWholeWordSwaps(cleaned, UK_US_MAP)) {
    collected.push({ text: v, category: 'spelling' });
  }

  if (!hasStructuredNumeric && phoneVariants.length === 0 && postcodeVariants.length === 0) {
    for (const v of generateNumberWordVariants(cleaned)) {
      collected.push({ text: v, category: 'number' });
    }
  }

  return collected;
}

/**
 * Expands a `ListeningV2ScoringRule` into explicit teacher-authored variants plus
 * key-driven IELTS Listening auto-variants, optionally filtered by `wordLimitRule`
 * so auto-variants never bypass the student word limit.
 */
export function expandListeningScoringRuleVariants(
  scoringRule: ListeningV2ScoringRule,
  wordLimitRule?: ListeningV2WordLimitRule,
): ListeningV2ExpandedRuleVariants {
  const normOpts = {
    caseSensitive: scoringRule.caseSensitive === true,
    allowThousandsNormalization: scoringRule.allowThousandsNormalization !== false,
  };

  const excludedKeys = new Set(
    (Array.isArray(scoringRule.excludedAutoVariants) ? scoringRule.excludedAutoVariants : [])
      .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
      .map((entry) => normalizeListeningAnswerText(entry, normOpts))
      .filter(Boolean),
  );

  const explicitByKey = new Map<string, string>();
  const autoVariants: ListeningV2AutoVariant[] = [];
  const seenAutoKeys = new Set<string>();
  const detectedCategorySet = new Set<ListeningV2VariantCategory>();
  const patternGroups = scoringRule.acceptedAnswerGroups?.length
    ? scoringRule.acceptedAnswerGroups
    : [scoringRule.acceptedAnswers ?? []];

  // Grading matches against each pool independently. A form can be explicit
  // in one pool and still be an excludable auto-variant in another.
  for (const patterns of patternGroups) {
    const poolExplicitKeys = new Set<string>();
    const patternPairs: Array<{ readonly expanded: string; readonly sourcePattern: string }> = [];

    for (const pattern of patterns) {
      if (typeof pattern !== 'string' || !pattern.trim()) continue;
      const { variants } = expandOptionalParentheticals(pattern);
      for (const expanded of variants) {
        const key = normalizeListeningAnswerText(expanded, normOpts);
        if (!key) continue;
        patternPairs.push({ expanded, sourcePattern: pattern });
        poolExplicitKeys.add(key);
        if (!explicitByKey.has(key)) explicitByKey.set(key, expanded);
      }
    }

    for (const { expanded, sourcePattern } of patternPairs) {
      for (const candidate of detectVariantsForPlainPattern(expanded)) {
        if (wordLimitRule && !satisfiesListeningWordLimit(candidate.text, wordLimitRule)) continue;
        const key = normalizeListeningAnswerText(candidate.text, normOpts);
        if (!key || poolExplicitKeys.has(key) || seenAutoKeys.has(key)) continue;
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
  }

  return {
    explicitVariants: [...explicitByKey.values()],
    autoVariants,
    detectedCategories: Array.from(detectedCategorySet),
  };
}

/**
 * Drops stale `excludedAutoVariants` entries that no longer correspond to any
 * auto-variant generated by the current key (e.g. after changing `£15.50` -> `£20.00`).
 * An exclusion stays in effect if a word-limit change temporarily hides the variant.
 */
export function pruneStaleExcludedAutoVariants(
  scoringRule: ListeningV2ScoringRule,
): ListeningV2ScoringRule {
  const existing = scoringRule.excludedAutoVariants;
  if (!existing || existing.length === 0) return scoringRule;

  const normOpts = {
    caseSensitive: scoringRule.caseSensitive === true,
    allowThousandsNormalization: scoringRule.allowThousandsNormalization !== false,
  };
  const activeAutoKeys = new Set(
    expandListeningScoringRuleVariants(scoringRule).autoVariants.map((v) =>
      normalizeListeningAnswerText(v.text, normOpts),
    ),
  );
  const kept = existing.filter(
    (entry) =>
      typeof entry === 'string'
      && entry.trim().length > 0
      && activeAutoKeys.has(normalizeListeningAnswerText(entry, normOpts)),
  );
  if (kept.length === existing.length) return scoringRule;

  const { excludedAutoVariants: _dropped, ...rest } = scoringRule;
  return kept.length > 0 ? { ...rest, excludedAutoVariants: kept } : rest;
}

/**
 * Shared Student Material Search Service (PRD 0064 — Phase 3, Task 3.1)
 *
 * Single material-discovery contract consumed by:
 * - StudentLibraryPage (`LB-1`–`LB-10`)
 * - StudentAllBooksPage (`LB-8`, `LB-9`)
 * - GlobalSearchOverlay (`GS-1`–`GS-3`)
 *
 * Data sources (frozen in Phase 0 `OQ 3`, `OQ 5`):
 * 1. Bounded public MaterialSummary v1 index (`listActiveMaterialSummaries({ scope: 'public' })`)
 * 2. Paged `material_catalog/public_book_readiness` (`listPublicBookCatalogPage`, limit 50)
 *
 * NEVER attempts direct student reads against `material_catalog/public_book_projections`
 * (HTTP 401 for ordinary student tokens per `database.rules.json:2128`).
 */

import type { MaterialCatalogMaterialKind } from '../types/materialCatalog.types';
import {
  listActiveMaterialSummaries,
  type MaterialSummary,
} from './materialCatalog/materialSummaryPort.service';
import type {
  PublicBookCatalogCursor,
  PublicBookCatalogReadiness,
} from './materialCatalog/publicBookCatalogReadiness.service';

export type StudentMaterialSearchSourceKind =
  | 'material_summary'
  | 'public_book_readiness'
  | 'legacy_public_test'
  | 'public_book_projection_restricted';

export interface StudentMaterialHistorySummary {
  readonly attemptCount: number;
  readonly bestScore?: number;
  readonly lastScore?: number;
  readonly lastPracticed?: number;
}

export interface StudentMaterialSearchItem {
  readonly id: string;
  readonly materialId: string;
  readonly producerId?: string;
  readonly materialKind: MaterialCatalogMaterialKind;
  readonly sourceKind: Exclude<StudentMaterialSearchSourceKind, 'public_book_projection_restricted'>;
  readonly title: string;
  readonly description?: string;
  readonly skillId?: string;
  readonly examType?: string;
  readonly gradeLevel?: number;
  readonly tags: readonly string[];
  readonly series?: string;
  readonly authors?: readonly string[];
  /** Authorized coverUrl ONLY when populated on an eligible public MaterialSummary row (LB-8). */
  readonly coverUrl?: string;
  readonly questionCount?: number;
  readonly durationMinutes?: number;
  readonly physicalPageCount?: number;
  readonly updatedAt: string;
  readonly studentHistory?: StudentMaterialHistorySummary;
}

export interface RawDiscoverableCandidate {
  readonly id: string;
  readonly materialId: string;
  readonly producerId?: string;
  readonly materialKind: MaterialCatalogMaterialKind;
  readonly sourceKind: StudentMaterialSearchSourceKind;
  readonly title: string;
  readonly description?: string;
  readonly visibility: 'private' | 'public';
  readonly lifecycleState: 'active' | 'archived' | 'removed';
  readonly skillId?: string;
  readonly examType?: string;
  readonly gradeLevel?: number;
  readonly tags: readonly string[];
  readonly series?: string;
  readonly authors?: readonly string[];
  readonly coverUrl?: string;
  readonly bookVisibility?:
    | 'private'
    | 'public-library-pending-review'
    | 'public-library-published'
    | 'public-library-rejected';
  readonly hasStudentSafeProjection?: boolean;
  readonly studentSafeProjectionReady?: boolean;
  readonly deliveryProjectionReady?: boolean;
  readonly sourceSnapshotVersionId?: string;
  readonly hasBrokenRefs?: boolean;
  readonly brokenRefCount?: number;
  readonly homeworkOnly?: boolean;
  readonly retiredLegacy?: boolean;
  readonly questionCount?: number;
  readonly durationMinutes?: number;
  readonly physicalPageCount?: number;
  readonly updatedAt: string;
  readonly studentHistory?: StudentMaterialHistorySummary;
}

export interface StudentMaterialSearchFacets {
  readonly skillIds?: readonly string[];
  readonly examTypes?: readonly string[];
  readonly materialKinds?: readonly MaterialCatalogMaterialKind[];
  readonly gradeLevels?: readonly number[];
}

export type StudentMaterialSearchSort =
  | 'best_match'
  | 'recently_practiced'
  | 'title_asc'
  | 'shortest_first';

export type StudentMaterialSearchStatus =
  | 'idle'
  | 'loading'
  | 'results'
  | 'no_results'
  | 'empty_catalogue'
  | 'error'
  | 'access_revoked';

export interface StudentMaterialFacetCounts {
  readonly totalMatches: number;
  readonly bySkill: Readonly<Record<string, number>>;
  readonly byExamType: Readonly<Record<string, number>>;
  readonly byMaterialKind: Readonly<Record<string, number>>;
  readonly byGradeLevel: Readonly<Record<number, number>>;
}

export interface StudentMaterialSearchResult {
  readonly requestId: number;
  readonly status: StudentMaterialSearchStatus;
  readonly items: readonly StudentMaterialSearchItem[];
  readonly totalMatches: number;
  readonly facetCounts: StudentMaterialFacetCounts;
  readonly availableFacetCounts: Omit<StudentMaterialFacetCounts, 'totalMatches'>;
  readonly suggestions: readonly string[];
  readonly relaxationHints: readonly string[];
  readonly errorMessage?: string;
  readonly stale?: boolean;
}

export interface ExecuteMaterialSearchParams {
  readonly query: string;
  readonly facets?: StudentMaterialSearchFacets;
  readonly sort?: StudentMaterialSearchSort;
  readonly requestId?: number;
}

/** Curated alias expansions for Vietnamese & English academic queries (LB-3, Q136). */
const SEARCH_ALIAS_PHRASES = new Map<string, readonly (readonly string[])[]>([
  ['cam', [['cambridge']]],
  ['cambridge', [['cam']]],
  ['tfng', [['true', 'false', 'not', 'given']]],
  ['ynng', [['yes', 'no', 'not', 'given']]],
  ['ielts', [['ielts']]],
  ['thcs', [['thcs']]],
  ['vocab', [['vocabulary'], ['tu', 'vung']]],
  ['gram', [['grammar'], ['ngu', 'phap']]],
  ['read', [['reading'], ['doc', 'hieu']]],
  ['listen', [['listening'], ['nghe', 'hieu']]],
  ['write', [['writing'], ['essay']]],
  ['speak', [['speaking']]],
  ['pronun', [['pronunciation'], ['phat', 'am']]],
  ['hcm', [['tphcm']]],
  ['tphcm', [['hcm']]],
]);

const SOURCE_PRIORITY: Readonly<Record<StudentMaterialSearchItem['sourceKind'], number>> = {
  material_summary: 3,
  public_book_readiness: 2,
  legacy_public_test: 1,
};

const EMPTY_FACET_COUNTS: StudentMaterialFacetCounts = {
  totalMatches: 0,
  bySkill: {},
  byExamType: {},
  byMaterialKind: {},
  byGradeLevel: {},
};

const MAX_BOOK_CATALOG_PAGES = 100;
const CATALOGUE_CACHE_TTL_MS = 2 * 60 * 1000;

interface CatalogueCacheEntry {
  readonly items: readonly StudentMaterialSearchItem[];
  readonly cachedAt: number;
}

const catalogueCache = new Map<string, CatalogueCacheEntry>();
const cacheGenerationByStudent = new Map<string, number>();
let globalCacheGeneration = 0;

function getCacheGeneration(studentId: string): number {
  return (cacheGenerationByStudent.get(studentId) ?? 0) + globalCacheGeneration;
}

export function clearStudentMaterialSearchCache(studentId?: string): void {
  if (studentId) {
    const trimmed = studentId.trim();
    catalogueCache.delete(trimmed);
    cacheGenerationByStudent.set(trimmed, (cacheGenerationByStudent.get(trimmed) ?? 0) + 1);
    return;
  }
  catalogueCache.clear();
  globalCacheGeneration += 1;
}

export function getCanonicalMaterialIdentity(
  materialKind: MaterialCatalogMaterialKind,
  materialId: string,
): string {
  return `${materialKind}::${materialId.trim()}`;
}

/**
 * Case- and Vietnamese-diacritic-insensitive normalization (LB-3, Q136).
 * Explicitly folds `đ`/`Đ` -> `d` before/after NFD decomposition.
 */
export function normalizeSearchText(input: string): string {
  if (!input) return '';
  return input
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokenizeSearchText(normalized: string): string[] {
  if (!normalized) return [];
  return normalized.split(/\s+/).filter(Boolean);
}

function isPureNumericToken(token: string): boolean {
  return /^\d+$/.test(token);
}

function containsDigit(token: string): boolean {
  return /\d/.test(token);
}

function extractNumericParts(text: string): string[] {
  const matches = text.match(/\d+/g);
  return matches ? [...matches] : [];
}

/**
 * Strict Levenshtein edit distance <= 1 check (substitution, insertion, deletion).
 * Only used for non-numeric tokens of length >= 4 (LB-3, Q136).
 */
export function isWithinOneEdit(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  if (containsDigit(a) || containsDigit(b)) return false;

  const diff = Math.abs(a.length - b.length);
  if (diff > 1) return false;

  if (a.length === b.length) {
    let mismatches = 0;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) {
        mismatches += 1;
        if (mismatches > 1) return false;
      }
    }
    return mismatches === 1;
  }

  const shorter = a.length < b.length ? a : b;
  const longer = a.length < b.length ? b : a;
  let i = 0;
  let j = 0;
  let skipped = false;

  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i += 1;
      j += 1;
    } else {
      if (skipped) return false;
      skipped = true;
      j += 1;
    }
  }
  return true;
}

/**
 * Fail-closed student discoverability gate (PRD 0064 §5.2, OQ 3, OQ 5).
 * Identical canonical gate used by both live catalogue loading and the benchmark suite.
 */
export function isCandidateStudentDiscoverable(
  candidate: RawDiscoverableCandidate,
): boolean {
  if (candidate.sourceKind === 'public_book_projection_restricted') return false;
  if (candidate.visibility !== 'public') return false;
  if (candidate.lifecycleState !== 'active') return false;
  if (candidate.homeworkOnly === true) return false;
  if (candidate.retiredLegacy === true) return false;
  if (candidate.hasBrokenRefs === true) return false;
  if ((candidate.brokenRefCount ?? 0) > 0) return false;
  if (candidate.materialKind === 'draft') return false;

  if (candidate.sourceKind === 'material_summary') {
    if (candidate.studentSafeProjectionReady === false) return false;
    if (candidate.deliveryProjectionReady === false) return false;

    if (candidate.producerId === 'reading-v2-full-test') {
      if (candidate.hasStudentSafeProjection !== true) return false;
      if (candidate.studentSafeProjectionReady !== true) return false;
      if (candidate.deliveryProjectionReady !== true) return false;
      if (!candidate.sourceSnapshotVersionId?.trim()) return false;
    }
  } else if (candidate.sourceKind === 'public_book_readiness') {
    if (candidate.materialKind !== 'book') return false;
    if (typeof candidate.physicalPageCount !== 'number' || candidate.physicalPageCount < 1) {
      return false;
    }
  } else {
    if (candidate.studentSafeProjectionReady === false) return false;
    if (candidate.deliveryProjectionReady === false) return false;
  }

  if (candidate.materialKind === 'book' && candidate.bookVisibility !== 'public-library-published') {
    return false;
  }

  return true;
}

/**
 * Filters unauthorized/ineligible records and deduplicates by canonical `(materialKind, materialId)` (LB-2).
 */
export function filterAndDeduplicateCandidates(
  candidates: readonly RawDiscoverableCandidate[],
): StudentMaterialSearchItem[] {
  const byIdentity = new Map<string, StudentMaterialSearchItem>();

  for (const candidate of candidates) {
    if (!isCandidateStudentDiscoverable(candidate)) {
      continue;
    }

    const sourceKind = candidate.sourceKind as StudentMaterialSearchItem['sourceKind'];
    const identity = getCanonicalMaterialIdentity(candidate.materialKind, candidate.materialId);
    const nextItem: StudentMaterialSearchItem = {
      id: candidate.id,
      materialId: candidate.materialId,
      producerId: candidate.producerId,
      materialKind: candidate.materialKind,
      sourceKind,
      title: candidate.title,
      description: sourceKind === 'public_book_readiness' ? undefined : candidate.description,
      skillId: sourceKind === 'public_book_readiness' ? undefined : candidate.skillId,
      examType: sourceKind === 'public_book_readiness' ? undefined : candidate.examType,
      gradeLevel: sourceKind === 'public_book_readiness' ? undefined : candidate.gradeLevel,
      tags: sourceKind === 'public_book_readiness' ? [] : candidate.tags,
      series: sourceKind === 'public_book_readiness' ? undefined : candidate.series,
      authors: sourceKind === 'public_book_readiness' ? undefined : candidate.authors,
      // LB-8 / OQ 5: real authorized coverUrl ONLY when present on an eligible public MaterialSummary row
      coverUrl: sourceKind === 'material_summary' && candidate.coverUrl?.trim() ? candidate.coverUrl.trim() : undefined,
      questionCount: candidate.questionCount,
      durationMinutes: candidate.durationMinutes,
      physicalPageCount: candidate.physicalPageCount,
      updatedAt: candidate.updatedAt,
      studentHistory: candidate.studentHistory,
    };

    const existing = byIdentity.get(identity);
    if (!existing) {
      byIdentity.set(identity, nextItem);
      continue;
    }

    const existingPriority = SOURCE_PRIORITY[existing.sourceKind];
    const nextPriority = SOURCE_PRIORITY[nextItem.sourceKind];

    if (nextPriority > existingPriority) {
      byIdentity.set(identity, {
        ...nextItem,
        physicalPageCount: nextItem.physicalPageCount ?? existing.physicalPageCount,
        studentHistory: nextItem.studentHistory ?? existing.studentHistory,
      });
    } else if (existing.physicalPageCount === undefined && nextItem.physicalPageCount !== undefined) {
      byIdentity.set(identity, {
        ...existing,
        physicalPageCount: nextItem.physicalPageCount,
      });
    }
  }

  return Array.from(byIdentity.values());
}

interface IndexedItem {
  readonly item: StudentMaterialSearchItem;
  readonly rawLowerTitle: string;
  readonly rawLowerId: string;
  readonly rawLowerMaterialId: string;
  readonly normTitle: string;
  readonly titleTokens: readonly string[];
  readonly titleTokenSet: ReadonlySet<string>;
  readonly metaTokens: readonly string[];
  readonly metaTokenSet: ReadonlySet<string>;
  readonly descTokens: readonly string[];
  readonly descTokenSet: ReadonlySet<string>;
  readonly allTokens: readonly string[];
  readonly allTokenSet: ReadonlySet<string>;
  readonly titleNumericSet: ReadonlySet<string>;
  readonly allNumericSet: ReadonlySet<string>;
}

function buildIndexedItem(item: StudentMaterialSearchItem): IndexedItem {
  const normTitle = normalizeSearchText(item.title);
  const titleTokens = tokenizeSearchText(normTitle);
  const metaParts = [
    item.series ?? '',
    ...(item.authors ?? []),
    ...item.tags,
    item.skillId ?? '',
    item.examType ?? '',
    item.gradeLevel !== undefined ? `lop ${item.gradeLevel} grade ${item.gradeLevel}` : '',
    item.materialKind,
  ];
  const metaTokens = tokenizeSearchText(normalizeSearchText(metaParts.join(' ')));
  const descTokens = tokenizeSearchText(normalizeSearchText(item.description ?? ''));

  const allTokens = [...titleTokens, ...metaTokens, ...descTokens];
  const titleNumericSet = new Set<string>(extractNumericParts(normTitle));
  const allNumericSet = new Set<string>([
    ...extractNumericParts(normTitle),
    ...extractNumericParts(metaParts.join(' ')),
    ...extractNumericParts(item.description ?? ''),
  ]);
  if (item.gradeLevel !== undefined) {
    allNumericSet.add(String(item.gradeLevel));
  }

  return {
    item,
    rawLowerTitle: item.title.trim().toLowerCase(),
    rawLowerId: item.id.trim().toLowerCase(),
    rawLowerMaterialId: item.materialId.trim().toLowerCase(),
    normTitle,
    titleTokens,
    titleTokenSet: new Set(titleTokens),
    metaTokens,
    metaTokenSet: new Set(metaTokens),
    descTokens,
    descTokenSet: new Set(descTokens),
    allTokens,
    allTokenSet: new Set(allTokens),
    titleNumericSet,
    allNumericSet,
  };
}

function isSafePrefixMatch(queryToken: string, docToken: string): boolean {
  if (!docToken.startsWith(queryToken)) return false;
  // Prevent compact edition/grade prefix leakage (e.g. `cam1` must NEVER match `cam18` or `cam19`)
  if (
    containsDigit(queryToken)
    && docToken.length > queryToken.length
    && /\d/.test(docToken[queryToken.length])
  ) {
    return false;
  }
  return true;
}

function scoreSingleToken(token: string, indexed: IndexedItem): number {
  // Compact Cambridge shorthand (e.g. "cam18" -> requires "cambridge" + exact "18")
  const compactCamMatch = token.match(/^cam(\d{1,2})$/);
  if (compactCamMatch) {
    const editionNum = compactCamMatch[1];
    const hasCambridge = indexed.titleTokenSet.has('cambridge') || indexed.metaTokenSet.has('cambridge');
    const hasEdition = indexed.titleTokenSet.has(editionNum) || indexed.titleNumericSet.has(editionNum);
    if (hasCambridge && hasEdition) return 110;
  }

  // Numeric tokens MUST match exactly — NEVER fuzzy-substitute (LB-3, Q136)
  if (isPureNumericToken(token)) {
    if (indexed.titleTokenSet.has(token)) return 120;
    if (indexed.titleNumericSet.has(token)) return 100;
    if (indexed.metaTokenSet.has(token)) return 85;
    if (indexed.allNumericSet.has(token)) return 70;
    return 0;
  }

  // Exact token matches
  if (indexed.titleTokenSet.has(token)) return 100;
  if (indexed.metaTokenSet.has(token)) return 70;
  if (indexed.descTokenSet.has(token)) return 45;

  // Prefix matches (length >= 2) with strict numeric-run boundary protection
  if (token.length >= 2) {
    if (indexed.titleTokens.some((docToken) => isSafePrefixMatch(token, docToken))) return 65;
    if (indexed.metaTokens.some((docToken) => isSafePrefixMatch(token, docToken))) return 45;
    if (indexed.descTokens.some((docToken) => isSafePrefixMatch(token, docToken))) return 25;
  }

  // Curated alias expansions (Map lookup avoids Object.prototype collisions like `constructor`)
  const aliasPhrases = SEARCH_ALIAS_PHRASES.get(token);
  if (aliasPhrases) {
    for (const phraseTokens of aliasPhrases) {
      const inTitle = phraseTokens.every((part) => indexed.titleTokenSet.has(part));
      if (inTitle) return 58;
      const inAll = phraseTokens.every((part) => indexed.allTokenSet.has(part));
      if (inAll) return 42;
    }
  }

  // Modest 1-edit typo tolerance on non-numeric tokens of length >= 4 ONLY
  if (token.length >= 4 && !containsDigit(token)) {
    if (indexed.titleTokens.some((docToken) => isWithinOneEdit(token, docToken))) return 35;
    if (indexed.metaTokens.some((docToken) => isWithinOneEdit(token, docToken))) return 25;
    if (indexed.descTokens.some((docToken) => isWithinOneEdit(token, docToken))) return 15;
  }

  return 0;
}

function scoreItemForQuery(rawQuery: string, indexed: IndexedItem): number {
  const trimmed = rawQuery.trim();
  if (!trimmed) return 1;

  const rawLower = trimmed.toLowerCase();
  const normQuery = normalizeSearchText(trimmed);
  const queryTokens = tokenizeSearchText(normQuery);

  // Exact canonical identifier match ranks in its own top tier above all title matches
  if (rawLower === indexed.rawLowerId || rawLower === indexed.rawLowerMaterialId) {
    return 10_000;
  }

  if (queryTokens.length === 0) return 0;

  // Enforce qualified numeric boundaries (e.g. `grade 8` / `lop 8` must NEVER match `Grade 11 - Unit 3`)
  const qualifiedGradeMatch = normQuery.match(/\b(?:grade|lop)\s+(\d{1,2})\b/);
  if (qualifiedGradeMatch) {
    const requestedGrade = Number(qualifiedGradeMatch[1]);
    if (indexed.item.gradeLevel !== undefined) {
      if (indexed.item.gradeLevel !== requestedGrade) return 0;
    } else {
      const gradePattern = new RegExp(`\\b(?:grade|lop|g)\\s*${requestedGrade}\\b`);
      const haystack = `${indexed.normTitle} ${indexed.metaTokens.join(' ')}`;
      if (!gradePattern.test(haystack)) return 0;
    }
  }

  let score = 0;
  let allInTitle = true;

  for (const token of queryTokens) {
    const tokenScore = scoreSingleToken(token, indexed);
    if (tokenScore <= 0) {
      return 0;
    }
    score += tokenScore;
    if (!indexed.titleTokenSet.has(token) && !indexed.titleTokens.some((t) => t.startsWith(token))) {
      allInTitle = false;
    }
  }

  // Exact normalized title match bonus
  if (normQuery === indexed.normTitle) {
    score += 900;
    if (rawLower === indexed.rawLowerTitle) {
      score += 50;
    }
  } else if (indexed.normTitle.includes(normQuery)) {
    score += 240;
  } else if (allInTitle) {
    score += 80;
  }

  // Exact accent/diacritic bonus for original non-normalized terms
  const rawTerms = rawLower.split(/\s+/).filter(Boolean);
  if (rawTerms.every((term) => indexed.rawLowerTitle.includes(term))) {
    score += 15;
  }

  return score;
}

function matchesFacetDimension(
  item: StudentMaterialSearchItem,
  facets: StudentMaterialSearchFacets | undefined,
  ignoreGroup?: keyof StudentMaterialSearchFacets,
): boolean {
  if (!facets) return true;

  if (ignoreGroup !== 'skillIds' && facets.skillIds && facets.skillIds.length > 0) {
    if (!item.skillId || !facets.skillIds.includes(item.skillId)) return false;
  }

  if (ignoreGroup !== 'examTypes' && facets.examTypes && facets.examTypes.length > 0) {
    if (!item.examType || !facets.examTypes.includes(item.examType)) return false;
  }

  if (ignoreGroup !== 'materialKinds' && facets.materialKinds && facets.materialKinds.length > 0) {
    if (!facets.materialKinds.includes(item.materialKind)) return false;
  }

  if (ignoreGroup !== 'gradeLevels' && facets.gradeLevels && facets.gradeLevels.length > 0) {
    if (item.gradeLevel === undefined || !facets.gradeLevels.includes(item.gradeLevel)) return false;
  }

  return true;
}

function computeFacetCountsFromItems(
  items: readonly StudentMaterialSearchItem[],
): StudentMaterialFacetCounts {
  const bySkill: Record<string, number> = {};
  const byExamType: Record<string, number> = {};
  const byMaterialKind: Record<string, number> = {};
  const byGradeLevel: Record<number, number> = {};

  for (const item of items) {
    if (item.skillId) {
      bySkill[item.skillId] = (bySkill[item.skillId] ?? 0) + 1;
    }
    if (item.examType) {
      byExamType[item.examType] = (byExamType[item.examType] ?? 0) + 1;
    }
    byMaterialKind[item.materialKind] = (byMaterialKind[item.materialKind] ?? 0) + 1;
    if (item.gradeLevel !== undefined) {
      byGradeLevel[item.gradeLevel] = (byGradeLevel[item.gradeLevel] ?? 0) + 1;
    }
  }

  return {
    totalMatches: items.length,
    bySkill,
    byExamType,
    byMaterialKind,
    byGradeLevel,
  };
}

function computeDisjunctiveFacetCounts(
  queryMatchedItems: readonly StudentMaterialSearchItem[],
  facets: StudentMaterialSearchFacets | undefined,
): Omit<StudentMaterialFacetCounts, 'totalMatches'> {
  const skillPool = queryMatchedItems.filter((item) => matchesFacetDimension(item, facets, 'skillIds'));
  const examPool = queryMatchedItems.filter((item) => matchesFacetDimension(item, facets, 'examTypes'));
  const kindPool = queryMatchedItems.filter((item) => matchesFacetDimension(item, facets, 'materialKinds'));
  const gradePool = queryMatchedItems.filter((item) => matchesFacetDimension(item, facets, 'gradeLevels'));

  return {
    bySkill: computeFacetCountsFromItems(skillPool).bySkill,
    byExamType: computeFacetCountsFromItems(examPool).byExamType,
    byMaterialKind: computeFacetCountsFromItems(kindPool).byMaterialKind,
    byGradeLevel: computeFacetCountsFromItems(gradePool).byGradeLevel,
  };
}

function sortScoredItems(
  scored: ReadonlyArray<{ readonly item: StudentMaterialSearchItem; readonly score: number }>,
  sort: StudentMaterialSearchSort,
): StudentMaterialSearchItem[] {
  const copy = [...scored];

  copy.sort((a, b) => {
    switch (sort) {
      case 'recently_practiced': {
        const aTime = a.item.studentHistory?.lastPracticed ?? 0;
        const bTime = b.item.studentHistory?.lastPracticed ?? 0;
        if (bTime !== aTime) return bTime - aTime;
        if (b.score !== a.score) return b.score - a.score;
        return b.item.updatedAt.localeCompare(a.item.updatedAt);
      }
      case 'title_asc': {
        const cmp = a.item.title.localeCompare(b.item.title, 'vi', { sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        return a.item.id.localeCompare(b.item.id);
      }
      case 'shortest_first': {
        const aDur = a.item.durationMinutes ?? Number.POSITIVE_INFINITY;
        const bDur = b.item.durationMinutes ?? Number.POSITIVE_INFINITY;
        if (aDur !== bDur) return aDur - bDur;
        const aQ = a.item.questionCount ?? Number.POSITIVE_INFINITY;
        const bQ = b.item.questionCount ?? Number.POSITIVE_INFINITY;
        if (aQ !== bQ) return aQ - bQ;
        return a.item.title.localeCompare(b.item.title, 'vi', { sensitivity: 'base' });
      }
      case 'best_match':
      default: {
        if (b.score !== a.score) return b.score - a.score;
        const updatedCmp = b.item.updatedAt.localeCompare(a.item.updatedAt);
        if (updatedCmp !== 0) return updatedCmp;
        return a.item.title.localeCompare(b.item.title, 'vi', { sensitivity: 'base' });
      }
    }
  });

  return copy.map((entry) => entry.item);
}

/**
 * Generates concise query suggestions strictly from authorized discoverable items (LB-6, GS-3).
 */
export function buildAuthorizedSearchSuggestions(
  authorizedItems: readonly StudentMaterialSearchItem[],
  query: string,
  limit = 6,
): string[] {
  const trimmed = query.trim();
  if (!trimmed || authorizedItems.length === 0) return [];

  const scored = authorizedItems
    .map((item) => ({ item, score: scoreItemForQuery(trimmed, buildIndexedItem(item)) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.item.updatedAt.localeCompare(a.item.updatedAt));

  const seen = new Set<string>();
  const suggestions: string[] = [];
  for (const entry of scored) {
    const title = entry.item.title.trim();
    const key = title.toLowerCase();
    if (!title || seen.has(key)) continue;
    seen.add(key);
    suggestions.push(title);
    if (suggestions.length >= limit) break;
  }
  return suggestions;
}

function hasActiveFacets(facets?: StudentMaterialSearchFacets): boolean {
  if (!facets) return false;
  return Boolean(
    (facets.skillIds && facets.skillIds.length > 0)
    || (facets.examTypes && facets.examTypes.length > 0)
    || (facets.materialKinds && facets.materialKinds.length > 0)
    || (facets.gradeLevels && facets.gradeLevels.length > 0),
  );
}

/**
 * Synchronous pure search engine over an already-authorized, deduplicated catalogue.
 */
export function searchAuthorizedMaterials(
  authorizedItems: readonly StudentMaterialSearchItem[],
  params: ExecuteMaterialSearchParams,
): StudentMaterialSearchResult {
  const requestId = params.requestId ?? 0;
  const sort = params.sort ?? 'best_match';
  const query = params.query ?? '';
  const facets = params.facets;

  if (authorizedItems.length === 0) {
    return {
      requestId,
      status: 'empty_catalogue',
      items: [],
      totalMatches: 0,
      facetCounts: EMPTY_FACET_COUNTS,
      availableFacetCounts: {
        bySkill: {},
        byExamType: {},
        byMaterialKind: {},
        byGradeLevel: {},
      },
      suggestions: [],
      relaxationHints: [],
    };
  }

  const indexedItems = authorizedItems.map(buildIndexedItem);
  const queryScored = indexedItems
    .map((indexed) => ({
      item: indexed.item,
      score: scoreItemForQuery(query, indexed),
    }))
    .filter((entry) => entry.score > 0);

  const queryMatchedItems = queryScored.map((entry) => entry.item);
  const availableFacetCounts = computeDisjunctiveFacetCounts(queryMatchedItems, facets);

  const facetFilteredScored = queryScored.filter((entry) =>
    matchesFacetDimension(entry.item, facets),
  );

  const sortedItems = sortScoredItems(facetFilteredScored, sort);
  const facetCounts = computeFacetCountsFromItems(sortedItems);
  const suggestionPool = hasActiveFacets(facets)
    ? authorizedItems.filter((item) => matchesFacetDimension(item, facets))
    : authorizedItems;
  const suggestions = buildAuthorizedSearchSuggestions(suggestionPool, query);

  const relaxationHints: string[] = [];
  if (sortedItems.length === 0) {
    if (hasActiveFacets(facets) && queryMatchedItems.length > 0) {
      relaxationHints.push(
        `${queryMatchedItems.length} material${queryMatchedItems.length === 1 ? '' : 's'} match your search without the current filters.`,
      );
    }
    if (query.trim().length > 0) {
      relaxationHints.push('Check spelling or try fewer keywords (numbers like edition or grade must match exactly).');
    }
  }

  return {
    requestId,
    status: sortedItems.length > 0 ? 'results' : 'no_results',
    items: sortedItems,
    totalMatches: sortedItems.length,
    facetCounts,
    availableFacetCounts,
    suggestions,
    relaxationHints,
  };
}

export function isAccessRevokedError(error: unknown): boolean {
  if (!error) return false;
  const code = String((error as { code?: string }).code ?? '').toLowerCase();
  const message = String((error as { message?: string }).message ?? error).toLowerCase();
  return (
    code.includes('permission_denied')
    || code.includes('permission-denied')
    || code.includes('unauthenticated')
    || message.includes('permission_denied')
    || message.includes('permission denied')
    || message.includes('access_revoked')
    || message.includes('access revoked')
    || message.includes('401')
    || message.includes('403')
  );
}

/**
 * Stateful search controller with monotonic request-ID stale-response guard
 * and fail-closed access-revocation clearing (LB-6, Q139, CJ-5).
 */
export interface StudentMaterialSearchController {
  search: (params: Omit<ExecuteMaterialSearchParams, 'requestId'>) => Promise<StudentMaterialSearchResult>;
  revokeAccess: () => StudentMaterialSearchResult;
  getLatestRequestId: () => number;
  getLastResult: () => StudentMaterialSearchResult | null;
}

export function createStudentMaterialSearchController(
  loadCandidates: () => Promise<readonly RawDiscoverableCandidate[]>,
): StudentMaterialSearchController {
  let latestRequestId = 0;
  let lastResult: StudentMaterialSearchResult | null = null;
  let cachedAuthorizedItems: StudentMaterialSearchItem[] | null = null;

  const makeRevokedResult = (requestId: number): StudentMaterialSearchResult => ({
    requestId,
    status: 'access_revoked',
    items: [],
    totalMatches: 0,
    facetCounts: EMPTY_FACET_COUNTS,
    availableFacetCounts: {
      bySkill: {},
      byExamType: {},
      byMaterialKind: {},
      byGradeLevel: {},
    },
    suggestions: [],
    relaxationHints: [],
    errorMessage: 'Your access to the Library could not be verified. Please sign in again.',
  });

  return {
    async search(params) {
      const requestId = ++latestRequestId;

      try {
        const rawCandidates = await loadCandidates();

        // Discard stale response if a newer search was issued while awaiting
        if (requestId !== latestRequestId) {
          return {
            ...(lastResult ?? {
              requestId,
              status: 'idle' as const,
              items: [],
              totalMatches: 0,
              facetCounts: EMPTY_FACET_COUNTS,
              availableFacetCounts: {
                bySkill: {},
                byExamType: {},
                byMaterialKind: {},
                byGradeLevel: {},
              },
              suggestions: [],
              relaxationHints: [],
            }),
            stale: true,
          };
        }

        const authorized = filterAndDeduplicateCandidates(rawCandidates);
        cachedAuthorizedItems = authorized;
        const result = searchAuthorizedMaterials(authorized, { ...params, requestId });
        lastResult = result;
        return result;
      } catch (error) {
        if (requestId !== latestRequestId) {
          return {
            ...(lastResult ?? {
              requestId,
              status: 'idle' as const,
              items: [],
              totalMatches: 0,
              facetCounts: EMPTY_FACET_COUNTS,
              availableFacetCounts: {
                bySkill: {},
                byExamType: {},
                byMaterialKind: {},
                byGradeLevel: {},
              },
              suggestions: [],
              relaxationHints: [],
            }),
            stale: true,
          };
        }

        if (isAccessRevokedError(error)) {
          cachedAuthorizedItems = null;
          const revoked = makeRevokedResult(requestId);
          lastResult = revoked;
          return revoked;
        }

        const errorResult: StudentMaterialSearchResult = {
          requestId,
          status: 'error',
          items: [],
          totalMatches: 0,
          facetCounts: EMPTY_FACET_COUNTS,
          availableFacetCounts: {
            bySkill: {},
            byExamType: {},
            byMaterialKind: {},
            byGradeLevel: {},
          },
          suggestions: [],
          relaxationHints: [],
          errorMessage:
            error instanceof Error && error.message
              ? error.message
              : 'Unable to load Library materials right now. Please try again.',
        };
        lastResult = errorResult;
        return errorResult;
      }
    },

    revokeAccess() {
      const requestId = ++latestRequestId;
      cachedAuthorizedItems = null;
      const revoked = makeRevokedResult(requestId);
      lastResult = revoked;
      return revoked;
    },

    getLatestRequestId() {
      return latestRequestId;
    },

    getLastResult() {
      return lastResult;
    },
  };
}

function normalizeExamType(raw?: string): string | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase();
  if (lower.includes('ielts')) return 'ielts';
  if (lower.includes('thcs') || lower.includes('thpt')) return 'thcs';
  if (lower === 'general') return 'general';
  return lower;
}

function mapMaterialSummaryToCandidate(
  summary: MaterialSummary,
  history?: StudentMaterialHistorySummary,
): RawDiscoverableCandidate {
  const inferredExamType =
    normalizeExamType(summary.examType)
    ?? (summary.materialKind === 'thcs-thpt-test'
      ? 'thcs'
      : summary.testTypeIds.some((id) => String(id).toLowerCase().includes('ielts'))
        ? 'ielts'
        : summary.testTypeIds.some((id) => String(id).toLowerCase().includes('thcs'))
          ? 'thcs'
          : undefined);

  return {
    id: summary.materialId,
    materialId: summary.materialId,
    producerId: summary.producerId,
    materialKind: summary.materialKind,
    sourceKind: 'material_summary',
    title: summary.title,
    description: summary.description,
    visibility: summary.visibility,
    lifecycleState: summary.lifecycleState,
    skillId: summary.skillId?.toLowerCase(),
    examType: inferredExamType,
    gradeLevel: summary.gradeLevel,
    tags: summary.tags ?? [],
    series: summary.series,
    authors: summary.authors,
    coverUrl: summary.coverUrl,
    bookVisibility: summary.bookVisibility,
    hasStudentSafeProjection: summary.hasStudentSafeProjection,
    studentSafeProjectionReady: summary.studentSafeProjectionReady,
    deliveryProjectionReady: summary.deliveryProjectionReady,
    sourceSnapshotVersionId: summary.sourceSnapshotVersionId,
    hasBrokenRefs: summary.hasBrokenRefs,
    brokenRefCount: summary.brokenRefCount,
    questionCount: summary.questionCount,
    durationMinutes: summary.durationMinutes,
    updatedAt: summary.updatedAt,
    studentHistory: history,
  };
}

function mapPublicBookReadinessToCandidate(
  book: PublicBookCatalogReadiness,
): RawDiscoverableCandidate {
  return {
    id: book.bookId,
    materialId: book.bookId,
    materialKind: 'book',
    sourceKind: 'public_book_readiness',
    title: book.title,
    visibility: 'public',
    lifecycleState: 'active',
    bookVisibility: 'public-library-published',
    physicalPageCount: book.physicalPageCount,
    tags: [],
    updatedAt: book.updatedAt,
  };
}

async function loadAllPublicBookReadinessRows(): Promise<PublicBookCatalogReadiness[]> {
  const { listPublicBookCatalogPageBrowser } = await import(
    './materialCatalog/publicBookCatalogReadiness.browser'
  );
  const rows: PublicBookCatalogReadiness[] = [];
  let cursor: PublicBookCatalogCursor | undefined;

  for (let pageIndex = 0; pageIndex < MAX_BOOK_CATALOG_PAGES; pageIndex += 1) {
    const page = await listPublicBookCatalogPageBrowser({ limit: 50, cursor });
    rows.push(...page.rows);
    if (!page.hasMore || !page.cursor) {
      break;
    }
    cursor = page.cursor;
  }

  return rows;
}

async function loadStudentSelfStudyHistoryMap(
  studentId: string,
): Promise<Map<string, StudentMaterialHistorySummary>> {
  const map = new Map<string, StudentMaterialHistorySummary>();
  if (!studentId.trim()) return map;

  try {
    const { getStudentResults: getCanonicalStudentResults } = await import('./testResults.service');
    const results = await getCanonicalStudentResults(studentId);
    for (const result of results) {
      if (result.context?.type !== 'self_study' || !result.testId) continue;
      const materialId = result.testId;
      const percentage = typeof result.percentage === 'number' ? result.percentage : 0;
      const submittedAt = result.submittedAt || result.createdAt || 0;
      const existing = map.get(materialId);
      if (!existing) {
        map.set(materialId, {
          attemptCount: 1,
          bestScore: percentage,
          lastScore: percentage,
          lastPracticed: submittedAt,
        });
      } else {
        map.set(materialId, {
          attemptCount: existing.attemptCount + 1,
          bestScore: Math.max(existing.bestScore ?? 0, percentage),
          lastScore: submittedAt >= (existing.lastPracticed ?? 0) ? percentage : existing.lastScore,
          lastPracticed: Math.max(existing.lastPracticed ?? 0, submittedAt),
        });
      }
    }
  } catch {
    // History enrichment failure must not block authorized catalogue discovery
  }

  return map;
}

/**
 * Loads the student's authorized public catalogue from bounded MaterialSummary v1 +
 * paged `public_book_readiness` (never reading `public_book_projections`).
 */
export async function loadAuthorizedStudentCatalogue(
  studentId: string,
  options?: {
    readonly forceRefresh?: boolean;
    readonly onPartialError?: (message: string) => void;
  },
): Promise<readonly StudentMaterialSearchItem[]> {
  const trimmedStudentId = studentId.trim();
  if (!trimmedStudentId) {
    return [];
  }

  const cached = catalogueCache.get(trimmedStudentId);
  if (
    !options?.forceRefresh
    && cached
    && Date.now() - cached.cachedAt < CATALOGUE_CACHE_TTL_MS
  ) {
    return cached.items;
  }

  const loadGeneration = getCacheGeneration(trimmedStudentId);

  const [{ get, ref }, firebaseMod] = await Promise.all([
    import('firebase/database'),
    import('./firebase'),
  ]);
  const database = firebaseMod.database;

  const [summariesResult, bookRowsResult, historyResult] = await Promise.allSettled([
    listActiveMaterialSummaries(
      { scope: 'public' },
      {
        async read(path) {
          const snapshot = await get(ref(database, path));
          return snapshot.exists() ? snapshot.val() : null;
        },
      },
    ),
    loadAllPublicBookReadinessRows(),
    loadStudentSelfStudyHistoryMap(trimmedStudentId),
  ]);

  if (summariesResult.status === 'rejected' && isAccessRevokedError(summariesResult.reason)) {
    throw summariesResult.reason;
  }
  if (bookRowsResult.status === 'rejected' && isAccessRevokedError(bookRowsResult.reason)) {
    throw bookRowsResult.reason;
  }

  if (summariesResult.status === 'rejected' && bookRowsResult.status === 'rejected') {
    throw summariesResult.reason ?? bookRowsResult.reason;
  }

  if (summariesResult.status === 'rejected') {
    options?.onPartialError?.('Some practice materials could not be refreshed right now.');
  } else if (bookRowsResult.status === 'rejected') {
    options?.onPartialError?.('Some public books could not be refreshed right now.');
  }

  const summaries = summariesResult.status === 'fulfilled' ? summariesResult.value : [];
  const bookRows = bookRowsResult.status === 'fulfilled' ? bookRowsResult.value : [];
  const historyMap = historyResult.status === 'fulfilled' ? historyResult.value : new Map<string, StudentMaterialHistorySummary>();

  const candidates: RawDiscoverableCandidate[] = [
    ...summaries
      // Exclude teacher-only standalone passage fragments from direct self-study catalogue
      .filter((summary) => summary.materialKind !== 'reading-passage')
      .map((summary) =>
        mapMaterialSummaryToCandidate(summary, historyMap.get(summary.materialId)),
      ),
    ...bookRows.map(mapPublicBookReadinessToCandidate),
  ];

  const authorized = filterAndDeduplicateCandidates(candidates);
  // Only populate cache if no revocation/clear invalidated this student's generation while in flight
  if (
    getCacheGeneration(trimmedStudentId) === loadGeneration
    && summariesResult.status === 'fulfilled'
    && bookRowsResult.status === 'fulfilled'
  ) {
    catalogueCache.set(trimmedStudentId, {
      items: authorized,
      cachedAt: Date.now(),
    });
  }
  return authorized;
}

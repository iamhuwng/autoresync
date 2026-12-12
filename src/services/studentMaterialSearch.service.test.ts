import { describe, expect, it, vi } from 'vitest';

vi.mock('./firebase', () => ({
  database: {},
  auth: {},
  default: {},
}));

vi.mock('./materialCatalog/publicBookCatalogReadiness.browser', () => ({
  listPublicBookCatalogPageBrowser: vi.fn().mockResolvedValue({ rows: [], hasMore: false, cursor: null }),
}));

vi.mock('./testResults.service', () => ({
  getStudentResults: vi.fn().mockResolvedValue([]),
}));

import {
  BENCHMARK_CATEGORIES,
  STUDENT_SEARCH_BENCHMARK_ITEMS,
  STUDENT_SEARCH_BENCHMARK_QUERIES,
  type BenchmarkCatalogueItem,
} from './__tests__/studentSearchBenchmarkCorpus';
import {
  buildAuthorizedSearchSuggestions,
  createStudentMaterialSearchController,
  filterAndDeduplicateCandidates,
  normalizeSearchText,
  searchAuthorizedMaterials,
  type RawDiscoverableCandidate,
} from './studentMaterialSearch.service';

const CORPUS_CANDIDATES: readonly RawDiscoverableCandidate[] =
  STUDENT_SEARCH_BENCHMARK_ITEMS.map((item: BenchmarkCatalogueItem) => ({
    ...item,
  }));

const AUTHORIZED_CORPUS = filterAndDeduplicateCandidates(CORPUS_CANDIDATES);

describe('studentMaterialSearch.service — Automated 33-Query Benchmark Corpus Gate (PRD 0064 Task 3.2 / Q139)', () => {
  it('filters all unauthorized/ineligible records and deduplicates canonical (materialKind, materialId)', () => {
    expect(AUTHORIZED_CORPUS.length).toBe(28);

    const ids = new Set(AUTHORIZED_CORPUS.map((item) => item.id));
    expect(ids.has('cam18-r2')).toBe(true);
    expect(ids.has('cam18-r2-duplicate-mirror')).toBe(false);

    // Unauthorized items must never enter authorized catalogue
    for (const unauth of STUDENT_SEARCH_BENCHMARK_ITEMS.filter((i) => i.id.startsWith('unauth-'))) {
      expect(ids.has(unauth.id)).toBe(false);
    }

    // Strict public_book_readiness rows must never invent coverUrl or facets
    const readinessBook = AUTHORIZED_CORPUS.find((i) => i.id === 'book-cam18-academic');
    expect(readinessBook).toBeDefined();
    expect(readinessBook?.coverUrl).toBeUndefined();
    expect(readinessBook?.skillId).toBeUndefined();
    expect(readinessBook?.examType).toBeUndefined();
    expect(readinessBook?.physicalPageCount).toBe(144);

    // Authorized MaterialSummary book preserves coverUrl
    const summaryBook = AUTHORIZED_CORPUS.find((i) => i.id === 'book-egiu-5th');
    expect(summaryBook?.coverUrl).toBe('https://cdn.luyentap.example/covers/egiu-5th.jpg');
  });

  it('normalizes Vietnamese diacritics including đ/Đ -> d', () => {
    expect(normalizeSearchText('Đề thi giữa kỳ Tiếng Anh lớp 9')).toBe('de thi giua ky tieng anh lop 9');
    expect(normalizeSearchText('Đọc hiểu — Di sản Hà Nội')).toBe('doc hieu di san ha noi');
  });

  it('covers all 10 required benchmark categories across all 33 frozen queries', () => {
    expect(STUDENT_SEARCH_BENCHMARK_QUERIES.length).toBe(33);
    const categories = new Set(STUDENT_SEARCH_BENCHMARK_QUERIES.map((q) => q.category));
    for (const cat of BENCHMARK_CATEGORIES) {
      expect(categories.has(cat)).toBe(true);
    }
  });

  // Execute every non-simulation query in the 33-query corpus
  const standardQueries = STUDENT_SEARCH_BENCHMARK_QUERIES.filter((q) => !q.simulationMode);

  for (const q of standardQueries) {
    it(`[${q.category}] ${q.id}: "${q.query || '(facets only)'}"`, () => {
      const startMs = performance.now();
      const result = searchAuthorizedMaterials(AUTHORIZED_CORPUS, {
        query: q.query,
        facets: q.facets,
      });
      const elapsedMs = performance.now() - startMs;

      // Latency budget (< 50ms per query evaluation in CI)
      expect(elapsedMs).toBeLessThan(50);

      const returnedIds = result.items.map((item) => item.id);

      // Expected UI state
      if (q.expectedUiState === 'no_results') {
        expect(result.status).toBe('no_results');
        expect(returnedIds).toEqual([]);
      } else if (q.expectedIds.length > 0) {
        expect(result.status).toBe('results');
      }

      // Every expectedId must appear in results
      for (const expectedId of q.expectedIds) {
        expect(returnedIds, `${q.id} missing expectedId ${expectedId}`).toContain(expectedId);
      }

      // Exact #1 ranking
      if (q.expectedTop1Id) {
        expect(returnedIds[0], `${q.id} expected top1 ${q.expectedTop1Id}`).toBe(q.expectedTop1Id);
      }

      // Top-3 ranking
      for (const top3Id of q.expectedInTop3Ids ?? []) {
        const idx = returnedIds.indexOf(top3Id);
        expect(idx, `${q.id} expected ${top3Id} in top 3 (got idx ${idx})`).toBeGreaterThanOrEqual(0);
        expect(idx, `${q.id} expected ${top3Id} in top 3 (got idx ${idx})`).toBeLessThan(3);
      }

      // Ordering pairs: [higher, lower] -> higher must appear and rank strictly before lower (or lower excluded)
      for (const [higherId, lowerId] of q.expectedOrderingPairs ?? []) {
        const higherIdx = returnedIds.indexOf(higherId);
        const lowerIdx = returnedIds.indexOf(lowerId);
        expect(higherIdx, `${q.id} expected ${higherId} to appear`).toBeGreaterThanOrEqual(0);
        if (lowerIdx !== -1) {
          expect(higherIdx, `${q.id} expected ${higherId} before ${lowerId}`).toBeLessThan(lowerIdx);
        }
      }

      // Forbidden IDs must NEVER appear in results or suggestions
      const forbiddenTitles = new Set(
        (q.forbiddenIds ?? [])
          .map((fid) => STUDENT_SEARCH_BENCHMARK_ITEMS.find((i) => i.id === fid)?.title.toLowerCase())
          .filter(Boolean),
      );
      for (const forbiddenId of q.forbiddenIds ?? []) {
        expect(returnedIds, `${q.id} leaked forbiddenId ${forbiddenId}`).not.toContain(forbiddenId);
      }
      for (const suggestion of result.suggestions) {
        expect(forbiddenTitles.has(suggestion.toLowerCase())).toBe(false);
      }

      // Full-dataset post-dedup facet counts
      if (q.expectedFacetCounts) {
        expect(result.facetCounts.totalMatches).toBe(q.expectedFacetCounts.totalMatches);
        if (q.expectedFacetCounts.bySkill) {
          expect(result.facetCounts.bySkill).toEqual(q.expectedFacetCounts.bySkill);
        }
        if (q.expectedFacetCounts.byExamType) {
          expect(result.facetCounts.byExamType).toEqual(q.expectedFacetCounts.byExamType);
        }
        if (q.expectedFacetCounts.byMaterialKind) {
          expect(result.facetCounts.byMaterialKind).toEqual(q.expectedFacetCounts.byMaterialKind);
        }
        if (q.expectedFacetCounts.byGradeLevel) {
          expect(result.facetCounts.byGradeLevel).toEqual(q.expectedFacetCounts.byGradeLevel);
        }
      }
    });
  }

  // Execute all 3 resilience / stale-response simulation queries
  it('[stale_response_and_error_hygiene] q-resilience-01: monotonic request-ID discards stale earlier response', async () => {
    const q = STUDENT_SEARCH_BENCHMARK_QUERIES.find((item) => item.id === 'q-resilience-01')!;
    let callCount = 0;
    let resolveFirst!: (value: readonly RawDiscoverableCandidate[]) => void;

    const controller = createStudentMaterialSearchController(
      () => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise<readonly RawDiscoverableCandidate[]>((resolve) => {
            resolveFirst = resolve;
          });
        }
        return Promise.resolve(CORPUS_CANDIDATES);
      },
    );

    const earlierPromise = controller.search({ query: 'thcs' });
    const latestResult = await controller.search({ query: q.query });

    expect(latestResult.status).toBe('results');
    expect(latestResult.items.map((i) => i.id)).toContain('cam18-r2');

    // Now resolve the slower earlier request — must be marked stale and not overwrite lastResult
    resolveFirst(CORPUS_CANDIDATES);
    const earlierResolved = await earlierPromise;
    expect(earlierResolved.stale).toBe(true);
    expect(controller.getLastResult()?.items[0]?.id).toBe('cam18-r2');
  });

  it('[stale_response_and_error_hygiene] q-resilience-02: backend failure renders distinct error state, never no_results', async () => {
    const q = STUDENT_SEARCH_BENCHMARK_QUERIES.find((item) => item.id === 'q-resilience-02')!;
    const controller = createStudentMaterialSearchController(
      async () => {
        throw new Error('RTDB temporary network failure');
      },
    );

    const res = await controller.search({ query: q.query });
    expect(res.status).toBe('error');
    expect(res.items).toEqual([]);
    expect(res.errorMessage).toContain('RTDB temporary network failure');
  });

  it('[stale_response_and_error_hygiene] q-resilience-03: access_revoked clears cached/visible results immediately and fails closed', async () => {
    const q = STUDENT_SEARCH_BENCHMARK_QUERIES.find((item) => item.id === 'q-resilience-03')!;
    let revoked = false;
    const controller = createStudentMaterialSearchController(
      async () => {
        if (revoked) {
          throw Object.assign(new Error('PERMISSION_DENIED'), { code: 'PERMISSION_DENIED' });
        }
        return CORPUS_CANDIDATES;
      },
    );

    const first = await controller.search({ query: q.query });
    expect(first.status).toBe('results');
    expect(first.items.length).toBeGreaterThan(0);

    revoked = true;
    const afterRevoke = await controller.search({ query: q.query });
    expect(afterRevoke.status).toBe('access_revoked');
    expect(afterRevoke.items).toEqual([]);
    expect(afterRevoke.suggestions).toEqual([]);
    expect(afterRevoke.facetCounts.totalMatches).toBe(0);

    // Explicit revokeAccess() also fails closed immediately
    const manualRevoke = controller.revokeAccess();
    expect(manualRevoke.status).toBe('access_revoked');
    expect(manualRevoke.items).toEqual([]);
  });

  it('supports explicit sorts (best_match, recently_practiced, title_asc, shortest_first) and authorized suggestions', () => {
    const withHistory = AUTHORIZED_CORPUS.map((item) =>
      item.id === 'cam17-r2'
        ? { ...item, studentHistory: { attemptCount: 2, bestScore: 85, lastPracticed: 1733600000000 } }
        : item,
    );

    const recentSort = searchAuthorizedMaterials(withHistory, {
      query: 'cambridge',
      sort: 'recently_practiced',
    });
    expect(recentSort.items[0]?.id).toBe('cam17-r2');

    const titleSort = searchAuthorizedMaterials(AUTHORIZED_CORPUS, {
      query: 'cambridge',
      sort: 'title_asc',
    });
    expect(titleSort.items[0]?.title.startsWith('Cambridge IELTS 16')).toBe(true);

    const shortestSort = searchAuthorizedMaterials(AUTHORIZED_CORPUS, {
      query: 'ielts listening',
      sort: 'shortest_first',
    });
    expect(shortestSort.items[0]?.durationMinutes).toBe(10);

    // Suggestions never leak private titles
    const suggestions = buildAuthorizedSearchSuggestions(AUTHORIZED_CORPUS, 'SECRET Private');
    expect(suggestions).toEqual([]);
  });

  it('guards against Object.prototype keys, compact numeric prefix leakage, and exact-ID tier ordering', () => {
    // Prototype key queries must never crash
    expect(() => searchAuthorizedMaterials(AUTHORIZED_CORPUS, { query: 'constructor' })).not.toThrow();
    expect(() => searchAuthorizedMaterials(AUTHORIZED_CORPUS, { query: 'toString' })).not.toThrow();
    expect(searchAuthorizedMaterials(AUTHORIZED_CORPUS, { query: 'constructor' }).status).toBe('no_results');

    // Compact edition query `cam1` must NOT prefix-match `cam18` or `cam17`
    const compactRes = searchAuthorizedMaterials(AUTHORIZED_CORPUS, { query: 'cam1' });
    expect(compactRes.items.map((i) => i.id)).not.toContain('cam18-r2');
    expect(compactRes.items.map((i) => i.id)).not.toContain('cam17-r2');

    // Exact material ID must outrank a different item whose normalized title matches the query
    const collisionItems = [
      {
        ...AUTHORIZED_CORPUS[0],
        id: 'other-id',
        materialId: 'other-id',
        title: 'Cambridge IELTS 18',
      },
      {
        ...AUTHORIZED_CORPUS[1],
        id: 'cambridge-ielts-18',
        materialId: 'cambridge-ielts-18',
        title: 'Official Practice Pack',
      },
    ];
    const idRank = searchAuthorizedMaterials(collisionItems, { query: 'cambridge-ielts-18' });
    expect(idRank.items[0]?.id).toBe('cambridge-ielts-18');
  });
});

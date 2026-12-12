import { describe, expect, it } from 'vitest';
import {
  BENCHMARK_CATEGORIES,
  STUDENT_SEARCH_BENCHMARK_ITEMS,
  STUDENT_SEARCH_BENCHMARK_QUERIES,
  isCorpusItemStudentDiscoverable,
} from './studentSearchBenchmarkCorpus';

describe('studentSearchBenchmarkCorpus (PRD 0064 Task 0.2 / Q139)', () => {
  it('contains at least 32 representative items with both eligible (>12 depth) and ineligible records', () => {
    expect(STUDENT_SEARCH_BENCHMARK_ITEMS.length).toBeGreaterThanOrEqual(32);

    const uniqueIds = new Set(STUDENT_SEARCH_BENCHMARK_ITEMS.map((item) => item.id));
    expect(uniqueIds.size).toBe(STUDENT_SEARCH_BENCHMARK_ITEMS.length);

    const eligible = STUDENT_SEARCH_BENCHMARK_ITEMS.filter(isCorpusItemStudentDiscoverable);
    const ineligible = STUDENT_SEARCH_BENCHMARK_ITEMS.filter((i) => !isCorpusItemStudentDiscoverable(i));

    // Must exceed single-page 12-item window to test catalogue depth
    expect(eligible.length).toBeGreaterThan(20);
    // Must cover private, homework-only, draft, archived, removed, pending, rejected, broken-ref, unready, retired
    expect(ineligible.length).toBeGreaterThanOrEqual(9);
  });

  it('contains at least 30 queries covering every one of the 10 benchmark gate categories', () => {
    expect(STUDENT_SEARCH_BENCHMARK_QUERIES.length).toBeGreaterThanOrEqual(30);

    const uniqueQueryIds = new Set(STUDENT_SEARCH_BENCHMARK_QUERIES.map((q) => q.id));
    expect(uniqueQueryIds.size).toBe(STUDENT_SEARCH_BENCHMARK_QUERIES.length);

    const coveredCategories = new Set(STUDENT_SEARCH_BENCHMARK_QUERIES.map((q) => q.category));
    for (const category of BENCHMARK_CATEGORIES) {
      expect(coveredCategories.has(category)).toBe(true);
    }
  });

  it('references only valid corpus IDs and never expects an unauthorized/ineligible item', () => {
    const byId = new Map(STUDENT_SEARCH_BENCHMARK_ITEMS.map((item) => [item.id, item]));

    for (const q of STUDENT_SEARCH_BENCHMARK_QUERIES) {
      for (const expectedId of q.expectedIds) {
        const item = byId.get(expectedId);
        expect(item, `Missing expectedId ${expectedId} in ${q.id}`).toBeDefined();
        expect(
          isCorpusItemStudentDiscoverable(item!),
          `Query ${q.id} expects ineligible item ${expectedId}`,
        ).toBe(true);
      }

      if (q.expectedTop1Id) {
        expect(byId.has(q.expectedTop1Id)).toBe(true);
        expect(isCorpusItemStudentDiscoverable(byId.get(q.expectedTop1Id)!)).toBe(true);
      }

      for (const top3Id of q.expectedInTop3Ids ?? []) {
        expect(byId.has(top3Id)).toBe(true);
        expect(isCorpusItemStudentDiscoverable(byId.get(top3Id)!)).toBe(true);
      }

      for (const forbiddenId of q.forbiddenIds ?? []) {
        expect(byId.has(forbiddenId), `Missing forbiddenId ${forbiddenId} in ${q.id}`).toBe(true);
      }
    }
  });

  it('fails closed when readiness flags or Reading V2 snapshot markers are omitted on material_summary items', () => {
    const base = STUDENT_SEARCH_BENCHMARK_ITEMS.find((item) => item.id === 'cam18-r2')!;
    expect(isCorpusItemStudentDiscoverable(base)).toBe(true);
    expect(
      isCorpusItemStudentDiscoverable({ ...base, studentSafeProjectionReady: undefined }),
    ).toBe(false);
    expect(
      isCorpusItemStudentDiscoverable({ ...base, deliveryProjectionReady: undefined }),
    ).toBe(false);
    expect(
      isCorpusItemStudentDiscoverable({ ...base, hasStudentSafeProjection: false }),
    ).toBe(false);
    expect(
      isCorpusItemStudentDiscoverable({ ...base, sourceSnapshotVersionId: undefined }),
    ).toBe(false);
  });

  it('keeps public_book_readiness rows strictly title/page-only and rejects restricted projections', () => {
    const readinessRows = STUDENT_SEARCH_BENCHMARK_ITEMS.filter(
      (item) => item.sourceKind === 'public_book_readiness',
    );
    expect(readinessRows.length).toBeGreaterThanOrEqual(2);
    for (const row of readinessRows) {
      expect(row.coverUrl).toBeUndefined();
      expect(row.skillId).toBeUndefined();
      expect(row.examType).toBeUndefined();
      expect(row.description).toBeUndefined();
      expect(row.tags).toEqual([]);
      expect(row.physicalPageCount).toBeGreaterThan(0);
    }

    const restricted = STUDENT_SEARCH_BENCHMARK_ITEMS.find(
      (item) => item.sourceKind === 'public_book_projection_restricted',
    );
    expect(restricted).toBeDefined();
    expect(isCorpusItemStudentDiscoverable(restricted!)).toBe(false);
  });

  it('declares exact post-dedup full-dataset expectedFacetCounts on all facet benchmark cases', () => {
    const byId = new Map(STUDENT_SEARCH_BENCHMARK_ITEMS.map((item) => [item.id, item]));
    const facetCases = STUDENT_SEARCH_BENCHMARK_QUERIES.filter(
      (q) => q.category === 'combined_or_and_facets',
    );
    expect(facetCases.length).toBeGreaterThanOrEqual(3);

    for (const q of facetCases) {
      expect(q.expectedFacetCounts, `Missing expectedFacetCounts on ${q.id}`).toBeDefined();
      const counts = q.expectedFacetCounts!;
      expect(counts.totalMatches).toBe(q.expectedIds.length);

      const matchedItems = q.expectedIds.map((id) => byId.get(id)!);
      if (counts.bySkill) {
        const actual: Record<string, number> = {};
        for (const m of matchedItems) {
          if (m.skillId) actual[m.skillId] = (actual[m.skillId] ?? 0) + 1;
        }
        expect(actual).toEqual(counts.bySkill);
      }
      if (counts.byExamType) {
        const actual: Record<string, number> = {};
        for (const m of matchedItems) {
          if (m.examType) actual[m.examType] = (actual[m.examType] ?? 0) + 1;
        }
        expect(actual).toEqual(counts.byExamType);
      }
      if (counts.byMaterialKind) {
        const actual: Record<string, number> = {};
        for (const m of matchedItems) {
          actual[m.materialKind] = (actual[m.materialKind] ?? 0) + 1;
        }
        expect(actual).toEqual(counts.byMaterialKind);
      }
      if (counts.byGradeLevel) {
        const actual: Record<number, number> = {};
        for (const m of matchedItems) {
          if (m.gradeLevel !== undefined) actual[m.gradeLevel] = (actual[m.gradeLevel] ?? 0) + 1;
        }
        expect(actual).toEqual(counts.byGradeLevel);
      }
    }
  });
});

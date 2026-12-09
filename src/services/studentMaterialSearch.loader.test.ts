import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  listActiveMaterialSummariesMock,
  listPublicBookCatalogPageBrowserMock,
  getStudentResultsMock,
} = vi.hoisted(() => ({
  listActiveMaterialSummariesMock: vi.fn(),
  listPublicBookCatalogPageBrowserMock: vi.fn(),
  getStudentResultsMock: vi.fn(),
}));

vi.mock('firebase/database', () => ({
  get: vi.fn().mockResolvedValue({ exists: () => false, val: () => null }),
  ref: vi.fn((_db, path) => ({ path })),
}));

vi.mock('./firebase', () => ({
  database: {},
}));

vi.mock('./materialCatalog/materialSummaryPort.service', () => ({
  listActiveMaterialSummaries: listActiveMaterialSummariesMock,
}));

vi.mock('./materialCatalog/publicBookCatalogReadiness.browser', () => ({
  listPublicBookCatalogPageBrowser: listPublicBookCatalogPageBrowserMock,
}));

vi.mock('./testResults.service', () => ({
  getStudentResults: getStudentResultsMock,
}));

import {
  clearStudentMaterialSearchCache,
  loadAuthorizedStudentCatalogue,
} from './studentMaterialSearch.service';

describe('loadAuthorizedStudentCatalogue integration (PRD 0064 #1, #21, #22, #23)', () => {
  beforeEach(() => {
    clearStudentMaterialSearchCache();
    listActiveMaterialSummariesMock.mockReset();
    listPublicBookCatalogPageBrowserMock.mockReset();
    getStudentResultsMock.mockReset().mockResolvedValue([]);
  });

  it('paginates public_book_readiness beyond 10 pages until cursor exhaustion', async () => {
    listActiveMaterialSummariesMock.mockResolvedValue([]);
    listPublicBookCatalogPageBrowserMock.mockImplementation(async ({ cursor }: { cursor?: { bookId: string } }) => {
      const pageNum = cursor ? Number(cursor.bookId.replace('page-', '')) + 1 : 1;
      const totalPages = 12;
      return {
        rows: [
          {
            bookId: `book-p${pageNum}`,
            title: `Public Study Book ${pageNum}`,
            physicalPageCount: 80 + pageNum,
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        hasMore: pageNum < totalPages,
        cursor: pageNum < totalPages ? { bookId: `page-${pageNum}` } : undefined,
      };
    });

    const items = await loadAuthorizedStudentCatalogue('student-paginated', { forceRefresh: true });
    expect(listPublicBookCatalogPageBrowserMock).toHaveBeenCalledTimes(12);
    expect(items).toHaveLength(12);
    expect(items.some((i) => i.materialId === 'book-p12')).toBe(true);
  });

  it('degrades gracefully when one catalogue provider fails while keeping healthy provider results', async () => {
    listActiveMaterialSummariesMock.mockResolvedValue([
      {
        materialId: 'mat-healthy',
        materialKind: 'full-test',
        title: 'Cambridge 19 Reading Test 1',
        visibility: 'public',
        lifecycleState: 'active',
        skillId: 'reading',
        examType: 'ielts',
        testTypeIds: ['ielts'],
        tags: ['reading'],
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
    listPublicBookCatalogPageBrowserMock.mockRejectedValue(new Error('Transient books network error'));

    const onPartialError = vi.fn();
    const items = await loadAuthorizedStudentCatalogue('student-partial', {
      forceRefresh: true,
      onPartialError,
    });

    expect(items.map((i) => i.materialId)).toContain('mat-healthy');
    expect(onPartialError).toHaveBeenCalledWith(expect.stringContaining('public books'));
  });

  it('purges withdrawn materials immediately when forceRefresh is true', async () => {
    listActiveMaterialSummariesMock.mockResolvedValueOnce([
      {
        materialId: 'mat-keep',
        materialKind: 'full-test',
        title: 'Keep Reading',
        visibility: 'public',
        lifecycleState: 'active',
        skillId: 'reading',
        examType: 'ielts',
        testTypeIds: ['ielts'],
        tags: [],
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        materialId: 'mat-withdrawn',
        materialKind: 'full-test',
        title: 'Withdrawn Reading',
        visibility: 'public',
        lifecycleState: 'active',
        skillId: 'reading',
        examType: 'ielts',
        testTypeIds: ['ielts'],
        tags: [],
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
    listPublicBookCatalogPageBrowserMock.mockResolvedValue({ rows: [], hasMore: false });

    const initial = await loadAuthorizedStudentCatalogue('student-withdraw');
    expect(initial.map((i) => i.materialId)).toEqual(expect.arrayContaining(['mat-keep', 'mat-withdrawn']));

    listActiveMaterialSummariesMock.mockResolvedValueOnce([
      {
        materialId: 'mat-keep',
        materialKind: 'full-test',
        title: 'Keep Reading',
        visibility: 'public',
        lifecycleState: 'active',
        skillId: 'reading',
        examType: 'ielts',
        testTypeIds: ['ielts'],
        tags: [],
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
    ]);

    const refreshed = await loadAuthorizedStudentCatalogue('student-withdraw', { forceRefresh: true });
    expect(refreshed.map((i) => i.materialId)).toEqual(['mat-keep']);
  });
});

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  materialCatalogIds,
  type MaterialBookMetadata,
  type MaterialBookNode,
} from '../../types/materialCatalog.types';
import type { SourceSetCandidate } from '../../types/bookAssembly.types';
import { createComponentPdfActivationReceipt, fingerprintComponentPdfActivationValue } from '../book-assembly/componentPdfActivation.service';
import { createComponentStudentDocument } from '../book-assembly/componentStudentDocument.types';
import { materialCatalogPaths } from './materialCatalogPaths';
import { DEFAULT_MATERIAL_TEST_TYPES } from './testTypeConfig.service';
import { createMaterialBookSummary } from './materialSummaryAdapters.service';
import {
  approvePublicBook,
  PublicBookReadinessRefreshError,
  buildMaterialBookIndexCleanup,
  buildMaterialBookIndexWrites,
  createBookDraft,
  createMaterialBooksRepository,
  listPublicBookReviewQueue,
  listTeacherBooks,
  listTeacherBooksPage,
  planMaterialBookTreeUpdate,
  rejectPublicBookReview,
  readMaterialBookPdfAuthority,
  returnPublicBookToPrivate,
  updateBookMetadata,
  updateBookTree,
  type MaterialBooksRepository,
} from './materialBooks.service';

const NOW = '2026-06-01T00:00:00.000Z';

const metadata = (overrides: Partial<MaterialBookMetadata> = {}): MaterialBookMetadata => ({
  bookId: materialCatalogIds.bookId('book-1'),
  ownerId: 'teacher-1',
  title: 'Cambridge IELTS 18',
  subtitle: 'Academic Reading',
  authors: ['Cambridge University Press'],
  publisher: 'Cambridge',
  edition: '18',
  series: 'Cambridge IELTS',
  isbn: '9780000000000',
  coverUrl: '',
  primaryTestTypeId: materialCatalogIds.testTypeId('ielts'),
  testTypeIds: [materialCatalogIds.testTypeId('ielts')],
  tags: ['reading'],
  description: 'Practice book',
  visibility: 'private',
  status: 'draft-empty',
  createdAt: NOW,
  updatedAt: NOW,
  createdBy: 'teacher-1',
  updatedBy: 'teacher-1',
  ...overrides,
});

const node = (overrides: Partial<MaterialBookNode> = {}): MaterialBookNode => ({
  nodeId: materialCatalogIds.nodeId('node-1'),
  bookId: materialCatalogIds.bookId('book-1'),
  parentNodeId: null,
  type: 'section',
  title: 'Section 1',
  order: 1,
  materialRefs: [],
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const sourceSet: SourceSetCandidate = {
  sourceStrategy: 'full_pdf',
  sources: [{ sourceKey: 'full', sourceVersionId: 'source-v1', sourceOrder: 1 }],
};

const createRepo = (
  books: readonly MaterialBookMetadata[] = [],
  nodesByBook: Readonly<Record<string, readonly MaterialBookNode[]>> = {},
): MaterialBooksRepository & {
  writes: Record<string, unknown>[];
  removals: string[];
  updates: Record<string, unknown | null>[];
  update: (payload: Record<string, unknown | null>) => Promise<void>;
  readPublicMaterialSummary: ReturnType<typeof vi.fn>;
} => {
  const bookMap = new Map(books.map((book) => [book.bookId, book]));
  const nodeMap = new Map(Object.entries(nodesByBook));
  const writes: Record<string, unknown>[] = [];
  const removals: string[] = [];
  const updates: Record<string, unknown | null>[] = [];
  const applyWrite = (path: string, value: unknown): void => {
    const bookMatch = path.match(/^material_catalog\/books\/(.+)$/);
    const nodeMatch = path.match(/^material_catalog\/book_nodes\/([^/]+)\/([^/]+)$/);

    if (bookMatch) {
      bookMap.set(bookMatch[1], value as MaterialBookMetadata);
    }

    if (nodeMatch) {
      const current = [...(nodeMap.get(nodeMatch[1]) ?? [])].filter(
        (entry) => entry.nodeId !== nodeMatch[2],
      );
      nodeMap.set(nodeMatch[1], [...current, value as MaterialBookNode]);
    }
  };

  return {
    writes,
    removals,
    updates,
    async readBook(bookId) {
      return bookMap.get(bookId) ?? null;
    },
    async listBookNodes(bookId) {
      return [...(nodeMap.get(bookId) ?? [])];
    },
    async listBookSummaries(query) {
      const values = [...bookMap.values()];
      const summaries = values.map(createMaterialBookSummary);
      return query.scope === 'private'
        ? summaries.filter((summary) => summary.ownerId === query.teacherId)
        : summaries.filter((summary) => summary.visibility === 'public');
    },
    async listBooksByIndex(query) {
      const values = [...bookMap.values()];
      return values.filter((book) => book.visibility === 'public-library-pending-review');
    },
    async write(path, value) {
      writes.push({ path, value });
      applyWrite(path, value);
    },
    readPublicBookProjection: vi.fn(async (bookId: string) => {
      const book = bookMap.get(bookId);
      return book?.visibility === 'public-library-published'
        ? {
            bookId: book.bookId,
            title: book.title,
            subtitle: book.subtitle,
            authors: book.authors,
            publisher: book.publisher,
            series: book.series,
            coverUrl: book.coverUrl,
            testTypeIds: book.testTypeIds,
            tags: book.tags,
            visibility: 'public-library-published' as const,
            status: 'ready' as const,
            updatedAt: book.updatedAt,
            approvedAt: book.publicReview?.reviewedAt ?? NOW,
            approvedBy: book.publicReview?.reviewedBy ?? 'admin-1',
            nodes: [],
          }
        : null;
    }),
    readPublicMaterialSummary: vi.fn(async () => null),
    async remove(path) {
      removals.push(path);
    },
    async update(payload) {
      updates.push(payload);
      Object.entries(payload).forEach(([path, value]) => {
        if (value === null) {
          removals.push(path);
          return;
        }

        applyWrite(path, value);
      });
    },
  };
};

describe('materialBooks.service', () => {
  it('writes an empty draft Book and indexes through material_catalog paths', async () => {
    const repo = createRepo();

    const book = await createBookDraft(
      {
        bookId: materialCatalogIds.bookId('book-1'),
        bookMode: 'materials',
        ownerId: 'teacher-1',
        title: 'Cambridge IELTS 18',
        authors: ['Cambridge'],
        testTypeIds: [materialCatalogIds.testTypeId('ielts')],
        now: () => NOW,
      },
      repo,
      { actorId: 'teacher-1', actorRole: 'teacher', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES },
    );

    expect(book.status).toBe('draft-empty');
    expect(repo.writes).toEqual([]);
    expect(repo.removals).toEqual([]);
    expect(repo.updates).toHaveLength(1);
    expect(Object.keys(repo.updates[0])).toEqual(expect.arrayContaining([
      'material_catalog/books/book-1',
      'material_catalog/book_indexes/by_owner/teacher-1/book-1',
      'material_catalog/book_indexes/by_visibility/private/book-1',
      'material_catalog/book_indexes/by_test_type/ielts/book-1',
    ]));
  });

  it('writes initial nodes and marks structural Books ready', async () => {
    const repo = createRepo();

    const book = await createBookDraft(
      {
        bookId: materialCatalogIds.bookId('book-1'),
        bookMode: 'materials',
        ownerId: 'teacher-1',
        title: 'Book with section',
        authors: [],
        testTypeIds: [materialCatalogIds.testTypeId('ielts')],
        initialNodes: [node()],
        now: () => NOW,
      },
      repo,
      { actorId: 'teacher-1', actorRole: 'teacher', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES },
    );

    expect(book.status).toBe('ready');
    expect(repo.writes).toEqual([]);
    expect(Object.keys(repo.updates[0])).toContain('material_catalog/book_nodes/book-1/node-1');
  });

  it('persists declared materials and pdf Book modes', async () => {
    const repo = createRepo();
    const context = {
      actorId: 'teacher-1',
      actorRole: 'teacher' as const,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    };

    const materialsBook = await createBookDraft(
      {
        bookId: materialCatalogIds.bookId('materials-book'),
        bookMode: 'materials',
        ownerId: 'teacher-1',
        title: 'Materials Book',
        testTypeIds: [materialCatalogIds.testTypeId('ielts')],
        now: () => NOW,
      },
      repo,
      context,
    );
    const pdfBook = await createBookDraft(
      {
        bookId: materialCatalogIds.bookId('pdf-book'),
        bookMode: 'pdf',
        ownerId: 'teacher-1',
        title: 'PDF Book',
        testTypeIds: [materialCatalogIds.testTypeId('ielts')],
        now: () => NOW,
      },
      repo,
      context,
    );

    expect(materialsBook.bookMode).toBe('materials');
    expect(pdfBook.bookMode).toBe('pdf');
    expect(pdfBook).toMatchObject({ bookRevision: 0, sourceSetRevision: 0 });
    expect(pdfBook.sourceSet).toBeUndefined();
    expect(pdfBook.setupActivations).toBeUndefined();
    expect(repo.updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        'material_catalog/books/materials-book': expect.objectContaining({ bookMode: 'materials' }),
      }),
      expect.objectContaining({
        'material_catalog/books/pdf-book': expect.objectContaining({ bookMode: 'pdf' }),
      }),
    ]));
    expect(materialsBook).not.toHaveProperty('bookRevision');
    expect(pdfBook.bookRevision).toBe(0);
    expect(pdfBook.sourceSetRevision).toBe(0);
    expect(pdfBook).not.toHaveProperty('sourceSet');
  });

  it('lets a moderator archive a public Book and removes its public projection atomically', async () => {
    const repo = createRepo([metadata({ visibility: 'public-library-published', status: 'ready' })]);
    const archived = await updateBookMetadata('book-1', { status: 'archived' }, repo, {
      actorId: 'admin-1', actorRole: 'super_admin', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    });
    expect(archived).toMatchObject({ status: 'archived', visibility: 'private' });
    expect(repo.updates).toHaveLength(1);
    expect(repo.updates[0]).toMatchObject({
      [materialCatalogPaths.publicBookProjections('book-1')]: null,
      'material_catalog/book_indexes/by_visibility/public-library-published/book-1': null,
    });
  });

  it('increments PDF Book revisions while preserving source authority', async () => {
    const repo = createRepo([metadata({
      bookMode: 'pdf',
      bookRevision: 4,
      sourceSetRevision: 2,
      sourceSet,
    })]);
    const context = {
      actorId: 'teacher-1',
      actorRole: 'teacher' as const,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
      now: () => NOW,
    };

    const first = await updateBookMetadata('book-1', { title: 'Renamed once' }, repo, context);
    const second = await updateBookMetadata('book-1', { title: 'Renamed twice' }, repo, context);

    expect(first).toMatchObject({ bookRevision: 5, sourceSetRevision: 2, sourceSet });
    expect(second).toMatchObject({ bookRevision: 6, sourceSetRevision: 2, sourceSet });
    const submitted = await updateBookMetadata('book-1', { visibility: 'public-library-pending-review' }, repo, context);
    expect(submitted).toMatchObject({ bookRevision: 6, sourceSetRevision: 2, sourceSet, status: second.status });
  });

  it('preserves setup activation receipts and rejects metadata replacement', async () => {
    const setupActivations = [{ operationId: 'operation-1', marker: 'exact' }] as never;
    const repo = createRepo([metadata({ bookMode: 'pdf', bookRevision: 4, sourceSetRevision: 2, sourceSet, setupActivations })]);
    const context = { actorId: 'teacher-1', actorRole: 'teacher' as const,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW };
    const updated = await updateBookMetadata('book-1', { title: 'Preserved' }, repo, context);
    expect(updated.setupActivations).toEqual(setupActivations);
    await expect(updateBookMetadata('book-1', { setupActivations: [] } as never, repo, context))
      .rejects.toThrow('PDF authority is immutable');
  });

  it('reads only complete eligible PDF authority and fails closed otherwise', async () => {
    const complete = metadata({
      bookMode: 'pdf',
      status: 'ready',
      bookRevision: 4,
      sourceSetRevision: 2,
      sourceSet,
    });
    const repo = createRepo([complete]);

    await expect(readMaterialBookPdfAuthority(repo, 'book-1')).resolves.toMatchObject({
      bookId: 'book-1',
      bookMode: 'pdf',
      bookRevision: 4,
      sourceSetRevision: 2,
      sourceSet,
    });

    for (const incomplete of [
      metadata({ bookMode: 'materials', status: 'ready', bookRevision: 4, sourceSetRevision: 2, sourceSet }),
      metadata({ bookMode: 'pdf', status: 'archived', bookRevision: 4, sourceSetRevision: 2, sourceSet }),
      metadata({ bookMode: 'pdf', status: 'ready', sourceSetRevision: 2, sourceSet }),
      metadata({ bookMode: 'pdf', status: 'ready', bookRevision: 4, sourceSetRevision: 2 }),
    ]) {
      const candidateRepo = createRepo([incomplete]);
      await expect(readMaterialBookPdfAuthority(candidateRepo, 'book-1')).resolves.toBeNull();
    }
  });

  it.each([
    ['one component', [{ sourceKey: 'unit-1', sourceVersionId: 'source-1', sourceOrder: 1, ownerNodeKey: 'unit-1' }]],
    ['more than twenty components', Array.from({ length: 21 }, (_, index) => ({
      sourceKey: `unit-${index + 1}`,
      sourceVersionId: `source-${index + 1}`,
      sourceOrder: index + 1,
      ownerNodeKey: `unit-${index + 1}`,
    }))],
    ['sparse component order', [
      { sourceKey: 'unit-1', sourceVersionId: 'source-1', sourceOrder: 1, ownerNodeKey: 'unit-1' },
      { sourceKey: 'unit-2', sourceVersionId: 'source-2', sourceOrder: 3, ownerNodeKey: 'unit-2' },
    ]],
  ] as const)('rejects malformed canonical %s metadata', async (_label, sources) => {
    const repo = createRepo([metadata({
      bookMode: 'pdf',
      status: 'ready',
      bookRevision: 4,
      sourceSetRevision: 2,
      sourceSet: { sourceStrategy: 'component_pdfs', sources } as SourceSetCandidate,
    })]);

    await expect(readMaterialBookPdfAuthority(repo, 'book-1')).resolves.toBeNull();
  });

  it('resolves missing legacy Book mode in read and list paths', async () => {
    const legacyBook = metadata({
      bookId: materialCatalogIds.bookId('legacy-book'),
      visibility: 'public-library-pending-review',
    });
    const read = vi.fn(async (path: string) => {
      if (path === 'material_catalog/books/legacy-book') {
        return legacyBook;
      }

      if (path === 'material_catalog/book_indexes/by_visibility/public-library-pending-review') {
        return { 'legacy-book': legacyBook };
      }

      return null;
    });
    const repo = createMaterialBooksRepository({ read, write: vi.fn(), remove: vi.fn() });

    await expect(repo.readBook('legacy-book')).resolves.toMatchObject({ bookMode: 'materials' });
    await expect(repo.listBooksByIndex({
      teacherId: 'teacher-1',
      scope: 'public-review-pending',
    })).resolves.toEqual([
      expect.objectContaining({ bookId: 'legacy-book', bookMode: 'materials' }),
    ]);
  });

  it('does not persist the resolved fallback while updating legacy metadata', async () => {
    const legacyBook = metadata();
    const read = vi.fn(async (path: string) => (
      path === 'material_catalog/books/book-1' ? legacyBook : null
    ));
    const update = vi.fn(async () => undefined);
    const repo = createMaterialBooksRepository({ read, write: vi.fn(), remove: vi.fn(), update });

    await expect(updateBookMetadata(
      'book-1',
      { title: 'Legacy renamed' },
      repo,
      {
        actorId: 'teacher-1',
        actorRole: 'teacher',
        testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
        now: () => NOW,
      },
    )).resolves.toMatchObject({ bookMode: 'materials', title: 'Legacy renamed' });

    const canonicalWrite = update.mock.calls[0]?.[0]?.['material_catalog/books/book-1'];
    expect(canonicalWrite).toMatchObject({ title: 'Legacy renamed' });
    expect(canonicalWrite).not.toHaveProperty('bookMode');
  });

  it('rejects malformed persisted Book modes', async () => {
    const read = vi.fn(async () => metadata({ bookMode: 'invalid' as never }));
    const repo = createMaterialBooksRepository({ read, write: vi.fn(), remove: vi.fn() });

    await expect(repo.readBook('book-1')).rejects.toThrow('Invalid Material Book mode: invalid');
  });

  it('rejects every attempted Book mode update without changing the original Book', async () => {
    const repo = createRepo([metadata({ bookMode: 'materials' })]);
    const context = {
      actorId: 'teacher-1',
      actorRole: 'teacher' as const,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
      now: () => NOW,
    };

    for (const bookMode of ['materials', 'pdf'] as const) {
      await expect(updateBookMetadata(
        'book-1',
        { bookMode } as never,
        repo,
        context,
      )).rejects.toThrow('Material Book mode is immutable. Create a successor Book instead.');
    }

    await expect(repo.readBook('book-1')).resolves.toMatchObject({ bookMode: 'materials' });
    expect(repo.updates).toEqual([]);
  });

  it('rejects successor-lineage retargeting without changing the original Book', async () => {
    const repo = createRepo([metadata({
      modeSuccessorLineage: {
        kind: 'mode-successor',
        predecessorBookId: 'book-before',
        fromMode: 'pdf',
        toMode: 'materials',
        reason: 'Rebuild with material references',
        actorId: 'teacher-1',
        createdAt: NOW,
      },
    })]);
    const context = {
      actorId: 'teacher-1',
      actorRole: 'teacher' as const,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
      now: () => NOW,
    };

    await expect(updateBookMetadata(
      'book-1',
      {
        modeSuccessorLineage: {
          kind: 'mode-successor',
          predecessorBookId: 'retargeted',
          fromMode: 'materials',
          toMode: 'pdf',
          reason: 'retarget',
          actorId: 'attacker',
          createdAt: 'later',
        },
      } as never,
      repo,
      context,
    )).rejects.toThrow('successor lineage is immutable');
    expect(repo.updates).toEqual([]);
  });

  it('rejects source-strategy successor-lineage retargeting without changing the original Book', async () => {
    const lineage = {
      kind: 'source-strategy-successor' as const,
      predecessorBookId: materialCatalogIds.bookId('book-before'),
      predecessorPublicationId: 'publication-before',
      predecessorManifestVersionId: 'manifest-before',
      fromStrategy: 'full_pdf' as const,
      toStrategy: 'component_pdfs' as const,
      actorId: 'teacher-1',
      createdByCommandId: '00000000-0000-4000-8000-000000000071',
      createdAt: NOW,
    };
    const repo = createRepo([metadata({ sourceStrategySuccessorLineage: lineage })]);
    const context = {
      actorId: 'teacher-1',
      actorRole: 'teacher' as const,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
      now: () => NOW,
    };

    await expect(updateBookMetadata(
      'book-1',
      { sourceStrategySuccessorLineage: { ...lineage, predecessorPublicationId: 'retargeted' } } as never,
      repo,
      context,
    )).rejects.toThrow('source-strategy successor lineage is immutable');
    expect(repo.updates).toEqual([]);
    await expect(repo.readBook('book-1')).resolves.toMatchObject({
      sourceStrategySuccessorLineage: lineage,
    });
  });

  it('updates metadata and cleans stale visibility/Test Type indexes', async () => {
    const repo = createRepo([metadata({
      visibility: 'private',
      testTypeIds: [materialCatalogIds.testTypeId('ielts')],
      updatedAt: 'old',
    })]);

    const updated = await updateBookMetadata(
      'book-1',
      {
        visibility: 'public-library-pending-review',
        testTypeIds: [materialCatalogIds.testTypeId('toeic')],
        title: 'Updated Book',
      },
      repo,
      { actorId: 'teacher-1', actorRole: 'teacher', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
    );

    expect(updated.visibility).toBe('public-library-pending-review');
    expect(updated.updatedAt).toBe(NOW);
    expect(repo.writes).toEqual([]);
    expect(repo.removals).toEqual([
      'material_catalog/book_indexes/by_visibility/private/book-1',
      'material_catalog/book_indexes/by_test_type/ielts/book-1',
    ]);
    expect(repo.updates).toHaveLength(1);
    expect(repo.updates[0]).toMatchObject({
      'material_catalog/book_indexes/by_visibility/private/book-1': null,
      'material_catalog/book_indexes/by_test_type/ielts/book-1': null,
      'material_catalog/book_indexes/by_visibility/public-library-pending-review/book-1': expect.any(Object),
      'material_catalog/book_indexes/by_test_type/toeic/book-1': expect.any(Object),
    });
  });

  it('updates Book tree with conflict check and rejects invalid depth', async () => {
    const repo = createRepo([metadata({ updatedAt: 'base' })], {
      'book-1': [node()],
    });
    const nextNode = node({
      nodeId: materialCatalogIds.nodeId('chapter-1'),
      type: 'chapter',
      order: 2,
    });

    await expect(
      updateBookTree(
        'book-1',
        [nextNode],
        { expectedUpdatedAt: 'stale' },
        repo,
        { actorId: 'teacher-1', actorRole: 'teacher', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
      ),
    ).rejects.toThrow(/changed since it was loaded/);

    const result = await updateBookTree(
      'book-1',
      [nextNode],
      { expectedUpdatedAt: 'base' },
      repo,
      { actorId: 'teacher-1', actorRole: 'teacher', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
    );

    expect(result.metadata.status).toBe('ready');
    expect(repo.writes).toEqual([]);
    expect(repo.removals).toContain('material_catalog/book_nodes/book-1/node-1');
    expect(repo.updates.at(-1)).toMatchObject({
      'material_catalog/book_nodes/book-1/node-1': null,
      'material_catalog/book_nodes/book-1/chapter-1': expect.any(Object),
      'material_catalog/books/book-1': expect.objectContaining({ status: 'ready' }),
    });
  });

  it('plans the complete Book, index, and material-summary mirror update without I/O', () => {
    const current = metadata({ updatedAt: 'base' });
    const nextNode = node({
      materialRefs: [{
        refId: materialCatalogIds.refId('fork-ref'),
        materialId: 'fork-activity',
        materialKind: 'interactive-activity',
        snapshotVersionId: 'fork-version',
        titleSnapshot: 'Forked activity',
        testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
        visibilitySnapshot: 'private',
        availability: 'available',
        updateState: 'current',
        ownerIdSnapshot: current.ownerId,
        order: 0,
        addedAt: NOW,
        addedBy: current.ownerId,
      }],
    });

    const plan = planMaterialBookTreeUpdate({
      current,
      previousNodes: [node()],
      nextNodes: [nextNode],
      expectedUpdatedAt: 'base',
      now: NOW,
      context: {
        actorId: current.ownerId,
        actorRole: 'teacher',
        testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
      },
    });

    expect(plan.metadata).toMatchObject({ updatedAt: NOW, updatedBy: current.ownerId });
    expect(plan.nodes[0]?.updatedAt).toBe(NOW);
    expect(plan.updates).toMatchObject({
      'material_catalog/books/book-1': expect.objectContaining({ updatedAt: NOW }),
      'material_catalog/book_nodes/book-1/node-1': expect.objectContaining({
        materialRefs: expect.arrayContaining([expect.objectContaining({ refId: 'fork-ref' })]),
      }),
      'material_catalog/book_indexes/by_owner/teacher-1/book-1': expect.any(Object),
      'material_catalog/material_summary_indexes/v1/by_id/book-1': expect.any(Object),
    });
  });

  it('scopes a canonical fork plan to the target node while validating the full tree', () => {
    const current = metadata({ updatedAt: 'base' });
    const target = node({ updatedAt: 'before' });
    const sibling = node({
      nodeId: materialCatalogIds.nodeId('node-2'),
      title: 'Unrelated section',
      order: 2,
      updatedAt: 'before',
    });
    const nextTarget = {
      ...target,
      materialRefs: [{
        refId: materialCatalogIds.refId('fork-ref'),
        materialId: 'fork-activity',
        materialKind: 'interactive-activity' as const,
        snapshotVersionId: 'fork-version',
        titleSnapshot: 'Forked activity',
        testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
        visibilitySnapshot: 'private' as const,
        availability: 'available' as const,
        updateState: 'current' as const,
        ownerIdSnapshot: current.ownerId,
        order: 0,
        addedAt: NOW,
        addedBy: current.ownerId,
      }],
    };

    const plan = planMaterialBookTreeUpdate({
      current,
      previousNodes: [target, sibling],
      nextNodes: [nextTarget, sibling],
      touchedNodeIds: [target.nodeId],
      expectedUpdatedAt: 'base',
      now: NOW,
      context: {
        actorId: current.ownerId,
        actorRole: 'teacher',
        testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
      },
    });

    expect(plan.nodes.find((entry) => entry.nodeId === target.nodeId)?.updatedAt).toBe(NOW);
    expect(plan.nodes.find((entry) => entry.nodeId === sibling.nodeId)?.updatedAt).toBe('before');
    expect(plan.updates).toHaveProperty('material_catalog/book_nodes/book-1/node-1');
    expect(plan.updates).not.toHaveProperty('material_catalog/book_nodes/book-1/node-2');
  });

  it('does not perform partial Book writes when an atomic metadata update fails', async () => {
    const repo = {
      ...createRepo([metadata({
        visibility: 'private',
        testTypeIds: [materialCatalogIds.testTypeId('ielts')],
      })]),
      update: vi.fn(async () => {
        throw new Error('atomic update failed');
      }),
      write: vi.fn(async () => {
        throw new Error('sequential write should not run');
      }),
      remove: vi.fn(async () => {
        throw new Error('sequential remove should not run');
      }),
    };

    await expect(updateBookMetadata(
      'book-1',
      {
        visibility: 'public-library-pending-review',
        testTypeIds: [materialCatalogIds.testTypeId('toeic')],
      },
      repo,
      { actorId: 'teacher-1', actorRole: 'teacher', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
    )).rejects.toThrow(/atomic update failed/);

    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.write).not.toHaveBeenCalled();
    expect(repo.remove).not.toHaveBeenCalled();
  });

  it('lists private and public Books with search and Test Type filters', async () => {
    const repo = createRepo([
      metadata({ bookId: materialCatalogIds.bookId('ielts-book'), title: 'IELTS Trainer', testTypeIds: [materialCatalogIds.testTypeId('ielts')] }),
      metadata({ bookId: materialCatalogIds.bookId('toeic-book'), title: 'TOEIC Economy', testTypeIds: [materialCatalogIds.testTypeId('toeic')] }),
      metadata({ bookId: materialCatalogIds.bookId('public-book'), ownerId: 'teacher-2', title: 'Public IELTS', visibility: 'public-library-published', testTypeIds: [materialCatalogIds.testTypeId('ielts')] }),
    ]);

    const privateRows = await listTeacherBooks({
      teacherId: 'teacher-1',
      scope: 'private',
      searchTerm: 'trainer',
      testTypeId: materialCatalogIds.testTypeId('ielts'),
      repository: repo,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    });
    const publicRows = await listTeacherBooks({
      teacherId: 'teacher-1',
      scope: 'public',
      repository: repo,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    });

    expect(privateRows.map((row) => row.bookId)).toEqual(['ielts-book']);
    expect(publicRows.map((row) => row.bookId)).toEqual(['public-book']);
    expect(publicRows[0]?.visibility).toBe('public-library-published');
  });

  it('keeps owned non-public Book lifecycle states in the owner summary scope', async () => {
    const repo = createRepo([
      metadata({
        bookId: materialCatalogIds.bookId('pending-book'),
        title: 'Pending Book',
        visibility: 'public-library-pending-review',
        status: 'ready',
      }),
    ]);

    const rows = await listTeacherBooks({
      teacherId: 'teacher-1',
      scope: 'private',
      repository: repo,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    });

    expect(rows).toEqual([
      expect.objectContaining({
        bookId: 'pending-book',
        visibility: 'public-library-pending-review',
        isOwner: true,
      }),
    ]);
  });

  it('keeps owned public Books in the owner summary scope', async () => {
    const repo = createRepo([
      metadata({
        bookId: materialCatalogIds.bookId('owned-public-book'),
        title: 'Owned Public Book',
        visibility: 'public-library-published',
        status: 'ready',
      }),
    ]);

    const rows = await listTeacherBooks({
      teacherId: 'teacher-1',
      scope: 'private',
      repository: repo,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    });

    expect(rows).toEqual([
      expect.objectContaining({
        bookId: 'owned-public-book',
        visibility: 'public-library-published',
        isOwner: true,
      }),
    ]);
  });

  it('lists Book grid rows from summary rows without loading legacy Book indexes or nodes', async () => {
    const repo = {
      ...createRepo([
        metadata({ bookId: materialCatalogIds.bookId('book-index-only'), title: 'Index Only Book' }),
      ]),
      listBooksByIndex: vi.fn(async () => {
        throw new Error('Teacher Book grid must not discover from book_indexes.');
      }),
      listBookNodes: vi.fn(async () => {
        throw new Error('Book grid must not hydrate Book nodes.');
      }),
    };

    const rows = await listTeacherBooks({
      teacherId: 'teacher-1',
      scope: 'private',
      repository: repo,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    });

    expect(rows.map((row) => row.bookId)).toEqual(['book-index-only']);
    expect(repo.listBooksByIndex).not.toHaveBeenCalled();
    expect(repo.listBookNodes).not.toHaveBeenCalled();
  });

  it('pages Book summaries through the bounded family and Test Type index without payload reads', async () => {
    const readPage = vi.fn(async () => Object.fromEntries(Array.from({ length: 26 }, (_, index) => {
      const book = metadata({ bookId: materialCatalogIds.bookId(`book-${index}`),
        title: `Book ${index}`, updatedAt: `2026-06-${String(index + 1).padStart(2, '0')}T00:00:00.000Z` });
      return [book.bookId, createMaterialBookSummary(book)];
    })));
    const read = vi.fn(async () => { throw new Error('Listing must not hydrate Book payloads.'); });
    const repository = createMaterialBooksRepository({ read, readPage, write: vi.fn() });

    const page = await listTeacherBooksPage({
      teacherId: 'teacher-1', scope: 'private', testTypeId: materialCatalogIds.testTypeId('ielts'), repository,
    });

    expect(readPage).toHaveBeenCalledWith(
      'material_catalog/material_summary_indexes/v1/by_owner_family_type/teacher-1/book/ielts', 26, undefined,
    );
    expect(page.rows).toHaveLength(25);
    expect(page.hasMore).toBe(true);
    expect(page.cursor).toEqual({ updatedAt: '2026-06-02T00:00:00.000Z', materialId: 'book-1' });
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps Book listing available when Reading V2 summaries include delivery metadata', async () => {
    const book = metadata({
      bookId: materialCatalogIds.bookId('stable-book'),
      title: 'Stable Book',
    });
    const read = vi.fn(async (path: string) => {
      if (path === 'material_catalog/material_summary_indexes/v1/by_owner/teacher-1') {
        return {
          'stable-book': createMaterialBookSummary(book),
          'reading-full-test': {
            schemaVersion: 1,
            materialId: 'reading-full-test',
            producerId: 'reading-v2-full-test',
            materialKind: 'full-test',
            surfaceFamily: 'assessment',
            ownerId: 'teacher-1',
            title: 'Reading Full Test',
            visibility: 'private',
            lifecycleState: 'active',
            skillId: 'reading',
            primaryTestTypeId: 'ielts',
            testTypeIds: ['ielts'],
            testTypeMembership: { ielts: true },
            tags: ['reading'],
            questionCount: 40,
            durationMinutes: 60,
            sourceSnapshotVersionId: 'snapshot-1',
            hasStudentSafeProjection: true,
            studentSafeProjectionReady: true,
            deliveryProjectionReady: true,
            passageRefCount: 3,
            updatedAt: NOW,
          },
        };
      }

      if (path === 'material_catalog/books/stable-book') {
        return book;
      }

      return null;
    });
    const repository = createMaterialBooksRepository({
      read,
      write: vi.fn(),
      remove: vi.fn(),
    });

    await expect(listTeacherBooks({
      teacherId: 'teacher-1',
      scope: 'private',
      repository,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    })).resolves.toEqual([
      expect.objectContaining({
        bookId: 'stable-book',
        title: 'Stable Book',
      }),
    ]);
  });

  it('lists an owned Book summary without reading canonical Book content', async () => {
    const book = metadata({ bookId: materialCatalogIds.bookId('missing-book') });
    const repo: MaterialBooksRepository = {
      readBook: vi.fn(async () => null),
      readPublicBookProjection: vi.fn(async () => null),
      listBookNodes: vi.fn(async () => []),
      listBookSummaries: vi.fn(async () => [createMaterialBookSummary(book)]),
      listBooksByIndex: vi.fn(async () => []),
      write: vi.fn(async () => undefined),
      remove: vi.fn(async () => undefined),
      update: vi.fn(async () => undefined),
    };

    await expect(listTeacherBooks({
      teacherId: 'teacher-1',
      scope: 'private',
      repository: repo,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    })).resolves.toEqual([expect.objectContaining({ bookId: 'missing-book' })]);
    expect(repo.readBook).not.toHaveBeenCalled();
  });

  it('lists a public Book summary without reading its public projection', async () => {
    const repo = {
      ...createRepo([
        metadata({
          bookId: materialCatalogIds.bookId('public-book'),
          title: 'Public Book',
          visibility: 'public-library-published',
          status: 'ready',
        }),
      ]),
      readPublicBookProjection: vi.fn(async () => null),
    };

    await expect(listTeacherBooks({
      teacherId: 'teacher-1',
      scope: 'public',
      repository: repo,
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    })).resolves.toEqual([expect.objectContaining({ bookId: 'public-book' })]);
    expect(repo.readPublicBookProjection).not.toHaveBeenCalled();
  });

  it('rejects contradictory public and owner Book summary visibility', async () => {
    const publicBook = metadata({ visibility: 'public-library-published', status: 'ready' });
    const privateBook = metadata({ visibility: 'public-library-pending-review', status: 'ready' });
    const repo = createRepo();
    const listBookSummaries = vi.fn(async () => [
      { ...createMaterialBookSummary(publicBook), bookVisibility: 'public-library-pending-review' as const },
    ]);
    await expect(listTeacherBooks({ teacherId: 'teacher-2', scope: 'public',
      repository: { ...repo, listBookSummaries },
    })).rejects.toThrow(/invalid listing fields/);

    listBookSummaries.mockResolvedValueOnce([
      { ...createMaterialBookSummary(privateBook), bookVisibility: 'public-library-published' as const },
    ]);
    await expect(listTeacherBooks({ teacherId: 'teacher-1', scope: 'private',
      repository: { ...repo, listBookSummaries },
    })).rejects.toThrow(/invalid listing fields/);
  });

  it('lists pending public Book review queue from the pending-review visibility index', async () => {
    const read = vi.fn(async (path: string) => {
      if (path === 'material_catalog/book_indexes/by_visibility/public-library-pending-review') {
        return {
          'pending-book': metadata({
            bookId: materialCatalogIds.bookId('pending-book'),
            title: 'Pending Public Book',
            visibility: 'public-library-pending-review',
            status: 'ready',
            publicReview: {
              status: 'pending-review',
              reason: 'Ready for public library review.',
              requestedAt: NOW,
              requestedBy: 'teacher-1',
            },
          }),
          'published-book': metadata({
            bookId: materialCatalogIds.bookId('published-book'),
            title: 'Published Book',
            visibility: 'public-library-published',
            status: 'ready',
          }),
        };
      }

      return {};
    });
    const repository = createMaterialBooksRepository({ read, write: vi.fn(), remove: vi.fn() });

    const rows = await listPublicBookReviewQueue({
      repository,
      searchTerm: 'pending',
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
    });

    expect(read).toHaveBeenCalledWith('material_catalog/book_indexes/by_visibility/public-library-pending-review');
    expect(rows.map((row) => row.bookId)).toEqual(['pending-book']);
    expect(rows[0]?.publicReview).toMatchObject({
      status: 'pending-review',
      reason: 'Ready for public library review.',
    });
  });

  it('builds and cleans Book indexes by owner, visibility, and each Test Type', () => {
    const writes = buildMaterialBookIndexWrites(metadata({
      testTypeIds: [materialCatalogIds.testTypeId('ielts'), materialCatalogIds.testTypeId('toeic')],
      hasBrokenRefs: true,
      brokenRefCount: 1,
      brokenRefReasons: ['archived'],
      canonicalPayload: { answerKey: 'A' },
    } as any));

    expect(writes.map((write) => write.path))
      .toEqual(expect.arrayContaining([
        'material_catalog/book_indexes/by_owner/teacher-1/book-1',
        'material_catalog/book_indexes/by_visibility/private/book-1',
        'material_catalog/book_indexes/by_test_type/ielts/book-1',
        'material_catalog/book_indexes/by_test_type/toeic/book-1',
      ]));
    expect(writes[0].value).toMatchObject({
      hasBrokenRefs: true,
      brokenRefCount: 1,
      brokenRefReasons: ['archived'],
    });
    expect(JSON.stringify(writes[0].value)).not.toContain('answerKey');

    expect(buildMaterialBookIndexCleanup(
      metadata({ visibility: 'private', testTypeIds: [materialCatalogIds.testTypeId('ielts')] }),
      metadata({ visibility: 'public-library-pending-review', testTypeIds: [materialCatalogIds.testTypeId('toeic')] }),
    )).toEqual(
      expect.arrayContaining([
        'material_catalog/book_indexes/by_visibility/private/book-1',
        'material_catalog/book_indexes/by_test_type/ielts/book-1',
      ]),
    );
  });

  it('creates a repository adapter over read/write/remove functions', async () => {
    const read = vi.fn(async (path: string) => path.endsWith('/book-1') ? metadata() : null);
    const write = vi.fn();
    const remove = vi.fn();
    const repo = createMaterialBooksRepository({ read, write, remove });

    await expect(repo.readBook('book-1')).resolves.toMatchObject({ bookId: 'book-1' });
    await repo.write('material_catalog/books/book-1', metadata());
    await repo.remove('material_catalog/books/book-1');

    expect(read).toHaveBeenCalledWith('material_catalog/books/book-1');
    expect(write).toHaveBeenCalledWith('material_catalog/books/book-1', expect.objectContaining({ bookId: 'book-1' }));
    expect(remove).toHaveBeenCalledWith('material_catalog/books/book-1');
  });

  it('normalizes legacy RTDB object-shaped Book tags when reading metadata', async () => {
    const read = vi.fn(async () => ({
      ...metadata(),
      tags: {
        0: 'reading',
        1: 'ielts',
      },
    }));
    const repo = createMaterialBooksRepository({ read, write: vi.fn(), remove: vi.fn() });

    await expect(repo.readBook('book-1')).resolves.toMatchObject({
      bookId: 'book-1',
      tags: ['reading', 'ielts'],
    });
  });

  it('approves pending public Books by writing a public-safe projection after unsafe-ref checks', async () => {
    const document = createComponentStudentDocument({ sourceVersionId: 'combined-v1', descriptorRevision: 2, sha256Hex: 'a'.repeat(64),
      byteSize: 1024, physicalPageCount: 2, compositionFingerprint: 'composition-1', components: [
        { sourceKey: 'one', sourceVersionId: 'one-v1', sourceOrder: 1, ownerNodeKey: 'unit-1', localPageCount: 1, combinedStartPage: 1, combinedEndPage: 1 },
        { sourceKey: 'two', sourceVersionId: 'two-v1', sourceOrder: 2, ownerNodeKey: 'unit-1', localPageCount: 1, combinedStartPage: 2, combinedEndPage: 2 },
      ] });
    const componentSourceSet: SourceSetCandidate = { sourceStrategy: 'component_pdfs', sources: document.components.map(({ sourceKey, sourceVersionId, sourceOrder, ownerNodeKey }) => ({ sourceKey, sourceVersionId, sourceOrder, ownerNodeKey })) };
    const activation = createComponentPdfActivationReceipt({ operationId: 'activation-1', ownerId: 'teacher-1', bookId: 'book-1',
      expectedBookRevision: 3, expectedSourceSetRevision: 1, activatedAt: NOW, sourceSet: componentSourceSet,
      unitCandidates: [{ unitKey: 'unit-1', candidateId: 'candidate-1', candidateRevision: 1, manifestFingerprint: 'b'.repeat(64) }],
      activities: [], studentDocument: { sourceVersionId: document.sourceVersionId, descriptorRevision: document.descriptorRevision, descriptorFingerprint: fingerprintComponentPdfActivationValue(document) } });
    const publicRefNode = node({
      materialRefs: [
        {
          refId: materialCatalogIds.refId('ref-1'),
          materialId: 'passage-1',
          materialKind: 'reading-passage',
          snapshotVersionId: 'snapshot-1',
          titleSnapshot: 'Owner title must not be trusted',
          testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
          visibilitySnapshot: 'public',
          availability: 'available',
          updateState: 'current',
          order: 1,
          addedAt: NOW,
          addedBy: 'teacher-1',
        },
      ],
    });
    const repo = createRepo([
      metadata({
        visibility: 'public-library-pending-review',
        status: 'ready',
        bookMode: 'pdf', bookRevision: 4, sourceSetRevision: 2, sourceSet: componentSourceSet, setupActivations: [activation],
      }),
    ], {
      'book-1': [publicRefNode],
    });
    repo.readPublicMaterialSummary.mockResolvedValue({
      materialId: 'passage-1',
      ownerId: 'teacher-2',
      title: 'Public Passage Summary',
      visibility: 'public',
      materialKind: 'reading-passage',
      testTypeIds: [materialCatalogIds.testTypeId('ielts')],
      testTypeMembership: { ielts: true },
      updatedAt: NOW,
    });

    const approved = await approvePublicBook(
      'book-1',
      repo,
      { actorId: 'admin-1', actorRole: 'super_admin', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
      { reason: 'Reviewed for public library.' },
    );

    expect(approved.visibility).toBe('public-library-published');
    expect(approved).toMatchObject({ bookRevision: 4, sourceSetRevision: 2, setupActivations: [activation] });
    expect(await readMaterialBookPdfAuthority(repo, 'book-1')).toMatchObject({ bookRevision: 4, sourceSet: componentSourceSet });
    expect(repo.writes).toEqual([]);
    expect(repo.updates).toHaveLength(1);
    const projectionWrite = repo.updates[0]['material_catalog/public_book_projections/book-1'];
    expect(repo.updates[0]['material_catalog/public_book_readiness/book-1']).toBeNull();

    expect(projectionWrite).toMatchObject({
      bookId: 'book-1',
      title: 'Cambridge IELTS 18',
      approvedAt: NOW,
      approvedBy: 'admin-1',
      nodes: [
        {
          nodeId: 'node-1',
          parentNodeId: null,
          type: 'section',
          title: 'Section 1',
          order: 1,
          materialRefs: [
            {
              refId: 'ref-1',
              materialId: 'passage-1',
              materialKind: 'reading-passage',
              snapshotVersionId: 'snapshot-1',
              title: 'Public Passage Summary',
              testTypeIds: ['ielts'],
              order: 1,
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(projectionWrite)).not.toContain('visibilitySnapshot');
    expect(JSON.stringify(projectionWrite)).not.toContain('addedBy');
    expect(repo.updates[0]).toMatchObject({
      'material_catalog/books/book-1': expect.objectContaining({ visibility: 'public-library-published' }),
      'material_catalog/book_indexes/by_visibility/public-library-published/book-1': expect.any(Object),
    });
  });

  it('reports refresh failure with the committed approval and preserves content revision', async () => {
    const repo = createRepo([metadata({ visibility: 'public-library-pending-review', status: 'ready', bookMode: 'pdf',
      bookRevision: 4, sourceSetRevision: 2, sourceSet })], { 'book-1': [] });
    const refresh = vi.fn(async () => {
      expect((await repo.readBook('book-1'))?.visibility).toBe('public-library-published');
      throw new Error('backend unavailable');
    });
    const error = await approvePublicBook('book-1', { ...repo, refreshPublicReadiness: refresh },
      { actorId: 'admin-1', actorRole: 'super_admin', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
      { reason: 'Approved PDF.' }).catch((value) => value);
    expect(error).toBeInstanceOf(PublicBookReadinessRefreshError);
    expect(error.committedBook).toMatchObject({ visibility: 'public-library-published', bookRevision: 4, sourceSetRevision: 2 });
    expect(repo.updates).toHaveLength(1);
    expect(refresh).toHaveBeenCalledWith('book-1');
  });

  it('approves ready Books when RTDB omits empty node fields', async () => {
    const assertNoUndefined = (value: unknown, path = 'value'): void => {
      if (value === undefined) {
        throw new Error(`undefined write at ${path}`);
      }

      if (!value || typeof value !== 'object') {
        return;
      }

      Object.entries(value).forEach(([key, entry]) => {
        assertNoUndefined(entry, `${path}.${key}`);
      });
    };
    const read = vi.fn(async (path: string) => {
      if (path === 'material_catalog/books/book-1') {
        return metadata({
          visibility: 'public-library-pending-review',
          status: 'ready',
          subtitle: undefined,
          publisher: undefined,
          series: undefined,
          coverUrl: undefined,
        });
      }

      if (path === 'material_catalog/book_nodes/book-1') {
        return {
          'node-1': {
            nodeId: 'node-1',
            bookId: 'book-1',
            type: 'section',
            title: 'Section 1',
            order: 1,
            createdAt: NOW,
            updatedAt: NOW,
          },
        };
      }

      return null;
    });
    const write = vi.fn(async (_path: string, value: unknown) => {
      assertNoUndefined(value);
    });
    const remove = vi.fn();
    const repo = createMaterialBooksRepository({ read, write, remove });

    await expect(approvePublicBook(
      'book-1',
      repo,
      { actorId: 'admin-1', actorRole: 'super_admin', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
      { reason: 'Reviewed for public library.' },
    )).resolves.toMatchObject({ visibility: 'public-library-published' });

    expect(write).toHaveBeenCalledWith(
      'material_catalog/public_book_projections/book-1',
      expect.objectContaining({
        nodes: [
          expect.objectContaining({
            nodeId: 'node-1',
            parentNodeId: null,
            materialRefs: [],
          }),
        ],
      }),
    );
  });

  it('normalizes RTDB-omitted empty public projection arrays on read', async () => {
    const read = vi.fn(async (path: string) => {
      if (path === 'material_catalog/public_book_projections/book-1') {
        return {
          bookId: 'book-1',
          title: 'Public Book',
          testTypeIds: ['ielts'],
          visibility: 'public-library-published',
          status: 'ready',
          updatedAt: NOW,
          approvedAt: NOW,
          approvedBy: 'admin-1',
          nodes: [
            {
              nodeId: 'node-1',
              type: 'section',
              title: 'Section 1',
              order: 1,
            },
          ],
        };
      }

      return null;
    });
    const repo = createMaterialBooksRepository({
      read,
      write: vi.fn(),
      remove: vi.fn(),
    });

    await expect(repo.readPublicBookProjection?.('book-1')).resolves.toMatchObject({
      authors: [],
      tags: [],
      nodes: [
        {
          nodeId: 'node-1',
          parentNodeId: null,
          materialRefs: [],
        },
      ],
    });
  });

  it('blocks public Book approval for non-admin actors and unsafe refs', async () => {
    const unsafeNode = node({
      materialRefs: [
        {
          refId: materialCatalogIds.refId('ref-private'),
          materialId: 'private-passage',
          materialKind: 'reading-passage',
          snapshotVersionId: 'snapshot-private',
          titleSnapshot: 'Private Passage',
          testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
          visibilitySnapshot: 'private',
          availability: 'available',
          updateState: 'current',
          order: 1,
          addedAt: NOW,
          addedBy: 'teacher-1',
        },
      ],
    });
    const repo = createRepo([
      metadata({
        visibility: 'public-library-pending-review',
        status: 'ready',
      }),
    ], {
      'book-1': [unsafeNode],
    });

    await expect(
      approvePublicBook(
        'book-1',
        repo,
        { actorId: 'teacher-1', actorRole: 'teacher', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
        { reason: 'Not allowed.' },
      ),
    ).rejects.toThrow(/super_admin/i);

    await expect(
      approvePublicBook(
        'book-1',
        repo,
        { actorId: 'admin-1', actorRole: 'super_admin', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
        { reason: 'Unsafe.' },
      ),
    ).rejects.toThrow(/public-safe/i);
    expect(repo.writes.some((write) => write.path === 'material_catalog/public_book_projections/book-1')).toBe(false);
  });

  it('records reject and return-to-private public review decisions and removes public projection', async () => {
    const repo = createRepo([
      metadata({
        visibility: 'public-library-published',
        status: 'ready',
        bookMode: 'pdf', bookRevision: 4, sourceSetRevision: 2, sourceSet,
      }),
    ]);

    const rejected = await rejectPublicBookReview(
      'book-1',
      'Contains outdated material refs.',
      repo,
      { actorId: 'admin-1', actorRole: 'super_admin', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
    );

    expect(rejected.visibility).toBe('public-library-rejected');
    expect(rejected).toMatchObject({ bookRevision: 4, sourceSetRevision: 2, sourceSet, status: 'ready' });
    expect(rejected.publicReview).toMatchObject({
      status: 'rejected',
      reason: 'Contains outdated material refs.',
      reviewedBy: 'admin-1',
      reviewedAt: NOW,
    });
    expect(repo.removals).toContain('material_catalog/public_book_projections/book-1');

    const returned = await returnPublicBookToPrivate(
      'book-1',
      'Owner should revise metadata.',
      repo,
      { actorId: 'admin-1', actorRole: 'super_admin', testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES, now: () => NOW },
    );

    expect(returned.visibility).toBe('private');
    expect(returned).toMatchObject({ bookRevision: 4, sourceSetRevision: 2, sourceSet, status: 'ready' });
    expect(returned.publicReview).toMatchObject({
      status: 'returned-private',
      reason: 'Owner should revise metadata.',
      reviewedBy: 'admin-1',
      reviewedAt: NOW,
    });
    expect(repo.removals.filter((path) => path === 'material_catalog/public_book_projections/book-1')).toHaveLength(2);
  });

  it('archives an unactivated private PDF draft-empty Book with 0/0 revisions and matches RTDB validation/cleanup rules', async () => {
    const draftPdfBook = metadata({
      bookId: materialCatalogIds.bookId('book-pdf-draft'),
      bookMode: 'pdf',
      title: 'Collins English for Life - Upper-intermediate B2+: Listening',
      authors: ['Ian Badger'],
      primaryTestTypeId: materialCatalogIds.testTypeId('ielts'),
      testTypeIds: [
        materialCatalogIds.testTypeId('ielts'),
        materialCatalogIds.testTypeId('cefr'),
      ],
      visibility: 'private',
      status: 'draft-empty',
      bookRevision: 0,
      sourceSetRevision: 0,
    });
    const repo = createRepo([draftPdfBook]);

    const archived = await updateBookMetadata('book-pdf-draft', { status: 'archived' }, repo, {
      actorId: 'teacher-1',
      actorRole: 'teacher',
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
      now: () => NOW,
    });

    expect(archived).toMatchObject({
      bookId: 'book-pdf-draft',
      bookMode: 'pdf',
      status: 'archived',
      visibility: 'private',
      bookRevision: 0,
      sourceSetRevision: 0,
    });
    expect(archived.sourceSet).toBeUndefined();
    expect(archived.setupActivations).toBeUndefined();
    expect(repo.updates).toHaveLength(1);
    expect(repo.updates[0]).toMatchObject({
      'material_catalog/books/book-pdf-draft': expect.objectContaining({
        bookMode: 'pdf',
        status: 'archived',
        bookRevision: 0,
        sourceSetRevision: 0,
      }),
      'material_catalog/material_summary_indexes/v1/by_id/book-pdf-draft': expect.objectContaining({
        lifecycleState: 'archived',
        bookStatus: 'archived',
        bookMode: 'pdf',
      }),
      'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/book-pdf-draft': null,
      'material_catalog/material_summary_indexes/v1/by_visibility/private/book-pdf-draft': null,
      'material_catalog/material_summary_indexes/v1/by_material_kind/book/book-pdf-draft': null,
      'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/book/book-pdf-draft': null,
      'material_catalog/material_summary_indexes/v1/by_visibility_family/private/book/book-pdf-draft': null,
      'material_catalog/material_summary_indexes/v1/by_owner_family_type/teacher-1/book/ielts/book-pdf-draft': null,
      'material_catalog/material_summary_indexes/v1/by_owner_family_type/teacher-1/book/cefr/book-pdf-draft': null,
      'material_catalog/material_summary_indexes/v1/by_visibility_family_type/private/book/ielts/book-pdf-draft': null,
      'material_catalog/material_summary_indexes/v1/by_visibility_family_type/private/book/cefr/book-pdf-draft': null,
      'material_catalog/material_summary_indexes/v1/by_test_type/ielts/book-pdf-draft': null,
      'material_catalog/material_summary_indexes/v1/by_test_type/cefr/book-pdf-draft': null,
    });

    const rules = JSON.parse(readFileSync('database.rules.json', 'utf8')) as {
      rules: {
        material_catalog: {
          books: { $bookId: { bookRevision: { '.validate': string }; sourceSetRevision: { '.validate': string } } };
          material_summary_indexes: { v1: Record<string, unknown> };
        };
      };
    };
    const bookRules = rules.rules.material_catalog.books.$bookId;
    expect(bookRules.bookRevision['.validate']).toContain("newData.parent().child('status').val() == 'archived'");
    expect(bookRules.sourceSetRevision['.validate']).toContain("newData.parent().child('status').val() == 'archived'");
    expect(bookRules.bookRevision['.validate']).not.toContain("newData.parent().child('status').val() == 'ready'");
    expect(bookRules.sourceSetRevision['.validate']).not.toContain("newData.parent().child('status').val() == 'ready'");

    const summaryV1 = rules.rules.material_catalog.material_summary_indexes.v1 as Record<string, any>;
    const summaryCleanupRules = [
      summaryV1.by_owner.$ownerId.$materialId['.write'],
      summaryV1.by_visibility.$visibility.$materialId['.write'],
      summaryV1.by_owner_family.$ownerId.$surfaceFamily.$materialId['.write'],
      summaryV1.by_visibility_family.$visibility.$surfaceFamily.$materialId['.write'],
      summaryV1.by_owner_family_type.$ownerId.$surfaceFamily.$testTypeId.$materialId['.write'],
      summaryV1.by_visibility_family_type.$visibility.$surfaceFamily.$testTypeId.$materialId['.write'],
      summaryV1.by_material_kind.$materialKind.$materialId['.write'],
      summaryV1.by_test_type.$testTypeId.$materialId['.write'],
    ];
    for (const writeRule of summaryCleanupRules) {
      expect(writeRule).toContain(
        "root.child('material_catalog').child('books').child($materialId).child('ownerId').val() === auth.uid",
      );
    }
  });

  it('allows archiving a private Materials Book even when existing nodes have broken refs', async () => {
    const brokenNode = node({
      materialRefs: [
        {
          refId: materialCatalogIds.refId('ref-archived'),
          materialId: 'passage-archived',
          materialKind: 'reading-passage',
          snapshotVersionId: 'ver-1',
          titleSnapshot: 'Archived Passage',
          testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
          visibilitySnapshot: 'private',
          availability: 'archived',
          updateState: 'current',
          ownerIdSnapshot: 'teacher-1',
          order: 1,
          addedAt: NOW,
          addedBy: 'teacher-1',
        },
      ],
    });
    const repo = createRepo([
      metadata({
        bookMode: 'materials',
        visibility: 'private',
        status: 'needs-repair',
        hasBrokenRefs: true,
        brokenRefCount: 1,
      }),
    ], {
      'book-1': [brokenNode],
    });

    const archived = await updateBookMetadata('book-1', { status: 'archived' }, repo, {
      actorId: 'teacher-1',
      actorRole: 'teacher',
      testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
      now: () => NOW,
    });

    expect(archived).toMatchObject({
      bookId: 'book-1',
      bookMode: 'materials',
      status: 'archived',
      visibility: 'private',
    });
    expect(repo.updates).toHaveLength(1);
    expect(repo.updates[0]).toMatchObject({
      'material_catalog/books/book-1': expect.objectContaining({ status: 'archived' }),
      'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/book-1': null,
    });
  });
});

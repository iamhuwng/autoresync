import { describe, expect, it, vi } from 'vitest';
import { readingV2StoragePaths } from './readingV2StoragePaths.service';
import {
  archiveReadingV2PassageMaterial,
  getReadingV2ArchiveIndexPath,
  listArchivedReadingV2PassagesForOwner,
  restoreReadingV2PassageMaterial,
} from './readingV2PassageArchive.service';
import { getReadingV2DuplicateIndexPath } from './readingV2PassageDuplicateGuard.service';

const passage = (overrides: Record<string, unknown> = {}) => ({
  materialId: 'passage-1',
  ownerId: 'teacher-1',
  title: 'Academic Reading Test 1 - Passage 2',
  visibility: 'private',
  materialKind: 'reading-passage',
  testTypeIds: ['ielts'],
  sourceFullTestId: 'full-test-1',
  updatedAt: '2026-06-01T00:00:00.000Z',
  currentVersionId: 'snapshot-1',
  publishedSnapshotVersionId: 'snapshot-1',
  questionCount: 13,
  ...overrides,
});

const activeIndexPaths = [
  'material_catalog/material_indexes/by_owner/teacher-1/passage-1',
  'material_catalog/material_indexes/by_visibility/private/passage-1',
  'material_catalog/material_indexes/by_material_kind/reading-passage/passage-1',
  'material_catalog/material_indexes/by_test_type/ielts/passage-1',
  'material_catalog/material_indexes/by_source_full_test/full-test-1/passage-1',
] as const;

const activeIndexReadMap = (): Record<string, unknown> =>
  Object.fromEntries(activeIndexPaths.map((path) => [
    path,
    {
      materialId: 'passage-1',
      ownerId: 'teacher-1',
      title: 'Academic Reading Test 1 - Passage 2',
      visibility: 'private',
      materialKind: 'reading-passage',
      updatedAt: '2026-06-01T00:00:00.000Z',
    },
  ]));

const duplicateIndexPath = getReadingV2DuplicateIndexPath('teacher-1', 'passage-1');

const duplicateIndexRow = (overrides: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  ownerId: 'teacher-1',
  passageMaterialId: 'passage-1',
  currentVersionId: 'snapshot-1',
  title: 'Academic Reading Test 1 - Passage 2',
  state: 'published',
  visibility: 'private',
  source: { sourceFullTestId: 'full-test-1' },
  testType: { primaryTestTypeId: 'ielts', testTypeIds: ['ielts'] },
  questionCount: 13,
  updatedAt: '2026-06-01T00:00:00.000Z',
  bodyShingleSize: 5,
  questionShingleSize: 3,
  bodyShingleHashes: ['a'.repeat(64)],
  questionShingleHashes: ['b'.repeat(64)],
  ...overrides,
});

const lifecyclePreflightReadMap = (state: 'published' | 'archived' = 'published') => ({
  [readingV2StoragePaths.materialMetadata('passage-1')]: {
    materialId: 'passage-1',
    ownerId: 'teacher-1',
    materialKind: 'reading-passage',
    publishedSnapshotVersionId: 'snapshot-1',
    materialRevision: 1,
    state,
  },
  [readingV2StoragePaths.readingPassageMaterials('passage-1')]: {
    passageMaterialId: 'passage-1',
    ownerId: 'teacher-1',
    publishedSnapshotVersionId: 'snapshot-1',
    materialRevision: 1,
    state,
  },
});

const repository = (readMap: Record<string, unknown> = {}) => {
  const writes: Array<{ path: string; value: unknown }> = [];
  const removes: string[] = [];
  const updates: Record<string, unknown>[] = [];

  return {
    writes,
    removes,
    updates,
    adapter: {
      read: vi.fn(async (path: string) => readMap[path] ?? null),
      write: vi.fn(async (path: string, value: unknown) => {
        writes.push({ path, value });
      }),
      remove: vi.fn(async (path: string) => {
        removes.push(path);
      }),
      update: vi.fn(async (payload: Record<string, unknown>) => {
        updates.push(payload);
      }),
    },
  };
};

describe('readingV2PassageArchive.service', () => {
  it('archives with one atomic update that includes the append-only audit event', async () => {
    const repo = repository(lifecyclePreflightReadMap());

    await archiveReadingV2PassageMaterial({
      actorUserId: 'teacher-1',
      actorRole: 'teacher',
      passage: passage(),
      repository: repo.adapter,
      now: '2026-06-02T00:00:00.000Z',
      correlationId: 'corr-archive-atomic',
      sourceFeatureId: 'teacher_materials_reading_passage_archive',
      sourceRoute: '/lobby',
      usageSummary: {
        usedElsewhere: true,
        usageCategories: ['master'],
      },
    });

    expect(repo.adapter.update).toHaveBeenCalledTimes(1);
    expect(repo.adapter.write).not.toHaveBeenCalled();
    expect(repo.adapter.remove).not.toHaveBeenCalled();
    expect(repo.updates[0]).toEqual(expect.objectContaining({
      [`${readingV2StoragePaths.materialMetadata('passage-1')}/state`]: 'archived',
      [getReadingV2ArchiveIndexPath('teacher-1', 'passage-1')]: expect.objectContaining({
        materialId: 'passage-1',
        archivedAt: '2026-06-02T00:00:00.000Z',
      }),
      'tests/passage-1': null,
      'material_catalog/material_indexes/by_owner/teacher-1/passage-1': null,
    }));
    expect(Object.keys(repo.updates[0] ?? {})).toEqual(expect.arrayContaining([
      expect.stringMatching(/^reading_v2\/audit_events\/corr-archive-atomic:reading_passage_archived:passage-1:/),
    ]));
  });

  it('sanitizes audit event paths when correlation ids include RTDB-forbidden timestamp characters', async () => {
    const repo = repository(lifecyclePreflightReadMap());

    await archiveReadingV2PassageMaterial({
      actorUserId: 'teacher-1',
      actorRole: 'teacher',
      passage: passage(),
      repository: repo.adapter,
      now: '2026-07-08T03:51:03.964Z',
      correlationId: 'teacher-1:passage-1:2026-07-08T03:51:03.964Z',
      sourceFeatureId: 'teacher_materials_reading_passage_archive',
      sourceRoute: '/lobby',
    });

    const auditPath = Object.keys(repo.updates[0] ?? {})
      .find((path) => path.startsWith('reading_v2/audit_events/'));

    expect(auditPath).toBeDefined();
    expect(auditPath).toContain('2026-07-08T03:51:03-964Z');
    expect(auditPath?.replace('reading_v2/audit_events/', '')).not.toMatch(/[.#$[\]/]/);
  });

  it('archives owned passages, writes a lightweight archive index, audits, and preserves immutable snapshots', async () => {
    const repo = repository({
      ...lifecyclePreflightReadMap(),
      [duplicateIndexPath]: duplicateIndexRow(),
    });

    const result = await archiveReadingV2PassageMaterial({
      actorUserId: 'teacher-1',
      actorRole: 'teacher',
      passage: passage(),
      repository: repo.adapter,
      now: '2026-06-02T00:00:00.000Z',
      correlationId: 'corr-archive-1',
      sourceFeatureId: 'teacher_materials_reading_passage_archive',
      sourceRoute: '/lobby',
      usageSummary: {
        usedElsewhere: true,
        usageCategories: ['master', 'book'],
      },
    });

    expect(repo.adapter.update).toHaveBeenCalledTimes(1);
    expect(repo.updates[0]).toEqual(expect.objectContaining({
      [`${readingV2StoragePaths.materialMetadata('passage-1')}/state`]: 'archived',
      [`${readingV2StoragePaths.readingPassageMaterials('passage-1')}/state`]: 'archived',
      [getReadingV2ArchiveIndexPath('teacher-1', 'passage-1')]: expect.objectContaining({
        materialId: 'passage-1',
        ownerId: 'teacher-1',
        title: 'Academic Reading Test 1 - Passage 2',
        currentVersionId: 'snapshot-1',
        questionCount: 13,
        archivedAt: '2026-06-02T00:00:00.000Z',
        hasBrokenRefs: true,
      }),
      'material_catalog/material_indexes/by_owner/teacher-1/passage-1': null,
      'material_catalog/material_indexes/by_visibility/private/passage-1': null,
      'material_catalog/material_indexes/by_material_kind/reading-passage/passage-1': null,
      'material_catalog/material_indexes/by_test_type/ielts/passage-1': null,
      'material_catalog/material_indexes/by_source_full_test/full-test-1/passage-1': null,
      [duplicateIndexPath]: expect.objectContaining({
        passageMaterialId: 'passage-1',
        state: 'archived',
        updatedAt: '2026-06-02T00:00:00.000Z',
      }),
    }));
    expect(Object.entries(repo.updates[0] ?? {})).toEqual(expect.arrayContaining([
      [
        expect.stringMatching(/^reading_v2\/audit_events\/corr-archive-1:reading_passage_archived:passage-1:/),
        expect.objectContaining({
          action: 'reading_passage_archived',
          entityType: 'reading-passage',
          entityId: 'passage-1',
          usedElsewhere: true,
          usageCategories: ['master', 'book'],
        }),
      ],
    ]));
    expect(Object.keys(repo.updates[0] ?? {}).some((path) =>
      path.includes('/published_snapshots/') || path.includes('/reading_passage_material_versions/'),
    )).toBe(false);
    expect(repo.writes).toEqual([]);
    expect(repo.removes).toEqual([]);
    expect(result.changedPaths).toEqual(expect.arrayContaining([
      getReadingV2ArchiveIndexPath('teacher-1', 'passage-1'),
      'material_catalog/material_indexes/by_owner/teacher-1/passage-1',
    ]));
  });

  it('restores archived passages only when current version and projection are valid', async () => {
    const readMap = {
      ...lifecyclePreflightReadMap('archived'),
      [readingV2StoragePaths.readingPassageMaterialVersions('passage-1', 'snapshot-1')]: {
        passageMaterialId: 'passage-1',
        currentSnapshotVersionId: 'snapshot-1',
        ownerId: 'teacher-1',
      },
      [readingV2StoragePaths.studentSafeTests('passage-1', 'snapshot-1')]: {
        ownerId: 'teacher-1',
        materialId: 'passage-1',
        projectionKind: 'student-safe',
        sourceSnapshotVersionId: 'snapshot-1',
      },
      [getReadingV2ArchiveIndexPath('teacher-1', 'passage-1')]: {
        materialId: 'passage-1',
        ownerId: 'teacher-1',
        title: 'Academic Reading Test 1 - Passage 2',
        visibility: 'private',
        archivedAt: '2026-06-02T00:00:00.000Z',
        archivedBy: 'teacher-1',
        currentVersionId: 'snapshot-1',
        questionCount: 13,
      },
      [duplicateIndexPath]: duplicateIndexRow({ state: 'archived' }),
    };
    const repo = repository(readMap);

    await restoreReadingV2PassageMaterial({
      actorUserId: 'teacher-1',
      actorRole: 'teacher',
      passage: passage({ archivedAt: '2026-06-02T00:00:00.000Z' }),
      restoreVisibility: 'public',
      repository: repo.adapter,
      now: '2026-06-03T00:00:00.000Z',
      correlationId: 'corr-restore-1',
      sourceFeatureId: 'teacher_materials_reading_passage_restore',
      sourceRoute: '/lobby',
    });

    expect(repo.adapter.update).toHaveBeenCalledTimes(1);
    expect(repo.updates[0]).toEqual(expect.objectContaining({
      [`${readingV2StoragePaths.materialMetadata('passage-1')}/state`]: 'published',
      [`${readingV2StoragePaths.materialMetadata('passage-1')}/visibility`]: 'public',
      'material_catalog/material_indexes/by_visibility/public/passage-1': expect.objectContaining({
        materialId: 'passage-1',
        visibility: 'public',
      }),
      'material_catalog/material_summary_indexes/v1/by_visibility_family/public/passage/passage-1': expect.objectContaining({
        sourceSnapshotVersionId: 'snapshot-1',
        hasStudentSafeProjection: true,
      }),
      [getReadingV2ArchiveIndexPath('teacher-1', 'passage-1')]: null,
      [duplicateIndexPath]: expect.objectContaining({
        passageMaterialId: 'passage-1',
        state: 'published',
        visibility: 'public',
        updatedAt: '2026-06-03T00:00:00.000Z',
      }),
    }));
    expect(Object.entries(repo.updates[0] ?? {})).toEqual(expect.arrayContaining([
      [
        expect.stringMatching(/^reading_v2\/audit_events\/corr-restore-1:reading_passage_restored:passage-1:/),
        expect.objectContaining({
          action: 'reading_passage_restored',
        }),
      ],
    ]));
    expect(repo.writes).toEqual([]);
    expect(repo.removes).toEqual([]);
  });

  it('restores a standalone passage without adding an undefined source to the legacy indexes', async () => {
    const metadataPath = readingV2StoragePaths.materialMetadata('passage-1');
    const materialPath = readingV2StoragePaths.readingPassageMaterials('passage-1');
    const archivePath = getReadingV2ArchiveIndexPath('teacher-1', 'passage-1');
    const archivedRecords = lifecyclePreflightReadMap('archived');
    const repo = repository({
      [metadataPath]: { ...archivedRecords[metadataPath], title: 'Standalone Passage', testTypeIds: ['ielts'] },
      [materialPath]: { ...archivedRecords[materialPath], currentSnapshotVersionId: 'snapshot-1' },
      [readingV2StoragePaths.readingPassageMaterialVersions('passage-1', 'snapshot-1')]: {
        passageMaterialId: 'passage-1',
        ownerId: 'teacher-1',
        currentSnapshotVersionId: 'snapshot-1',
      },
      [readingV2StoragePaths.studentSafeTests('passage-1', 'snapshot-1')]: {
        materialId: 'passage-1',
        ownerId: 'teacher-1',
        projectionKind: 'student-safe',
        sourceSnapshotVersionId: 'snapshot-1',
      },
      [archivePath]: {
        materialId: 'passage-1',
        ownerId: 'teacher-1',
        title: 'Standalone Passage',
        visibility: 'private',
        archivedAt: '2026-06-02T00:00:00.000Z',
        archivedBy: 'teacher-1',
        currentVersionId: 'snapshot-1',
        questionCount: 13,
      },
    });

    await expect(restoreReadingV2PassageMaterial({
      actorUserId: 'teacher-1',
      actorRole: 'teacher',
      passage: {
        materialId: 'passage-1',
        ownerId: 'teacher-1',
        title: 'Standalone Passage',
        visibility: 'private',
        materialKind: 'reading-passage',
        testTypeIds: [],
        updatedAt: '2026-06-02T00:00:00.000Z',
      },
      restoreVisibility: 'private',
      repository: repo.adapter,
      now: '2026-06-03T00:00:00.000Z',
      correlationId: 'corr-restore-standalone',
      sourceFeatureId: 'teacher_materials_reading_passage_restore',
      sourceRoute: '/lobby',
    })).resolves.toMatchObject({ title: 'Standalone Passage' });

    expect(repo.adapter.update).toHaveBeenCalledTimes(1);
    const updates = repo.updates[0];
    expect(updates[`${metadataPath}/state`]).toBe('published');
    expect(updates[`${materialPath}/state`]).toBe('published');
    expect(updates[archivePath]).toBeNull();
    expect(updates['material_catalog/material_summary_indexes/v1/by_owner/teacher-1/passage-1']).toMatchObject({
      sourceSnapshotVersionId: 'snapshot-1',
      hasStudentSafeProjection: true,
    });
    for (const path of activeIndexPaths.filter((path) => !path.includes('/by_source_full_test/'))) {
      const row = updates[path];
      expect(row).toMatchObject({ materialId: 'passage-1', title: 'Standalone Passage' });
      expect(row).not.toHaveProperty('sourceFullTestId');
    }
    expect(Object.keys(updates).some((path) => path.includes('/by_source_full_test/'))).toBe(false);
  });

  it('skips missing active-index and duplicate-index cleanup writes on archive retry preflight', async () => {
    const repo = repository({
      ...lifecyclePreflightReadMap('archived'),
      [getReadingV2ArchiveIndexPath('teacher-1', 'passage-1')]: {
        materialId: 'passage-1',
        ownerId: 'teacher-1',
        title: 'Academic Reading Test 1 - Passage 2',
        visibility: 'private',
        archivedAt: '2026-06-02T00:00:00.000Z',
        archivedBy: 'teacher-1',
        currentVersionId: 'snapshot-1',
        questionCount: 13,
      },
    });

    await archiveReadingV2PassageMaterial({
      actorUserId: 'teacher-1',
      actorRole: 'teacher',
      passage: passage(),
      repository: repo.adapter,
      now: '2026-06-02T00:00:00.000Z',
      correlationId: 'corr-archive-retry',
      sourceFeatureId: 'teacher_materials_reading_passage_archive',
      sourceRoute: '/lobby',
      usageSummary: {
        usedElsewhere: false,
        usageCategories: [],
      },
    });

    activeIndexPaths.forEach((path) => {
      expect(repo.updates[0]).not.toHaveProperty(path);
    });
    expect(repo.updates[0]).not.toHaveProperty(duplicateIndexPath);
    expect(repo.updates[0]).toEqual(expect.objectContaining({
      [`${readingV2StoragePaths.materialMetadata('passage-1')}/state`]: 'archived',
      [getReadingV2ArchiveIndexPath('teacher-1', 'passage-1')]: expect.objectContaining({
        materialId: 'passage-1',
      }),
    }));
  });

  it('skips missing archive-index delete on restore retry preflight', async () => {
    const repo = repository({
      ...lifecyclePreflightReadMap('archived'),
      [readingV2StoragePaths.readingPassageMaterialVersions('passage-1', 'snapshot-1')]: {
        passageMaterialId: 'passage-1',
        currentSnapshotVersionId: 'snapshot-1',
        ownerId: 'teacher-1',
      },
      [readingV2StoragePaths.studentSafeTests('passage-1', 'snapshot-1')]: {
        ownerId: 'teacher-1',
        materialId: 'passage-1',
        projectionKind: 'student-safe',
        sourceSnapshotVersionId: 'snapshot-1',
      },
    });

    await restoreReadingV2PassageMaterial({
      actorUserId: 'teacher-1',
      actorRole: 'teacher',
      passage: passage({ archivedAt: '2026-06-02T00:00:00.000Z' }),
      restoreVisibility: 'private',
      repository: repo.adapter,
      now: '2026-06-03T00:00:00.000Z',
      correlationId: 'corr-restore-retry',
      sourceFeatureId: 'teacher_materials_reading_passage_restore',
      sourceRoute: '/lobby',
    });

    expect(repo.updates[0]).not.toHaveProperty(getReadingV2ArchiveIndexPath('teacher-1', 'passage-1'));
    expect(repo.updates[0]).not.toHaveProperty(duplicateIndexPath);
    expect(repo.updates[0]).toEqual(expect.objectContaining({
      [`${readingV2StoragePaths.materialMetadata('passage-1')}/state`]: 'published',
      'material_catalog/material_indexes/by_owner/teacher-1/passage-1': expect.objectContaining({
        materialId: 'passage-1',
      }),
    }));
  });

  it('rejects restore when current projection is missing and rejects non-owner actions', async () => {
    const repo = repository({
      ...lifecyclePreflightReadMap('archived'),
      [readingV2StoragePaths.readingPassageMaterialVersions('passage-1', 'snapshot-1')]: {
        passageMaterialId: 'passage-1',
        currentSnapshotVersionId: 'snapshot-1',
        ownerId: 'teacher-1',
      },
    });

    await expect(restoreReadingV2PassageMaterial({
      actorUserId: 'teacher-1',
      actorRole: 'teacher',
      passage: passage(),
      restoreVisibility: 'private',
      repository: repo.adapter,
      correlationId: 'corr-restore-2',
      sourceFeatureId: 'teacher_materials_reading_passage_restore',
      sourceRoute: '/lobby',
    })).rejects.toThrow(/student-safe projection/);

    await expect(archiveReadingV2PassageMaterial({
      actorUserId: 'teacher-2',
      actorRole: 'teacher',
      passage: passage(),
      repository: repo.adapter,
      correlationId: 'corr-archive-2',
      sourceFeatureId: 'teacher_materials_reading_passage_archive',
      sourceRoute: '/lobby',
    })).rejects.toThrow(/owner/);
  });

  it.each([
    ['another canonical passage', 'record', { passageMaterialId: 'unrelated' }, /archived Reading Passage/],
    ['another owner', 'metadata', { ownerId: 'other-teacher' }, /publication base/],
    ['an active source', 'metadata', { state: 'published' }, /metadata disagree/],
    ['another passage version', 'version', { passageMaterialId: 'unrelated' }, /matching current version/],
    ['a projection from the old pin', 'projection', { sourceSnapshotVersionId: 'snapshot-old' }, /matching student-safe projection/],
  ] as const)('rejects %s when resolving the source head', async (_label, target, changes, expectedError) => {
    const metadataPath = readingV2StoragePaths.materialMetadata('passage-1');
    const recordPath = readingV2StoragePaths.readingPassageMaterials('passage-1');
    const versionPath = readingV2StoragePaths.readingPassageMaterialVersions('passage-1', 'snapshot-1');
    const projectionPath = readingV2StoragePaths.studentSafeTests('passage-1', 'snapshot-1');
    const paths = { metadata: metadataPath, record: recordPath, version: versionPath, projection: projectionPath };
    const records = {
      ...lifecyclePreflightReadMap('archived'),
      [versionPath]: { passageMaterialId: 'passage-1', currentSnapshotVersionId: 'snapshot-1', ownerId: 'teacher-1' },
      [projectionPath]: { materialId: 'passage-1', sourceSnapshotVersionId: 'snapshot-1', ownerId: 'teacher-1', projectionKind: 'student-safe' },
    };
    const repo = repository({ ...records, [paths[target]]: { ...records[paths[target]], ...changes } });

    await expect(restoreReadingV2PassageMaterial({
      actorUserId: 'teacher-1',
      actorRole: 'teacher',
      passage: passage({ currentVersionId: undefined, publishedSnapshotVersionId: undefined }),
      restoreVisibility: 'private',
      repository: repo.adapter,
      correlationId: 'corr-restore-source',
      sourceFeatureId: 'teacher_materials_reading_passage_restore',
      sourceRoute: '/lobby',
    })).rejects.toThrow(expectedError);
    expect(repo.adapter.update).not.toHaveBeenCalled();
  });

  it('lists archived passages from the owner-scoped archive index without canonical payloads', async () => {
    const rows = await listArchivedReadingV2PassagesForOwner({
      ownerId: 'teacher-1',
      reader: {
        listArchiveRows: vi.fn(async () => [
          {
            materialId: 'passage-1',
            ownerId: 'teacher-1',
            title: 'Archived passage',
            source: 'Test 1',
            testType: 'IELTS',
            visibility: 'private',
            archivedAt: '2026-06-02T00:00:00.000Z',
            archivedBy: 'teacher-1',
            currentVersionId: 'snapshot-1',
            questionCount: 13,
            hasBrokenRefs: true,
          },
        ]),
      },
    });

    expect(rows).toEqual([
      expect.objectContaining({
        materialId: 'passage-1',
        ownerId: 'teacher-1',
        hasBrokenRefs: true,
      }),
    ]);
    expect(JSON.stringify(rows)).not.toContain('answerKey');
    expect(JSON.stringify(rows)).not.toContain('document');
  });
});

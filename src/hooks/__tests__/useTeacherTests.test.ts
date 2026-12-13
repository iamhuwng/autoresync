import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { toast } from '../../components/modern/ToastNotification';

const values = new Map<string, unknown>();
type QueryTarget = { path?: string; constraints?: Array<{ kind: string; value?: string | number; key?: string }> };
const mockGet = vi.fn(async (target: QueryTarget) => {
  const path = target.path ?? '';
  let value = values.get(path);
  if (target.constraints?.length && value && typeof value === 'object') {
    const cursor = target.constraints.find((constraint) => constraint.kind === 'endBefore');
    const limit = target.constraints.find((constraint) => constraint.kind === 'limitToLast');
    const entries = Object.entries(value).sort(([leftKey, left], [rightKey, right]) => {
      const a = (left as { updatedAt: string }).updatedAt;
      const b = (right as { updatedAt: string }).updatedAt;
      return a < b ? -1 : a > b ? 1 : leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
    }).filter(([key, row]) => !cursor ||
      (row as { updatedAt: string }).updatedAt < cursor.value! ||
      ((row as { updatedAt: string }).updatedAt === cursor.value && key < cursor.key!));
    value = Object.fromEntries(entries.slice(-(limit?.value as number ?? entries.length)));
  }
  return {
    exists: () => value !== undefined && value !== null,
    val: () => value,
  };
});
const mockUpdate = vi.fn().mockResolvedValue(undefined);
const unsubscribe = vi.fn();
let realtimeSuccess: (() => void) | undefined;
let realtimeError: ((error: Error) => void) | undefined;
const mockOnValue = vi.fn((
  _target: unknown,
  success: () => void,
  error: (failure: Error) => void,
) => {
  realtimeSuccess = success;
  realtimeError = error;
  return unsubscribe;
});

vi.mock('firebase/database', () => ({
  ref: (_database: unknown, path?: string) => ({ path }),
  query: (target: QueryTarget, ...constraints: QueryTarget['constraints']) => ({ ...target, constraints }),
  orderByChild: (value: string) => ({ kind: 'orderByChild', value }),
  limitToLast: (value: number) => ({ kind: 'limitToLast', value }),
  endBefore: (value: string, key: string) => ({ kind: 'endBefore', value, key }),
  get: (target: QueryTarget) => mockGet(target),
  update: (...args: unknown[]) => mockUpdate(...args),
  onValue: (...args: any[]) => mockOnValue(...args),
}));

const deleteDoc = vi.fn().mockResolvedValue(undefined);
vi.mock('firebase/firestore', () => ({
  deleteDoc: (...args: unknown[]) => deleteDoc(...args),
  doc: (_db: unknown, ...segments: string[]) => ({
    collection: segments.slice(0, -1).join('/'),
    id: segments[segments.length - 1],
    path: segments.join('/'),
  }),
}));

vi.mock('../../services/firebase', () => ({
  database: {},
  firestore: {},
}));

import { useTeacherTests } from '../test/useTeacherTests';
import { useMaterialSelection } from '../test/useMaterialSelection';
import { buildMaterialsBulkSelection } from '../../pages/teacher-materials/materialsBulkSelection';

const summary = (overrides: Record<string, unknown> = {}) =>
  Object.fromEntries(Object.entries({
    schemaVersion: 1,
    materialId: 'material-1',
    producerId: 'generic-test',
    materialKind: 'full-test',
    surfaceFamily: 'assessment',
    ownerId: 'teacher-1',
    title: 'Material',
    visibility: 'private',
    lifecycleState: 'active',
    skillId: 'reading',
    testTypeIds: ['ielts'],
    tags: ['material'],
    updatedAt: '2026-07-07T00:00:00.000Z',
    ...overrides,
  }).filter(([, value]) => value !== undefined));

function seedPagedAssessments() {
  values.set('material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
    Object.fromEntries(Array.from({ length: 27 }, (_, index) => {
      const materialId = `item-${String(index).padStart(2, '0')}`;
      return [materialId, summary({ materialId })];
    })));
}

describe('useTeacherTests universal material summaries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    values.clear();
    realtimeSuccess = undefined;
    realtimeError = undefined;
  });

  it('loads owned test material kinds from the universal index without passages or books', async () => {
    values.set(
      'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
      {
        'material-1': summary(),
        'public-test': summary({
          materialId: 'public-test',
          visibility: 'public',
        }),
        'writing-1': summary({
          materialId: 'writing-1',
          producerId: 'writing',
          materialKind: 'writing-prompt',
          skillId: 'writing',
        }),
        'thcs-1': summary({
          materialId: 'thcs-1',
          producerId: 'thcs-thpt',
          materialKind: 'thcs-thpt-test',
          skillId: 'thcs',
          testTypeIds: ['thcs-thpt'],
        }),
        'listening-1': summary({
          materialId: 'listening-1',
          producerId: 'listening',
          materialKind: 'listening-part',
          skillId: 'listening',
        }),
      },
    );

    values.set('material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/book', {
      'book-1': summary({ materialId: 'book-1', producerId: 'material-book', materialKind: 'book', surfaceFamily: 'book' }),
    });
    values.set('material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/passage', {
      'passage-1': summary({ materialId: 'passage-1', producerId: 'reading-v2-passage', materialKind: 'reading-passage', surfaceFamily: 'passage' }),
    });

    const { result } = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
      realtime: false,
    }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.tests.map((row) => row.materialKind)).toEqual(expect.arrayContaining([
      'full-test',
      'listening-part',
      'thcs-thpt-test',
      'writing-prompt',
    ]));
    expect(result.current.tests.map((row) => row.materialKind)).not.toContain('book');
    expect(result.current.tests.map((row) => row.materialKind)).not.toContain('reading-passage');
    expect(result.current.tests.map((row) => row.materialId)).toEqual(expect.arrayContaining([
      'material-1',
      'public-test',
      'writing-1',
      'thcs-1',
      'listening-1',
    ]));
    expect(result.current.tests.map((row) => row.visibility).sort()).toEqual([
      'private',
      'private',
      'private',
      'private',
      'public',
    ]);
    expect(result.current.error).toBeNull();
    expect(mockGet).toHaveBeenCalledWith(expect.objectContaining({
      path: 'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
    }));
    expect(mockGet.mock.calls.map(([target]) => target.path)).toEqual([
      'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
    ]);
  });

  it('keeps My Content owned-only even when other teachers have public tests', async () => {
    values.set(
      'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
      {
        'owned-thcs': summary({
          materialId: 'owned-thcs',
          producerId: 'thcs-thpt',
          materialKind: 'thcs-thpt-test',
          skillId: 'thcs',
          testTypeIds: ['thcs-thpt'],
        }),
      },
    );
    values.set(
      'material_catalog/material_summary_indexes/v1/by_visibility_family/public/assessment',
      {
        'other-public-thcs': summary({
          materialId: 'other-public-thcs',
          ownerId: 'teacher-2',
          producerId: 'thcs-thpt',
          materialKind: 'thcs-thpt-test',
          skillId: 'thcs',
          testTypeIds: ['thcs-thpt'],
          visibility: 'public',
        }),
      },
    );

    const { result } = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
      realtime: false,
    }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.tests.map((row) => row.materialId)).toEqual(['owned-thcs']);
    expect(result.current.tests.map((row) => row.ownerId)).toEqual(['teacher-1']);
    expect(mockGet).toHaveBeenCalledWith(expect.objectContaining({
      path: 'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
    }));
    expect(mockGet).not.toHaveBeenCalledWith(expect.objectContaining({
      path: 'material_catalog/material_summary_indexes/v1/by_visibility_family/public/assessment',
    }));
  });

  it('preserves Reading V2 readiness fields so My Content rows can be assigned', async () => {
    values.set(
      'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
      {
        'reading-v2-full': summary({
          materialId: 'reading-v2-full',
          producerId: 'reading-v2-full-test',
          materialKind: 'full-test',
          skillId: 'reading',
          questionCount: 40,
          sourceSnapshotVersionId: 'snapshot-v2',
          hasStudentSafeProjection: true,
          deliveryProjectionReady: true,
          studentSafeProjectionReady: true,
          passageRefCount: 3,
        }),
      },
    );

    const { result } = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
      realtime: false,
    }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.tests).toHaveLength(1);
    expect(result.current.tests[0]).toMatchObject({
      id: 'reading-v2-full',
      deliveryEngine: 'reading-v2',
      questionCount: 40,
      publishedSnapshotVersionId: 'snapshot-v2',
      hasStudentSafeProjection: true,
      deliveryProjectionReady: true,
      studentSafeProjectionReady: true,
      passageRefCount: 3,
      metadata: {
        hasStudentSafeProjection: true,
        deliveryProjectionReady: true,
        studentSafeProjectionReady: true,
        passageRefCount: 3,
      },
    });
    expect(result.current.error).toBeNull();
  });

  it('loads Public Library from the public summary index', async () => {
    values.set(
      'material_catalog/material_summary_indexes/v1/by_visibility_family/public/assessment',
      {
        'material-1': summary({ visibility: 'public' }),
      },
    );
    const { result } = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
      contentFilter: 'public',
      realtime: false,
    }));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.tests).toHaveLength(1);
    expect(result.current.tests[0].ownerId).toBe('teacher-1');
  });

  it('surfaces malformed rows and missing owner instead of believable empties', async () => {
    values.set(
      'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
      { malformed: { title: 'Missing contract', updatedAt: '2026-07-07T00:00:00.000Z' } },
    );
    const malformed = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
      realtime: false,
    }));
    await waitFor(() => expect(malformed.result.current.loading).toBe(false));
    expect(malformed.result.current.error).toMatch(/shared listing contract/i);
    malformed.unmount();

    const missingOwner = renderHook(() => useTeacherTests({ realtime: false }));
    await waitFor(() => expect(missingOwner.result.current.loading).toBe(false));
    expect(missingOwner.result.current.error).toMatch(/authenticated owner/i);
  });

  it('clears stale rows when a new material scope fails to load', async () => {
    values.set(
      'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
      { 'material-1': summary() },
    );
    values.set(
      'material_catalog/material_summary_indexes/v1/by_visibility_family/public/assessment',
      { malformed: { title: 'Missing contract', updatedAt: '2026-07-07T00:00:00.000Z' } },
    );

    const { result, rerender } = renderHook(
      ({ contentFilter }: { contentFilter: 'my' | 'public' }) => useTeacherTests({
        ownerId: 'teacher-1',
        contentFilter,
        realtime: false,
      }),
      { initialProps: { contentFilter: 'my' as 'my' | 'public' } },
    );

    await waitFor(() => expect(result.current.tests).toHaveLength(1));
    rerender({ contentFilter: 'public' });
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toMatch(/shared listing contract/i);
    expect(result.current.tests).toEqual([]);
    expect(result.current.loadedScope).toBeNull();
  });

  it('surfaces realtime listener failures and unsubscribes', async () => {
    values.set(
      'material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
      { 'material-1': summary() },
    );
    const { result, unmount } = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
    }));
    await waitFor(() => expect(mockOnValue).toHaveBeenCalledOnce());
    await waitFor(() => expect(result.current.tests).toHaveLength(1));

    act(() => realtimeError?.(new Error('Permission denied')));
    expect(result.current.error).toBe('Permission denied');
    expect(result.current.tests).toEqual([]);
    expect(result.current.loadedScope).toBeNull();
    unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('loads bounded pages without repeating tied-timestamp rows', async () => {
    seedPagedAssessments();
    const { result } = renderHook(() => useTeacherTests({ ownerId: 'teacher-1', realtime: false }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tests).toHaveLength(25);
    expect(result.current.hasMore).toBe(true);
    expect(mockGet).toHaveBeenCalledWith(expect.objectContaining({
      constraints: expect.arrayContaining([{ kind: 'limitToLast', value: 26 }]),
    }));

    await act(async () => result.current.loadMore());
    expect(result.current.tests.map((row) => row.materialId)).toHaveLength(27);
    expect(new Set(result.current.tests.map((row) => row.materialId)).size).toBe(27);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.loadingMore).toBe(false);
    expect(mockGet).toHaveBeenLastCalledWith(expect.objectContaining({
      constraints: expect.arrayContaining([expect.objectContaining({
        kind: 'endBefore', key: 'item-02',
      })]),
    }));
  });

  it('ignores continuation during realtime refresh and can continue after an unchanged page returns', async () => {
    seedPagedAssessments();
    const { result } = renderHook(() => useTeacherTests({ ownerId: 'teacher-1' }));
    await waitFor(() => expect(mockOnValue).toHaveBeenCalledOnce());
    act(() => realtimeSuccess?.());
    const readPage = mockGet.getMockImplementation()!;
    let finishRefresh!: () => void;
    mockGet.mockImplementationOnce((target) => new Promise((resolve) => {
      finishRefresh = () => resolve(readPage(target));
    }));
    act(() => realtimeSuccess?.());

    await act(async () => result.current.loadMore());
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(result.current.loadingMore).toBe(false);
    await act(async () => finishRefresh());
    expect(result.current.tests).toHaveLength(25);
    expect(result.current.hasMore).toBe(true);

    await act(async () => result.current.loadMore());
    expect(result.current.tests).toHaveLength(27);
  });

  it('retains the loaded assessments and retries the same cursor after a transient failure', async () => {
    seedPagedAssessments();
    const announceError = vi.spyOn(toast, 'error').mockReturnValue('test-toast');
    try {
      const { result } = renderHook(() => useTeacherTests({ ownerId: 'teacher-1', realtime: false }));
      await waitFor(() => expect(result.current.tests).toHaveLength(25));
      const loadedTests = result.current.tests;
      mockGet.mockRejectedValueOnce(new Error('Connection interrupted'));

      await act(async () => result.current.loadMore());
      const failedQuery = mockGet.mock.lastCall?.[0];
      expect(announceError).toHaveBeenCalledExactlyOnceWith('Could not load more assessments. Scroll down to retry.');
      expect(result.current.tests).toBe(loadedTests);
      expect(result.current.loadedScope).toBe('owned');
      expect(result.current.hasMore).toBe(true);
      expect(result.current.error).toBeNull();
      expect(result.current.loadingMore).toBe(false);

      await act(async () => result.current.loadMore());
      expect(mockGet).toHaveBeenLastCalledWith(failedQuery);
      expect(new Set(result.current.tests.map((row) => row.id)).size).toBe(27);
      expect(result.current.hasMore).toBe(false);
    } finally {
      announceError.mockRestore();
    }
  });

  it('clears loaded assessments if continuation loses permission', async () => {
    seedPagedAssessments();
    const { result } = renderHook(() => useTeacherTests({ ownerId: 'teacher-1', realtime: false }));
    await waitFor(() => expect(result.current.tests).toHaveLength(25));
    mockGet.mockRejectedValueOnce(new Error('PERMISSION_DENIED: Permission denied'));

    await act(async () => result.current.loadMore());
    expect(result.current.tests).toEqual([]);
    expect(result.current.loadedScope).toBeNull();
    expect(result.current.hasMore).toBe(false);
    expect(result.current.error).toMatch(/permission denied/i);
  });

  it('keeps a failed bulk delete selected on a loaded page through realtime and Load More', async () => {
    const ownerId = 'teacher-1';
    const successId = 'item-54';
    const failureId = 'item-07';
    const index = Object.fromEntries(Array.from({ length: 55 }, (_, number) => {
      const materialId = `item-${String(number).padStart(2, '0')}`;
      return [materialId, summary({ materialId })];
    }));
    values.set('material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment', index);
    for (const id of [successId, failureId]) {
      values.set(`tests/${id}`, {
        title: id, ownerId, testType: 'IELTS', skill: 'Reading', updatedAt: index[id].updatedAt,
      });
    }
    mockUpdate.mockImplementation(async (_target, writes) => {
      if (`tests/${failureId}` in writes) throw new Error('Permission denied');
      delete index[successId];
      realtimeSuccess?.();
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const { result } = renderHook(() => {
        const assessments = useTeacherTests({ ownerId });
        const selection = useMaterialSelection({
          ownerId, collection: 'my', tests: assessments.tests, drafts: [], passages: [], books: [],
        });
        const { actions } = buildMaterialsBulkSelection({
          collection: 'my', ownerId, role: 'teacher', selected: selection.selectedActiveMaterials,
        }, {
          assessments: {
            assign: vi.fn(), deleteOne: vi.fn(), deleteConfirmed: assessments.deleteTest,
            removeConfirmed: assessments.removeConfirmed, refresh: assessments.refresh,
          },
          drafts: undefined, passages: undefined, books: undefined,
          setSelectedIds: selection.setSelectedMaterialIds, trackAction: vi.fn(),
        });
        return { assessments, selection, actions };
      });
      await waitFor(() => expect(mockOnValue).toHaveBeenCalledOnce());
      act(() => realtimeSuccess?.());
      await act(async () => result.current.assessments.loadMore());
      expect(result.current.assessments.tests).toHaveLength(50);

      act(() => {
        result.current.selection.toggleMaterial(successId);
        result.current.selection.toggleMaterial(failureId);
      });
      const deleteSelected = result.current.actions.find((action) => action.key === 'delete-selected-tests')?.onClick;
      expect(deleteSelected).toBeTypeOf('function');
      await act(async () => deleteSelected?.());

      expect(mockUpdate).toHaveBeenCalledTimes(2);
      expect(result.current.assessments.tests.map((row) => row.id)).not.toContain(successId);
      expect([...result.current.selection.selectedMaterialIdSet]).toEqual([failureId]);
      expect(result.current.selection.selectedActiveMaterials.map((row) => row.id)).toEqual([failureId]);
      expect(result.current.assessments.tests).toHaveLength(50);
      expect(result.current.assessments.hasMore).toBe(true);

      await act(async () => result.current.assessments.loadMore());
      const ids = result.current.assessments.tests.map((row) => row.id);
      expect(ids).toEqual(Object.keys(index).reverse());
      expect(result.current.assessments.hasMore).toBe(false);
      expect(result.current.selection.selectedActiveMaterials.map((row) => row.id)).toEqual([failureId]);
    } finally {
      mockUpdate.mockReset().mockResolvedValue(undefined);
      confirm.mockRestore();
      log.mockRestore();
    }
  });

  it('retains loaded Public Library pages and selection across realtime refresh', async () => {
    const ownerId = 'teacher-1';
    const index = Object.fromEntries(Array.from({ length: 30 }, (_, number) => {
      const materialId = `public-item-${String(number).padStart(2, '0')}`;
      return [materialId, summary({
        materialId,
        ownerId: number % 2 === 0 ? ownerId : 'teacher-2',
        visibility: 'public',
      })];
    }));
    values.set('material_catalog/material_summary_indexes/v1/by_visibility_family/public/assessment', index);

    const { result } = renderHook(() => {
      const assessments = useTeacherTests({ ownerId, contentFilter: 'public' });
      const selection = useMaterialSelection({
        ownerId, collection: 'public', tests: assessments.tests, drafts: [], passages: [], books: [],
      });
      return { assessments, selection };
    });

    await waitFor(() => expect(mockOnValue).toHaveBeenCalledOnce());
    act(() => realtimeSuccess?.());
    await waitFor(() => expect(result.current.assessments.tests).toHaveLength(25));

    await act(async () => result.current.assessments.loadMore());
    expect(result.current.assessments.tests).toHaveLength(30);
    expect(result.current.assessments.hasMore).toBe(false);

    const pageTwoId = 'public-item-02';
    act(() => result.current.selection.toggleMaterial(pageTwoId));
    expect(result.current.selection.selectedActiveMaterials.map((row) => row.id)).toEqual([pageTwoId]);

    index['public-item-29'] = summary({
      materialId: 'public-item-29',
      ownerId: 'teacher-2',
      title: 'Updated public title',
      visibility: 'public',
    });
    await act(async () => {
      realtimeSuccess?.();
    });

    await waitFor(() => expect(result.current.assessments.tests[0]?.title).toBe('Updated public title'));
    expect(result.current.assessments.tests).toHaveLength(30);
    expect(result.current.assessments.tests.map((row) => row.id)).toContain(pageTwoId);
    expect(result.current.selection.selectedActiveMaterials.map((row) => row.id)).toEqual([pageTwoId]);
  });

  it('collapses back to the default first page and allows loading page 2 again', async () => {
    seedPagedAssessments();
    const { result } = renderHook(() => useTeacherTests({ ownerId: 'teacher-1', realtime: false }));
    await waitFor(() => expect(result.current.tests).toHaveLength(25));
    expect(result.current.hasMore).toBe(true);
    expect(result.current.hasLoadedMore).toBe(false);

    await act(async () => result.current.loadMore());
    expect(result.current.tests).toHaveLength(27);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.hasLoadedMore).toBe(true);

    const callsBeforeCollapse = mockGet.mock.calls.length;
    act(() => result.current.collapseToFirstPage());
    expect(mockGet).toHaveBeenCalledTimes(callsBeforeCollapse);
    expect(result.current.tests).toHaveLength(25);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.hasLoadedMore).toBe(false);

    await act(async () => result.current.loadMore());
    expect(result.current.tests).toHaveLength(27);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.hasLoadedMore).toBe(true);
  });

  it('changes to a type index and clears stale rows if that page is malformed', async () => {
    values.set('material_catalog/material_summary_indexes/v1/by_owner_family/teacher-1/assessment',
      { 'material-1': summary() });
    values.set('material_catalog/material_summary_indexes/v1/by_owner_family_type/teacher-1/assessment/toeic',
      { malformed: { title: 'Missing contract', updatedAt: '2026-07-07T00:00:00.000Z' } });
    const { result, rerender } = renderHook(
      ({ testTypeId }: { testTypeId?: string }) => useTeacherTests({ ownerId: 'teacher-1', testTypeId, realtime: false }),
      { initialProps: { testTypeId: undefined as string | undefined } },
    );
    await waitFor(() => expect(result.current.tests).toHaveLength(1));
    rerender({ testTypeId: 'toeic' });
    await waitFor(() => expect(result.current.error).toMatch(/shared listing contract/i));
    expect(result.current.tests).toEqual([]);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.loadedScope).toBeNull();
    expect(mockGet).toHaveBeenLastCalledWith(expect.objectContaining({
      path: 'material_catalog/material_summary_indexes/v1/by_owner_family_type/teacher-1/assessment/toeic',
    }));
  });

  it('ignores a prior type response that finishes after the new type', async () => {
    let finishOld!: (value: { exists: () => boolean; val: () => unknown }) => void;
    mockGet.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
    values.set('material_catalog/material_summary_indexes/v1/by_owner_family_type/teacher-1/assessment/toeic',
      { 'toeic-1': summary({ materialId: 'toeic-1', testTypeIds: ['toeic'] }) });
    const { result, rerender } = renderHook(
      ({ testTypeId }: { testTypeId: string }) => useTeacherTests({ ownerId: 'teacher-1', testTypeId, realtime: false }),
      { initialProps: { testTypeId: 'ielts' } },
    );
    rerender({ testTypeId: 'toeic' });
    await waitFor(() => expect(result.current.tests.map((row) => row.materialId)).toEqual(['toeic-1']));
    await act(async () => finishOld({
      exists: () => true,
      val: () => ({ 'ielts-1': summary({ materialId: 'ielts-1' }) }),
    }));
    expect(result.current.tests.map((row) => row.materialId)).toEqual(['toeic-1']);
  });

  it('atomically removes a legacy runtime record and active summary rows', async () => {
    const current = {
      id: 'writing-1',
      ownerId: 'teacher-1',
      title: 'Writing',
      testType: 'IELTS',
      skill: 'Writing',
      sourceDraftId: 'draft-1',
      updatedAt: 1_700_000_000_000,
    };
    values.set('tests/writing-1', current);
    const { result } = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
      enabled: false,
    }));

    await act(async () => {
      await result.current.deleteTest(current);
    });
    expect(mockUpdate).toHaveBeenCalledWith(
      { path: undefined },
      expect.objectContaining({
        'tests/writing-1': null,
        'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/writing-1':
          null,
        'material_catalog/material_summary_indexes/v1/by_id/writing-1':
          expect.objectContaining({ lifecycleState: 'removed' }),
      }),
    );
    expect(deleteDoc).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'writing_drafts',
      id: 'draft-1',
    }));
  });

  it('keeps a THCS removal successful when Firestore sidecar cleanup is denied', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const current = {
      id: 'thcs-1',
      ownerId: 'teacher-1',
      title: 'THCS',
      testType: 'THCS-THPT',
      skill: 'thcs',
      sourceDraftId: 'draft-1',
      updatedAt: 1_700_000_000_000,
    };
    values.set('tests/thcs-1', current);
    deleteDoc.mockRejectedValueOnce(new Error('Permission denied'));
    const { result } = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
      enabled: false,
    }));

    await act(async () => {
      await result.current.deleteTest(current);
    });

    expect(mockUpdate).toHaveBeenCalledWith(
      { path: undefined },
      expect.objectContaining({
        'tests/thcs-1': null,
        'material_catalog/material_summary_indexes/v1/by_owner/teacher-1/thcs-1':
          null,
        'material_catalog/material_summary_indexes/v1/by_id/thcs-1':
          expect.objectContaining({ lifecycleState: 'removed' }),
      }),
    );
    expect(deleteDoc).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'thcs_library',
      id: 'thcs-1',
    }));
    expect(deleteDoc).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'thcs_drafts',
      id: 'draft-1',
    }));
    expect(warnSpy).toHaveBeenCalledWith(
      '[TeacherMaterials] Sidecar cleanup failed after material removal.',
      expect.objectContaining({ materialId: 'thcs-1', failures: 1 }),
    );
    warnSpy.mockRestore();
  });

  it('uses the runtime sourceDraftId when a THCS summary card omits it', async () => {
    const current = {
      id: 'thcs-2',
      ownerId: 'teacher-1',
      title: 'THCS',
      testType: 'THCS-THPT',
      skill: 'thcs',
      sourceDraftId: 'runtime-draft-2',
      updatedAt: 1_700_000_000_000,
    };
    values.set('tests/thcs-2', current);
    const { result } = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
      enabled: false,
    }));

    await act(async () => {
      await result.current.deleteTest({
        id: 'thcs-2',
        ownerId: 'teacher-1',
        title: 'THCS',
        testType: 'THCS-THPT',
        skill: 'thcs',
      });
    });

    expect(deleteDoc).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'thcs_library',
      id: 'thcs-2',
    }));
    expect(deleteDoc).toHaveBeenCalledWith(expect.objectContaining({
      collection: 'thcs_drafts',
      id: 'runtime-draft-2',
    }));
  });

  it('blocks legacy Listening deletion until the audited removal flow exists', async () => {
    const current = {
      id: 'listening-1',
      ownerId: 'teacher-1',
      title: 'Listening',
      testType: 'IELTS',
      skill: 'Listening',
      updatedAt: 1_700_000_000_000,
    };
    values.set('tests/listening-1', current);
    const { result } = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
      enabled: false,
    }));

    await expect(result.current.deleteTest(current)).rejects.toThrow(/audited deletion flow/i);
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(deleteDoc).not.toHaveBeenCalled();
  });

  it('atomically changes public visibility and summary membership', async () => {
    values.set('tests/test-1', {
      id: 'test-1',
      ownerId: 'teacher-1',
      title: 'Test',
      type: 'IELTS',
      skill: 'Reading',
      isPublic: false,
      updatedAt: 1_700_000_000_000,
    });
    const { result } = renderHook(() => useTeacherTests({
      ownerId: 'teacher-1',
      enabled: false,
    }));

    await act(async () => {
      await result.current.togglePublic('test-1', false);
    });
    expect(mockUpdate).toHaveBeenCalledWith(
      { path: undefined },
      expect.objectContaining({
        'tests/test-1/isPublic': true,
        'material_catalog/material_summary_indexes/v1/by_visibility/private/test-1':
          null,
        'material_catalog/material_summary_indexes/v1/by_visibility/public/test-1':
          expect.objectContaining({ visibility: 'public' }),
      }),
    );
  });
});

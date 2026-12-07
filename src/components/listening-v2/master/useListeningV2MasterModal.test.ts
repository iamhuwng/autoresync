import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankListeningV2Document } from '../studio/listeningV2StudioFactories';
import type { ListeningV2MasterCompositionRecord, ListeningV2MasterPartRef } from '../../../services/listening-v2/listeningV2MasterComposition.service';
import { useListeningV2MasterModal } from './useListeningV2MasterModal';

const mocks = vi.hoisted(() => ({
  load: vi.fn(), library: vi.fn(), refreshPart: vi.fn(), publish: vi.fn(), clone: vi.fn(),
  success: vi.fn(), error: vi.fn(),
}));
vi.mock('../../../services/firebase', () => ({ database: {} }));
vi.mock('../../modern', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('../../../services/listening-v2/listeningV2MasterComposition.service', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../services/listening-v2/listeningV2MasterComposition.service')>(),
  loadListeningV2MasterComposition: mocks.load, listSelectableListeningV2Parts: mocks.library,
  refreshListeningV2MasterPart: mocks.refreshPart, publishListeningV2MasterComposition: mocks.publish,
}));
vi.mock('../../../services/listening-v2/listeningV2CloneClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../services/listening-v2/listeningV2CloneClient')>(),
  clonePublicListeningV2PartViaWorker: mocks.clone,
}));

const foreignPart: ListeningV2MasterPartRef = {
  slot: 1, partMaterialId: 'foreign', versionId: 'foreign_v1', latestVersionId: 'foreign_v1',
  ownerId: 'another-teacher', title: 'Public Part', state: 'published', visibility: 'public', questionCount: 10, hasAudio: true,
};
const master = (masterId: string): ListeningV2MasterCompositionRecord => ({
  masterId, ownerId: 'teacher-1', mode: 'published', title: masterId, durationMinutes: 30, visibility: 'private',
  baseDocument: createBlankListeningV2Document(masterId), draftRevision: 3, draftStatus: 'ready',
  parts: [foreignPart], compositionLoadState: 'ready',
});
const useModal = () => useListeningV2MasterModal({ ownerId: 'teacher-1', trackAction: vi.fn(), refreshTests: vi.fn() });

describe('useListeningV2MasterModal', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.library.mockResolvedValue([]);
    mocks.load.mockImplementation(async ({ masterId }) => master(masterId));
  });

  it('keeps the newer Master when an older open resolves afterward', async () => {
    let resolveA!: (record: ListeningV2MasterCompositionRecord) => void;
    mocks.load.mockImplementationOnce(() => new Promise((resolve) => { resolveA = resolve; }));
    const { result } = renderHook(useModal);
    act(() => result.current.openListeningV2MasterModal('Master A'));
    act(() => result.current.openListeningV2MasterModal('Master B'));
    await waitFor(() => expect(result.current.master).toMatchObject({ masterId: 'Master B', compositionLoadState: 'ready' }));
    await act(async () => resolveA(master('Master A')));
    expect(result.current.master?.masterId).toBe('Master B');
  });

  it('serializes clone requests and reuses the operation ID after a lost response', async () => {
    mocks.refreshPart.mockResolvedValue(foreignPart);
    mocks.clone.mockRejectedValueOnce(new Error('Network disconnected')).mockResolvedValueOnce({
      partMaterialId: 'copied', versionId: 'copied_v1',
      metadata: { ownerId: 'teacher-1', state: 'published', title: 'Private copy', latestVersionNumber: 1 },
    });
    const { result } = renderHook(useModal);
    act(() => result.current.openListeningV2MasterModal('Master A'));
    await waitFor(() => expect(result.current.master?.compositionLoadState).toBe('ready'));
    const input = { master: result.current.master!, partRef: foreignPart };
    await act(async () => {
      const first = result.current.handleClonePart(input);
      expect(await result.current.handleClonePart(input)).toBeUndefined();
      await first;
    });
    expect(mocks.clone).toHaveBeenCalledOnce();
    await act(async () => {
      expect(await result.current.handleClonePart(input)).toMatchObject({ partMaterialId: 'copied', ownerId: 'teacher-1' });
    });
    expect(mocks.clone.mock.calls[0][0].operationId).toBe(mocks.clone.mock.calls[1][0].operationId);
  });

  it('keeps a committed revision after Worker failure and skips the duplicate save on retry', async () => {
    const { result } = renderHook(useModal);
    act(() => result.current.openListeningV2MasterModal('Master A'));
    await waitFor(() => expect(result.current.master?.compositionLoadState).toBe('ready'));
    const payload = () => ({ ...result.current.master!, master: result.current.master! });
    const draft = { revision: 4, compositionMode: 'collection', document: result.current.master!.baseDocument };
    mocks.publish.mockImplementationOnce(async ({ onDraftSaved }) => {
      onDraftSaved(draft);
      throw new Error('Worker disconnected');
    }).mockRejectedValueOnce(new Error('Worker disconnected again'));
    await act(async () => { await result.current.handlePublish(payload()); });
    expect(result.current.master?.draftRevision).toBe(4);
    await act(async () => { await result.current.handlePublish(payload()); });
    expect(mocks.publish.mock.calls[1][0]).toMatchObject({ expectedRevision: 4, committedDraft: draft });
  });
});

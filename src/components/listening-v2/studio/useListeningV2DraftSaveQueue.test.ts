import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankListeningV2Document } from './listeningV2StudioFactories';
import {
  LISTENING_V2_AUTOSAVE_DEBOUNCE_MS,
  useListeningV2DraftSaveQueue,
} from './useListeningV2DraftSaveQueue';
import { useListeningV2TabLease } from './useListeningV2TabLease';
import {
  ListeningV2RevisionConflictError,
  type ListeningV2DraftRecord,
} from '../../../services/listening-v2/listeningV2Repository.service';
import type { ListeningV2Document } from '../../../types/listeningV2.types';

vi.mock('../../../services/firebase', () => ({
  database: {},
}));

vi.mock('../../modern', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

function makeDraftRecord(doc: ListeningV2Document, revision: number): ListeningV2DraftRecord {
  return {
    testId: 'lisv2_queue_test',
    ownerId: 'teacher_1',
    revision,
    document: doc,
    updatedAt: 1_700_000_000_000 + revision,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useListeningV2DraftSaveQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps saveStatus as unsaved and schedules follow-up autosave when edits occur mid-save', async () => {
    const initialDoc = createBlankListeningV2Document('Initial Title');
    const latestDocRef = { current: initialDoc };
    const firstSave = deferred<ListeningV2DraftRecord>();
    const secondSave = deferred<ListeningV2DraftRecord>();

    const onSaveDraft = vi
      .fn()
      .mockReturnValueOnce(firstSave.promise)
      .mockReturnValueOnce(secondSave.promise);

    const { result } = renderHook(() =>
      useListeningV2DraftSaveQueue({
        initialRevision: 1,
        latestDocRef,
        onSaveDraft,
      }),
    );

    // Edit 1 -> starts manual save
    latestDocRef.current = { ...initialDoc, title: 'Edit 1' };
    act(() => {
      result.current.noteDocumentEdit();
    });
    expect(result.current.saveStatus).toBe('unsaved');

    let firstPromise!: Promise<number | null>;
    act(() => {
      firstPromise = result.current.saveDocumentNow(undefined, { source: 'manual' });
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.saveStatus).toBe('saving');
    expect(onSaveDraft).toHaveBeenCalledTimes(1);
    expect(onSaveDraft).toHaveBeenCalledWith(expect.objectContaining({ title: 'Edit 1' }), 1);

    // Edit 2 arrives WHILE first save is in flight
    latestDocRef.current = { ...initialDoc, title: 'Edit 2 During Flight' };
    act(() => {
      result.current.noteDocumentEdit();
    });

    // Resolve first save -> must NOT mark 'saved'; must stay 'unsaved' and reschedule autosave
    await act(async () => {
      firstSave.resolve(makeDraftRecord({ ...initialDoc, title: 'Edit 1' }, 2));
      await firstPromise;
    });
    expect(result.current.revision).toBe(2);
    expect(result.current.saveStatus).toBe('unsaved');

    // Advance debounce timer -> follow-up silent autosave runs with Edit 2 at revision 2
    await act(async () => {
      vi.advanceTimersByTime(LISTENING_V2_AUTOSAVE_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(onSaveDraft).toHaveBeenCalledTimes(2);
    expect(onSaveDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Edit 2 During Flight' }),
      2,
    );

    await act(async () => {
      secondSave.resolve(makeDraftRecord({ ...initialDoc, title: 'Edit 2 During Flight' }, 3));
      await Promise.resolve();
    });
    expect(result.current.revision).toBe(3);
    expect(result.current.saveStatus).toBe('saved');
  });

  it('coalesces rapid edits into a single ref-stable autosave immune to onSaveDraft identity changes', async () => {
    const initialDoc = createBlankListeningV2Document('V0');
    const latestDocRef = { current: initialDoc };
    const onTrackAction = vi.fn();

    const makeSaver = (tag: string) =>
      vi.fn(async (doc: ListeningV2Document, rev: number) => ({
        ...makeDraftRecord(doc, rev + 1),
        tag,
      }));

    let currentSaver = makeSaver('v1');
    const { result, rerender } = renderHook(
      ({ saver }) =>
        useListeningV2DraftSaveQueue({
          initialRevision: 1,
          latestDocRef,
          onSaveDraft: saver,
          onTrackAction,
        }),
      { initialProps: { saver: currentSaver } },
    );

    // Rapid edits + callback identity change mid-debounce
    latestDocRef.current = { ...initialDoc, title: 'V1' };
    act(() => result.current.noteDocumentEdit());

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    latestDocRef.current = { ...initialDoc, title: 'V2 Final' };
    act(() => result.current.noteDocumentEdit());

    // Simulate parent re-rendering with a brand-new onSaveDraft closure
    const nextSaver = makeSaver('v2');
    currentSaver = nextSaver;
    rerender({ saver: nextSaver });

    // Timer was NOT reset by rerender; advancing remaining 2500ms fires once with latest doc
    await act(async () => {
      vi.advanceTimersByTime(LISTENING_V2_AUTOSAVE_DEBOUNCE_MS);
      await Promise.resolve();
    });

    expect(nextSaver).toHaveBeenCalledTimes(1);
    expect(nextSaver).toHaveBeenCalledWith(expect.objectContaining({ title: 'V2 Final' }), 1);
    // Observability: autosave success emits NEITHER listeningV2StudioSaveDraft NOR listeningV2StudioAutosave
    expect(onTrackAction).not.toHaveBeenCalled();
  });

  it('does not speculatively overwrite latestDocRef when explicit saveDocumentNow(nextDoc) fails', async () => {
    const originalDoc = createBlankListeningV2Document('Original Safe Doc');
    const failedImportDoc = createBlankListeningV2Document('Broken Import Doc');
    const latestDocRef = { current: originalDoc };
    const onSaveDraft = vi.fn().mockRejectedValueOnce(new Error('Network down'));

    const { result } = renderHook(() =>
      useListeningV2DraftSaveQueue({
        initialRevision: 1,
        latestDocRef,
        onSaveDraft,
      }),
    );

    let rev: number | null = 999;
    await act(async () => {
      rev = await result.current.saveDocumentNow(failedImportDoc, { silent: true, source: 'system' });
    });

    expect(rev).toBeNull();
    expect(latestDocRef.current.title).toBe('Original Safe Doc');
    expect(result.current.saveStatus).toBe('error');
  });

  it('suspends autosave while suspended, pauses on network error, tracks autosave errors only, and resumes on edit', async () => {
    const initialDoc = createBlankListeningV2Document('Suspend Test');
    const latestDocRef = { current: initialDoc };
    const onTrackAction = vi.fn();
    const onSaveDraft = vi
      .fn()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(makeDraftRecord({ ...initialDoc, title: 'Recovered' }, 2));

    const { result, rerender } = renderHook(
      ({ suspended }) =>
        useListeningV2DraftSaveQueue({
          initialRevision: 1,
          latestDocRef,
          onSaveDraft,
          onTrackAction,
          autosaveSuspended: suspended,
        }),
      { initialProps: { suspended: true } },
    );

    latestDocRef.current = { ...initialDoc, title: 'Edit While Suspended' };
    act(() => result.current.noteDocumentEdit());

    await act(async () => {
      vi.advanceTimersByTime(LISTENING_V2_AUTOSAVE_DEBOUNCE_MS * 2);
      await Promise.resolve();
    });
    expect(onSaveDraft).not.toHaveBeenCalled();

    // Unsuspend -> schedules autosave -> fails -> pauses autosave & tracks listeningV2StudioAutosave error
    rerender({ suspended: false });
    await act(async () => {
      vi.advanceTimersByTime(LISTENING_V2_AUTOSAVE_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(onSaveDraft).toHaveBeenCalledTimes(1);
    expect(result.current.saveStatus).toBe('error');
    expect(onTrackAction).toHaveBeenCalledWith(
      'listeningV2StudioAutosave',
      expect.objectContaining({ outcome: 'error', conflict: false }),
    );

    // Advancing timers while paused on error must NOT retry automatically
    await act(async () => {
      vi.advanceTimersByTime(LISTENING_V2_AUTOSAVE_DEBOUNCE_MS * 3);
      await Promise.resolve();
    });
    expect(onSaveDraft).toHaveBeenCalledTimes(1);

    // Next edit clears error pause and schedules autosave again
    latestDocRef.current = { ...initialDoc, title: 'Recovered' };
    act(() => result.current.noteDocumentEdit());
    await act(async () => {
      vi.advanceTimersByTime(LISTENING_V2_AUTOSAVE_DEBOUNCE_MS);
      await Promise.resolve();
    });
    expect(onSaveDraft).toHaveBeenCalledTimes(2);
    expect(result.current.saveStatus).toBe('saved');
  });

  it('flushPendingSave cancels debounce timer, awaits chain, and returns committed revision', async () => {
    const initialDoc = createBlankListeningV2Document('Flush Test');
    const latestDocRef = { current: initialDoc };
    const onSaveDraft = vi.fn(async (doc: ListeningV2Document, rev: number) =>
      makeDraftRecord(doc, rev + 1),
    );

    const { result } = renderHook(() =>
      useListeningV2DraftSaveQueue({
        initialRevision: 4,
        latestDocRef,
        onSaveDraft,
      }),
    );

    // When clean, flushPendingSave returns current revision without calling onSaveDraft
    let cleanRev: number | null = null;
    await act(async () => {
      cleanRev = await result.current.flushPendingSave();
    });
    expect(cleanRev).toBe(4);
    expect(onSaveDraft).not.toHaveBeenCalled();

    // When dirty with pending debounce timer, flushPendingSave immediately saves and returns new revision
    latestDocRef.current = { ...initialDoc, title: 'Dirty Before Publish' };
    act(() => result.current.noteDocumentEdit());

    let committedRev: number | null = null;
    await act(async () => {
      committedRev = await result.current.flushPendingSave();
    });
    expect(committedRev).toBe(5);
    expect(onSaveDraft).toHaveBeenCalledTimes(1);
    expect(result.current.saveStatus).toBe('saved');

    // Advancing timer afterwards must NOT fire a duplicate save
    await act(async () => {
      vi.advanceTimersByTime(LISTENING_V2_AUTOSAVE_DEBOUNCE_MS * 2);
      await Promise.resolve();
    });
    expect(onSaveDraft).toHaveBeenCalledTimes(1);
  });

  it('sets conflictState and suspends autosave on revision conflict', async () => {
    const initialDoc = createBlankListeningV2Document('Conflict Test');
    const remoteDraft = makeDraftRecord({ ...initialDoc, title: 'Remote' }, 5);
    const latestDocRef = { current: initialDoc };
    const onSaveDraft = vi
      .fn()
      .mockRejectedValueOnce(new ListeningV2RevisionConflictError(1, 5, remoteDraft));

    const { result } = renderHook(() =>
      useListeningV2DraftSaveQueue({
        initialRevision: 1,
        latestDocRef,
        onSaveDraft,
      }),
    );

    latestDocRef.current = { ...initialDoc, title: 'Local Edit' };
    act(() => result.current.noteDocumentEdit());

    await act(async () => {
      vi.advanceTimersByTime(LISTENING_V2_AUTOSAVE_DEBOUNCE_MS);
      await Promise.resolve();
    });

    expect(result.current.saveStatus).toBe('error');
    expect(result.current.conflictState?.actualRevision).toBe(5);
  });

  it('does not schedule a follow-up autosave after unmount when an in-flight save resolves', async () => {
    const initialDoc = createBlankListeningV2Document('Discard Test');
    const latestDocRef = { current: initialDoc };
    const inflight = deferred<ListeningV2DraftRecord>();
    const onSaveDraft = vi.fn().mockReturnValueOnce(inflight.promise);

    const { result, unmount } = renderHook(() =>
      useListeningV2DraftSaveQueue({
        initialRevision: 1,
        latestDocRef,
        onSaveDraft,
      }),
    );

    latestDocRef.current = { ...initialDoc, title: 'Saved Edit' };
    act(() => result.current.noteDocumentEdit());
    let savePromise!: Promise<number | null>;
    act(() => {
      savePromise = result.current.saveDocumentNow(undefined, { source: 'manual' });
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Another edit arrives mid-save, then user chooses Discard & Leave (unmounts shell)
    latestDocRef.current = { ...initialDoc, title: 'Discarded Edit' };
    act(() => result.current.noteDocumentEdit());
    unmount();

    // In-flight save resolves after unmount -> MUST NOT schedule follow-up autosave
    await act(async () => {
      inflight.resolve(makeDraftRecord({ ...initialDoc, title: 'Saved Edit' }, 2));
      await savePromise;
      vi.advanceTimersByTime(LISTENING_V2_AUTOSAVE_DEBOUNCE_MS * 3);
      await Promise.resolve();
    });
    expect(onSaveDraft).toHaveBeenCalledTimes(1);
  });

  it('flushPendingSave returns null without retrying when a queued save hits a revision conflict', async () => {
    const initialDoc = createBlankListeningV2Document('Flush Conflict');
    const remoteDraft = makeDraftRecord({ ...initialDoc, title: 'Remote' }, 4);
    const latestDocRef = { current: initialDoc };
    const onSaveDraft = vi
      .fn()
      .mockRejectedValueOnce(new ListeningV2RevisionConflictError(1, 4, remoteDraft));

    const { result } = renderHook(() =>
      useListeningV2DraftSaveQueue({
        initialRevision: 1,
        latestDocRef,
        onSaveDraft,
      }),
    );

    latestDocRef.current = { ...initialDoc, title: 'Local Edit' };
    act(() => result.current.noteDocumentEdit());
    act(() => {
      void result.current.saveDocumentNow(undefined, { source: 'manual' });
    });

    let flushed: number | null = 999;
    await act(async () => {
      flushed = await result.current.flushPendingSave();
    });
    expect(flushed).toBeNull();
    expect(onSaveDraft).toHaveBeenCalledTimes(1);
  });
});

describe('useListeningV2TabLease', () => {
  const originalBroadcastChannel = globalThis.BroadcastChannel;

  afterEach(() => {
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: originalBroadcastChannel,
      configurable: true,
      writable: true,
    });
  });

  it('detects another open tab via BroadcastChannel and supports Take over', () => {
    const channels = new Map<string, Set<MockBroadcastChannel>>();

    class MockBroadcastChannel {
      name: string;
      listeners = new Set<(event: MessageEvent) => void>();

      constructor(name: string) {
        this.name = name;
        const group = channels.get(name) ?? new Set();
        group.add(this);
        channels.set(name, group);
      }

      addEventListener(type: string, listener: (event: MessageEvent) => void) {
        if (type === 'message') this.listeners.add(listener);
      }

      removeEventListener(type: string, listener: (event: MessageEvent) => void) {
        if (type === 'message') this.listeners.delete(listener);
      }

      postMessage(data: unknown) {
        const group = channels.get(this.name);
        if (!group) return;
        for (const peer of group) {
          if (peer === this) continue;
          const event = { data } as MessageEvent;
          for (const listener of peer.listeners) {
            listener(event);
          }
        }
      }

      close() {
        channels.get(this.name)?.delete(this);
      }
    }

    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: MockBroadcastChannel,
      configurable: true,
      writable: true,
    });

    const tab1 = renderHook(() => useListeningV2TabLease('draft_shared_1'));
    expect(tab1.result.current.hasLease).toBe(true);
    expect(tab1.result.current.otherTabActive).toBe(false);

    const tab2 = renderHook(() => useListeningV2TabLease('draft_shared_1'));
    expect(tab2.result.current.hasLease).toBe(false);
    expect(tab2.result.current.otherTabActive).toBe(true);
    expect(tab1.result.current.hasLease).toBe(true);

    act(() => {
      tab2.result.current.takeOver();
    });
    expect(tab2.result.current.hasLease).toBe(true);
    expect(tab2.result.current.otherTabActive).toBe(false);
    expect(tab1.result.current.hasLease).toBe(false);
    expect(tab1.result.current.otherTabActive).toBe(true);

    tab2.unmount();
    expect(tab1.result.current.hasLease).toBe(true);
    expect(tab1.result.current.otherTabActive).toBe(false);

    // 3-tab release election: only ONE waiting tab wins when holder closes
    const tabA = renderHook(() => useListeningV2TabLease('draft_shared_1'));
    const tabB = renderHook(() => useListeningV2TabLease('draft_shared_1'));
    expect(tabA.result.current.hasLease).toBe(false);
    expect(tabB.result.current.hasLease).toBe(false);

    tab1.unmount();
    const holders = [tabA.result.current.hasLease, tabB.result.current.hasLease].filter(Boolean);
    expect(holders).toHaveLength(1);

    tabA.unmount();
    tabB.unmount();
  });

  it('degrades cleanly when BroadcastChannel is unavailable', () => {
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    const { result } = renderHook(() => useListeningV2TabLease('draft_mobile_1'));
    expect(result.current.hasLease).toBe(true);
    expect(result.current.otherTabActive).toBe(false);
  });
});

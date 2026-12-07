import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createBlankListeningV2Document } from './listeningV2StudioFactories';
import { useListeningV2StudioUndoBindings } from './useListeningV2StudioUndoBindings';
import { useListeningV2UndoHistory } from './useListeningV2UndoHistory';

describe('useListeningV2UndoHistory', () => {
  it('coalesces rapid typing within 800ms per field and creates discrete entries after 800ms or on different keys', () => {
    const doc0 = createBlankListeningV2Document('Initial');
    const doc1 = { ...doc0, title: 'A' };
    const doc2 = { ...doc0, title: 'AB' };
    const doc3 = { ...doc0, title: 'ABC' };

    const { result } = renderHook(() => useListeningV2UndoHistory());

    act(() => {
      result.current.recordSnapshot(doc0, {
        label: 'Edited title',
        coalesceKey: 'doc:title',
        timestamp: 1000,
      });
      result.current.recordSnapshot(doc1, {
        label: 'Edited title',
        coalesceKey: 'doc:title',
        timestamp: 1400,
      });
    });

    // Coalesced into 1 entry pointing back to doc0
    expect(result.current.undoCount).toBe(1);
    expect(result.current.lastUndoLabel).toBe('Edited title');

    // Beyond 800ms -> new discrete entry
    act(() => {
      result.current.recordSnapshot(doc2, {
        label: 'Edited title',
        coalesceKey: 'doc:title',
        timestamp: 2300,
      });
    });
    expect(result.current.undoCount).toBe(2);

    // Undo restores doc2, then doc0
    let undone1: ReturnType<typeof result.current.undo> = null;
    act(() => {
      undone1 = result.current.undo(doc3);
    });
    expect(undone1?.doc.title).toBe('AB');
    expect(result.current.canRedo).toBe(true);

    let undone2: ReturnType<typeof result.current.undo> = null;
    act(() => {
      undone2 = result.current.undo(doc2);
    });
    expect(undone2?.doc.title).toBe('Initial');
    expect(result.current.canUndo).toBe(false);

    // Redo restores doc2
    let redone: ReturnType<typeof result.current.redo> = null;
    act(() => {
      redone = result.current.redo(doc0);
    });
    expect(redone?.doc.title).toBe('AB');
  });

  it('caps history at 40 entries by evicting oldest snapshots', () => {
    const base = createBlankListeningV2Document('Base');
    const { result } = renderHook(() => useListeningV2UndoHistory());

    act(() => {
      for (let i = 0; i < 45; i += 1) {
        result.current.recordSnapshot({ ...base, title: `Step ${i}` }, { label: `Step ${i}` });
      }
    });

    expect(result.current.undoCount).toBe(40);
    let lastRestoredTitle = '';
    act(() => {
      let current = { ...base, title: 'Step 45' };
      while (result.current.canUndo) {
        const res = result.current.undo(current);
        if (!res) break;
        lastRestoredTitle = res.doc.title;
        current = res.doc;
      }
    });
    expect(lastRestoredTitle).toBe('Step 5');
  });

  it('enforces history barriers so undo/redo cannot cross server-coupled boundaries', () => {
    const doc0 = createBlankListeningV2Document('Before Pin');
    const doc1 = { ...doc0, title: 'Edited' };

    const { result } = renderHook(() => useListeningV2UndoHistory());

    act(() => {
      result.current.recordSnapshot(doc0, { label: 'Edited title' });
    });
    expect(result.current.canUndo).toBe(true);

    act(() => {
      result.current.pushBarrier();
    });
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
    expect(result.current.undo(doc1)).toBeNull();
  });

  it('routes beforeinput historyUndo/historyRedo inside studio undo owner elements to studio undo/redo', () => {
    const initialDoc = createBlankListeningV2Document('Before');
    const latestDocRef = { current: initialDoc };
    const editingLockedRef = { current: false };
    const setDoc = vi.fn((updater: unknown) => {
      if (typeof updater === 'function') {
        latestDocRef.current = (updater as (d: typeof initialDoc) => typeof initialDoc)(latestDocRef.current);
      } else {
        latestDocRef.current = updater as typeof initialDoc;
      }
    });

    const { result } = renderHook(() =>
      useListeningV2StudioUndoBindings({
        latestDocRef,
        editingLockedRef,
        setDoc: setDoc as unknown as React.Dispatch<React.SetStateAction<typeof initialDoc>>,
        noteDocumentEdit: vi.fn(),
        setDirtySincePublish: vi.fn(),
      }),
    );

    act(() => {
      result.current.patchDocument((d) => ({ ...d, title: 'After' }), { label: 'Renamed' });
    });
    expect(latestDocRef.current.title).toBe('After');

    const ownerEl = document.createElement('div');
    ownerEl.setAttribute('data-lisv2-studio-undo-owner', 'true');
    document.body.appendChild(ownerEl);

    const undoEvent = new Event('beforeinput', { bubbles: true, cancelable: true });
    Object.defineProperty(undoEvent, 'inputType', { value: 'historyUndo' });
    act(() => {
      ownerEl.dispatchEvent(undoEvent);
    });
    expect(undoEvent.defaultPrevented).toBe(true);
    expect(latestDocRef.current.title).toBe('Before');

    const redoEvent = new Event('beforeinput', { bubbles: true, cancelable: true });
    Object.defineProperty(redoEvent, 'inputType', { value: 'historyRedo' });
    act(() => {
      ownerEl.dispatchEvent(redoEvent);
    });
    expect(redoEvent.defaultPrevented).toBe(true);
    expect(latestDocRef.current.title).toBe('After');

    document.body.removeChild(ownerEl);
  });
});

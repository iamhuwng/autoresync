import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createBlankReadingV2Document } from '../../../services/reading-v2/readingV2StudioMutations';
import {
  READING_V2_UNDO_MAX_ENTRIES,
  useReadingV2UndoHistory,
  useReadingV2UndoShortcuts,
} from './useReadingV2UndoHistory';

describe('useReadingV2UndoHistory', () => {
  it('caps history at 40 entries by evicting the oldest snapshots', () => {
    const base = createBlankReadingV2Document('Base');
    const { result } = renderHook(() => useReadingV2UndoHistory());

    act(() => {
      for (let i = 0; i < 45; i += 1) {
        result.current.recordSnapshot({ ...base, title: `Step ${i}` }, { label: `Step ${i}` });
      }
    });

    expect(result.current.undoCount).toBe(READING_V2_UNDO_MAX_ENTRIES);
    expect(result.current.undoCount).toBe(40);

    let earliestRestored = '';
    act(() => {
      let current = { ...base, title: 'Step 45' };
      while (result.current.canUndo) {
        const restored = result.current.undo(current);
        if (!restored) break;
        earliestRestored = restored.doc.title;
        current = restored.doc;
      }
    });

    expect(earliestRestored).toBe('Step 5');
    expect(result.current.canUndo).toBe(false);
    expect(result.current.redoCount).toBe(40);
  });

  it('supports undo/redo round-trip, coalesces rapid edits within 800ms, and clears redo on new edits', () => {
    const doc0 = createBlankReadingV2Document('Initial');
    const doc1 = { ...doc0, title: 'A' };
    const doc2 = { ...doc0, title: 'AB' };
    const doc3 = { ...doc0, title: 'ABC' };

    const { result } = renderHook(() => useReadingV2UndoHistory());

    act(() => {
      result.current.recordSnapshot(doc0, { label: 'Edited title', coalesceKey: 'title', timestamp: 1000 });
      result.current.recordSnapshot(doc1, { label: 'Edited title', coalesceKey: 'title', timestamp: 1400 });
    });
    expect(result.current.undoCount).toBe(1);

    act(() => {
      result.current.recordSnapshot(doc2, { label: 'Edited title', coalesceKey: 'title', timestamp: 2400 });
    });
    expect(result.current.undoCount).toBe(2);

    let undone1: ReturnType<typeof result.current.undo> = null;
    act(() => {
      undone1 = result.current.undo(doc3);
    });
    expect(undone1?.doc.title).toBe('AB');
    expect(result.current.canRedo).toBe(true);

    let redone: ReturnType<typeof result.current.redo> = null;
    act(() => {
      redone = result.current.redo(doc2);
    });
    expect(redone?.doc.title).toBe('ABC');
    expect(result.current.canRedo).toBe(false);

    // Undo again then record a new edit -> redo stack clears
    act(() => {
      result.current.undo(doc3);
    });
    expect(result.current.canRedo).toBe(true);

    act(() => {
      result.current.recordSnapshot(doc2, { label: 'Branched edit', timestamp: 4000 });
    });
    expect(result.current.canRedo).toBe(false);

    act(() => {
      result.current.resetHistory();
    });
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
  });

  it('binds Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, and Ctrl+Y while suppressing shortcuts inside typing elements', () => {
    const onUndo = vi.fn();
    const onRedo = vi.fn();

    renderHook(() =>
      useReadingV2UndoShortcuts({
        enabled: true,
        canUndo: true,
        canRedo: true,
        onUndo,
        onRedo,
      }),
    );

    // Non-typing target triggers undo/redo
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, cancelable: true }));
    });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).toHaveBeenCalledTimes(2);

    // Typing targets suppress Studio undo/redo shortcuts
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const nestedChild = document.createElement('span');
    editable.appendChild(nestedChild);
    document.body.append(input, textarea, select, editable);

    for (const el of [input, textarea, select, editable, nestedChild]) {
      act(() => {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true, cancelable: true }));
      });
    }

    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).toHaveBeenCalledTimes(2);

    input.remove();
    textarea.remove();
    select.remove();
    editable.remove();
  });
});

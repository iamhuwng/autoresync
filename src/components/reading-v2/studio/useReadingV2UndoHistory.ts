import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReadingV2Document, ReadingV2DraftRecord, ReadingV2StimulusId } from '../../../types/readingV2.types';
import type { ReadingV2AuthoringSourceRecord } from '../../../services/reading-v2/readingV2AuthoringQuality.service';
import type { ReadingV2QuestionLinkTarget } from './readingV2StudioTaskMeta';

export const READING_V2_UNDO_MAX_ENTRIES = 40;
export const READING_V2_UNDO_COALESCE_MS = 800;

export interface ReadingV2UndoStateMeta {
  readonly title?: string;
  readonly authoringContext?: ReadingV2DraftRecord['authoringContext'];
  readonly sourceEvidence?: readonly ReadingV2AuthoringSourceRecord[];
  readonly selectedPassageId?: ReadingV2StimulusId | null;
  readonly selectedTaskGroupId?: string | null;
  readonly selectedQuestionLink?: ReadingV2QuestionLinkTarget | null;
}

export interface ReadingV2UndoEntry {
  readonly doc: ReadingV2Document;
  readonly meta?: ReadingV2UndoStateMeta;
  readonly label: string;
  readonly coalesceKey?: string;
  readonly timestamp: number;
}

export interface RecordReadingV2UndoOptions {
  readonly label: string;
  readonly coalesceKey?: string;
  readonly timestamp?: number;
  readonly meta?: ReadingV2UndoStateMeta;
}

export interface ReadingV2UndoResult {
  readonly doc: ReadingV2Document;
  readonly meta?: ReadingV2UndoStateMeta;
  readonly label: string;
}

interface UndoHistoryState {
  readonly past: readonly ReadingV2UndoEntry[];
  readonly future: readonly ReadingV2UndoEntry[];
}

export interface UseReadingV2UndoHistoryOptions {
  readonly maxEntries?: number;
  readonly coalesceWindowMs?: number;
}

/**
 * Bounded 40-step in-memory undo/redo history for Reading V2 Studio documents.
 * Coalesces rapid typing in the same field within 800ms by preserving the earliest
 * pre-edit snapshot while refreshing the entry timestamp & label.
 */
export function useReadingV2UndoHistory(options?: UseReadingV2UndoHistoryOptions) {
  const maxEntries = options?.maxEntries ?? READING_V2_UNDO_MAX_ENTRIES;
  const coalesceWindowMs = options?.coalesceWindowMs ?? READING_V2_UNDO_COALESCE_MS;

  const [state, setState] = useState<UndoHistoryState>({ past: [], future: [] });
  const stateRef = useRef<UndoHistoryState>(state);
  stateRef.current = state;

  const commitState = useCallback((next: UndoHistoryState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const recordSnapshot = useCallback(
    (previousDoc: ReadingV2Document, opts: RecordReadingV2UndoOptions) => {
      const now = opts.timestamp ?? Date.now();
      const current = stateRef.current;
      const top = current.past[current.past.length - 1];

      if (
        opts.coalesceKey
        && top?.coalesceKey === opts.coalesceKey
        && now - top.timestamp <= coalesceWindowMs
      ) {
        const updatedTop: ReadingV2UndoEntry = {
          ...top,
          label: opts.label,
          timestamp: now,
        };
        commitState({
          past: [...current.past.slice(0, -1), updatedTop],
          future: [],
        });
        return;
      }

      const nextEntry: ReadingV2UndoEntry = {
        doc: previousDoc,
        ...(opts.meta ? { meta: opts.meta } : {}),
        label: opts.label,
        ...(opts.coalesceKey ? { coalesceKey: opts.coalesceKey } : {}),
        timestamp: now,
      };
      const nextPast = [...current.past, nextEntry];
      const trimmedPast = nextPast.length > maxEntries
        ? nextPast.slice(nextPast.length - maxEntries)
        : nextPast;

      commitState({ past: trimmedPast, future: [] });
    },
    [coalesceWindowMs, maxEntries, commitState],
  );

  const resetHistory = useCallback(() => {
    if (stateRef.current.past.length === 0 && stateRef.current.future.length === 0) {
      return;
    }
    commitState({ past: [], future: [] });
  }, [commitState]);

  const undo = useCallback(
    (currentDoc: ReadingV2Document, currentMeta?: ReadingV2UndoStateMeta): ReadingV2UndoResult | null => {
      const current = stateRef.current;
      if (current.past.length === 0) return null;

      const target = current.past[current.past.length - 1]!;
      const redoEntry: ReadingV2UndoEntry = {
        doc: currentDoc,
        ...(currentMeta ? { meta: currentMeta } : {}),
        label: target.label,
        timestamp: Date.now(),
      };
      const nextFuture = [...current.future, redoEntry];
      const trimmedFuture = nextFuture.length > maxEntries
        ? nextFuture.slice(nextFuture.length - maxEntries)
        : nextFuture;

      commitState({
        past: current.past.slice(0, -1),
        future: trimmedFuture,
      });

      return { doc: target.doc, ...(target.meta ? { meta: target.meta } : {}), label: target.label };
    },
    [maxEntries, commitState],
  );

  const redo = useCallback(
    (currentDoc: ReadingV2Document, currentMeta?: ReadingV2UndoStateMeta): ReadingV2UndoResult | null => {
      const current = stateRef.current;
      if (current.future.length === 0) return null;

      const target = current.future[current.future.length - 1]!;
      const undoEntry: ReadingV2UndoEntry = {
        doc: currentDoc,
        ...(currentMeta ? { meta: currentMeta } : {}),
        label: target.label,
        timestamp: Date.now(),
      };
      const nextPast = [...current.past, undoEntry];
      const trimmedPast = nextPast.length > maxEntries
        ? nextPast.slice(nextPast.length - maxEntries)
        : nextPast;

      commitState({
        past: trimmedPast,
        future: current.future.slice(0, -1),
      });

      return { doc: target.doc, ...(target.meta ? { meta: target.meta } : {}), label: target.label };
    },
    [maxEntries, commitState],
  );

  const lastUndoEntry = state.past[state.past.length - 1] ?? null;
  const lastRedoEntry = state.future[state.future.length - 1] ?? null;

  return {
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    undoCount: state.past.length,
    redoCount: state.future.length,
    lastUndoLabel: lastUndoEntry?.label ?? null,
    lastRedoLabel: lastRedoEntry?.label ?? null,
    recordSnapshot,
    resetHistory,
    undo,
    redo,
  };
}

export function isUndoShortcutTypingElement(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement
    ? target
    : target instanceof Node
      ? target.parentElement
      : null;
  if (!el) return false;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.isContentEditable) return true;
  const contentEditableAttr = el.getAttribute('contenteditable');
  if (contentEditableAttr === '' || contentEditableAttr === 'true') return true;
  if (el.closest('[contenteditable="true"], [contenteditable=""]')) return true;
  const dialog = el.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"]');
  if (dialog) {
    const studioRoot = el.closest('.rv2-studio-root');
    if (!studioRoot || studioRoot.contains(dialog)) return true;
  }
  return false;
}

export interface UseReadingV2UndoShortcutsOptions {
  readonly enabled: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
}

/**
 * Binds Ctrl/Cmd+Z (undo) and Ctrl/Cmd+Shift+Z / Ctrl+Y (redo) globally in Studio
 * when focus is not inside a typing control or modal dialog.
 */
export function useReadingV2UndoShortcuts({
  enabled,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: UseReadingV2UndoShortcutsOptions) {
  const onUndoRef = useRef(onUndo);
  const onRedoRef = useRef(onRedo);
  onUndoRef.current = onUndo;
  onRedoRef.current = onRedo;

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!active) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      if (isUndoShortcutTypingElement(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === 'z') {
        if (event.shiftKey) {
          if (!canRedo) return;
          event.preventDefault();
          onRedoRef.current();
        } else {
          if (!canUndo) return;
          event.preventDefault();
          onUndoRef.current();
        }
      } else if (key === 'y' && !event.shiftKey && event.ctrlKey) {
        if (!canRedo) return;
        event.preventDefault();
        onRedoRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      active = false;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled, canUndo, canRedo]);
}

import { useCallback, useRef, useState } from 'react';
import type { ListeningV2Document } from '../../../types/listeningV2.types';

export const LISTENING_V2_UNDO_MAX_ENTRIES = 40;
export const LISTENING_V2_UNDO_COALESCE_MS = 800;

export interface ListeningV2UndoEntry {
  readonly doc: ListeningV2Document;
  readonly label: string;
  readonly coalesceKey?: string;
  readonly timestamp: number;
}

export interface RecordUndoStepOptions {
  readonly label: string;
  readonly coalesceKey?: string;
  readonly timestamp?: number;
}

export interface ListeningV2UndoResult {
  readonly doc: ListeningV2Document;
  readonly label: string;
}

interface UndoHistoryState {
  /** Snapshots to restore when undoing (top of stack is most recent pre-edit snapshot). */
  readonly past: readonly ListeningV2UndoEntry[];
  /** Snapshots to restore when redoing (top of stack is most recent undone post-edit snapshot). */
  readonly future: readonly ListeningV2UndoEntry[];
}

export interface UseListeningV2UndoHistoryOptions {
  readonly maxEntries?: number;
  readonly coalesceWindowMs?: number;
}

/**
 * Bounded in-memory undo/redo stack for Listening V2 Studio.
 * - Keeps up to 40 entries with `{ doc, label, coalesceKey?, timestamp }`.
 * - Coalesces rapid typing in the same field within 800ms by keeping the
 *   earliest pre-edit snapshot while refreshing the entry's timestamp & label.
 * - Supports mandatory history barriers (`pushBarrier()`) for server-coupled
 *   operations (Library pin insert/upgrade, Audio attach/remove, Conflict reload,
 *   Keep as copy, Publish) so Undo can never desync server-coupled state.
 */
export function useListeningV2UndoHistory(options?: UseListeningV2UndoHistoryOptions) {
  const maxEntries = options?.maxEntries ?? LISTENING_V2_UNDO_MAX_ENTRIES;
  const coalesceWindowMs = options?.coalesceWindowMs ?? LISTENING_V2_UNDO_COALESCE_MS;

  const [state, setState] = useState<UndoHistoryState>({ past: [], future: [] });
  const stateRef = useRef<UndoHistoryState>(state);
  stateRef.current = state;

  const commitState = useCallback((next: UndoHistoryState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  /**
   * Record the pre-edit document snapshot before a user mutation is applied.
   */
  const recordSnapshot = useCallback(
    (previousDoc: ListeningV2Document, opts: RecordUndoStepOptions) => {
      const now = opts.timestamp ?? Date.now();
      const current = stateRef.current;
      const top = current.past[current.past.length - 1];

      if (
        opts.coalesceKey
        && top?.coalesceKey === opts.coalesceKey
        && now - top.timestamp <= coalesceWindowMs
      ) {
        // Keep the original pre-typing snapshot, just refresh timestamp & label
        const updatedTop: ListeningV2UndoEntry = {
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

      const nextEntry: ListeningV2UndoEntry = {
        doc: previousDoc,
        label: opts.label,
        ...(opts.coalesceKey ? { coalesceKey: opts.coalesceKey } : {}),
        timestamp: now,
      };
      const nextPast = [...current.past, nextEntry];
      const trimmedPast = nextPast.length > maxEntries
        ? nextPast.slice(nextPast.length - maxEntries)
        : nextPast;

      commitState({
        past: trimmedPast,
        future: [],
      });
    },
    [coalesceWindowMs, maxEntries, commitState],
  );

  /**
   * Enforce a history barrier across server-coupled operations so neither
   * undo nor redo can cross the boundary.
   */
  const pushBarrier = useCallback(() => {
    if (stateRef.current.past.length === 0 && stateRef.current.future.length === 0) {
      return;
    }
    commitState({ past: [], future: [] });
  }, [commitState]);

  /**
   * Pop the most recent undo snapshot and push `currentDoc` onto the redo stack.
   */
  const undo = useCallback(
    (currentDoc: ListeningV2Document): ListeningV2UndoResult | null => {
      const current = stateRef.current;
      if (current.past.length === 0) return null;

      const target = current.past[current.past.length - 1]!;
      const redoEntry: ListeningV2UndoEntry = {
        doc: currentDoc,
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

      return { doc: target.doc, label: target.label };
    },
    [maxEntries, commitState],
  );

  /**
   * Pop the most recent redo snapshot and push `currentDoc` back onto the undo stack.
   */
  const redo = useCallback(
    (currentDoc: ListeningV2Document): ListeningV2UndoResult | null => {
      const current = stateRef.current;
      if (current.future.length === 0) return null;

      const target = current.future[current.future.length - 1]!;
      const undoEntry: ListeningV2UndoEntry = {
        doc: currentDoc,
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

      return { doc: target.doc, label: target.label };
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
    pushBarrier,
    undo,
    redo,
  };
}

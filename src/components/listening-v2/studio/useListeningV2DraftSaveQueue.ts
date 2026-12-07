import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '../../modern';
import type { ListeningV2Document, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import {
  ListeningV2RevisionConflictError,
  type ListeningV2DraftRecord,
} from '../../../services/listening-v2/listeningV2Repository.service';
import type { ListeningV2SaveStatus } from './listeningV2Studio.types';

export const LISTENING_V2_AUTOSAVE_DEBOUNCE_MS = 2500;

export interface ListeningV2ConflictState {
  readonly expectedRevision: number;
  readonly actualRevision: number;
  readonly remoteDraft: ListeningV2DraftRecord;
}

export interface SaveDocumentNowOptions {
  readonly silent?: boolean;
  readonly syncingAudioSlot?: ListeningV2PartNumber;
  readonly totalQuestions?: number;
  readonly source?: 'manual' | 'autosave' | 'flush' | 'system';
}

interface UseListeningV2DraftSaveQueueParams {
  readonly initialRevision: number;
  readonly latestDocRef: React.MutableRefObject<ListeningV2Document>;
  readonly onSaveDraft: (
    doc: ListeningV2Document,
    expectedRevision: number,
  ) => Promise<ListeningV2DraftRecord>;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly autosaveSuspended?: boolean;
  readonly autosaveDelayMs?: number;
}

function handleSaveError(
  err: unknown,
  source: NonNullable<SaveDocumentNowOptions['source']>,
  onTrackAction: ((action: string, metadata?: Record<string, unknown>) => void) | undefined,
  onConflict: (conflict: ListeningV2ConflictState) => void,
) {
  if (source === 'autosave') {
    onTrackAction?.('listeningV2StudioAutosave', {
      outcome: 'error',
      conflict: err instanceof ListeningV2RevisionConflictError,
      reason: err instanceof Error ? err.message : 'unknown',
    });
  }
  if (err instanceof ListeningV2RevisionConflictError) {
    onConflict({
      expectedRevision: err.expectedRevision,
      actualRevision: err.actualRevision,
      remoteDraft: err.remoteDraft,
    });
    toast.error('A newer version of this draft exists.');
    return;
  }
  toast.error(err instanceof Error ? err.message : 'Could not save draft.');
}

/**
 * Revision-aware serialized save queue for Listening V2 Studio.
 * - Tracks `editSeqRef` so edits typed while a save is in flight stay `'unsaved'`
 *   and automatically reschedule autosave (never after unmount).
 * - Never speculatively overwrites `latestDocRef.current` before persistence succeeds.
 * - Coalesces debounced silent autosave into a single ref-driven "save-latest" job
 *   immune to `onSaveDraft` callback identity changes.
 */
export function useListeningV2DraftSaveQueue({
  initialRevision,
  latestDocRef,
  onSaveDraft,
  onTrackAction,
  autosaveSuspended = false,
  autosaveDelayMs = LISTENING_V2_AUTOSAVE_DEBOUNCE_MS,
}: UseListeningV2DraftSaveQueueParams) {
  const [revision, setRevision] = useState<number>(initialRevision);
  const [saveStatus, setSaveStatus] = useState<ListeningV2SaveStatus>('saved');
  const [conflictState, setConflictStateRaw] = useState<ListeningV2ConflictState | null>(null);
  const [syncingAudioSlots, setSyncingAudioSlots] = useState<readonly ListeningV2PartNumber[]>([]);

  const revisionRef = useRef(initialRevision);
  const chainRef = useRef<Promise<number | null>>(Promise.resolve(initialRevision));
  const editSeqRef = useRef(0);
  const lastSavedSeqRef = useRef(0);
  const saveStatusRef = useRef<ListeningV2SaveStatus>('saved');
  const hasConflictRef = useRef(false);
  const mountedRef = useRef(true);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autosaveQueuedRef = useRef(false);
  const autosavePausedOnErrorRef = useRef(false);
  const activeSyncSlotsRef = useRef<Map<ListeningV2PartNumber, number>>(new Map());

  const onSaveDraftRef = useRef(onSaveDraft);
  onSaveDraftRef.current = onSaveDraft;
  const onTrackActionRef = useRef(onTrackAction);
  onTrackActionRef.current = onTrackAction;
  const autosaveDelayMsRef = useRef(autosaveDelayMs);
  autosaveDelayMsRef.current = autosaveDelayMs;

  const setConflictState = useCallback((next: ListeningV2ConflictState | null) => {
    hasConflictRef.current = next !== null;
    if (mountedRef.current) setConflictStateRaw(next);
  }, []);

  const effectiveSuspended =
    autosaveSuspended || conflictState !== null || syncingAudioSlots.length > 0;
  const effectiveSuspendedRef = useRef(effectiveSuspended);
  effectiveSuspendedRef.current = effectiveSuspended;

  const isAutosaveSuspended = () =>
    !mountedRef.current
    || effectiveSuspendedRef.current
    || hasConflictRef.current
    || activeSyncSlotsRef.current.size > 0;

  const setSaveStatusSafe = useCallback((next: ListeningV2SaveStatus) => {
    saveStatusRef.current = next;
    if (mountedRef.current) setSaveStatus(next);
  }, []);

  const clearAutosaveTimer = useCallback(() => {
    if (autosaveTimerRef.current !== null) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
  }, []);

  const scheduleAutosaveRef = useRef<() => void>(() => {});

  const runSerializedSave = useCallback(
    (explicitDoc: ListeningV2Document | undefined, options?: SaveDocumentNowOptions): Promise<number | null> => {
      const source = options?.source ?? 'manual';
      const slot = options?.syncingAudioSlot;
      const seqAtCall = editSeqRef.current;
      if (slot !== undefined) {
        activeSyncSlotsRef.current.set(slot, (activeSyncSlotsRef.current.get(slot) ?? 0) + 1);
        if (mountedRef.current) {
          setSyncingAudioSlots((prev) => (prev.includes(slot) ? prev : [...prev, slot]));
        }
      }
      if (source !== 'autosave') autosavePausedOnErrorRef.current = false;

      const task = chainRef.current.then(async (): Promise<number | null> => {
        if (source === 'autosave') {
          autosaveQueuedRef.current = false;
          if (isAutosaveSuspended() || autosavePausedOnErrorRef.current || editSeqRef.current === lastSavedSeqRef.current) {
            return revisionRef.current;
          }
        }
        const seqAtEnqueue = explicitDoc !== undefined ? seqAtCall : editSeqRef.current;
        const targetDoc = explicitDoc ?? latestDocRef.current;
        setSaveStatusSafe('saving');
        if (source === 'manual') {
          onTrackActionRef.current?.('listeningV2StudioSaveDraft', { totalQuestions: options?.totalQuestions ?? 0 });
        }
        try {
          const saved = await onSaveDraftRef.current(targetDoc, revisionRef.current);
          revisionRef.current = saved.revision;
          if (mountedRef.current) setRevision(saved.revision);
          lastSavedSeqRef.current = seqAtEnqueue;
          if (editSeqRef.current === seqAtEnqueue) {
            setSaveStatusSafe('saved');
          } else {
            setSaveStatusSafe('unsaved');
            if (mountedRef.current) scheduleAutosaveRef.current();
          }
          if (!options?.silent && source !== 'autosave') toast.success('Draft saved.');
          return saved.revision;
        } catch (err) {
          autosavePausedOnErrorRef.current = true;
          setSaveStatusSafe('error');
          handleSaveError(err, source, onTrackActionRef.current, (conflict) => {
            hasConflictRef.current = true;
            if (mountedRef.current) setConflictStateRaw(conflict);
          });
          return null;
        } finally {
          if (slot !== undefined) {
            const remaining = (activeSyncSlotsRef.current.get(slot) ?? 1) - 1;
            if (remaining <= 0) {
              activeSyncSlotsRef.current.delete(slot);
              if (mountedRef.current) setSyncingAudioSlots((prev) => prev.filter((item) => item !== slot));
            } else {
              activeSyncSlotsRef.current.set(slot, remaining);
            }
          }
        }
      });
      chainRef.current = task.catch(() => null);
      return task;
    },
    [latestDocRef, setSaveStatusSafe],
  );

  const enqueueAutosave = useCallback(() => {
    if (isAutosaveSuspended() || autosavePausedOnErrorRef.current || autosaveQueuedRef.current || editSeqRef.current === lastSavedSeqRef.current) {
      return;
    }
    autosaveQueuedRef.current = true;
    void runSerializedSave(undefined, { silent: true, source: 'autosave' });
  }, [runSerializedSave]);

  const scheduleAutosave = useCallback(() => {
    clearAutosaveTimer();
    if (isAutosaveSuspended() || autosavePausedOnErrorRef.current || editSeqRef.current === lastSavedSeqRef.current) {
      return;
    }
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      enqueueAutosave();
    }, autosaveDelayMsRef.current);
  }, [clearAutosaveTimer, enqueueAutosave]);
  scheduleAutosaveRef.current = scheduleAutosave;

  useEffect(() => {
    if (effectiveSuspended) clearAutosaveTimer();
    else if (editSeqRef.current !== lastSavedSeqRef.current && !autosavePausedOnErrorRef.current) scheduleAutosave();
  }, [effectiveSuspended, clearAutosaveTimer, scheduleAutosave]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearAutosaveTimer();
    };
  }, [clearAutosaveTimer]);

  const syncRevision = useCallback((nextRev: number) => {
    revisionRef.current = nextRev;
    if (mountedRef.current) setRevision(nextRev);
  }, []);

  const markSavedClean = useCallback(() => {
    clearAutosaveTimer();
    lastSavedSeqRef.current = editSeqRef.current;
    autosavePausedOnErrorRef.current = false;
    setSaveStatusSafe('saved');
  }, [clearAutosaveTimer, setSaveStatusSafe]);

  const noteDocumentEdit = useCallback(() => {
    editSeqRef.current += 1;
    autosavePausedOnErrorRef.current = false;
    setSaveStatusSafe('unsaved');
    scheduleAutosave();
  }, [scheduleAutosave, setSaveStatusSafe]);

  const saveDocumentNow = useCallback(
    (nextDoc?: ListeningV2Document, options?: SaveDocumentNowOptions) => {
      clearAutosaveTimer();
      return runSerializedSave(nextDoc, options);
    },
    [clearAutosaveTimer, runSerializedSave],
  );

  const flushPendingSave = useCallback(async (): Promise<number | null> => {
    clearAutosaveTimer();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await chainRef.current;
      if (hasConflictRef.current) return null;
      if (editSeqRef.current === lastSavedSeqRef.current && saveStatusRef.current === 'saved') {
        return revisionRef.current;
      }
      const committed = await runSerializedSave(undefined, { silent: true, source: 'flush' });
      if (committed === null || hasConflictRef.current) return null;
      if (editSeqRef.current === lastSavedSeqRef.current && saveStatusRef.current === 'saved') {
        return committed;
      }
    }
    return null;
  }, [clearAutosaveTimer, runSerializedSave]);

  return {
    revision, revisionRef, editSeqRef, saveStatus, setSaveStatus: setSaveStatusSafe,
    conflictState, setConflictState, syncingAudioSlots, syncRevision,
    markSavedClean, noteDocumentEdit, saveDocumentNow, flushPendingSave,
  };
}

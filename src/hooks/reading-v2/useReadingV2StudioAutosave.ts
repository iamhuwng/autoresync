import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ReadingV2StudioSaveResult,
  ReadingV2StudioWorkflowSnapshot,
} from '../../components/reading-v2/studio/ReadingV2StudioShell';

export const READING_V2_STUDIO_AUTOSAVE_DEBOUNCE_MS = 2500;

export interface ReadingV2StudioAutosaveResult {
  readonly status: 'saved' | 'failed';
  readonly draftId: string;
  readonly revision?: number;
  readonly error?: unknown;
}

export interface UseReadingV2StudioAutosaveOptions {
  readonly autosaveKey: string;
  readonly enabled: boolean;
  /** Debounce delay in ms before queued edits flush (default 2500ms). */
  readonly debounceMs?: number;
  /** Backwards-compatible alias for `debounceMs`. */
  readonly intervalMs?: number;
  readonly saveDraft: (snapshot: ReadingV2StudioWorkflowSnapshot) => ReadingV2StudioSaveResult | Promise<ReadingV2StudioSaveResult>;
  readonly onResult?: (result: ReadingV2StudioAutosaveResult) => void;
}

const isConflictError = (error: unknown): boolean =>
  error instanceof Error && 'payload' in error;

export const useReadingV2StudioAutosave = ({
  autosaveKey,
  enabled,
  debounceMs,
  intervalMs,
  saveDraft,
  onResult,
}: UseReadingV2StudioAutosaveOptions) => {
  const effectiveDebounceMs = debounceMs ?? intervalMs ?? READING_V2_STUDIO_AUTOSAVE_DEBOUNCE_MS;
  const editSeqRef = useRef(0);

  const session = useMemo(() => ({
    active: true,
    pending: null as ReadingV2StudioWorkflowSnapshot | null,
    pendingSeq: 0,
    savedSeq: 0,
    conflictBlocked: false,
    timerId: null as ReturnType<typeof setTimeout> | null,
    inFlight: null as Promise<ReadingV2StudioSaveResult | undefined> | null,
    revision: undefined as number | undefined,
  }), [autosaveKey, enabled]);

  const sessionRef = useRef(session);
  sessionRef.current = session;
  const saveDraftRef = useRef(saveDraft);
  const onResultRef = useRef(onResult);
  saveDraftRef.current = saveDraft;
  onResultRef.current = onResult;

  const [saveState, setSaveState] = useState<'saved' | 'dirty' | 'saving' | 'error' | 'conflict'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);

  const clearDebounceTimer = useCallback((target: typeof session) => {
    if (target.timerId !== null) {
      clearTimeout(target.timerId);
      target.timerId = null;
    }
  }, []);

  const flushRef = useRef<() => Promise<ReadingV2StudioSaveResult | undefined>>(() => Promise.resolve(undefined));

  const scheduleDebouncedFlush = useCallback((target: typeof session) => {
    clearDebounceTimer(target);
    if (!enabled || !target.active || sessionRef.current !== target) return;
    target.timerId = setTimeout(() => {
      target.timerId = null;
      if (sessionRef.current !== target || !target.active) return;
      void flushRef.current().catch(() => undefined);
    }, effectiveDebounceMs);
  }, [clearDebounceTimer, effectiveDebounceMs, enabled]);

  const flush = useCallback(async (): Promise<ReadingV2StudioSaveResult | undefined> => {
    clearDebounceTimer(session);
    if (!enabled || !session.active || sessionRef.current !== session || session.conflictBlocked) {
      return undefined;
    }

    let lastResult: ReadingV2StudioSaveResult | undefined;
    while (sessionRef.current === session && session.active && !session.conflictBlocked) {
      if (session.inFlight) {
        lastResult = await session.inFlight;
        continue;
      }
      if (!session.pending) break;

      const save = saveDraftRef.current;
      const run = Promise.resolve().then(async () => {
        let result: ReadingV2StudioSaveResult | undefined;
        while (session.pending && sessionRef.current === session && session.active && !session.conflictBlocked) {
          clearDebounceTimer(session);
          const snapshot = { ...session.pending, revision: session.revision ?? session.pending.revision };
          const attemptSeq = session.pendingSeq;
          session.pending = null;
          setSaveState('saving');
          try {
            result = await save(snapshot);
            if (sessionRef.current !== session || !session.active) return undefined;
            session.revision = result.revision;
            session.savedSeq = Math.max(session.savedSeq, attemptSeq);
            session.conflictBlocked = false;
            setSaveError(null);
            setSaveState(session.pending ? 'dirty' : 'saved');
            onResultRef.current?.({ status: 'saved', draftId: snapshot.draftId, revision: result.revision });
          } catch (error) {
            if (sessionRef.current !== session || !session.active) return undefined;
            if (!session.pending) {
              session.pending = snapshot;
              session.pendingSeq = attemptSeq;
            }
            const conflict = isConflictError(error);
            if (conflict) {
              session.conflictBlocked = true;
            }
            setSaveState(conflict ? 'conflict' : 'error');
            setSaveError(error instanceof Error ? error.message : 'Could not save this draft.');
            onResultRef.current?.({ status: 'failed', draftId: snapshot.draftId, error });
            if (!conflict) {
              scheduleDebouncedFlush(session);
            }
            throw error;
          }
        }
        return result;
      }).finally(() => {
        if (session.inFlight === run) {
          session.inFlight = null;
        }
        if (
          session.pending
          && sessionRef.current === session
          && session.active
          && !session.conflictBlocked
          && session.timerId === null
        ) {
          scheduleDebouncedFlush(session);
        }
      });
      session.inFlight = run;
      lastResult = await run;
    }
    return lastResult;
  }, [clearDebounceTimer, enabled, scheduleDebouncedFlush, session]);

  flushRef.current = flush;

  const queueAutosave = useCallback((snapshot: ReadingV2StudioWorkflowSnapshot) => {
    if (!enabled || !session.active || sessionRef.current !== session) return;
    editSeqRef.current += 1;
    session.pending = snapshot;
    session.pendingSeq = editSeqRef.current;
    setSaveState((state) => (state === 'error' || state === 'conflict' ? state : 'dirty'));
    if (!session.inFlight && !session.conflictBlocked) {
      scheduleDebouncedFlush(session);
    }
  }, [enabled, scheduleDebouncedFlush, session]);

  const saveNow = useCallback(async (snapshot: ReadingV2StudioWorkflowSnapshot): Promise<ReadingV2StudioSaveResult> => {
    if (!enabled || !session.active || sessionRef.current !== session) {
      throw new Error('The draft session changed before the save was acknowledged.');
    }
    session.conflictBlocked = false;
    editSeqRef.current += 1;
    session.pending = snapshot;
    session.pendingSeq = editSeqRef.current;
    clearDebounceTimer(session);

    let result = await flush();
    while (session.pending && sessionRef.current === session && session.active && !session.conflictBlocked) {
      result = await flush();
    }
    if (!result || sessionRef.current !== session || !session.active) {
      throw new Error('The draft session changed before the save was acknowledged.');
    }
    return result;
  }, [clearDebounceTimer, enabled, flush, session]);

  useEffect(() => {
    session.active = true;
    setSaveState('saved');
    setSaveError(null);
    return () => {
      session.active = false;
      clearDebounceTimer(session);
    };
  }, [clearDebounceTimer, enabled, session]);

  return { queueAutosave, saveNow, flush, saveState, saveError };
};

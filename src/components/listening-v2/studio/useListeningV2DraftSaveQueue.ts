import { useCallback, useRef, useState } from 'react';
import { toast } from '../../modern';
import type { ListeningV2Document, ListeningV2PartNumber } from '../../../types/listeningV2.types';
import {
  ListeningV2RevisionConflictError,
  type ListeningV2DraftRecord,
} from '../../../services/listening-v2/listeningV2Repository.service';
import type { ListeningV2SaveStatus } from './listeningV2Studio.types';

export interface ListeningV2ConflictState {
  readonly expectedRevision: number;
  readonly actualRevision: number;
  readonly remoteDraft: ListeningV2DraftRecord;
}

export interface SaveDocumentNowOptions {
  readonly silent?: boolean;
  readonly syncingAudioSlot?: ListeningV2PartNumber;
  readonly totalQuestions?: number;
}

interface UseListeningV2DraftSaveQueueParams {
  readonly initialRevision: number;
  readonly latestDocRef: React.MutableRefObject<ListeningV2Document>;
  readonly onSaveDraft: (
    doc: ListeningV2Document,
    expectedRevision: number,
  ) => Promise<ListeningV2DraftRecord>;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
}

/**
 * Revision-aware serialized save queue for Listening V2 Studio.
 * Guarantees consecutive saves (including immediate Library-pin saves + manual
 * saves) always execute in order using the latest committed revision.
 */
export function useListeningV2DraftSaveQueue({
  initialRevision,
  latestDocRef,
  onSaveDraft,
  onTrackAction,
}: UseListeningV2DraftSaveQueueParams) {
  const [revision, setRevision] = useState<number>(initialRevision);
  const [saveStatus, setSaveStatus] = useState<ListeningV2SaveStatus>('saved');
  const [conflictState, setConflictState] = useState<ListeningV2ConflictState | null>(null);
  const [syncingAudioSlots, setSyncingAudioSlots] = useState<readonly ListeningV2PartNumber[]>([]);

  const revisionRef = useRef<number>(initialRevision);
  const chainRef = useRef<Promise<number | null>>(Promise.resolve(initialRevision));

  const syncRevision = useCallback((nextRev: number) => {
    revisionRef.current = nextRev;
    setRevision(nextRev);
  }, []);

  const saveDocumentNow = useCallback(
    (
      nextDoc?: ListeningV2Document,
      options?: SaveDocumentNowOptions,
    ): Promise<number | null> => {
      const targetDoc = nextDoc ?? latestDocRef.current;
      latestDocRef.current = targetDoc;
      const slot = options?.syncingAudioSlot;
      if (slot !== undefined) {
        setSyncingAudioSlots((prev) => (prev.includes(slot) ? prev : [...prev, slot]));
      }

      const task = chainRef.current.then(async (): Promise<number | null> => {
        setSaveStatus('saving');
        onTrackAction?.('listeningV2StudioSaveDraft', {
          totalQuestions: options?.totalQuestions ?? 0,
        });
        try {
          const saved = await onSaveDraft(targetDoc, revisionRef.current);
          revisionRef.current = saved.revision;
          setRevision(saved.revision);
          setSaveStatus('saved');
          if (!options?.silent) {
            toast.success('Draft saved.');
          }
          return saved.revision;
        } catch (err) {
          if (err instanceof ListeningV2RevisionConflictError) {
            setSaveStatus('error');
            setConflictState({
              expectedRevision: err.expectedRevision,
              actualRevision: err.actualRevision,
              remoteDraft: err.remoteDraft,
            });
            toast.error('A newer version of this draft exists.');
            return null;
          }
          setSaveStatus('error');
          toast.error(err instanceof Error ? err.message : 'Could not save draft.');
          return null;
        } finally {
          if (slot !== undefined) {
            setSyncingAudioSlots((prev) => prev.filter((item) => item !== slot));
          }
        }
      });

      chainRef.current = task.catch(() => null);
      return task;
    },
    [latestDocRef, onSaveDraft, onTrackAction],
  );

  return {
    revision,
    revisionRef,
    saveStatus,
    setSaveStatus,
    conflictState,
    setConflictState,
    syncingAudioSlots,
    syncRevision,
    saveDocumentNow,
  };
}

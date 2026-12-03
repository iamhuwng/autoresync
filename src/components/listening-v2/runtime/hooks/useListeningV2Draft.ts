import { useCallback, useEffect, useRef, useState } from 'react';
import { storage } from '../../../../core/platform/storage';
import type { ListeningV2PartNumber } from '../../../../types/listeningV2.types';
import type { ListeningV2RawAnswers } from '../../../../services/listening-v2/listeningV2Grading.service';
import type {
  ListeningV2ContrastMode,
  ListeningV2DraftEnvelope,
  ListeningV2Highlight,
  ListeningV2Note,
  ListeningV2TextSize,
} from '../listeningV2Runtime.types';

export interface HydratedDraftCallbacks {
  readonly onHydrateAnswers: (
    savedAnswers: ListeningV2RawAnswers,
    dirtyInteractionIds: ReadonlySet<string>,
  ) => void;
  readonly onHydrateHighlights: (highlights: readonly ListeningV2Highlight[]) => void;
  readonly onHydrateNotes: (notes: readonly ListeningV2Note[]) => void;
  readonly onHydrateFlagged: (flagged: readonly string[]) => void;
  readonly onHydrateContrast: (contrast: ListeningV2ContrastMode) => void;
  readonly onHydrateTextSize: (textSize: ListeningV2TextSize) => void;
  readonly onHydrateActivePart: (partNumber: ListeningV2PartNumber) => void;
  readonly onHydrateAudioState: (state: {
    playingPartNumber?: ListeningV2PartNumber;
    audioPositionSeconds?: number;
  }) => void;
  readonly onHydrateTiming: (timing: {
    startedAt?: number;
    deadlineAt?: number;
    reviewDeadlineAt?: number | null;
  }) => void;
}

export interface UseListeningV2DraftOptions {
  readonly draftStorageKey?: string;
  readonly enabled: boolean;
  readonly envelope: Omit<ListeningV2DraftEnvelope, 'version' | 'updatedAt'>;
  readonly callbacks: HydratedDraftCallbacks;
}

export interface UseListeningV2DraftResult {
  readonly hydrated: boolean;
  readonly markInteractionDirty: (interactionId: string) => void;
  readonly markInteractionsDirty: (interactionIds: readonly string[]) => void;
  readonly clearDraft: () => Promise<void>;
}

/**
 * Persists and hydrates LisV2 runtime draft state via platform `storage`.
 * Tracks interaction IDs edited before async hydration resolves so user input is never clobbered.
 */
export function useListeningV2Draft({
  draftStorageKey,
  enabled,
  envelope,
  callbacks,
}: UseListeningV2DraftOptions): UseListeningV2DraftResult {
  const [hydrated, setHydrated] = useState(!draftStorageKey);
  const dirtyIdsRef = useRef<Set<string>>(new Set());
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const markInteractionDirty = useCallback((interactionId: string) => {
    dirtyIdsRef.current.add(interactionId);
  }, []);

  const markInteractionsDirty = useCallback((interactionIds: readonly string[]) => {
    for (const id of interactionIds) {
      dirtyIdsRef.current.add(id);
    }
  }, []);

  // Hydrate once per draftStorageKey
  useEffect(() => {
    if (!draftStorageKey) {
      setHydrated(true);
      return;
    }

    let cancelled = false;
    setHydrated(false);

    void storage
      .get<ListeningV2DraftEnvelope>(draftStorageKey)
      .then((saved) => {
        if (cancelled) return;
        if (saved && saved.version === 1) {
          const cb = callbacksRef.current;
          if (saved.answers && typeof saved.answers === 'object') {
            cb.onHydrateAnswers(saved.answers, dirtyIdsRef.current);
          }
          if (Array.isArray(saved.highlights)) {
            cb.onHydrateHighlights(saved.highlights);
          }
          if (Array.isArray(saved.notes)) {
            cb.onHydrateNotes(saved.notes);
          }
          if (Array.isArray(saved.flaggedInteractionIds)) {
            cb.onHydrateFlagged(saved.flaggedInteractionIds);
          }
          if (saved.contrast) {
            cb.onHydrateContrast(saved.contrast);
          }
          if (saved.textSize) {
            cb.onHydrateTextSize(saved.textSize);
          }
          if (saved.activePartNumber) {
            cb.onHydrateActivePart(saved.activePartNumber);
          }
          if (
            saved.playingPartNumber !== undefined ||
            saved.audioPositionSeconds !== undefined
          ) {
            cb.onHydrateAudioState({
              playingPartNumber: saved.playingPartNumber,
              audioPositionSeconds: saved.audioPositionSeconds,
            });
          }
          if (
            saved.startedAt !== undefined ||
            saved.deadlineAt !== undefined ||
            saved.reviewDeadlineAt !== undefined
          ) {
            cb.onHydrateTiming({
              startedAt: saved.startedAt,
              deadlineAt: saved.deadlineAt,
              reviewDeadlineAt: saved.reviewDeadlineAt,
            });
          }
        }
        setHydrated(true);
      })
      .catch(() => {
        if (!cancelled) {
          setHydrated(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [draftStorageKey]);

  // Persist changes after hydration completes
  useEffect(() => {
    if (!draftStorageKey || !hydrated || !enabled) return;
    const payload: ListeningV2DraftEnvelope = {
      version: 1,
      ...envelope,
      updatedAt: Date.now(),
    };
    void storage.set(draftStorageKey, payload);
  }, [draftStorageKey, hydrated, enabled, envelope]);

  const clearDraft = useCallback(async () => {
    if (!draftStorageKey) return;
    await storage.remove(draftStorageKey);
  }, [draftStorageKey]);

  return {
    hydrated,
    markInteractionDirty,
    markInteractionsDirty,
    clearDraft,
  };
}

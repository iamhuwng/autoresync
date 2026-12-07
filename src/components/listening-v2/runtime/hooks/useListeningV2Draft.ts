import { useCallback, useEffect, useRef, useState } from 'react';
import { storage } from '../../../../core/platform/storage';
import type { ListeningV2PartNumber } from '../../../../types/listeningV2.types';
import type { ListeningV2RawAnswers } from '../../../../services/listening-v2/listeningV2Grading.service';
import type {
  ListeningV2ContrastMode,
  ListeningV2CourseDraftMeta,
  ListeningV2DraftEnvelope,
  ListeningV2Highlight,
  ListeningV2Note,
  ListeningV2TextSize,
} from '../listeningV2Runtime.types';
import { LISTENING_V2_CLIENT_VERSION } from '../../../../services/listening-v2/listeningV2CoursePlacement.service';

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
    pausedTiming?: ListeningV2DraftEnvelope['pausedTiming'];
  }) => void;
}

export interface UseListeningV2DraftOptions {
  readonly draftStorageKey?: string;
  readonly courseDraftMeta?: ListeningV2CourseDraftMeta;
  readonly onHydrateDraftSubmissionId?: (draftSubmissionId: string) => void;
  readonly enabled: boolean;
  readonly envelope: Omit<ListeningV2DraftEnvelope, 'version' | 'updatedAt'>;
  readonly callbacks: HydratedDraftCallbacks;
}

export interface UseListeningV2DraftResult {
  readonly hydrated: boolean;
  readonly markInteractionDirty: (interactionId: string) => void;
  readonly markInteractionsDirty: (interactionIds: readonly string[]) => void;
  readonly saveDraftNow: (
    overrides: Pick<ListeningV2DraftEnvelope, 'audioPositionSeconds' | 'pausedTiming'>,
  ) => Promise<void>;
  readonly discardDraft: () => Promise<void>;
  readonly clearDraft: () => Promise<void>;
}

function evaluateCourseDraftHydration(
  saved: ListeningV2DraftEnvelope,
  meta: ListeningV2CourseDraftMeta | undefined,
): { readonly allowHydrate: boolean; readonly shouldClearStaleDraft: boolean } {
  const baseMetaMatches =
    !meta ||
    (saved.placementId === meta.placementId &&
      saved.moduleId === meta.moduleId &&
      saved.pinnedVersionId === meta.pinnedVersionId);
  if (!meta || !baseMetaMatches) {
    return { allowHydrate: baseMetaMatches, shouldClearStaleDraft: false };
  }
  if (typeof saved.courseAttemptId === 'string' && saved.courseAttemptId.trim()) {
    if (meta.courseAttemptId && saved.courseAttemptId !== meta.courseAttemptId) {
      return { allowHydrate: false, shouldClearStaleDraft: true };
    }
    return { allowHydrate: true, shouldClearStaleDraft: false };
  }
  if (saved.clientVersion === 'm4') {
    if (!meta.courseAttemptId) return { allowHydrate: true, shouldClearStaleDraft: false };
    return meta.m4DraftAttachAllowed === true
      ? { allowHydrate: true, shouldClearStaleDraft: false }
      : { allowHydrate: false, shouldClearStaleDraft: meta.supersededDraftVersion !== true };
  }
  return { allowHydrate: !meta.courseAttemptId, shouldClearStaleDraft: false };
}

function applyHydratedDraft(
  saved: ListeningV2DraftEnvelope,
  cb: HydratedDraftCallbacks,
  dirtyIds: ReadonlySet<string>,
) {
  if (saved.answers && typeof saved.answers === 'object') {
    cb.onHydrateAnswers(saved.answers, dirtyIds);
  }
  if (Array.isArray(saved.highlights)) cb.onHydrateHighlights(saved.highlights);
  if (Array.isArray(saved.notes)) cb.onHydrateNotes(saved.notes);
  if (Array.isArray(saved.flaggedInteractionIds)) cb.onHydrateFlagged(saved.flaggedInteractionIds);
  if (saved.contrast) cb.onHydrateContrast(saved.contrast);
  if (saved.textSize) cb.onHydrateTextSize(saved.textSize);
  if (saved.activePartNumber) cb.onHydrateActivePart(saved.activePartNumber);
  if (saved.playingPartNumber !== undefined || saved.audioPositionSeconds !== undefined) {
    cb.onHydrateAudioState({
      playingPartNumber: saved.playingPartNumber,
      audioPositionSeconds: saved.audioPositionSeconds,
    });
  }
  if (
    saved.startedAt !== undefined ||
    saved.deadlineAt !== undefined ||
    saved.reviewDeadlineAt !== undefined ||
    saved.pausedTiming !== undefined
  ) {
    cb.onHydrateTiming({
      startedAt: saved.startedAt,
      deadlineAt: saved.deadlineAt,
      reviewDeadlineAt: saved.reviewDeadlineAt,
      pausedTiming: saved.pausedTiming,
    });
  }
}

/**
 * Persists and hydrates LisV2 runtime draft state via platform `storage`.
 * Tracks interaction IDs edited before async hydration resolves so user input is never clobbered.
 */
export function useListeningV2Draft({
  draftStorageKey,
  courseDraftMeta,
  onHydrateDraftSubmissionId,
  enabled,
  envelope,
  callbacks,
}: UseListeningV2DraftOptions): UseListeningV2DraftResult {
  const [hydrated, setHydrated] = useState(!draftStorageKey);
  const dirtyIdsRef = useRef<Set<string>>(new Set());
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;
  const courseDraftMetaRef = useRef(courseDraftMeta);
  courseDraftMetaRef.current = courseDraftMeta;
  const onHydrateSubIdRef = useRef(onHydrateDraftSubmissionId);
  onHydrateSubIdRef.current = onHydrateDraftSubmissionId;
  const draftSubmissionIdRef = useRef<string | undefined>(undefined);
  const suppressPersistRef = useRef<boolean>(false);
  const envelopeRef = useRef(envelope);
  envelopeRef.current = envelope;

  const markInteractionDirty = useCallback((interactionId: string) => {
    dirtyIdsRef.current.add(interactionId);
  }, []);

  const markInteractionsDirty = useCallback((interactionIds: readonly string[]) => {
    for (const id of interactionIds) {
      dirtyIdsRef.current.add(id);
    }
  }, []);

  const buildPayload = useCallback((): ListeningV2DraftEnvelope => {
    const meta = courseDraftMetaRef.current;
    if (meta && !draftSubmissionIdRef.current) {
      const freshSubId = crypto.randomUUID();
      draftSubmissionIdRef.current = freshSubId;
      onHydrateSubIdRef.current?.(freshSubId);
    }
    return {
      version: 1,
      ...envelopeRef.current,
      ...(meta
        ? {
            placementId: meta.placementId,
            moduleId: meta.moduleId,
            pinnedVersionId: meta.pinnedVersionId,
            clientVersion: LISTENING_V2_CLIENT_VERSION,
            draftSubmissionId: draftSubmissionIdRef.current,
            ...(meta.courseAttemptId ? { courseAttemptId: meta.courseAttemptId } : {}),
          }
        : {}),
      updatedAt: Date.now(),
    };
  }, []);

  // Hydrate once per draftStorageKey
  useEffect(() => {
    suppressPersistRef.current = false;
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
        const meta = courseDraftMetaRef.current;
        if (saved && saved.version === 1) {
          const { allowHydrate, shouldClearStaleDraft } = evaluateCourseDraftHydration(saved, meta);
          if (shouldClearStaleDraft) void storage.remove(draftStorageKey);
          if (allowHydrate) {
            if (meta) {
              const existingSubId =
                typeof saved.draftSubmissionId === 'string' && saved.draftSubmissionId.trim()
                  ? saved.draftSubmissionId
                  : crypto.randomUUID();
              draftSubmissionIdRef.current = existingSubId;
              onHydrateSubIdRef.current?.(existingSubId);
            }
            applyHydratedDraft(saved, callbacksRef.current, dirtyIdsRef.current);
          } else if (meta) {
            const freshSubId = crypto.randomUUID();
            draftSubmissionIdRef.current = freshSubId;
            onHydrateSubIdRef.current?.(freshSubId);
          }
        } else if (meta) {
          const freshSubId = crypto.randomUUID();
          draftSubmissionIdRef.current = freshSubId;
          onHydrateSubIdRef.current?.(freshSubId);
        }
        setHydrated(true);
      })
      .catch(() => {
        if (!cancelled) {
          if (courseDraftMetaRef.current && !draftSubmissionIdRef.current) {
            const freshSubId = crypto.randomUUID();
            draftSubmissionIdRef.current = freshSubId;
            onHydrateSubIdRef.current?.(freshSubId);
          }
          setHydrated(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [draftStorageKey]);

  // Persist changes after hydration completes
  useEffect(() => {
    if (!draftStorageKey || !hydrated || !enabled || suppressPersistRef.current) return;
    void storage.set(draftStorageKey, buildPayload());
  }, [draftStorageKey, hydrated, enabled, envelope, buildPayload]);

  const saveDraftNow: UseListeningV2DraftResult['saveDraftNow'] = useCallback(async (overrides) => {
    if (!draftStorageKey?.trim() || !hydrated || suppressPersistRef.current) {
      throw new Error('This practice session has no available draft.');
    }
    await storage.set(draftStorageKey, { ...buildPayload(), ...overrides });
  }, [draftStorageKey, hydrated, buildPayload]);

  const discardDraft = useCallback(async () => {
    suppressPersistRef.current = true;
    if (!draftStorageKey) return;
    try {
      await storage.remove(draftStorageKey);
    } catch (error) {
      suppressPersistRef.current = false;
      throw error;
    }
  }, [draftStorageKey]);

  const clearDraft = useCallback(async () => {
    suppressPersistRef.current = true;
    if (!draftStorageKey) return;
    await storage.remove(draftStorageKey);
  }, [draftStorageKey]);

  return {
    hydrated,
    markInteractionDirty,
    markInteractionsDirty,
    saveDraftNow,
    discardDraft,
    clearDraft,
  };
}

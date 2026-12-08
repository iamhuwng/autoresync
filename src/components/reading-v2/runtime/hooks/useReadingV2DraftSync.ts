import { useEffect, useRef, useState } from 'react';
import { useAppLifecycle } from '../../../../core/platform/hooks/useAppLifecycle';
import { storage } from '../../../../core/platform/storage';
import type {
  ReadingV2DerivedProjection,
  ReadingV2ProjectedInteraction,
} from '../../../../services/reading-v2/readingV2Projection.service';
import {
  isReadingV2RuntimeAnswerMap,
  isReadingV2RuntimeDraft,
  READING_V2_RUNTIME_DRAFT_SCHEMA_VERSION,
  type ReadingV2RuntimeDraft,
} from '../../../../services/reading-v2/readingV2RuntimeDraft.service';
import type {
  PassageHighlight,
  ReadingV2AnswerValue,
} from '../readingV2Runtime.types';
import { logRuntimeDiagnostic } from '../readingV2RuntimeHelpers';

interface UseReadingV2DraftSyncOptions {
  readonly runtimeProjection?: ReadingV2DerivedProjection;
  readonly initialAnswers?: Readonly<Record<string, ReadingV2AnswerValue>>;
  readonly onAnswersChange?: (answers: Readonly<Record<string, ReadingV2AnswerValue>>) => void;
  readonly persistenceKey?: string;
  readonly textSizeStorageKey?: string;
  readonly timerStartedAt?: number | null;
  readonly activeSectionId: string | null;
  readonly activeTaskGroupId: string | null;
  readonly activeInteractionId: string | null;
  readonly setActiveSectionId: (id: string | null) => void;
  readonly setActiveTaskGroupId: (id: string | null) => void;
  readonly setActiveInteractionId: (id: string | null) => void;
}

export function useReadingV2DraftSync({
  runtimeProjection,
  initialAnswers,
  onAnswersChange,
  persistenceKey,
  textSizeStorageKey,
  timerStartedAt,
  activeSectionId,
  activeTaskGroupId,
  activeInteractionId,
  setActiveSectionId,
  setActiveTaskGroupId,
  setActiveInteractionId,
}: UseReadingV2DraftSyncOptions) {
  const [answers, setAnswers] = useState<Readonly<Record<string, ReadingV2AnswerValue>>>(initialAnswers ?? {});
  const [persistedTimerStartedAt, setPersistedTimerStartedAt] = useState<number | null>(null);
  const [passageFontSize, setPassageFontSize] = useState(16);
  const [textSizeHydrated, setTextSizeHydrated] = useState(!textSizeStorageKey);
  const [highlights, setHighlights] = useState<readonly PassageHighlight[]>([]);

  const persistenceHydratedRef = useRef(!persistenceKey);
  const textSizeHydratedRef = useRef(!textSizeStorageKey);
  const textSizeDirtyRef = useRef(false);
  const answersDirtyRef = useRef(false);
  const draftDirtyRef = useRef(false);
  const answersRef = useRef(answers);
  const highlightsRef = useRef(highlights);
  const initialAnswersRef = useRef(initialAnswers);
  const activeSectionIdRef = useRef(activeSectionId);
  const activeTaskGroupIdRef = useRef(activeTaskGroupId);
  const activeInteractionIdRef = useRef(activeInteractionId);

  const runtimeProjectionId = runtimeProjection?.projectionId;

  answersRef.current = answers;
  highlightsRef.current = highlights;
  initialAnswersRef.current = initialAnswers;
  activeSectionIdRef.current = activeSectionId;
  activeTaskGroupIdRef.current = activeTaskGroupId;
  activeInteractionIdRef.current = activeInteractionId;

  const persistRuntimeDraft = () => {
    if (!persistenceKey || !persistenceHydratedRef.current || !runtimeProjection) {
      return;
    }

    const draft: ReadingV2RuntimeDraft = {
      schemaVersion: READING_V2_RUNTIME_DRAFT_SCHEMA_VERSION,
      projectionId: runtimeProjection.projectionId,
      sourceSnapshotVersionId: runtimeProjection.sourceSnapshotVersionId,
      answers: answersRef.current,
      highlights: highlightsRef.current,
      startedAt: persistedTimerStartedAt ?? timerStartedAt ?? null,
      activeSectionId: activeSectionIdRef.current,
      activeTaskGroupId: activeTaskGroupIdRef.current,
      activeInteractionId: activeInteractionIdRef.current,
      updatedAt: Date.now(),
    };

    void storage.set(persistenceKey, draft);
  };

  useAppLifecycle({
    onBeforeUnload: () => {
      persistRuntimeDraft();
    },
    onBackground: () => {
      persistRuntimeDraft();
    },
  });

  useEffect(() => {
    if (persistenceKey) {
      return;
    }

    answersDirtyRef.current = false;
    setAnswers(initialAnswers ?? {});
  }, [initialAnswers, persistenceKey, runtimeProjectionId]);

  useEffect(() => {
    if (!persistenceKey) {
      persistenceHydratedRef.current = true;
      return;
    }

    let cancelled = false;
    persistenceHydratedRef.current = false;
    answersDirtyRef.current = false;
    draftDirtyRef.current = false;
    setPersistedTimerStartedAt(null);

    const hydrateAnswers = async () => {
      const saved = await storage.get<ReadingV2RuntimeDraft>(persistenceKey);
      if (cancelled) {
        return;
      }

      persistenceHydratedRef.current = true;
      logRuntimeDiagnostic('answers_persistence_hydrated', {
        projectionId: runtimeProjectionId,
        hasSavedAnswers: Boolean(saved?.answers),
        dirtyDuringHydration: draftDirtyRef.current,
      });

      if (draftDirtyRef.current) {
        persistRuntimeDraft();
        return;
      }

      if (!isReadingV2RuntimeDraft(saved)) {
        if (isReadingV2RuntimeAnswerMap(saved)) {
          setAnswers(saved);
          return;
        }
        setAnswers(initialAnswersRef.current ?? {});
        return;
      }

      setAnswers(saved.answers);
      setHighlights(saved.highlights);
      setPersistedTimerStartedAt(typeof saved.startedAt === 'number' ? saved.startedAt : null);
      if (saved.activeSectionId) {
        setActiveSectionId(saved.activeSectionId);
      }
      if (saved.activeTaskGroupId) {
        setActiveTaskGroupId(saved.activeTaskGroupId);
      }
      if (saved.activeInteractionId) {
        setActiveInteractionId(saved.activeInteractionId);
      }
    };

    void hydrateAnswers();

    return () => {
      cancelled = true;
    };
  }, [persistenceKey, runtimeProjectionId]);

  useEffect(() => {
    onAnswersChange?.(answers);

    if (!persistenceKey || !persistenceHydratedRef.current) {
      return;
    }

    persistRuntimeDraft();
  }, [answers, highlights, activeSectionId, activeTaskGroupId, activeInteractionId, onAnswersChange, persistenceKey]);

  useEffect(() => {
    textSizeDirtyRef.current = false;
    if (!textSizeStorageKey) {
      textSizeHydratedRef.current = true;
      setTextSizeHydrated(true);
      return;
    }

    let cancelled = false;
    textSizeHydratedRef.current = false;
    setTextSizeHydrated(false);

    const hydrateTextSize = async () => {
      const savedSize = await storage.get<number>(textSizeStorageKey);
      if (cancelled) {
        return;
      }

      textSizeHydratedRef.current = true;
      if (
        !textSizeDirtyRef.current
        && Number.isInteger(savedSize)
        && savedSize! >= 14
        && savedSize! <= 22
      ) {
        setPassageFontSize(savedSize!);
      }
      setTextSizeHydrated(true);
    };

    void hydrateTextSize();
    return () => {
      cancelled = true;
    };
  }, [textSizeStorageKey]);

  useEffect(() => {
    if (!textSizeStorageKey || !textSizeHydrated || !textSizeHydratedRef.current) {
      return;
    }

    void storage.set(textSizeStorageKey, passageFontSize);
  }, [passageFontSize, textSizeHydrated, textSizeStorageKey]);

  const recordAnswer = (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => {
    answersDirtyRef.current = true;
    draftDirtyRef.current = true;
    const nextAnswers = {
      ...answersRef.current,
      [interaction.interactionId]: value,
    };
    answersRef.current = nextAnswers;
    setAnswers(() => nextAnswers);
    persistRuntimeDraft();
  };

  const clearAnswer = (interaction: ReadingV2ProjectedInteraction) => {
    answersDirtyRef.current = true;
    draftDirtyRef.current = true;
    const nextAnswers = { ...answersRef.current };
    delete nextAnswers[interaction.interactionId];
    answersRef.current = nextAnswers;
    setAnswers(() => nextAnswers);
    persistRuntimeDraft();
  };

  const addHighlight = (highlight: PassageHighlight) => {
    draftDirtyRef.current = true;
    const nextHighlights = [...highlightsRef.current, highlight];
    highlightsRef.current = nextHighlights;
    setHighlights(() => nextHighlights);
    persistRuntimeDraft();
  };

  const clearHighlights = () => {
    draftDirtyRef.current = true;
    highlightsRef.current = [];
    setHighlights([]);
    persistRuntimeDraft();
  };

  const updatePassageFontSize = (nextSize: number) => {
    textSizeDirtyRef.current = true;
    setPassageFontSize(nextSize);
  };

  return {
    answers,
    highlights,
    persistedTimerStartedAt,
    passageFontSize,
    updatePassageFontSize,
    recordAnswer,
    clearAnswer,
    addHighlight,
    clearHighlights,
  };
}

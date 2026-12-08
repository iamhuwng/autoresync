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
  type ReadingV2ContrastTheme,
  type ReadingV2LineSpacingPreset,
  type ReadingV2RuntimeDraft,
  type ReadingV2TextSizePreset,
} from '../../../../services/reading-v2/readingV2RuntimeDraft.service';
import type {
  PassageHighlight,
  ReadingV2AnswerPatchEntry,
  ReadingV2AnswerValue,
  ReadingV2RuntimeNote,
} from '../readingV2Runtime.types';
import {
  getHighlightNodeKey,
  mergeReadingV2Highlights,
} from '../readingV2RuntimeHighlights';
import {
  fontSizeToTextSizePreset,
  isTaskGroupOptionReuseAllowed,
  lineHeightToSpacingPreset,
  logRuntimeDiagnostic,
  spacingPresetToLineHeight,
  textSizePresetToFontSize,
} from '../readingV2RuntimeHelpers';

type PendingHighlightOp =
  | { readonly kind: 'add'; readonly highlight: PassageHighlight }
  | {
    readonly kind: 'remove';
    readonly highlightId: string;
    readonly nodeKey?: string;
    readonly startOffset?: number;
    readonly endOffset?: number;
  }
  | { readonly kind: 'clear' };

type PendingNoteOp =
  | { readonly kind: 'add'; readonly note: ReadingV2RuntimeNote }
  | { readonly kind: 'update'; readonly noteId: string; readonly content: string }
  | { readonly kind: 'delete'; readonly noteId: string };

interface StoredReadingV2Preferences {
  readonly contrastTheme?: ReadingV2ContrastTheme;
  readonly lineSpacing?: ReadingV2LineSpacingPreset;
  readonly hideTimer?: boolean;
}

const VALID_CONTRAST = new Set<ReadingV2ContrastTheme>(['black-on-white', 'white-on-black', 'yellow-on-black']);
const VALID_TEXT_SIZE = new Set<ReadingV2TextSizePreset>(['regular', 'large', 'xlarge']);
const VALID_LINE_SPACING = new Set<ReadingV2LineSpacingPreset>(['compact', 'normal', 'relaxed']);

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
  const [passageLineHeight, setPassageLineHeight] = useState(1.6);
  const [contrastTheme, setContrastTheme] = useState<ReadingV2ContrastTheme>('black-on-white');
  const [hideTimer, setHideTimer] = useState(false);
  const [flaggedIds, setFlaggedIds] = useState<readonly string[]>([]);
  const [textSizeHydrated, setTextSizeHydrated] = useState(!textSizeStorageKey);
  const [prefsHydrated, setPrefsHydrated] = useState(!textSizeStorageKey);
  const [highlights, setHighlights] = useState<readonly PassageHighlight[]>([]);
  const [notes, setNotes] = useState<readonly ReadingV2RuntimeNote[]>([]);

  const prefsStorageKey = textSizeStorageKey ? `${textSizeStorageKey}:prefs` : undefined;
  const persistenceHydratedRef = useRef(!persistenceKey);
  const textSizeHydratedRef = useRef(!textSizeStorageKey);
  const prefsHydratedRef = useRef(!prefsStorageKey);
  const textSizeDirtyRef = useRef(false);
  const prefsDirtyRef = useRef(false);
  const answersDirtyRef = useRef(false);
  const pendingAnswerEditsRef = useRef<Map<string, ReadingV2AnswerValue | null>>(new Map());
  const pendingHighlightOpsRef = useRef<PendingHighlightOp[]>([]);
  const pendingNoteOpsRef = useRef<PendingNoteOp[]>([]);
  const hydrationPromiseRef = useRef<Promise<void> | null>(null);
  const highlightsDirtyRef = useRef(false);
  const notesDirtyRef = useRef(false);
  const flaggedDirtyRef = useRef(false);
  const answersRef = useRef(answers);
  const highlightsRef = useRef(highlights);
  const notesRef = useRef(notes);
  const flaggedIdsRef = useRef(flaggedIds);
  const contrastThemeRef = useRef(contrastTheme);
  const passageFontSizeRef = useRef(passageFontSize);
  const passageLineHeightRef = useRef(passageLineHeight);
  const hideTimerRef = useRef(hideTimer);
  const persistedTimerStartedAtRef = useRef(persistedTimerStartedAt);
  const initialAnswersRef = useRef(initialAnswers);
  const activeSectionIdRef = useRef(activeSectionId);
  const activeTaskGroupIdRef = useRef(activeTaskGroupId);
  const activeInteractionIdRef = useRef(activeInteractionId);

  const runtimeProjectionId = runtimeProjection?.projectionId;

  answersRef.current = answers;
  highlightsRef.current = highlights;
  notesRef.current = notes;
  flaggedIdsRef.current = flaggedIds;
  contrastThemeRef.current = contrastTheme;
  passageFontSizeRef.current = passageFontSize;
  passageLineHeightRef.current = passageLineHeight;
  hideTimerRef.current = hideTimer;
  persistedTimerStartedAtRef.current = persistedTimerStartedAt;
  initialAnswersRef.current = initialAnswers;
  activeSectionIdRef.current = activeSectionId;
  activeTaskGroupIdRef.current = activeTaskGroupId;
  activeInteractionIdRef.current = activeInteractionId;

  const buildDraft = (): ReadingV2RuntimeDraft | null => {
    if (!runtimeProjection) {
      return null;
    }
    return {
      schemaVersion: READING_V2_RUNTIME_DRAFT_SCHEMA_VERSION,
      projectionId: runtimeProjection.projectionId,
      sourceSnapshotVersionId: runtimeProjection.sourceSnapshotVersionId,
      answers: answersRef.current,
      highlights: highlightsRef.current,
      notes: notesRef.current,
      flaggedIds: flaggedIdsRef.current,
      contrastTheme: contrastThemeRef.current,
      textSize: fontSizeToTextSizePreset(passageFontSizeRef.current),
      lineSpacing: lineHeightToSpacingPreset(passageLineHeightRef.current),
      hideTimer: hideTimerRef.current,
      startedAt: persistedTimerStartedAtRef.current ?? timerStartedAt ?? null,
      activeSectionId: activeSectionIdRef.current,
      activeTaskGroupId: activeTaskGroupIdRef.current,
      activeInteractionId: activeInteractionIdRef.current,
      updatedAt: Date.now(),
    };
  };

  const persistRuntimeDraft = () => {
    if (!persistenceKey || !persistenceHydratedRef.current) {
      return;
    }
    const draft = buildDraft();
    if (!draft) {
      return;
    }
    void storage.set(persistenceKey, draft);
  };

  const saveDraftNow = async () => {
    if (!persistenceKey) {
      return;
    }
    if (!persistenceHydratedRef.current && hydrationPromiseRef.current) {
      await hydrationPromiseRef.current;
    }
    const draft = buildDraft();
    if (!draft) {
      return;
    }
    await storage.set(persistenceKey, draft);
  };

  const discardDraft = async () => {
    if (!persistenceKey) {
      return;
    }
    await storage.remove(persistenceKey);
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
    pendingAnswerEditsRef.current.clear();
    pendingHighlightOpsRef.current = [];
    pendingNoteOpsRef.current = [];
    highlightsDirtyRef.current = false;
    notesDirtyRef.current = false;
    flaggedDirtyRef.current = false;
    persistedTimerStartedAtRef.current = null;
    setPersistedTimerStartedAt(null);

    const mergePendingAnswers = (
      baseAnswers: Readonly<Record<string, ReadingV2AnswerValue>>,
    ): Readonly<Record<string, ReadingV2AnswerValue>> => {
      if (pendingAnswerEditsRef.current.size === 0) {
        return baseAnswers;
      }
      const merged: Record<string, ReadingV2AnswerValue> = { ...baseAnswers };
      const taskGroups = runtimeProjection?.content.taskGroups ?? [];
      pendingAnswerEditsRef.current.forEach((value, interactionId) => {
        if (value === null) {
          delete merged[interactionId];
          return;
        }
        if (typeof value === 'string' && value.trim().length > 0) {
          const owningGroup = taskGroups.find((group) =>
            group.interactions.some((interaction) => interaction.interactionId === interactionId),
          );
          const isSingleUseGroup = Boolean(
            owningGroup
            && (owningGroup.engineeringFamily === 'matching' || owningGroup.officialTaskType === 'summary-completion-list')
            && !isTaskGroupOptionReuseAllowed(owningGroup),
          );
          if (isSingleUseGroup && owningGroup) {
            for (const other of owningGroup.interactions) {
              if (other.interactionId !== interactionId && merged[other.interactionId] === value) {
                delete merged[other.interactionId];
              }
            }
          }
        }
        merged[interactionId] = value;
      });
      return merged;
    };

    const replayPendingHighlights = (
      baseHighlights: readonly PassageHighlight[],
    ): readonly PassageHighlight[] => {
      let current = [...baseHighlights];
      for (const op of pendingHighlightOpsRef.current) {
        if (op.kind === 'clear') {
          current = [];
        } else if (op.kind === 'remove') {
          current = current.filter((entry) => {
            if (entry.id === op.highlightId) {
              return false;
            }
            if (
              op.nodeKey
              && typeof op.startOffset === 'number'
              && typeof op.endOffset === 'number'
              && getHighlightNodeKey(entry) === op.nodeKey
              && entry.startOffset < op.endOffset
              && op.startOffset < entry.endOffset
            ) {
              return false;
            }
            return true;
          });
        } else {
          current = [...mergeReadingV2Highlights(current, op.highlight)];
        }
      }
      return current;
    };

    const replayPendingNotes = (
      baseNotes: readonly ReadingV2RuntimeNote[],
    ): readonly ReadingV2RuntimeNote[] => {
      let current = [...baseNotes];
      for (const op of pendingNoteOpsRef.current) {
        if (op.kind === 'add') {
          current = [op.note, ...current.filter((entry) => entry.id !== op.note.id)];
        } else if (op.kind === 'update') {
          current = current.map((entry) =>
            entry.id === op.noteId ? { ...entry, content: op.content } : entry,
          );
        } else {
          current = current.filter((entry) => entry.id !== op.noteId);
        }
      }
      return current;
    };

    const hydrateAnswers = async () => {
      const saved = await storage.get<ReadingV2RuntimeDraft>(persistenceKey);
      if (cancelled) {
        return;
      }

      persistenceHydratedRef.current = true;
      const anyDirtyDuringHydration =
        answersDirtyRef.current
        || highlightsDirtyRef.current
        || notesDirtyRef.current
        || flaggedDirtyRef.current
        || prefsDirtyRef.current
        || textSizeDirtyRef.current;

      logRuntimeDiagnostic('answers_persistence_hydrated', {
        projectionId: runtimeProjectionId,
        hasSavedAnswers: Boolean(saved?.answers),
        dirtyDuringHydration: anyDirtyDuringHydration,
      });

      if (!isReadingV2RuntimeDraft(saved)) {
        const baseAnswers = isReadingV2RuntimeAnswerMap(saved)
          ? saved
          : (initialAnswersRef.current ?? {});
        const mergedAnswers = mergePendingAnswers(baseAnswers);
        pendingAnswerEditsRef.current.clear();
        answersRef.current = mergedAnswers;
        setAnswers(mergedAnswers);
        if (anyDirtyDuringHydration) {
          persistRuntimeDraft();
        }
        return;
      }

      const mergedAnswers = mergePendingAnswers(saved.answers);
      pendingAnswerEditsRef.current.clear();
      answersRef.current = mergedAnswers;
      setAnswers(mergedAnswers);
      const mergedHighlights = replayPendingHighlights(saved.highlights);
      pendingHighlightOpsRef.current = [];
      highlightsRef.current = mergedHighlights;
      setHighlights(mergedHighlights);

      const savedNotes = Array.isArray(saved.notes)
        ? saved.notes.filter(
          (note): note is ReadingV2RuntimeNote =>
            Boolean(note && typeof note === 'object' && typeof note.id === 'string' && typeof note.content === 'string'),
        )
        : [];
      const mergedNotes = replayPendingNotes(savedNotes);
      pendingNoteOpsRef.current = [];
      notesRef.current = mergedNotes;
      setNotes(mergedNotes);
      if (!flaggedDirtyRef.current && Array.isArray(saved.flaggedIds)) {
        const nextFlagged = saved.flaggedIds.filter((id): id is string => typeof id === 'string');
        flaggedIdsRef.current = nextFlagged;
        setFlaggedIds(nextFlagged);
      }
      if (!prefsDirtyRef.current) {
        if (saved.contrastTheme && VALID_CONTRAST.has(saved.contrastTheme)) {
          contrastThemeRef.current = saved.contrastTheme;
          setContrastTheme(saved.contrastTheme);
        }
        if (saved.lineSpacing && VALID_LINE_SPACING.has(saved.lineSpacing)) {
          const nextLineHeight = spacingPresetToLineHeight(saved.lineSpacing);
          passageLineHeightRef.current = nextLineHeight;
          setPassageLineHeight(nextLineHeight);
        }
        if (typeof saved.hideTimer === 'boolean') {
          hideTimerRef.current = saved.hideTimer;
          setHideTimer(saved.hideTimer);
        }
      }
      if (!textSizeDirtyRef.current && saved.textSize && VALID_TEXT_SIZE.has(saved.textSize)) {
        const nextFontSize = textSizePresetToFontSize(saved.textSize);
        passageFontSizeRef.current = nextFontSize;
        setPassageFontSize(nextFontSize);
      }
      const nextStartedAt = typeof saved.startedAt === 'number' ? saved.startedAt : null;
      persistedTimerStartedAtRef.current = nextStartedAt;
      setPersistedTimerStartedAt(nextStartedAt);
      if (saved.activeSectionId) {
        activeSectionIdRef.current = saved.activeSectionId;
        setActiveSectionId(saved.activeSectionId);
      }
      if (saved.activeTaskGroupId) {
        activeTaskGroupIdRef.current = saved.activeTaskGroupId;
        setActiveTaskGroupId(saved.activeTaskGroupId);
      }
      if (saved.activeInteractionId) {
        activeInteractionIdRef.current = saved.activeInteractionId;
        setActiveInteractionId(saved.activeInteractionId);
      }
      if (anyDirtyDuringHydration) {
        persistRuntimeDraft();
      }
    };

    const hydrationPromise = hydrateAnswers();
    hydrationPromiseRef.current = hydrationPromise;
    void hydrationPromise;

    return () => {
      cancelled = true;
      if (hydrationPromiseRef.current === hydrationPromise) {
        hydrationPromiseRef.current = null;
      }
    };
  }, [persistenceKey, runtimeProjectionId]);

  useEffect(() => {
    onAnswersChange?.(answers);

    if (!persistenceKey || !persistenceHydratedRef.current) {
      return;
    }

    persistRuntimeDraft();
  }, [
    answers,
    highlights,
    notes,
    flaggedIds,
    contrastTheme,
    passageFontSize,
    passageLineHeight,
    hideTimer,
    activeSectionId,
    activeTaskGroupId,
    activeInteractionId,
    onAnswersChange,
    persistenceKey,
  ]);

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

  useEffect(() => {
    prefsDirtyRef.current = false;
    if (!prefsStorageKey) {
      prefsHydratedRef.current = true;
      setPrefsHydrated(true);
      return;
    }

    let cancelled = false;
    prefsHydratedRef.current = false;
    setPrefsHydrated(false);

    const hydratePrefs = async () => {
      const saved = await storage.get<StoredReadingV2Preferences>(prefsStorageKey);
      if (cancelled) {
        return;
      }

      prefsHydratedRef.current = true;
      if (!prefsDirtyRef.current && saved && typeof saved === 'object') {
        if (saved.contrastTheme && VALID_CONTRAST.has(saved.contrastTheme)) {
          setContrastTheme(saved.contrastTheme);
        }
        if (saved.lineSpacing && VALID_LINE_SPACING.has(saved.lineSpacing)) {
          setPassageLineHeight(spacingPresetToLineHeight(saved.lineSpacing));
        }
        if (typeof saved.hideTimer === 'boolean') {
          setHideTimer(saved.hideTimer);
        }
      }
      setPrefsHydrated(true);
    };

    void hydratePrefs();
    return () => {
      cancelled = true;
    };
  }, [prefsStorageKey]);

  useEffect(() => {
    if (!prefsStorageKey || !prefsHydrated || !prefsHydratedRef.current) {
      return;
    }

    const prefs: StoredReadingV2Preferences = {
      contrastTheme,
      lineSpacing: lineHeightToSpacingPreset(passageLineHeight),
      hideTimer,
    };
    void storage.set(prefsStorageKey, prefs);
  }, [contrastTheme, hideTimer, passageLineHeight, prefsHydrated, prefsStorageKey]);

  const recordAnswer = (interaction: ReadingV2ProjectedInteraction, value: ReadingV2AnswerValue) => {
    answersDirtyRef.current = true;
    if (!persistenceHydratedRef.current) {
      pendingAnswerEditsRef.current.set(interaction.interactionId, value);
    }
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
    if (!persistenceHydratedRef.current) {
      pendingAnswerEditsRef.current.set(interaction.interactionId, null);
    }
    const nextAnswers = { ...answersRef.current };
    delete nextAnswers[interaction.interactionId];
    answersRef.current = nextAnswers;
    setAnswers(() => nextAnswers);
    persistRuntimeDraft();
  };

  const recordAnswersBatch = (entries: readonly ReadingV2AnswerPatchEntry[]) => {
    if (entries.length === 0) {
      return;
    }
    answersDirtyRef.current = true;
    const nextAnswers: Record<string, ReadingV2AnswerValue> = { ...answersRef.current };
    for (const entry of entries) {
      if (!persistenceHydratedRef.current) {
        pendingAnswerEditsRef.current.set(entry.interaction.interactionId, entry.value);
      }
      if (entry.value === null || (typeof entry.value === 'string' && entry.value === '')) {
        delete nextAnswers[entry.interaction.interactionId];
      } else {
        nextAnswers[entry.interaction.interactionId] = entry.value;
      }
    }
    answersRef.current = nextAnswers;
    setAnswers(() => nextAnswers);
    persistRuntimeDraft();
  };

  const addHighlight = (highlight: PassageHighlight) => {
    highlightsDirtyRef.current = true;
    if (!persistenceHydratedRef.current) {
      pendingHighlightOpsRef.current.push({ kind: 'add', highlight });
    }
    const nextHighlights = mergeReadingV2Highlights(highlightsRef.current, highlight);
    highlightsRef.current = nextHighlights;
    setHighlights(() => nextHighlights);
    persistRuntimeDraft();
  };

  const removeHighlight = (highlightId: string) => {
    highlightsDirtyRef.current = true;
    const existingTarget = highlightsRef.current.find((entry) => entry.id === highlightId);
    if (!persistenceHydratedRef.current) {
      const removedNodeKey = existingTarget ? getHighlightNodeKey(existingTarget) : undefined;
      const matchesRemovedTarget = (candidate: PassageHighlight): boolean =>
        candidate.id === highlightId
        || Boolean(
          existingTarget
          && removedNodeKey
          && getHighlightNodeKey(candidate) === removedNodeKey
          && candidate.startOffset < existingTarget.endOffset
          && existingTarget.startOffset < candidate.endOffset,
        );
      const hadPendingAdd = pendingHighlightOpsRef.current.some(
        (op) => op.kind === 'add' && matchesRemovedTarget(op.highlight),
      );
      if (hadPendingAdd) {
        pendingHighlightOpsRef.current = pendingHighlightOpsRef.current.filter(
          (op) => !(op.kind === 'add' && matchesRemovedTarget(op.highlight)),
        );
      } else {
        pendingHighlightOpsRef.current.push({
          kind: 'remove',
          highlightId,
          ...(existingTarget && removedNodeKey
            ? {
                nodeKey: removedNodeKey,
                startOffset: existingTarget.startOffset,
                endOffset: existingTarget.endOffset,
              }
            : {}),
        });
      }
    }
    const nextHighlights = highlightsRef.current.filter((entry) => entry.id !== highlightId);
    highlightsRef.current = nextHighlights;
    setHighlights(() => nextHighlights);
    persistRuntimeDraft();
  };

  const clearHighlights = () => {
    highlightsDirtyRef.current = true;
    if (!persistenceHydratedRef.current) {
      pendingHighlightOpsRef.current.push({ kind: 'clear' });
    }
    highlightsRef.current = [];
    setHighlights([]);
    persistRuntimeDraft();
  };

  const addNote = (note: ReadingV2RuntimeNote) => {
    notesDirtyRef.current = true;
    if (!persistenceHydratedRef.current) {
      pendingNoteOpsRef.current.push({ kind: 'add', note });
    }
    const nextNotes = [note, ...notesRef.current];
    notesRef.current = nextNotes;
    setNotes(() => nextNotes);
    persistRuntimeDraft();
  };

  const updateNote = (noteId: string, content: string) => {
    notesDirtyRef.current = true;
    if (!persistenceHydratedRef.current) {
      pendingNoteOpsRef.current.push({ kind: 'update', noteId, content });
    }
    const nextNotes = notesRef.current.map((entry) =>
      entry.id === noteId ? { ...entry, content } : entry,
    );
    notesRef.current = nextNotes;
    setNotes(() => nextNotes);
    persistRuntimeDraft();
  };

  const deleteNote = (noteId: string) => {
    notesDirtyRef.current = true;
    if (!persistenceHydratedRef.current) {
      pendingNoteOpsRef.current.push({ kind: 'delete', noteId });
    }
    const nextNotes = notesRef.current.filter((entry) => entry.id !== noteId);
    notesRef.current = nextNotes;
    setNotes(() => nextNotes);
    persistRuntimeDraft();
  };

  const toggleFlagInteraction = (interactionId: string) => {
    flaggedDirtyRef.current = true;
    const next = flaggedIdsRef.current.includes(interactionId)
      ? flaggedIdsRef.current.filter((id) => id !== interactionId)
      : [...flaggedIdsRef.current, interactionId];
    flaggedIdsRef.current = next;
    setFlaggedIds(next);
    persistRuntimeDraft();
  };

  const updatePassageFontSize = (nextSize: number) => {
    textSizeDirtyRef.current = true;
    passageFontSizeRef.current = nextSize;
    setPassageFontSize(nextSize);
  };

  const updatePassageLineHeight = (nextLineHeight: number) => {
    prefsDirtyRef.current = true;
    passageLineHeightRef.current = nextLineHeight;
    setPassageLineHeight(nextLineHeight);
  };

  const updateContrastTheme = (nextContrast: ReadingV2ContrastTheme) => {
    prefsDirtyRef.current = true;
    contrastThemeRef.current = nextContrast;
    setContrastTheme(nextContrast);
  };

  const updateHideTimer = (nextHidden: boolean) => {
    prefsDirtyRef.current = true;
    hideTimerRef.current = nextHidden;
    setHideTimer(nextHidden);
  };

  return {
    answers,
    highlights,
    notes,
    flaggedIds,
    contrastTheme,
    hideTimer,
    persistedTimerStartedAt,
    passageFontSize,
    passageLineHeight,
    updatePassageFontSize,
    updatePassageLineHeight,
    updateContrastTheme,
    updateHideTimer,
    toggleFlagInteraction,
    recordAnswer,
    recordAnswersBatch,
    clearAnswer,
    addHighlight,
    removeHighlight,
    clearHighlights,
    addNote,
    updateNote,
    deleteNote,
    saveDraftNow,
    discardDraft,
  };
}

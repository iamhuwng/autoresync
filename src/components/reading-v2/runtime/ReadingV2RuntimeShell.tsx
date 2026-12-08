// Reading V2 runtime boundary: renders derived V2 projections only.
// V1 Reading runtime files are visual references; legacy flat-question payloads are rejected before rendering.
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { useMobileExamMode } from '../../../core/platform/hooks/useMobileExamMode';
import { useScreenSize } from '../../../core/platform/hooks/useScreenSize';
import type { ReadingV2ProjectedInteraction } from '../../../services/reading-v2/readingV2Projection.service';
import {
  assertReadingV2RuntimeProjection,
} from '../../../services/reading-v2/readingV2RuntimeBoundary.service';
import {
  ReadingV2MobileUtilities,
  type ReadingV2MobileUtilityPanel,
} from './ReadingV2MobileUtilities';
import { ReadingV2HighlightProvider } from './components/ReadingV2HighlightContext';
import { ReadingV2InternalPasteProvider } from './components/ReadingV2InternalPasteContext';
import { ReadingV2NotesDrawer } from './components/ReadingV2NotesDrawer';
import {
  PassageTabs,
  StimulusView,
} from './components/ReadingV2PassagePane';
import { SectionQuestionPanel } from './components/ReadingV2QuestionsPane';
import { RuntimeFooterNav } from './components/ReadingV2RuntimeBottomNav';
import {
  ReadingV2ExitDialog,
  ReadingV2HelpDialog,
  ReadingV2OptionsDialog,
  ReadingV2PhoneQuestionSheet,
  ReadingV2ReviewSummaryDialog,
} from './components/ReadingV2RuntimeDialogs';
import { ReadingV2RuntimeHeader } from './components/ReadingV2RuntimeHeader';
import { ReadingV2RuntimeStateView } from './components/ReadingV2RuntimeStateView';
import { ReadingV2SelectionPopovers } from './components/ReadingV2SelectionPopovers';
import { useReadingV2DraftSync } from './hooks/useReadingV2DraftSync';
import {
  resolveAllProjectedInlineInteractionIds,
  useReadingV2InlineHeadings,
} from './hooks/useReadingV2InlineHeadings';
import { useReadingV2InternalCopyPaste } from './hooks/useReadingV2InternalCopyPaste';
import { useReadingV2RuntimeNavigation } from './hooks/useReadingV2RuntimeNavigation';
import { useReadingV2SelectionHighlights } from './hooks/useReadingV2SelectionHighlights';
import { useReadingV2TimerAndSubmit } from './hooks/useReadingV2TimerAndSubmit';
import type {
  ReadingV2ProjectedSection,
  ReadingV2RuntimeNote,
  ReadingV2RuntimeShellProps,
} from './readingV2Runtime.types';
import {
  countReadingV2AnsweredSlots,
  fontSizeToTextSizePreset,
  getInteractionQuestionNumbers,
  getPrimaryStimulus,
  getRuntimeInstructionText,
  getSectionStimulus,
  getSectionTaskGroups,
  getTaskGroupRange,
  isInteractionComplete,
  lineHeightToSpacingPreset,
  logRuntimeDiagnostic,
  spacingPresetToLineHeight,
  textSizePresetToFontSize,
} from './readingV2RuntimeHelpers';
import './ReadingV2RuntimeShell.css';

export type {
  PassageHighlight,
  ReadingV2AnswerValue,
  ReadingV2InternalCopyPasteBridge,
  ReadingV2RuntimeAction,
  ReadingV2RuntimeAnswerRecord,
  ReadingV2RuntimeLifecycle,
  ReadingV2RuntimeShellProps,
  ReadingV2RuntimeState,
  ReadingV2RuntimeSubmitPayload,
  ReadingV2RuntimeTimer,
} from './readingV2Runtime.types';

export function ReadingV2RuntimeShell({
  projection,
  state = 'ready',
  candidateLabel,
  canSaveAndResumeOnExit,
  onSubmit,
  onExit,
  onAction,
  initialAnswers,
  onAnswersChange,
  persistenceKey,
  textSizeStorageKey,
  lifecycle,
  timer,
  restrictCopyPaste = false,
  internalCopyPasteBridgeRef,
}: ReadingV2RuntimeShellProps) {
  const { isMobile: isNarrowViewport } = useScreenSize();
  const { isMobileExamMode } = useMobileExamMode();
  const isMobile = isNarrowViewport || isMobileExamMode;
  const [runtimeRootEl, setRuntimeRootEl] = useState<HTMLElement | null>(null);

  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [activeTaskGroupId, setActiveTaskGroupId] = useState<string | null>(null);
  const [activeInteractionId, setActiveInteractionId] = useState<string | null>(null);
  const [isQuestionSheetOpen, setIsQuestionSheetOpen] = useState(false);
  const [isMobileOverflowOpen, setIsMobileOverflowOpen] = useState(false);
  const [mobileUtilityPanel, setMobileUtilityPanel] = useState<ReadingV2MobileUtilityPanel | null>(null);
  const [showReviewSummary, setShowReviewSummary] = useState(false);
  const [showOptionsDialog, setShowOptionsDialog] = useState(false);
  const [showHelpDialog, setShowHelpDialog] = useState(false);
  const [showExitDialog, setShowExitDialog] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const [highlightColor, setHighlightColor] = useState('#fff59d');
  const [isNotesOpen, setIsNotesOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [jumpVersion, setJumpVersion] = useState(0);

  const questionsFabRef = useRef<HTMLButtonElement | null>(null);
  const questionSheetCloseRef = useRef<HTMLButtonElement | null>(null);
  const mobileOverflowButtonRef = useRef<HTMLButtonElement | null>(null);
  const mobileMenuFirstItemRef = useRef<HTMLButtonElement | null>(null);
  const notesButtonRef = useRef<HTMLButtonElement | null>(null);
  const helpButtonRef = useRef<HTMLButtonElement | null>(null);
  const optionsButtonRef = useRef<HTMLButtonElement | null>(null);
  const exitButtonRef = useRef<HTMLButtonElement | null>(null);
  const pendingJumpNoteRef = useRef<ReadingV2RuntimeNote | null>(null);
  const jumpPulseTimeoutRef = useRef<number | null>(null);
  const questionSheetWasOpenBeforeReviewRef = useRef(false);
  const reviewBackButtonRef = useRef<HTMLButtonElement | null>(null);
  const reviewReturnFocusRef = useRef<HTMLElement | null>(null);
  const notesReturnFocusRef = useRef<HTMLElement | null>(null);

  const runtimeProjection = useMemo(() => {
    if (!projection) {
      return undefined;
    }

    assertReadingV2RuntimeProjection(projection);
    return projection;
  }, [projection]);

  const sections = runtimeProjection?.content.sections ?? [];
  const taskGroups = runtimeProjection?.content.taskGroups ?? [];
  const taskGroupsBySection = (section: ReadingV2ProjectedSection) => getSectionTaskGroups(section, taskGroups);
  const allInteractions = taskGroups.flatMap((taskGroup) => taskGroup.interactions);
  const activeSection = sections.find((section) => section.sectionId === activeSectionId)
    ?? sections.find((section) => section.taskGroupIds.includes(activeTaskGroupId ?? ''))
    ?? sections[0];
  const activeSectionIndex = activeSection
    ? Math.max(0, sections.findIndex((section) => section.sectionId === activeSection.sectionId))
    : 0;
  const activeSectionScrollKey = activeSection?.sectionId ?? '__unassigned-section__';
  const activeSectionTaskGroups = activeSection ? taskGroupsBySection(activeSection) : [];
  const activeTaskGroup = activeSectionTaskGroups.find((taskGroup) => taskGroup.taskGroupId === activeTaskGroupId)
    ?? activeSectionTaskGroups[0]
    ?? taskGroups[0];
  const activeStimulus = activeSection && runtimeProjection
    ? getSectionStimulus(activeSection, runtimeProjection.content.stimuli)
      ?? (activeTaskGroup ? getPrimaryStimulus(activeTaskGroup, runtimeProjection.content.stimuli) : undefined)
    : undefined;
  const activeSectionInteractions = activeSectionTaskGroups.flatMap((taskGroup) => taskGroup.interactions);
  const activeInteraction = allInteractions.find((interaction) => interaction.interactionId === activeInteractionId)
    ?? activeSectionInteractions[0]
    ?? null;
  const anchorQuestionNumbers = useMemo(
    () => new Map(
      allInteractions
        .filter((interaction) => Boolean(interaction.primaryAnchorId))
        .map((interaction) => [interaction.primaryAnchorId as string, interaction.displayNumber]),
    ),
    [allInteractions],
  );

  const {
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
  } = useReadingV2DraftSync({
    runtimeProjection,
    initialAnswers,
    onAnswersChange,
    persistenceKey,
    textSizeStorageKey,
    timerStartedAt: timer?.startedAt,
    activeSectionId,
    activeTaskGroupId,
    activeInteractionId,
    setActiveSectionId,
    setActiveTaskGroupId,
    setActiveInteractionId,
  });

  const {
    submitPhase,
    canSubmit,
    inputsDisabled,
    manualSubmitDisabled,
    headerTimerLabel,
    exactTimerLabel,
    isTimerCountdownActive,
    isTimerWarning,
    isTimerUrgent,
    isTimerLow,
    confirmSubmit,
  } = useReadingV2TimerAndSubmit({
    runtimeProjection,
    allInteractions,
    answers,
    onSubmit,
    persistenceKey,
    lifecycle,
    timer,
    persistedTimerStartedAt,
    setShowReviewSummary,
  });

  const {
    desktopPassagePanelRef,
    desktopQuestionPanelRef,
    pendingNavigationScrollRef,
    phonePassageRef,
    phoneQuestionSheetRef,
    registerQuestionAnchor,
    saveCurrentPhoneQuestionSheetScroll,
    saveCurrentPhonePassageScroll,
    focusInteraction,
    selectSection,
    moveInteraction,
  } = useReadingV2RuntimeNavigation({
    isMobile,
    isQuestionSheetOpen,
    setIsQuestionSheetOpen,
    sections,
    taskGroups,
    allInteractions,
    activeSection,
    activeSectionId,
    activeSectionScrollKey,
    activeSectionInteractions,
    activeInteractionId,
    taskGroupsBySection,
    setActiveSectionId,
    setActiveTaskGroupId,
    setActiveInteractionId,
  });

  const captureNotesReturnFocus = () => {
    const activeElement = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    if (isMobile && isQuestionSheetOpen) {
      notesReturnFocusRef.current =
        activeElement && phoneQuestionSheetRef.current?.contains(activeElement)
          ? activeElement
          : questionSheetCloseRef.current;
      return;
    }
    notesReturnFocusRef.current = isMobile ? mobileOverflowButtonRef.current : notesButtonRef.current;
  };

  const {
    controllerByTaskGroupId: inlineHeadingsControllers,
    inlineSlotByAnchorId: inlineHeadingSlotsByAnchorId,
    inlineInteractionIds,
    liveAnnouncement: inlineHeadingsLiveAnnouncement,
  } = useReadingV2InlineHeadings({
    activeSection,
    activeStimulus,
    activeSectionTaskGroups,
    stimuli: runtimeProjection?.content.stimuli ?? [],
    optionSets: runtimeProjection?.content.optionSets ?? [],
    answers,
    disabled: inputsDisabled,
    onAnswer: recordAnswer,
    onAnswersBatchChange: recordAnswersBatch,
    onClear: clearAnswer,
    onFocusInteraction: focusInteraction,
  });

  const allInlineInteractionIds = useMemo(
    () =>
      resolveAllProjectedInlineInteractionIds({
        sections,
        taskGroupsBySection,
        stimuli: runtimeProjection?.content.stimuli ?? [],
        optionSets: runtimeProjection?.content.optionSets ?? [],
      }),
    [sections, taskGroupsBySection, runtimeProjection],
  );

  const {
    selectionPopover,
    markPopover,
    clearPopovers,
    handleSelectionCapture,
    handleMarkClick,
    handleMarkKeyDown,
    applySelectionHighlight,
    applyNoteFromSelection,
    removeSelectedMark,
    openNoteForSelectedMark,
  } = useReadingV2SelectionHighlights({
    stimulusId: activeStimulus?.stimulusId ?? '',
    highlightColor,
    highlights,
    notes,
    onAddHighlight: addHighlight,
    onRemoveHighlight: removeHighlight,
    onAddNoteFromQuote: ({ quote, stimulusId, paragraphAnchorId, nodeId, startOffset, endOffset }) => {
      captureNotesReturnFocus();
      const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      addNote({
        id,
        quote,
        content: '',
        stimulusId,
        paragraphAnchorId,
        nodeId,
        ...(typeof startOffset === 'number' && typeof endOffset === 'number'
          ? { startOffset, endOffset }
          : {}),
        createdAt: Date.now(),
      });
      setEditingNoteId(id);
      setIsNotesOpen(true);
    },
    onEditExistingNote: (noteId) => {
      captureNotesReturnFocus();
      setEditingNoteId(noteId);
      setIsNotesOpen(true);
    },
  });

  const flaggedSet = useMemo(() => new Set(flaggedIds), [flaggedIds]);
  const textSizePreset = fontSizeToTextSizePreset(passageFontSize);
  const lineSpacingPreset = lineHeightToSpacingPreset(passageLineHeight);
  const effectiveCanSaveAndResume = canSaveAndResumeOnExit ?? (Boolean(persistenceKey) && !lifecycle);

  const isRuntimeInteractionComplete = (interaction: ReadingV2ProjectedInteraction): boolean =>
    isInteractionComplete(interaction, answers[interaction.interactionId]);
  const { answeredSlots: answeredCount, totalSlots } = countReadingV2AnsweredSlots(allInteractions, answers);
  const { answeredSlots: activeSectionAnsweredCount, totalSlots: activeSectionTotalSlots } = countReadingV2AnsweredSlots(
    activeSectionInteractions,
    answers,
  );
  const activeInteractionIndex = allInteractions.findIndex(
    (interaction) => interaction.interactionId === (activeInteraction?.interactionId ?? null),
  );
  const canStepPrev = activeInteractionIndex > 0;
  const canStepNext = activeInteractionIndex >= 0 && activeInteractionIndex < allInteractions.length - 1;
  const runtimeProjectionId = runtimeProjection?.projectionId;
  const runtimeProjectionKind = runtimeProjection?.projectionKind;
  const lifecycleStatus = lifecycle?.status;
  const attemptScopeKey = `${runtimeProjectionId ?? ''}::${persistenceKey ?? ''}`;

  useEffect(() => {
    clearPopovers();
  }, [attemptScopeKey, clearPopovers]);

  const {
    activeBuffer: internalCopyBuffer,
    focusedCompletionInteractionId,
    copyFromSelectionPopover,
    pasteIntoInteractionByButton,
  } = useReadingV2InternalCopyPaste({
    runtimeRootEl,
    restrictCopyPaste,
    disabled: inputsDisabled,
    attemptScopeKey,
    allInteractions,
    onAnswer: recordAnswer,
    onFocusInteraction: focusInteraction,
    onAction,
    bridgeRef: internalCopyPasteBridgeRef,
  });

  const internalPasteContextValue = useMemo(
    () => ({
      activeBuffer: internalCopyBuffer,
      focusedCompletionInteractionId,
      onPasteIntoInteraction: pasteIntoInteractionByButton,
    }),
    [focusedCompletionInteractionId, internalCopyBuffer, pasteIntoInteractionByButton],
  );

  const anyModalOpen = isQuestionSheetOpen || showReviewSummary || Boolean(mobileUtilityPanel)
    || showOptionsDialog || showHelpDialog || showExitDialog || isNotesOpen;

  useEffect(() => {
    const note = pendingJumpNoteRef.current;
    if (!note) {
      return;
    }

    const targetKey = note.nodeId ?? note.paragraphAnchorId;
    if (!targetKey) {
      pendingJumpNoteRef.current = null;
      return;
    }

    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(targetKey)
      : targetKey.replace(/"/g, '\\"');
    const container = document.querySelector<HTMLElement>(
      `[data-highlight-node-id="${escaped}"], [data-reading-v2-text-anchor="${escaped}"]`,
    );
    if (!container) {
      return;
    }

    pendingJumpNoteRef.current = null;
    const marks = Array.from(container.querySelectorAll<HTMLElement>('mark[data-highlight-id]'));
    const normalizedQuote = note.quote?.trim();
    const matchedMarkByRange = typeof note.startOffset === 'number' && typeof note.endOffset === 'number'
      ? marks.find((mark) => {
          const highlight = highlights.find((entry) => entry.id === mark.dataset.highlightId);
          return Boolean(
            highlight
            && note.startOffset! < highlight.endOffset
            && highlight.startOffset < note.endOffset!,
          );
        })
      : undefined;
    const matchedMarkByQuote = normalizedQuote
      ? marks.find((mark) => mark.textContent?.trim() === normalizedQuote)
        ?? marks.find((mark) => {
          const markText = mark.textContent?.trim() ?? '';
          return Boolean(markText) && (markText.includes(normalizedQuote) || normalizedQuote.includes(markText));
        })
      : undefined;
    const matchedMark = matchedMarkByRange ?? matchedMarkByQuote;
    const targetMark = matchedMark ?? marks[0] ?? container;
    targetMark.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    targetMark.classList.remove('reading-v2-runtime__jump-pulse');
    targetMark.classList.add('reading-v2-runtime__jump-pulse');

    if (jumpPulseTimeoutRef.current !== null) {
      window.clearTimeout(jumpPulseTimeoutRef.current);
    }
    jumpPulseTimeoutRef.current = window.setTimeout(() => {
      targetMark.classList.remove('reading-v2-runtime__jump-pulse');
      jumpPulseTimeoutRef.current = null;
    }, 1400);
  }, [activeSectionId, isQuestionSheetOpen, jumpVersion]);

  useEffect(() => () => {
    if (jumpPulseTimeoutRef.current !== null) {
      window.clearTimeout(jumpPulseTimeoutRef.current);
    }
  }, []);

  useEffect(() => {
    if (!isMobile || !anyModalOpen) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [anyModalOpen, isMobile]);

  useEffect(() => {
    if (isQuestionSheetOpen && !pendingNavigationScrollRef.current) {
      questionSheetCloseRef.current?.focus();
    }
  }, [isQuestionSheetOpen, pendingNavigationScrollRef]);

  useEffect(() => {
    if (isMobileOverflowOpen) {
      mobileMenuFirstItemRef.current?.focus();
    }
  }, [isMobileOverflowOpen]);

  useEffect(() => {
    if (!runtimeProjection || sections.length === 0) {
      return;
    }

    const nextSection = sections.find((section) => section.sectionId === activeSectionId) ?? sections[0];
    const nextTaskGroup = nextSection ? taskGroupsBySection(nextSection)[0] : undefined;
    const nextInteraction = nextTaskGroup?.interactions[0];

    if (!activeSectionId && nextSection) {
      setActiveSectionId(nextSection.sectionId);
    }
    if (!activeTaskGroupId && nextTaskGroup) {
      setActiveTaskGroupId(nextTaskGroup.taskGroupId);
    }
    if (!activeInteractionId && nextInteraction) {
      setActiveInteractionId(nextInteraction.interactionId);
    }
  }, [activeInteractionId, activeSectionId, activeTaskGroupId, runtimeProjectionId, sections, taskGroups]);

  useEffect(() => {
    if (!runtimeProjection || !activeTaskGroup || state !== 'ready') {
      return;
    }

    logRuntimeDiagnostic('runtime_layout_ready', {
      projectionId: runtimeProjection.projectionId,
      projectionKind: runtimeProjection.projectionKind,
      layout: isMobile ? 'phone' : 'desktop-tablet',
      sectionCount: sections.length,
      taskGroupCount: taskGroups.length,
      interactionCount: allInteractions.length,
      activeSectionId: activeSection?.sectionId,
      activeTaskGroupId: activeTaskGroup.taskGroupId,
      answeredCount,
    });
  }, [
    activeSection?.sectionId,
    activeTaskGroup?.taskGroupId,
    allInteractions.length,
    answeredCount,
    isMobile,
    runtimeProjectionId,
    runtimeProjectionKind,
    state,
    sections.length,
    taskGroups.length,
  ]);

  if (state !== 'ready') {
    return <ReadingV2RuntimeStateView state={state} />;
  }

  if (!runtimeProjection) {
    return <ReadingV2RuntimeStateView state="missing-projection" />;
  }

  if (!activeSection || !activeTaskGroup || runtimeProjection.content.sections.length === 0) {
    return <ReadingV2RuntimeStateView state="empty" />;
  }

  const getSectionProgress = (section: ReadingV2ProjectedSection) => {
    const interactions = taskGroupsBySection(section).flatMap((taskGroup) => taskGroup.interactions);
    const { answeredSlots, totalSlots: sectionTotal } = countReadingV2AnsweredSlots(interactions, answers);
    return `${answeredSlots}/${sectionTotal}`;
  };

  const openQuestionSheet = () => {
    saveCurrentPhonePassageScroll();
    setIsQuestionSheetOpen(true);
    onAction?.('openQuestionSheet', undefined);
  };

  const closeQuestionSheet = (restoreFocus = true) => {
    saveCurrentPhoneQuestionSheetScroll();
    setIsQuestionSheetOpen(false);
    onAction?.('closeQuestionSheet', undefined);
    if (restoreFocus) {
      questionsFabRef.current?.focus();
    }
  };

  const openReviewSummary = () => {
    reviewReturnFocusRef.current = isMobile && isMobileOverflowOpen
      ? mobileOverflowButtonRef.current
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (isMobile) {
      questionSheetWasOpenBeforeReviewRef.current = isQuestionSheetOpen;
      if (isQuestionSheetOpen) {
        saveCurrentPhoneQuestionSheetScroll();
        setIsQuestionSheetOpen(false);
      }
      setMobileUtilityPanel(null);
      setIsMobileOverflowOpen(false);
    }
    setShowReviewSummary(true);
    onAction?.('openReviewSummary', undefined);
  };

  const closeReviewSummary = () => {
    setShowReviewSummary(false);
    onAction?.('closeReviewSummary', undefined);
    if (isMobile && questionSheetWasOpenBeforeReviewRef.current) {
      questionSheetWasOpenBeforeReviewRef.current = false;
      setIsQuestionSheetOpen(true);
    } else {
      reviewReturnFocusRef.current?.focus();
    }
  };

  const openMobileUtility = (panel: ReadingV2MobileUtilityPanel) => {
    setIsMobileOverflowOpen(false);
    setMobileUtilityPanel(panel);
    onAction?.(panel === 'text-size' ? 'openTextSizeControl' : 'openInstructions', undefined);
  };

  const closeMobileUtility = () => {
    if (mobileUtilityPanel === 'text-size') {
      onAction?.('closeTextSizeControl', undefined);
    } else if (mobileUtilityPanel === 'instructions') {
      onAction?.('closeInstructions', undefined);
    }
    setMobileUtilityPanel(null);
    mobileOverflowButtonRef.current?.focus();
  };

  const handleExitSaveAndResume = async () => {
    if (isExiting) return;
    setIsExiting(true);
    try {
      await saveDraftNow();
      setShowExitDialog(false);
      onExit?.('save-and-resume');
    } finally {
      setIsExiting(false);
    }
  };

  const handleExitDiscard = async () => {
    if (isExiting) return;
    setIsExiting(true);
    try {
      await discardDraft();
      setShowExitDialog(false);
      onExit?.('discard');
    } finally {
      setIsExiting(false);
    }
  };

  const handleExitConfirm = () => {
    if (isExiting) return;
    setShowExitDialog(false);
    onExit?.('confirm');
  };

  const getNotePassageIndex = (note: ReadingV2RuntimeNote): number => {
    if (note.stimulusId) {
      const byStimulus = sections.findIndex((section) => section.stimulusIds.includes(note.stimulusId!));
      if (byStimulus >= 0) {
        return byStimulus;
      }
    }
    if (note.nodeId) {
      const byGroup = sections.findIndex((section) =>
        section.taskGroupIds.some((tgId) => note.nodeId?.includes(tgId)),
      );
      if (byGroup >= 0) {
        return byGroup;
      }
    }
    return 0;
  };

  const handleAddManualNote = () => {
    const trimmed = noteDraft.trim();
    if (!trimmed) {
      return;
    }
    addNote({
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      content: trimmed,
      stimulusId: activeStimulus?.stimulusId,
      createdAt: Date.now(),
    });
    setNoteDraft('');
  };

  const handleJumpToNote = (note: ReadingV2RuntimeNote) => {
    const targetIndex = getNotePassageIndex(note);
    const targetSection = sections[targetIndex];
    if (targetSection && targetSection.sectionId !== activeSection.sectionId) {
      selectSection(targetSection);
    }
    const isQuestionNote = Boolean(note.nodeId?.startsWith('rv2-q-'));
    if (isMobile) {
      setIsNotesOpen(false);
      setIsQuestionSheetOpen(isQuestionNote);
    }
    pendingJumpNoteRef.current = note;
    setJumpVersion((current) => current + 1);
  };

  const stimulusView = (
    <StimulusView
      stimulus={activeStimulus}
      fontSize={passageFontSize}
      lineHeight={passageLineHeight}
      highlights={highlights}
      activeAnchorId={activeInteraction?.primaryAnchorId ?? null}
      anchorQuestionNumbers={anchorQuestionNumbers}
      onSelectionCapture={(event) => handleSelectionCapture(event, 'passage')}
      onMarkClick={handleMarkClick}
      onMarkKeyDown={handleMarkKeyDown}
      inlineHeadingSlotsByAnchorId={inlineHeadingSlotsByAnchorId}
      isMobile={isMobile}
      registerQuestionAnchor={registerQuestionAnchor}
      inlineHeadingsLiveAnnouncement={inlineHeadingsLiveAnnouncement}
    />
  );

  const sectionQuestionPanel = (
    <SectionQuestionPanel
      taskGroups={activeSectionTaskGroups}
      stimuli={runtimeProjection.content.stimuli}
      optionSets={runtimeProjection.content.optionSets}
      answers={answers}
      disabled={inputsDisabled}
      isMobile={isMobile}
      activeInteractionId={activeInteractionId}
      onAnswer={recordAnswer}
      onAnswersBatchChange={recordAnswersBatch}
      onClear={clearAnswer}
      onFocusInteraction={focusInteraction}
      registerQuestionAnchor={registerQuestionAnchor}
      inlineHeadingsControllers={inlineHeadingsControllers}
      onSelectionCapture={(event) => handleSelectionCapture(event, 'questions')}
      onMarkClick={handleMarkClick}
      onMarkKeyDown={handleMarkKeyDown}
    />
  );

  const selectionPopovers = (
    <ReadingV2SelectionPopovers
      selectionPopover={selectionPopover}
      markPopover={markPopover}
      activeColor={highlightColor}
      onSelectColor={setHighlightColor}
      onApplyHighlight={applySelectionHighlight}
      onApplyNote={applyNoteFromSelection}
      onCopySelection={
        restrictCopyPaste || isMobile
          ? (quote) => {
              if (copyFromSelectionPopover(quote)) {
                clearPopovers();
                window.getSelection?.()?.removeAllRanges?.();
              }
            }
          : undefined
      }
      onEditOrAddMarkNote={openNoteForSelectedMark}
      onRemoveMark={removeSelectedMark}
    />
  );

  const activeInstructionGroups = activeSectionTaskGroups.map((taskGroup) => ({
    taskGroupId: taskGroup.taskGroupId,
    rangeLabel: getTaskGroupRange(taskGroup),
    texts: taskGroup.instructionBlocks.map((block) => getRuntimeInstructionText(taskGroup, block.text)),
  }));

  const activeSectionQuestionNumbers = activeSectionInteractions
    .flatMap((interaction) => getInteractionQuestionNumbers(interaction))
    .filter((num) => Number.isFinite(num) && num > 0)
    .sort((a, b) => a - b);
  const partBannerInstruction = activeSectionQuestionNumbers.length === 0
    ? 'Read the text and answer the questions.'
    : activeSectionQuestionNumbers[0] === activeSectionQuestionNumbers[activeSectionQuestionNumbers.length - 1]
      ? `Read the text and answer question ${activeSectionQuestionNumbers[0]}.`
      : `Read the text and answer questions ${activeSectionQuestionNumbers[0]}–${activeSectionQuestionNumbers[activeSectionQuestionNumbers.length - 1]}.`;

  return (
    <ReadingV2HighlightProvider highlights={highlights}>
      <ReadingV2InternalPasteProvider value={internalPasteContextValue}>
        <main
          ref={setRuntimeRootEl}
          className="reading-v2-runtime"
        data-layout={isMobile ? 'phone' : 'desktop-tablet'}
        data-contrast={contrastTheme}
        data-text-size={textSizePreset}
        data-line-spacing={lineSpacingPreset}
        aria-label="Reading V2 Runtime Shell"
        style={{
          '--reading-v2-runtime-mobile-content-size': `${passageFontSize}px`,
          '--rv2-font-size': `${passageFontSize}px`,
          '--rv2-line-height': String(passageLineHeight),
        } as CSSProperties}
      >
        <ReadingV2RuntimeHeader
          isMobile={isMobile}
          candidateLabel={candidateLabel}
          testTitle={runtimeProjection.content.title}
          headerTimerLabel={headerTimerLabel}
          exactTimerLabel={exactTimerLabel}
          isTimerCountdownActive={isTimerCountdownActive}
          hideTimer={hideTimer}
          isTimerWarning={isTimerWarning}
          isTimerUrgent={isTimerUrgent}
          isTimerLow={isTimerLow}
          canSubmit={canSubmit}
          manualSubmitDisabled={manualSubmitDisabled}
          answeredCount={answeredCount}
          totalInteractions={totalSlots}
          notesCount={notes.length}
          isNotesOpen={isNotesOpen}
          isMobileOverflowOpen={isMobileOverflowOpen}
          mobileOverflowButtonRef={mobileOverflowButtonRef}
          mobileMenuFirstItemRef={mobileMenuFirstItemRef}
          notesButtonRef={notesButtonRef}
          helpButtonRef={helpButtonRef}
          optionsButtonRef={optionsButtonRef}
          exitButtonRef={exitButtonRef}
          onOpenNotes={() => {
            if (!isNotesOpen) {
              captureNotesReturnFocus();
            }
            setIsNotesOpen((current) => !current);
          }}
          onOpenHelp={() => setShowHelpDialog(true)}
        onOpenOptions={() => setShowOptionsDialog(true)}
        onOpenExit={onExit ? () => setShowExitDialog(true) : undefined}
        onOpenReviewSummary={openReviewSummary}
        onToggleMobileOverflow={() => setIsMobileOverflowOpen((current) => {
          const next = !current;
          onAction?.(next ? 'openOverflowMenu' : 'closeOverflowMenu', undefined);
          return next;
        })}
        onCloseMobileOverflow={() => setIsMobileOverflowOpen(false)}
        onOpenMobileUtility={openMobileUtility}
        onAction={onAction}
      />

      {mobileUtilityPanel ? (
        <ReadingV2MobileUtilities
          panel={mobileUtilityPanel}
          textSize={passageFontSize}
          instructionGroups={activeInstructionGroups}
          onTextSizeChange={(textSize) => {
            updatePassageFontSize(textSize);
            onAction?.('adjustTextSize', { size: textSize });
          }}
          onClose={closeMobileUtility}
        />
      ) : null}

      {lifecycleStatus && lifecycleStatus !== 'in-progress' ? (
        <section className="reading-v2-runtime__lifecycle-banner" role="status">
          {lifecycle.message
            ?? (lifecycleStatus === 'paused'
              ? 'This live test is paused by the teacher.'
              : lifecycleStatus === 'waiting'
                ? 'Waiting for the teacher to start this live test.'
                : 'This live test has ended.')}
        </section>
      ) : lifecycle?.message ? (
        <section className="reading-v2-runtime__lifecycle-banner" role="status">
          {lifecycle.message}
        </section>
      ) : null}

      {isMobile ? (
        <section className="reading-v2-runtime__phone" aria-label="Phone passage-first runtime">
          <PassageTabs
            sections={sections}
            activeSectionId={activeSection.sectionId}
            getSectionProgress={getSectionProgress}
            onSelectSection={selectSection}
            variant="phone"
          />
          <div ref={phonePassageRef} className="reading-v2-runtime__phone-passage" aria-label="Passage-first primary surface">
            {stimulusView}
          </div>
          <button
            ref={questionsFabRef}
            className="reading-v2-runtime__questions-fab"
            type="button"
            aria-label="Open Questions"
            onClick={openQuestionSheet}
          >
            <span>Questions</span>
            <small>{activeSectionAnsweredCount}/{activeSectionTotalSlots}</small>
          </button>
          {isQuestionSheetOpen ? (
            <ReadingV2PhoneQuestionSheet
              sections={sections}
              activeSection={activeSection}
              activeSectionIndex={activeSectionIndex}
              activeSectionTaskGroups={activeSectionTaskGroups}
              activeSectionInteractions={activeSectionInteractions}
              activeInteractionId={activeInteractionId}
              answers={answers}
              flaggedSet={flaggedSet}
              phoneQuestionSheetRef={phoneQuestionSheetRef}
              questionSheetCloseRef={questionSheetCloseRef}
              getSectionProgress={getSectionProgress}
              isInteractionComplete={isRuntimeInteractionComplete}
              onSelectSection={selectSection}
              onSelectInteraction={(interaction) => {
                focusInteraction(interaction, { scrollIntoView: true });
                if (inlineInteractionIds.has(interaction.interactionId)) {
                  closeQuestionSheet(false);
                }
              }}
              onToggleFlagActive={() => {
                if (activeInteraction) {
                  toggleFlagInteraction(activeInteraction.interactionId);
                }
              }}
              onClose={() => closeQuestionSheet()}
              onAction={onAction}
            >
              {sectionQuestionPanel}
              {selectionPopovers}
            </ReadingV2PhoneQuestionSheet>
          ) : null}
        </section>
      ) : (
        <>
          <section
            className="reading-v2-runtime__part-banner"
            data-testid="reading-v2-part-banner"
            aria-label={`Part ${activeSectionIndex + 1} instructions`}
          >
            <h2>Part {activeSectionIndex + 1}</h2>
            <p>{partBannerInstruction}</p>
          </section>
          <section className="reading-v2-runtime__desktop" aria-label="Desktop and tablet two-column runtime">
            <PanelGroup className="reading-v2-runtime__panel-group" direction="horizontal" id="reading-v2-runtime-panels">
              <Panel defaultSize={50} minSize={30} maxSize={70} id="reading-v2-runtime-passage" style={{ overflow: 'hidden' }}>
                <section
                  className="reading-v2-runtime__left-column"
                  ref={desktopPassagePanelRef}
                  aria-label="Left passage and stimulus column"
                >
                  {stimulusView}
                </section>
              </Panel>
              <PanelResizeHandle
                className="reading-v2-runtime__divider"
                id="reading-v2-runtime-divider"
                aria-label="Resize passage and questions columns"
                aria-orientation="vertical"
                hitAreaMargins={{ coarse: 15, fine: 10 }}
              >
                <span className="reading-v2-runtime__divider-handle" aria-hidden="true">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 16 16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M5 5L2 8l3 3" />
                    <path d="M11 5l3 3-3 3" />
                    <path d="M2.5 8h11" />
                  </svg>
                </span>
              </PanelResizeHandle>
              <Panel defaultSize={50} minSize={30} maxSize={70} id="reading-v2-runtime-questions" style={{ overflow: 'hidden' }}>
                <section
                  className="reading-v2-runtime__right-column"
                  ref={desktopQuestionPanelRef}
                  aria-label="Right full grouped question panel"
                >
                  {sectionQuestionPanel}
                </section>
              </Panel>
            </PanelGroup>
          </section>
          <RuntimeFooterNav
            sections={sections}
            activeSectionId={activeSection.sectionId}
            activeInteractionId={activeInteraction?.interactionId ?? null}
            answers={answers}
            flaggedSet={flaggedSet}
            taskGroupsBySection={taskGroupsBySection}
            isInteractionComplete={isRuntimeInteractionComplete}
            canStepPrev={canStepPrev}
            canStepNext={canStepNext}
            canSubmit={canSubmit}
            submitDisabled={manualSubmitDisabled}
            onSelectSection={(section) => selectSection(section, { scrollToTop: true })}
            onSelectInteraction={(interaction) => focusInteraction(interaction, { scrollIntoView: true })}
            onToggleFlagActive={() => {
              if (activeInteraction) {
                toggleFlagInteraction(activeInteraction.interactionId);
              }
            }}
            onStepInteraction={moveInteraction}
            onSubmit={openReviewSummary}
          />
        </>
      )}

      {showReviewSummary ? (
        <ReadingV2ReviewSummaryDialog
          sections={sections}
          answers={answers}
          answeredCount={answeredCount}
          totalInteractions={totalSlots}
          flaggedSet={flaggedSet}
          submitPhase={submitPhase}
          canSubmit={canSubmit}
          manualSubmitDisabled={manualSubmitDisabled}
          reviewBackButtonRef={reviewBackButtonRef}
          restoreFocusTo={reviewReturnFocusRef.current}
          taskGroupsBySection={taskGroupsBySection}
          isInteractionComplete={isRuntimeInteractionComplete}
          onSelectInteractionFromReview={(interaction) => {
            focusInteraction(interaction, { scrollIntoView: true });
            questionSheetWasOpenBeforeReviewRef.current = false;
            setShowReviewSummary(false);
            if (isMobile) {
              setIsQuestionSheetOpen(!allInlineInteractionIds.has(interaction.interactionId));
            }
          }}
          onClose={closeReviewSummary}
          onConfirmSubmit={() => {
            void confirmSubmit();
          }}
        />
      ) : null}

      <ReadingV2OptionsDialog
        open={showOptionsDialog}
        contrastTheme={contrastTheme}
        textSizePreset={textSizePreset}
        lineSpacingPreset={lineSpacingPreset}
        hideTimer={hideTimer}
        onContrastChange={updateContrastTheme}
        onTextSizePresetChange={(preset) => {
          const nextSize = textSizePresetToFontSize(preset);
          updatePassageFontSize(nextSize);
          onAction?.('adjustTextSize', { size: nextSize });
        }}
        onLineSpacingChange={(preset) => updatePassageLineHeight(spacingPresetToLineHeight(preset))}
        onHideTimerChange={updateHideTimer}
        onClose={() => setShowOptionsDialog(false)}
        restoreFocusTo={isMobile ? mobileOverflowButtonRef.current : optionsButtonRef.current}
      />

      <ReadingV2HelpDialog
        open={showHelpDialog}
        instructionGroups={activeInstructionGroups}
        onClose={() => setShowHelpDialog(false)}
        restoreFocusTo={isMobile ? mobileOverflowButtonRef.current : helpButtonRef.current}
      />

      {!(isMobile && isQuestionSheetOpen) ? selectionPopovers : null}

      <ReadingV2NotesDrawer
        open={isNotesOpen}
        activeSectionIndex={activeSectionIndex}
        notes={notes}
        highlightCount={highlights.length}
        noteDraft={noteDraft}
        editingNoteId={editingNoteId}
        getNotePassageIndex={getNotePassageIndex}
        onNoteDraftChange={setNoteDraft}
        onAddNote={handleAddManualNote}
        onStartEditNote={setEditingNoteId}
        onUpdateNote={(noteId, content) => {
          updateNote(noteId, content);
          setEditingNoteId(null);
        }}
        onCancelEditNote={() => setEditingNoteId(null)}
        onDeleteNote={(noteId) => {
          deleteNote(noteId);
          if (editingNoteId === noteId) {
            setEditingNoteId(null);
          }
        }}
        onJumpToNote={handleJumpToNote}
        onClearAllHighlights={clearHighlights}
        onClose={() => {
          setIsNotesOpen(false);
          setEditingNoteId(null);
        }}
        restoreFocusTo={
          isMobile && isQuestionSheetOpen
            ? (notesReturnFocusRef.current ?? questionSheetCloseRef.current)
            : (notesReturnFocusRef.current ?? (isMobile ? mobileOverflowButtonRef.current : notesButtonRef.current))
        }
      />

      {onExit ? (
        <ReadingV2ExitDialog
          open={showExitDialog}
          canSaveAndResume={effectiveCanSaveAndResume}
          isExiting={isExiting}
          onSaveAndResume={() => void handleExitSaveAndResume()}
          onDiscardAndExit={() => void handleExitDiscard()}
          onConfirmLeave={handleExitConfirm}
          onClose={() => setShowExitDialog(false)}
          restoreFocusTo={exitButtonRef.current}
        />
      ) : null}
        </main>
      </ReadingV2InternalPasteProvider>
    </ReadingV2HighlightProvider>
  );
}

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../modern/ToastNotification';
import { useScreenSize } from '../../../core/platform/hooks/useScreenSize';
import { LISTENING_V2_WORD_LIMIT_SPECS } from '../../../types/listeningV2Taxonomy';
import type {
  ListeningV2PartNumber,
  ListeningV2TaskGroup,
} from '../../../types/listeningV2.types';
import type { ListeningV2RawAnswers } from '../../../services/listening-v2/listeningV2Grading.service';
import type {
  ListeningV2ContrastMode,
  ListeningV2ExitAction,
  ListeningV2Highlight,
  ListeningV2Note,
  ListeningV2RuntimeShellProps,
  ListeningV2SubmitPayload,
  ListeningV2TextSize,
  TapAssignRequest,
} from './listeningV2Runtime.types';
import {
  isInsperaStrictAudioPolicy,
  ListeningV2AudioBar,
  type ListeningV2AudioBarHandle,
  type ListeningV2SecondaryAudioState,
} from './ListeningV2AudioBar';
import { ListeningV2SoundCheck } from './ListeningV2SoundCheck';
import {
  isSlotAnswered,
  ListeningV2BottomNav,
  type QuestionSlotDescriptor,
} from './ListeningV2BottomNav';
import {
  ListeningV2ExitDialog,
  ListeningV2OptionsDialog,
  ListeningV2SubmitReviewDialog,
  ListeningV2TapAssignSheet,
} from './ListeningV2Dialogs';
import { ListeningV2NotesDrawer } from './ListeningV2NotesDrawer';
import { ListeningV2SessionReloadDialog } from './ListeningV2SessionReloadDialog';
import { isCourseSessionReloadError } from '../../../services/listening-v2/listeningV2CoursePlacement.service';
import { useListeningV2Countdown } from './hooks/useListeningV2Countdown';
import { useListeningV2Draft } from './hooks/useListeningV2Draft';
import { getTextPopoverAnchor, mergeHighlightsForNode, useSelectionHighlights } from './hooks/useSelectionHighlights';
import type { TextPopoverAnchor } from './hooks/useSelectionHighlights';
import { CompletionRenderers } from './renderers/CompletionRenderers';
import { ChoiceRenderers } from './renderers/ChoiceRenderers';
import { MatchingRenderer } from './renderers/MatchingRenderer';
import { VisualLabellingRenderer } from './renderers/VisualLabellingRenderer';
import { ShortAnswerRenderer } from './renderers/ShortAnswerRenderer';
import { HighlightableText } from './renderers/InlineTemplateRenderer';
import './listeningV2Runtime.css';
import './listeningV2RuntimeEnhancements.css';

type AnchoredNote = ListeningV2Note & { readonly textStart?: number };

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatHeaderTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  if (safe > 120) {
    return `${Math.ceil(safe / 60)} minutes left`;
  }
  return formatClock(safe);
}

export const ListeningV2RuntimeShell: React.FC<ListeningV2RuntimeShellProps> = ({
  projection,
  deliveryMode,
  audioPolicy,
  candidateLabel,
  initialAnswers,
  onAnswersChange,
  onSubmit,
  onExit,
  draftStorageKey,
  courseDraftMeta,
  onDraftSubmissionIdReady,
  legacyDraftNotice,
  skipSoundCheck = false,
  reviewWindowSeconds,
  antiSelectClass,
  audioReplaced = false,
  resolvePartAudioUrl,
  initialPartNumber,
  forceMobileLayout,
}) => {
  const effectiveReviewWindowSeconds =
    reviewWindowSeconds ?? (projection.materialKind === 'listening-v2-part' ? 30 : 120);
  const screen = useScreenSize();
  const isMobile = forceMobileLayout !== undefined ? forceMobileLayout : screen.isMobile;
  const firstPartNumber: ListeningV2PartNumber =
    (projection.parts.find((part) => part.taskGroupIds.length > 0) ?? projection.parts[0])?.partNumber ?? 1;
  const resolvedInitialPartNumber: ListeningV2PartNumber =
    initialPartNumber !== undefined &&
    projection.parts.some((part) => part.partNumber === initialPartNumber)
      ? initialPartNumber
      : firstPartNumber;

  const [inSoundCheck, setInSoundCheck] = useState(!skipSoundCheck);
  const [activePartNumber, setActivePartNumber] =
    useState<ListeningV2PartNumber>(resolvedInitialPartNumber);
  const [playingPartNumber, setPlayingPartNumber] =
    useState<ListeningV2PartNumber>(resolvedInitialPartNumber);
  const [audioPositionSeconds, setAudioPositionSeconds] = useState<number>(0);
  const [restoredAudioPosition, setRestoredAudioPosition] = useState<number | undefined>(undefined);
  const [restoredAudioCompleted, setRestoredAudioCompleted] = useState(false);

  const [answers, setAnswers] = useState<ListeningV2RawAnswers>(() => ({
    ...(initialAnswers ?? {}),
  }));
  const answersRef = useRef<ListeningV2RawAnswers>(answers);
  answersRef.current = answers;

  const [highlights, setHighlights] = useState<readonly ListeningV2Highlight[]>([]);
  const [notes, setNotes] = useState<readonly AnchoredNote[]>([]);
  const [flaggedIds, setFlaggedIds] = useState<readonly string[]>([]);
  const [contrast, setContrast] = useState<ListeningV2ContrastMode>('black-on-white');
  const [textSize, setTextSize] = useState<ListeningV2TextSize>('regular');
  const [volume, setVolume] = useState<number>(0.85);
  const [activeInteractionId, setActiveInteractionId] = useState<string | null>(
    projection.numbering.orderedInteractions.find(
      (item) => item.partNumber === resolvedInitialPartNumber,
    )?.interactionId ??
      projection.numbering.orderedInteractions[0]?.interactionId ??
      null,
  );

  const [showOptions, setShowOptions] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [showSubmitDialog, setShowSubmitDialog] = useState(false);
  const [showExitDialog, setShowExitDialog] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const [secondaryAudioControls, setSecondaryAudioControls] =
    useState<ListeningV2SecondaryAudioState | null>(null);
  const [tapAssign, setTapAssign] = useState<TapAssignRequest | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [activeHighlightPopover, setActiveHighlightPopover] = useState<{
    readonly highlightId: string;
    readonly nodeId: string;
    readonly quote: string;
    readonly start: number;
    readonly anchor: TextPopoverAnchor;
  } | null>(null);
  const [noteToReveal, setNoteToReveal] = useState<AnchoredNote | null>(null);
  const textPopoverRef = useRef<HTMLDivElement | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const pulsedElementRef = useRef<HTMLElement | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sessionReloadMessage, setSessionReloadMessage] = useState<string | null>(null);

  const mainRef = useRef<HTMLElement | null>(null);
  const audioBarRef = useRef<ListeningV2AudioBarHandle | null>(null);
  const exitBtnRef = useRef<HTMLButtonElement | null>(null);
  const optionsBtnRef = useRef<HTMLButtonElement | null>(null);
  const submitBtnRef = useRef<HTMLButtonElement | null>(null);
  const submittingRef = useRef(false);
  const submittedRef = useRef(false);
  const exitingRef = useRef(false);
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const onAnswersChangeRef = useRef(onAnswersChange);
  onAnswersChangeRef.current = onAnswersChange;

  const questionSlots = useMemo<readonly QuestionSlotDescriptor[]>(() => {
    const shortAnswerIds = new Set<string>();
    for (const group of Object.values(projection.taskGroups)) {
      if (group.taskType === 'short-answer') {
        for (const id of group.interactionIds) {
          shortAnswerIds.add(id);
        }
      }
    }

    const slots: QuestionSlotDescriptor[] = [];
    for (const item of projection.numbering.orderedInteractions) {
      item.numbers.forEach((questionNumber, slotIndex) => {
        slots.push({
          questionNumber,
          interactionId: item.interactionId,
          slotIndex,
          partNumber: item.partNumber,
          isShortAnswerMultiSlot: shortAnswerIds.has(item.interactionId),
        });
      });
    }
    return slots;
  }, [projection]);

  const flaggedSet = useMemo(() => new Set(flaggedIds), [flaggedIds]);
  const highlightsByNode = useMemo(() => {
    const map: Record<string, ListeningV2Highlight[]> = {};
    for (const hl of highlights) {
      if (!map[hl.nodeId]) map[hl.nodeId] = [];
      map[hl.nodeId].push(hl);
    }
    return map;
  }, [highlights]);

  const answeredCount = useMemo(
    () => questionSlots.filter((slot) => isSlotAnswered(slot, answers)).length,
    [questionSlots, answers],
  );

  const clearDraftRef = useRef<() => Promise<void>>(async () => {});
  const elapsedSecondsRef = useRef<number>(0);

  const triggerSubmit = useCallback(
    async (autoSubmitted = false) => {
      if (submittingRef.current || submittedRef.current || exitingRef.current) return;
      submittingRef.current = true;
      setIsSubmitting(true);
      setSubmitError(null);

      const payload: ListeningV2SubmitPayload = {
        answers: answersRef.current,
        elapsedSeconds: elapsedSecondsRef.current,
        activePartNumber,
        autoSubmitted,
      };

      try {
        await onSubmitRef.current(payload);
        submittedRef.current = true;
        setHasSubmitted(true);
        setIsSubmitting(false);
        setShowSubmitDialog(false);
        await clearDraftRef.current();
      } catch (err) {
        submittingRef.current = false;
        setIsSubmitting(false);
        const reload = isCourseSessionReloadError(err);
        if (reload) {
          setShowSubmitDialog(false);
          setSessionReloadMessage(reload.message);
          return;
        }
        setSubmitError(
          err instanceof Error && err.message
            ? err.message
            : 'Failed to submit test. Please try again.',
        );
        setShowSubmitDialog(true);
      }
    },
    [activePartNumber],
  );

  const examActive = !inSoundCheck && !hasSubmitted && !isExiting;
  const canExit = deliveryMode !== 'homework' && deliveryMode !== 'preview' && Boolean(onExit);

  const countdown = useListeningV2Countdown({
    active: examActive,
    durationSeconds: Math.max(1, projection.durationMinutes * 60),
    deliveryMode,
    onExpire: () => {
      void triggerSubmit(true);
    },
  });
  elapsedSecondsRef.current = countdown.elapsedSeconds;

  const draftEnvelope = useMemo(
    () => ({
      answers,
      highlights,
      notes,
      flaggedInteractionIds: flaggedIds,
      contrast,
      textSize,
      activePartNumber,
      playingPartNumber,
      audioPositionSeconds,
      startedAt: countdown.startedAt ?? undefined,
      deadlineAt: countdown.deadlineAt ?? undefined,
      reviewDeadlineAt: countdown.reviewDeadlineAt,
    }),
    [
      answers,
      highlights,
      notes,
      flaggedIds,
      contrast,
      textSize,
      activePartNumber,
      playingPartNumber,
      audioPositionSeconds,
      countdown.startedAt,
      countdown.deadlineAt,
      countdown.reviewDeadlineAt,
    ],
  );

  const draft = useListeningV2Draft({
    draftStorageKey,
    courseDraftMeta,
    onHydrateDraftSubmissionId: onDraftSubmissionIdReady,
    enabled: !inSoundCheck && !hasSubmitted && !isExiting,
    envelope: draftEnvelope,
    callbacks: {
      onHydrateAnswers: (savedAnswers, dirtyIds) => {
        const merged: Record<string, ListeningV2RawAnswers[string]> = { ...savedAnswers };
        for (const id of dirtyIds) {
          if (id in answersRef.current) {
            merged[id] = answersRef.current[id];
          }
        }
        answersRef.current = merged;
        setAnswers(merged);
        onAnswersChangeRef.current?.(merged);
      },
      onHydrateHighlights: setHighlights,
      onHydrateNotes: setNotes,
      onHydrateFlagged: setFlaggedIds,
      onHydrateContrast: setContrast,
      onHydrateTextSize: setTextSize,
      onHydrateActivePart: setActivePartNumber,
      onHydrateAudioState: ({ playingPartNumber: savedPart, audioPositionSeconds: savedPos }) => {
        if (savedPart) setPlayingPartNumber(savedPart);
        if (typeof savedPos === 'number' && savedPos > 0) {
          setAudioPositionSeconds(savedPos);
          setRestoredAudioPosition(savedPos);
        }
      },
      onHydrateTiming: (timing) => {
        countdown.hydrateTiming(timing);
        setRestoredAudioCompleted(
          typeof timing.reviewDeadlineAt === 'number' ||
          (deliveryMode !== 'homework' && deliveryMode !== 'preview' &&
            typeof timing.pausedTiming?.reviewRemainingMs === 'number'),
        );
      },
    },
  });
  clearDraftRef.current = draft.clearDraft;

  const canSaveDraft = Boolean(draftStorageKey?.trim()) && draft.hydrated;
  const handleExit = async (action: ListeningV2ExitAction) => {
    const save = action === 'save-and-resume';
    if (!canExit || exitingRef.current || submittingRef.current || submittedRef.current ||
        (save && !canSaveDraft)) return;
    exitingRef.current = true;
    setIsExiting(true);
    const liveAudioPosition = audioBarRef.current?.pause(true);
    try {
      if (save) {
        await draft.saveDraftNow({
          audioPositionSeconds: liveAudioPosition ?? audioPositionSeconds,
          pausedTiming: countdown.snapshotPausedTiming(),
        });
      } else {
        await draft.discardDraft();
      }
      await onExitRef.current?.(action);
      setShowExitDialog(false);
      toast.success(save ? 'Listening draft saved.' : 'Listening test closed without saving.');
    } catch {
      toast.error(save
        ? 'Could not save and close the Listening test. Please try again.'
        : 'Could not discard and close the Listening test. Please try again.');
      exitingRef.current = false;
      setIsExiting(false);
    }
  };

  const updateAnswersBatch = useCallback(
    (patch: Record<string, string | readonly string[]>) => {
      const keys = Object.keys(patch);
      if (keys.length === 0) return;
      draft.markInteractionsDirty(keys);
      const next: ListeningV2RawAnswers = { ...answersRef.current, ...patch };
      answersRef.current = next;
      setAnswers(next);
      onAnswersChangeRef.current?.(next);
    },
    [draft],
  );

  const handleAnswerChange = useCallback(
    (interactionId: string, value: string | readonly string[]) => {
      updateAnswersBatch({ [interactionId]: value });
    },
    [updateAnswersBatch],
  );

  const createQuotedNote = useCallback(
    (quote: string, nodeId: string, textStart: number) => {
      const noteId = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setNotes((prev) => [
        {
          id: noteId,
          partNumber: activePartNumber,
          nodeId,
          textStart,
          quote,
          content: '',
          createdAt: Date.now(),
        },
        ...prev,
      ]);
      setEditingNoteId(noteId);
      setShowNotes(true);
    },
    [activePartNumber],
  );

  const selectionHighlights = useSelectionHighlights({
    onAddHighlight: (hl) => {
      setHighlights((prev) => mergeHighlightsForNode(prev, hl));
      setActiveHighlightPopover(null);
    },
    onAddNoteFromQuote: createQuotedNote,
  });
  const { clearSelectionPopover } = selectionHighlights;

  const dismissTextPopovers = useCallback(() => {
    clearSelectionPopover();
    setActiveHighlightPopover(null);
  }, [clearSelectionPopover]);

  useEffect(dismissTextPopovers, [activePartNumber, dismissTextPopovers]);

  const textPopoverAnchor = selectionHighlights.selectionPopover?.anchor ?? activeHighlightPopover?.anchor;
  useLayoutEffect(() => {
    const popover = textPopoverRef.current;
    const runtime = popover?.parentElement;
    if (!popover || !runtime || !textPopoverAnchor) return;
    const viewport = window.visualViewport;
    const { left, top, right, bottom } = runtime.getBoundingClientRect();
    const viewportX = viewport?.offsetLeft ?? 0;
    const viewportY = viewport?.offsetTop ?? 0;
    const bounds = {
      left: Math.max(viewportX, left),
      right: Math.min(viewportX + (viewport?.width ?? window.innerWidth), right),
      top: Math.max(viewportY, top),
      bottom: Math.min(viewportY + (viewport?.height ?? window.innerHeight), bottom),
    };
    const gap = 8;
    popover.style.maxInlineSize = `${Math.max(0, bounds.right - bounds.left - gap * 2)}px`;
    const { width, height } = popover.getBoundingClientRect();
    const x = Math.max(bounds.left + gap, Math.min(
      textPopoverAnchor.x - width / 2,
      bounds.right - width - gap,
    ));
    const above = textPopoverAnchor.top - height - gap;
    const y = above >= bounds.top + gap ? above : textPopoverAnchor.bottom + gap;
    popover.style.left = `${x}px`;
    popover.style.top = `${Math.max(bounds.top + gap, Math.min(y, bounds.bottom - height - gap))}px`;
  }, [textPopoverAnchor, screen.width]);

  useEffect(() => {
    if (selectionHighlights.selectionPopover) {
      setActiveHighlightPopover(null);
    }
  }, [selectionHighlights.selectionPopover]);

  useEffect(() => {
    if (!textPopoverAnchor) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && textPopoverRef.current?.contains(target)) return;
      dismissTextPopovers();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismissTextPopovers();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', dismissTextPopovers, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', dismissTextPopovers, true);
    };
  }, [dismissTextPopovers, textPopoverAnchor]);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
      pulsedElementRef.current?.removeAttribute('data-highlight-pulse');
    };
  }, []);

  const handlePaperClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('input, textarea, select, button, [contenteditable]')) return;
      const selection = window.getSelection?.();
      if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) {
        if (target.closest('label')) event.preventDefault();
        return;
      }
      const mark = target.closest<HTMLElement>('mark[data-highlight-id]');
      if (!mark) return;
      const highlightId = mark.dataset.highlightId;
      const nodeWrap = mark.closest<HTMLElement>('[data-highlight-node-id]');
      const nodeId = nodeWrap?.dataset.highlightNodeId;
      if (!highlightId || !nodeId) return;
      const matched = highlightsByNode[nodeId]?.find((h) => h.id === highlightId);
      if (!matched) return;
      event.preventDefault();
      setActiveHighlightPopover({
        highlightId,
        nodeId,
        quote: matched.text,
        start: matched.start,
        anchor: getTextPopoverAnchor(mark.getBoundingClientRect()),
      });
    },
    [highlightsByNode],
  );

  useLayoutEffect(() => {
    if (!noteToReveal?.nodeId || noteToReveal.partNumber !== activePartNumber) return;
    setNoteToReveal(null);
    const nodes = mainRef.current?.querySelectorAll<HTMLElement>('[data-highlight-node-id]') ?? [];
    const node = Array.from(nodes).find((el) => el.dataset.highlightNodeId === noteToReveal.nodeId);
    if (!node) return;
    const { textStart, quote } = noteToReveal;
    const highlight = highlightsByNode[noteToReveal.nodeId]?.find((item) =>
      textStart === undefined ? quote?.startsWith(item.text) : item.start <= textStart && textStart < item.end,
    );
    const marks = node.querySelectorAll<HTMLElement>('mark[data-highlight-id]');
    const target = Array.from(marks).find((mark) => mark.dataset.highlightId === highlight?.id) ?? node;
    target.scrollIntoView?.({ block: 'center' });
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    pulsedElementRef.current?.removeAttribute('data-highlight-pulse');
    target.setAttribute('data-highlight-pulse', 'true');
    pulsedElementRef.current = target;
    pulseTimerRef.current = window.setTimeout(() => {
      target.removeAttribute('data-highlight-pulse');
      pulsedElementRef.current = null;
      pulseTimerRef.current = null;
    }, 1600);
  }, [activePartNumber, highlightsByNode, noteToReveal]);

  const focusInteractionControl = useCallback((interactionId: string) => {
    const run = () => {
      const el = mainRef.current?.querySelector<HTMLElement>(
        `[data-interaction-id="${interactionId}"]`,
      );
      if (!el) return;
      el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      const selector = 'input:not(:disabled), button:not(:disabled), select:not(:disabled), textarea:not(:disabled)';
      const focusable = el.matches(selector)
        ? el
        : el.querySelector<HTMLElement>(selector) ?? el;
      if (focusable === el && !el.hasAttribute('tabindex')) {
        el.setAttribute('tabindex', '-1');
      }
      focusable.focus?.();
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(run);
    } else {
      run();
    }
  }, []);

  const handleSelectPart = useCallback(
    (partNumber: ListeningV2PartNumber) => {
      setActivePartNumber(partNumber);
      const firstInPart = questionSlots.find((s) => s.partNumber === partNumber);
      if (firstInPart) {
        setActiveInteractionId(firstInPart.interactionId);
      }
    },
    [questionSlots],
  );

  const handleJumpToNote = (note: AnchoredNote) => {
    if (note.partNumber !== activePartNumber) handleSelectPart(note.partNumber);
    if (isMobile) setShowNotes(false);
    setNoteToReveal(note);
  };

  const handleJumpToQuestion = useCallback(
    (slot: QuestionSlotDescriptor) => {
      setActivePartNumber(slot.partNumber);
      setActiveInteractionId(slot.interactionId);
      focusInteractionControl(slot.interactionId);
    },
    [focusInteractionControl],
  );

  const handleStepQuestion = useCallback(
    (delta: -1 | 1) => {
      const ordered = projection.numbering.orderedInteractions;
      const idx = ordered.findIndex((item) => item.interactionId === activeInteractionId);
      const nextItem = idx >= 0 ? ordered[idx + delta] : undefined;
      if (!nextItem) return;
      const target = questionSlots.find((s) => s.interactionId === nextItem.interactionId);
      if (target) {
        handleJumpToQuestion(target);
      }
    },
    [projection.numbering.orderedInteractions, questionSlots, activeInteractionId, handleJumpToQuestion],
  );

  const handleToggleFlagActive = useCallback(() => {
    if (!activeInteractionId) return;
    setFlaggedIds((prev) =>
      prev.includes(activeInteractionId)
        ? prev.filter((id) => id !== activeInteractionId)
        : [...prev, activeInteractionId],
    );
  }, [activeInteractionId]);

  const handleTapAssignSelect = useCallback(
    (label: string) => {
      if (!tapAssign) return;
      const patch: Record<string, string> = {};
      if (!tapAssign.allowReuse) {
        const upper = label.toUpperCase();
        for (const otherId of tapAssign.groupInteractionIds) {
          if (otherId === tapAssign.interactionId) continue;
          const otherVal = answersRef.current[otherId];
          if (typeof otherVal === 'string' && otherVal.trim().toUpperCase() === upper) {
            patch[otherId] = '';
          }
        }
      }
      patch[tapAssign.interactionId] = label;
      updateAnswersBatch(patch);
      setTapAssign(null);
    },
    [tapAssign, updateAnswersBatch],
  );

  const renderTaskGroup = (group: ListeningV2TaskGroup) => {
    const commonProps = {
      projection,
      answers,
      onAnswerChange: handleAnswerChange,
      onAnswersBatchChange: updateAnswersBatch,
      activeInteractionId,
      onFocusInteraction: setActiveInteractionId,
      highlightsByNode,
      isMobile,
      onRequestTapAssign: setTapAssign,
      disabled: hasSubmitted || isSubmitting,
    };

    switch (group.taskType) {
      case 'form-completion':
      case 'note-completion':
      case 'table-completion':
      case 'sentence-completion':
      case 'summary-completion-text':
      case 'summary-completion-list':
      case 'flowchart-completion-text':
      case 'flowchart-completion-list':
        return <CompletionRenderers {...commonProps} group={group} />;
      case 'multiple-choice':
      case 'multiple-select':
        return <ChoiceRenderers {...commonProps} group={group} />;
      case 'matching':
        return <MatchingRenderer {...commonProps} group={group} />;
      case 'visual-labelling':
        return <VisualLabellingRenderer {...commonProps} group={group} />;
      case 'short-answer':
        return <ShortAnswerRenderer {...commonProps} group={group} />;
    }
  };

  const exitButton = canExit && (
    <button
      ref={exitBtnRef}
      type="button"
      className="lisv2-btn"
      data-testid="lisv2-exit-btn"
      aria-label="Exit test"
      disabled={isExiting || isSubmitting || hasSubmitted}
      onClick={() => setShowExitDialog(true)}
    >
      ← Exit
    </button>
  );
  const exitDialog = canExit && (
    <ListeningV2ExitDialog
      open={showExitDialog}
      isExiting={isExiting || isSubmitting || hasSubmitted}
      canSaveDraft={canSaveDraft}
      onSaveAndResume={() => void handleExit('save-and-resume')}
      onDiscard={() => void handleExit('discard')}
      onClose={() => {
        if (!exitingRef.current) setShowExitDialog(false);
      }}
      restoreFocusTo={exitBtnRef.current}
    />
  );

  if (inSoundCheck) {
    return (
      <ListeningV2SoundCheck
        title={projection.title}
        contrast={contrast}
        textSize={textSize}
        volume={volume}
        onVolumeChange={setVolume}
        onContinue={() => setInSoundCheck(false)}
        antiSelectClass={antiSelectClass}
        exitButton={exitButton}
      >
        {exitDialog}
      </ListeningV2SoundCheck>
    );
  }

  const activePart =
    projection.parts.find((p) => p.partNumber === activePartNumber) ?? projection.parts[0];
  const activePartNumbering = activePart
    ? projection.numbering.byPartId[activePart.partId]
    : undefined;
  const activePartGroups = activePart
    ? activePart.taskGroupIds
        .map((id) => projection.taskGroups[id])
        .filter((g): g is ListeningV2TaskGroup => Boolean(g))
    : [];

  return (
    <div
      className={`lisv2-runtime ${antiSelectClass ?? ''}`.trim()}
      data-contrast={contrast}
      data-text-size={textSize}
      data-mobile={String(isMobile)}
      data-testid="lisv2-runtime-shell"
    >
      <header className="lisv2-header">
        <div className="lisv2-header-left">
          {exitButton}
          <span className="lisv2-wordmark">IELTS</span>
          {!isMobile && (
            <span className="lisv2-candidate">{candidateLabel ?? projection.title}</span>
          )}
        </div>

        <div className="lisv2-header-center">
          <ListeningV2AudioBar
            ref={audioBarRef}
            parts={projection.parts}
            playingPartNumber={playingPartNumber}
            audioPolicy={audioPolicy}
            volume={volume}
            onVolumeChange={setVolume}
            onPlayingPartChange={(partNumber) => {
              setAudioPositionSeconds(0);
              setPlayingPartNumber(partNumber);
            }}
            onAllPartsCompleted={() => {
              if (effectiveReviewWindowSeconds > 0) {
                countdown.startReviewWindow(effectiveReviewWindowSeconds);
              }
            }}
            resolvePartAudioUrl={resolvePartAudioUrl}
            onSessionReloadRequired={(message) => setSessionReloadMessage(message)}
            isActive={examActive && draft.hydrated}
            initiallyCompleted={restoredAudioCompleted}
            initialPositionSeconds={restoredAudioPosition}
            onPositionChange={setAudioPositionSeconds}
            onSecondaryControlsChange={setSecondaryAudioControls}
          />
          <span
            className="lisv2-timer"
            data-testid="lisv2-timer"
            data-warning={String(countdown.effectiveRemainingSeconds <= 120)}
            data-urgent={String(countdown.effectiveRemainingSeconds <= 120)}
            aria-label="Time remaining"
          >
            {countdown.isPreviewExpired
              ? "Time's up (Preview)"
              : formatHeaderTimer(countdown.effectiveRemainingSeconds)}
          </span>
        </div>

        <div className="lisv2-header-right">
          <button
            type="button"
            className="lisv2-btn"
            aria-label="Toggle notes"
            onClick={() => setShowNotes((prev) => !prev)}
          >
            Notes ({notes.length})
          </button>
          <button
            ref={optionsBtnRef}
            type="button"
            className="lisv2-btn"
            aria-label="Options"
            onClick={() => setShowOptions(true)}
          >
            Options
          </button>
          <button
            ref={submitBtnRef}
            type="button"
            className="lisv2-btn lisv2-btn-primary"
            disabled={hasSubmitted || isSubmitting}
            onClick={() => setShowSubmitDialog(true)}
          >
            {hasSubmitted ? 'Submitted' : 'Finish test'}
          </button>
        </div>
      </header>

      {audioReplaced && (
        <div className="lisv2-replacement-notice" role="note">
          Audio for this test was recently updated by your teacher.
        </div>
      )}

      {legacyDraftNotice && (
        <div className="lisv2-replacement-notice" role="note" data-testid="lisv2-legacy-draft-notice">
          {legacyDraftNotice}
        </div>
      )}

      {countdown.reviewRemainingSeconds !== null && (
        <div className="lisv2-review-banner" role="status" data-testid="lisv2-review-banner">
          {countdown.isPreviewExpired
            ? "Time's up (Preview) — answers are not auto-submitted in preview mode."
            : `Answer check — ${formatClock(countdown.effectiveRemainingSeconds)} remaining`}
        </div>
      )}

      {activePart && (
        <div className="lisv2-part-banner" data-testid="lisv2-part-banner">
          <div>
            <strong>Part {activePart.partNumber}</strong> — {activePart.title}
          </div>
          {activePartNumbering && activePartNumbering.start !== null && activePartNumbering.end !== null && (
            <span style={{ color: 'var(--lisv2-muted)', fontSize: '0.875rem' }}>
              Questions {activePartNumbering.start}–{activePartNumbering.end}
            </span>
          )}
        </div>
      )}

      <div className="lisv2-workspace">
        <main
          ref={mainRef}
          className="lisv2-paper"
          data-testid="lisv2-question-paper"
          onClick={handlePaperClick}
          onMouseUp={selectionHighlights.handleSelectionCapture}
          onTouchEnd={selectionHighlights.handleSelectionCapture}
        >
          {activePartGroups.length === 0 ? (
            <section className="lisv2-task-group">
              <p style={{ margin: 0, color: 'var(--lisv2-muted)' }}>
                No questions are available in this part.
              </p>
            </section>
          ) : (
            activePartGroups.map((group) => {
              const groupNumbering = projection.numbering.byTaskGroupId[group.taskGroupId];
              return (
                <section
                  key={group.taskGroupId}
                  className="lisv2-task-group"
                  data-task-type={group.taskType}
                >
                  <div className="lisv2-group-header">
                    {groupNumbering && (
                      <div className="lisv2-group-range">
                        Questions {groupNumbering.displayRange}
                      </div>
                    )}
                    <p className="lisv2-group-instructions">
                      <HighlightableText
                        nodeId={`${group.taskGroupId}-instruction`}
                        text={group.instructions}
                        highlights={highlightsByNode[`${group.taskGroupId}-instruction`]}
                      />
                    </p>
                    {group.wordLimitRule && (
                      <span className="lisv2-word-limit">
                        {LISTENING_V2_WORD_LIMIT_SPECS[group.wordLimitRule].instructionText}
                      </span>
                    )}
                  </div>
                  {renderTaskGroup(group)}
                </section>
              );
            })
          )}
        </main>

        <ListeningV2NotesDrawer
          open={showNotes}
          activePartNumber={activePartNumber}
          notes={notes}
          highlightCount={highlights.length}
          noteDraft={noteDraft}
          editingNoteId={editingNoteId}
          onNoteDraftChange={setNoteDraft}
          onAddNote={() => {
            const trimmed = noteDraft.trim();
            if (!trimmed) return;
            setNotes((prev) => [
              {
                id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                partNumber: activePartNumber,
                content: trimmed,
                createdAt: Date.now(),
              },
              ...prev,
            ]);
            setNoteDraft('');
          }}
          onStartEditNote={(noteId) => setEditingNoteId(noteId)}
          onUpdateNote={(noteId, content) => {
            setNotes((prev) =>
              prev.map((n) => (n.id === noteId ? { ...n, content } : n)),
            );
            setEditingNoteId((prev) => (prev === noteId ? null : prev));
          }}
          onCancelEditNote={() => setEditingNoteId(null)}
          onDeleteNote={(noteId) => {
            setNotes((prev) => prev.filter((n) => n.id !== noteId));
            setEditingNoteId((prev) => (prev === noteId ? null : prev));
          }}
          onJumpToNote={handleJumpToNote}
          onClearAllHighlights={() => {
            setHighlights([]);
            setActiveHighlightPopover(null);
          }}
          onClose={() => {
            setEditingNoteId(null);
            setShowNotes(false);
          }}
        />
      </div>

      <ListeningV2BottomNav
        projection={projection}
        questionSlots={questionSlots}
        activePartNumber={activePartNumber}
        activeInteractionId={activeInteractionId}
        answers={answers}
        flaggedSet={flaggedSet}
        isMobile={isMobile}
        onSelectPart={handleSelectPart}
        onJumpToQuestion={handleJumpToQuestion}
        onStepQuestion={handleStepQuestion}
        onToggleFlagActive={handleToggleFlagActive}
      />

      {textPopoverAnchor && (
        <div
          ref={textPopoverRef}
          className="lisv2-selection-popover"
          data-testid={selectionHighlights.selectionPopover ? 'lisv2-selection-popover' : 'lisv2-highlight-popover'}
          role="group"
          aria-label={selectionHighlights.selectionPopover ? 'Text selection actions' : 'Highlight actions'}
        >
          {selectionHighlights.selectionPopover ? (
            <>
              <button type="button" className="lisv2-btn" onClick={selectionHighlights.applyHighlight}>
                Highlight
              </button>
              <button type="button" className="lisv2-btn" onClick={selectionHighlights.applyNoteFromSelection}>
                Add note
              </button>
            </>
          ) : activeHighlightPopover && (
            <>
              <button type="button" className="lisv2-btn" onClick={() => {
                setHighlights((prev) => prev.filter((item) => item.id !== activeHighlightPopover.highlightId));
                setActiveHighlightPopover(null);
              }}>
                Remove highlight
              </button>
              <button type="button" className="lisv2-btn" onClick={() => {
                const { quote, nodeId, start } = activeHighlightPopover;
                createQuotedNote(quote, nodeId, start);
                setActiveHighlightPopover(null);
              }}>
                Add note
              </button>
            </>
          )}
        </div>
      )}

      <ListeningV2OptionsDialog
        open={showOptions}
        contrast={contrast}
        textSize={textSize}
        isStrictAudio={isInsperaStrictAudioPolicy(audioPolicy)}
        audioControls={secondaryAudioControls}
        onContrastChange={setContrast}
        onTextSizeChange={setTextSize}
        onClose={() => setShowOptions(false)}
        restoreFocusTo={optionsBtnRef.current}
      />

      {exitDialog}

      <ListeningV2SubmitReviewDialog
        open={showSubmitDialog}
        questionSlots={questionSlots}
        answers={answers}
        flaggedSet={flaggedSet}
        answeredCount={answeredCount}
        totalQuestions={questionSlots.length}
        isSubmitting={isSubmitting}
        submitError={submitError}
        onJumpToQuestion={handleJumpToQuestion}
        onConfirmSubmit={() => {
          void triggerSubmit(false);
        }}
        onClose={() => setShowSubmitDialog(false)}
        restoreFocusTo={submitBtnRef.current}
      />

      <ListeningV2TapAssignSheet
        request={tapAssign}
        onSelectOption={handleTapAssignSelect}
        onClearOption={() => {
          if (!tapAssign) return;
          handleAnswerChange(tapAssign.interactionId, '');
          setTapAssign(null);
        }}
        onClose={() => setTapAssign(null)}
      />

      <ListeningV2SessionReloadDialog
        open={Boolean(sessionReloadMessage)}
        message={sessionReloadMessage}
      />
    </div>
  );
};

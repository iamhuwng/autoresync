import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../modern';
import type {
  ListeningV2Document,
  ListeningV2Part,
  ListeningV2PartNumber,
  ListeningV2TaskGroup,
} from '../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../services/listening-v2/listeningV2Numbering.service';
import { hydrateListeningV2Document } from '../../../services/listening-v2/listeningV2Hydration';
import { validateListeningV2StudioDocument } from '../../../services/listening-v2/listeningV2PartAssembly.service';
import { previewListeningV2PublishPlan } from '../../../services/listening-v2/listeningV2PublishHelpers';
import {
  ListeningV2RevisionConflictError,
  type ListeningV2VersionIndexEntry,
  type ListeningV2Visibility,
} from '../../../services/listening-v2/listeningV2Repository.service';
import type {
  ListeningV2PatchOptions,
  ListeningV2StudioShellProps,
} from './listeningV2Studio.types';
import { createTaskGroupInDocument } from './listeningV2StudioFactories';
import { AddQuestionGroupModal } from './AddQuestionGroupModal';
import { ListeningV2ReviewIssuesPanel } from './ListeningV2ReviewIssuesPanel';
import {
  PublishConfirmModal,
  RevisionConflictModal,
  UnsavedChangesModal,
  VersionHistoryModal,
} from './ListeningV2StudioModals';
import { ListeningV2BuildFullTestModal } from './ListeningV2BuildFullTestModal';
import { ListeningV2PreviewOverlay } from './ListeningV2PreviewOverlay';
import { ListeningV2ImportModal } from './ListeningV2ImportModal';
import { ListeningV2TranscriptImportModal } from './ListeningV2TranscriptImportModal';
import { ListeningV2StudioEmptyState } from './ListeningV2StudioEmptyState';
import { ListeningV2StudioTopBar } from './ListeningV2StudioTopBar';
import { ListeningV2StudioPartsBar } from './ListeningV2StudioPartsBar';
import { ListeningV2StudioGroupCard } from './ListeningV2StudioGroupCard';
import {
  ListeningV2MiniAudioStrip,
  ListeningV2StudioSidebar,
} from './ListeningV2StudioSidebar';
import { useDraftAudioPreview } from './useDraftAudioPreview';
import { useListeningV2DraftSaveQueue } from './useListeningV2DraftSaveQueue';
import { useListeningV2TabLease } from './useListeningV2TabLease';
import { useListeningV2StudioUndoBindings } from './useListeningV2StudioUndoBindings';
import { useListeningV2ReviewTriage } from './useListeningV2ReviewTriage';
import type { ListeningV2ReviewIssue } from '../../../services/listening-v2/listeningV2Validation.service';
import type { ListeningV2ImportSummary } from '../../../services/listening-v2/import/listeningV2ImportCompiler';
import './listeningV2Studio.css';

export const ListeningV2StudioShell: React.FC<ListeningV2StudioShellProps> = ({
  ownerId,
  scopeMode = 'full-test',
  materialKind,
  initialPartRefs,
  initialDraft,
  initialDirtySincePublish = false,
  externalResync = null,
  initialVisibility = 'private',
  initialOpenImport = false,
  onBackToMaterials,
  onSaveDraft,
  onDuplicateAsCopy,
  onPublishDraft,
  onPublishSuccess,
  onListVersions,
  onTrackAction,
  onBuildFullTestFromPart,
  renderExternalAudioChooser,
}) => {
  const [doc, setDoc] = useState<ListeningV2Document>(initialDraft.document);
  const latestDocRef = useRef<ListeningV2Document>(initialDraft.document);
  latestDocRef.current = doc;

  const [publishedVersionNumber, setPublishedVersionNumber] = useState<number | undefined>(
    initialDraft.publishedVersionNumber,
  );
  const [dirtySincePublish, setDirtySincePublish] = useState<boolean>(initialDirtySincePublish);
  useEffect(() => {
    if (initialDirtySincePublish) {
      setDirtySincePublish(true);
    }
  }, [initialDirtySincePublish]);
  const [activePartNumber, setActivePartNumber] = useState<ListeningV2PartNumber>(1);
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(
    () => initialDraft.document.parts[0]?.taskGroupIds[0] ?? null,
  );
  const [highlightedGroupId, setHighlightedGroupId] = useState<string | null>(null);

  const [showAddGroup, setShowAddGroup] = useState(false);
  const [showReviewIssues, setShowReviewIssues] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showBuildDirtyGuard, setShowBuildDirtyGuard] = useState(false);
  const [studioTheme, setStudioTheme] = useState<'light' | 'dark'>('light');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [transcriptSearchRequest, setTranscriptSearchRequest] = useState<{
    readonly partNumber: ListeningV2PartNumber;
    readonly query: string;
    readonly token: number;
  } | null>(null);
  const [showTranscriptImport, setShowTranscriptImport] = useState(false);
  const [audioChooserOpenToken, setAudioChooserOpenToken] = useState(0);
  const [showImportModal, setShowImportModal] = useState(Boolean(initialOpenImport));
  const [importModalInitialTab, setImportModalInitialTab] = useState<'external' | 'in-app'>(
    initialOpenImport === 'in-app' ? 'in-app' : 'external',
  );
  const [importModalInitialSlot, setImportModalInitialSlot] = useState<ListeningV2PartNumber | undefined>(undefined);
  const [versions, setVersions] = useState<readonly ListeningV2VersionIndexEntry[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [importCommitting, setImportCommitting] = useState(false);
  const [buildingFullTest, setBuildingFullTest] = useState(false);
  const buildingFullTestRef = useRef(false);
  const [conflictBusy, setConflictBusy] = useState(false);

  const studioRootRef = useRef<HTMLDivElement | null>(null);
  const sidebarFocusPending = useRef(false);
  const groupFocusPending = useRef(false);
  const previewBtnRef = useRef<HTMLButtonElement | null>(null);
  const editingLocked = publishing || importCommitting || buildingFullTest;
  const editingLockedRef = useRef(false);
  editingLockedRef.current = editingLocked;
  const effectiveActivePartNumber: ListeningV2PartNumber = scopeMode === 'part' ? 1 : activePartNumber;

  const handleFindInTranscript = useCallback(
    (query: string) => {
      setSidebarCollapsed(false);
      setTranscriptSearchRequest((prev) => ({
        partNumber: effectiveActivePartNumber,
        query,
        token: (prev?.token ?? 0) + 1,
      }));
      onTrackAction?.('listeningV2StudioFindInTranscript', {
        partNumber: effectiveActivePartNumber,
      });
    },
    [effectiveActivePartNumber, onTrackAction],
  );

  useEffect(() => {
    if (scopeMode === 'part' && activePartNumber !== 1) setActivePartNumber(1);
  }, [scopeMode, activePartNumber]);

  useEffect(() => {
    setTranscriptSearchRequest((request) => request?.partNumber === effectiveActivePartNumber ? request : null);
  }, [effectiveActivePartNumber]);

  useEffect(() => {
    if (!sidebarFocusPending.current) return;
    sidebarFocusPending.current = false;
    const label = sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar';
    studioRootRef.current?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.focus();
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (!groupFocusPending.current) return;
    groupFocusPending.current = false;
    studioRootRef.current?.querySelector<HTMLElement>('[data-expanded="true"] .lisv2-ed-h2')?.focus();
  }, [expandedGroupId]);

  const revealAudio = useCallback(() => setSidebarCollapsed(false), []);

  const { hasLease, otherTabActive, takeOver } = useListeningV2TabLease(initialDraft.testId);

  const {
    saveStatus,
    conflictState,
    setConflictState,
    syncingAudioSlots,
    syncRevision,
    markSavedClean,
    noteDocumentEdit,
    saveDocumentNow,
    flushPendingSave,
  } = useListeningV2DraftSaveQueue({
    initialRevision: initialDraft.revision,
    latestDocRef,
    onSaveDraft,
    onTrackAction,
    autosaveSuspended: editingLocked || conflictBusy || !hasLease,
  });

  useEffect(() => {
    if (conflictState && showPublishModal) {
      setShowPublishModal(false);
      setPublishError(null);
    }
  }, [conflictState, showPublishModal]);

  const { undoHistory, patchDocument, handleUndo } = useListeningV2StudioUndoBindings({
    latestDocRef,
    editingLockedRef,
    setDoc,
    noteDocumentEdit,
    setDirtySincePublish,
    onTrackAction,
  });

  const lastResyncTokenRef = useRef<number>(0);
  useEffect(() => {
    if (
      !externalResync
      || externalResync.token === lastResyncTokenRef.current
      || externalResync.draft.testId !== initialDraft.testId
    ) {
      return;
    }
    lastResyncTokenRef.current = externalResync.token;
    const hydrated = hydrateListeningV2Document(externalResync.draft.document);
    latestDocRef.current = hydrated;
    setDoc(hydrated);
    syncRevision(externalResync.draft.revision);
    setPublishedVersionNumber(externalResync.draft.publishedVersionNumber);
    setDirtySincePublish(externalResync.dirtySincePublish);
    markSavedClean();
    undoHistory.pushBarrier();
  }, [externalResync, initialDraft.testId, syncRevision, markSavedClean, undoHistory]);

  const isPublishedMaster = Boolean(publishedVersionNumber) && scopeMode !== 'part';
  const numbering = useMemo(() => deriveListeningV2Numbers(doc), [doc]);
  const validation = useMemo(
    () => validateListeningV2StudioDocument(doc, scopeMode, { isPublishedMaster }),
    [doc, scopeMode, isPublishedMaster],
  );
  const publishPreview = useMemo(
    () =>
      previewListeningV2PublishPlan({
        doc,
        isPublishedMaster: materialKind === 'listening-v2-full-test' || isPublishedMaster,
        isStandalonePart: scopeMode === 'part' || materialKind === 'listening-v2-part',
        existingPartRefs: initialPartRefs,
      }),
    [doc, materialKind, isPublishedMaster, scopeMode, initialPartRefs],
  );

  const anyModalOrDrawerOpen =
    showAddGroup
    || showReviewIssues
    || showPreview
    || showPublishModal
    || showUnsavedModal
    || showHistoryModal
    || showImportModal
    || showTranscriptImport
    || showBuildDirtyGuard
    || Boolean(conflictState);

  const {
    sessionImportIssues,
    appendSessionImportIssues,
    dismissSessionImportIssue,
    clearSessionImportIssues,
    handleJumpToIssue,
    handleNextReviewIssue,
    handleApplyTrimWordLimit,
    handleApplyRaiseWordLimit,
  } = useListeningV2ReviewTriage({
    latestDocRef,
    validation,
    shortcutBlocked: editingLocked || anyModalOrDrawerOpen,
    onSelectPart: setActivePartNumber,
    onExpandGroup: setExpandedGroupId,
    onHighlightGroup: setHighlightedGroupId,
    onRevealAudio: revealAudio,
    onPatchDocument: patchDocument,
    onTrackAction,
  });

  const updateActivePart = useCallback(
    (updater: (part: ListeningV2Part) => ListeningV2Part, options?: ListeningV2PatchOptions) => {
      patchDocument(
        (current) => ({
          ...current,
          parts: current.parts.map((p) =>
            p.partNumber === effectiveActivePartNumber ? updater(p) : p,
          ) as unknown as ListeningV2Document['parts'],
        }),
        options,
      );
    },
    [effectiveActivePartNumber, patchDocument],
  );

  const handleSave = useCallback(
    () => saveDocumentNow(undefined, { totalQuestions: numbering.totalQuestions, source: 'manual' }),
    [saveDocumentNow, numbering.totalQuestions],
  );

  const handleCommitImport = useCallback(
    async (
      nextDoc: ListeningV2Document,
      _summary?: ListeningV2ImportSummary,
      reportIssues?: readonly ListeningV2ReviewIssue[],
    ) => {
      if (editingLockedRef.current) return false;
      const previousDoc = latestDocRef.current;
      const nextTotal = deriveListeningV2Numbers(nextDoc).totalQuestions;
      editingLockedRef.current = true;
      setImportCommitting(true);
      try {
        const savedRevision = await saveDocumentNow(nextDoc, {
          silent: true,
          totalQuestions: nextTotal,
          source: 'system',
        });
        if (savedRevision === null) return false;
        undoHistory.recordSnapshot(previousDoc, { label: 'Imported content' });
        latestDocRef.current = nextDoc;
        setDoc(nextDoc);
        setDirtySincePublish(true);
        if (reportIssues && reportIssues.length > 0) appendSessionImportIssues(reportIssues);
        return true;
      } finally {
        editingLockedRef.current = false;
        setImportCommitting(false);
      }
    },
    [appendSessionImportIssues, saveDocumentNow, undoHistory],
  );

  const openImportModalWith = useCallback(
    (opts?: { readonly tab?: 'external' | 'in-app'; readonly targetSlot?: ListeningV2PartNumber }) => {
      setImportModalInitialTab(opts?.tab ?? 'external');
      setImportModalInitialSlot(opts?.targetSlot);
      setShowImportModal(true);
    },
    [],
  );

  const handleOpenPublish = () => {
    if (editingLockedRef.current) return;
    if (!validation.canPublish) {
      setShowReviewIssues(true);
      toast.warning(`Fix ${validation.blockers.length} blocker(s) before publishing.`);
      return;
    }
    setPublishError(null);
    setShowPublishModal(true);
  };

  const handleConfirmPublish = async (
    visibility: ListeningV2Visibility,
    options?: { readonly publishDerivedPartsPublic?: boolean },
  ) => {
    editingLockedRef.current = true;
    setPublishing(true);
    setPublishError(null);
    onTrackAction?.('listeningV2StudioPublish', {
      visibility,
      totalQuestions: numbering.totalQuestions,
      publishDerivedPartsPublic: Boolean(options?.publishDerivedPartsPublic),
    });
    try {
      const expectedRevision = await flushPendingSave();
      if (expectedRevision === null) {
        setPublishError('Could not save pending edits before publishing. Please retry.');
        return;
      }
      const published = await onPublishDraft(visibility, expectedRevision, options);
      setPublishedVersionNumber(published.version.versionNumber);
      syncRevision(expectedRevision + 1);
      if (published.materialKind === 'listening-v2-part') {
        latestDocRef.current = published.version.document;
        setDoc(published.version.document);
        setActivePartNumber(1);
      }
      setDirtySincePublish(false);
      markSavedClean();
      undoHistory.pushBarrier();
      audioPlayer.pause();
      setShowPublishModal(false);
      toast.success(
        `Published "${published.version.document.title}" (Version ${published.version.versionNumber}).`,
      );
      onPublishSuccess?.(published);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Could not publish test.';
      if (err instanceof ListeningV2RevisionConflictError) {
        setPublishError(null);
        setShowPublishModal(false);
        setConflictState({
          expectedRevision: err.expectedRevision,
          actualRevision: err.actualRevision,
          remoteDraft: err.remoteDraft,
        });
      } else {
        setPublishError(errorMsg);
      }
      toast.error(errorMsg);
    } finally {
      editingLockedRef.current = false;
      setPublishing(false);
    }
  };

  const handleOpenHistory = async () => {
    setShowHistoryModal(true);
    if (!onListVersions) return;
    setLoadingVersions(true);
    try {
      setVersions(await onListVersions());
    } catch {
      toast.error('Could not load version history.');
    } finally {
      setLoadingVersions(false);
    }
  };

  const handleKeepAsCopy = async () => {
    setConflictBusy(true);
    try {
      const copied = await onDuplicateAsCopy(latestDocRef.current);
      latestDocRef.current = copied.document;
      setDoc(copied.document);
      syncRevision(copied.revision);
      setPublishedVersionNumber(undefined);
      setDirtySincePublish(false);
      markSavedClean();
      undoHistory.pushBarrier();
      setConflictState(null);
      toast.success(`Saved copy as "${copied.document.title}".`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create copy.');
    } finally {
      setConflictBusy(false);
    }
  };

  const handleReloadLatest = () => {
    if (!conflictState) return;
    const hydrated = hydrateListeningV2Document(conflictState.remoteDraft.document);
    latestDocRef.current = hydrated;
    setDoc(hydrated);
    syncRevision(conflictState.remoteDraft.revision);
    setPublishedVersionNumber(conflictState.remoteDraft.publishedVersionNumber);
    markSavedClean();
    undoHistory.pushBarrier();
    setConflictState(null);
    toast.info('Reloaded latest draft.');
  };

  const proceedBuildFullTest = async () => {
    if (!onBuildFullTestFromPart || buildingFullTestRef.current) return;
    buildingFullTestRef.current = true;
    setBuildingFullTest(true);
    try {
      const savedRevision = await flushPendingSave();
      if (savedRevision === null) return;
      await onBuildFullTestFromPart();
    } finally {
      buildingFullTestRef.current = false;
      setBuildingFullTest(false);
    }
  };

  const handleBuildFullTestRequest = () => {
    if (!onBuildFullTestFromPart) return;
    if (dirtySincePublish && publishedVersionNumber) {
      setShowBuildDirtyGuard(true);
      return;
    }
    void proceedBuildFullTest();
  };

  const activePart = doc.parts.find((p) => p.partNumber === effectiveActivePartNumber) ?? doc.parts[0];
  const audioPlayer = useDraftAudioPreview({
    draftId: initialDraft.testId,
    part: activePart,
    syncingAudioSlots,
  });

  const handleBackRequest = useCallback(() => {
    if (saveStatus !== 'saved') {
      setShowUnsavedModal(true);
      return;
    }
    onBackToMaterials();
  }, [onBackToMaterials, saveStatus]);

  const handleToggleSidebar = useCallback(
    (nextCollapsed: boolean) => {
      sidebarFocusPending.current = true;
      setSidebarCollapsed(nextCollapsed);
      onTrackAction?.('listeningV2StudioToggleTranscript', {
        partNumber: activePart.partNumber,
        open: !nextCollapsed,
      });
    },
    [activePart.partNumber, onTrackAction],
  );

  const isEntireDraftEmpty = doc.parts.every((p) => p.taskGroupIds.length === 0 && !p.libraryPin);
  const activePartHasAudio = Boolean(
    activePart.audio?.audioUrl?.trim()
    || activePart.audio?.assetId?.trim()
    || activePart.audio?.externalAudio?.assetId?.trim(),
  );
  const activePartGroups = activePart.taskGroupIds
    .map((id) => doc.taskGroups[id])
    .filter((g): g is ListeningV2TaskGroup => Boolean(g));

  const effectiveExpandedGroupId =
    expandedGroupId && activePartGroups.some((g) => g.taskGroupId === expandedGroupId)
      ? expandedGroupId
      : (activePartGroups[0]?.taskGroupId ?? null);

  const lifecycleLabel = publishedVersionNumber
    ? dirtySincePublish
      ? `Published v${publishedVersionNumber} · Editing draft`
      : `Published v${publishedVersionNumber} · Up to date`
    : 'Draft';

  return (
    <div
      ref={studioRootRef}
      className="lisv2-studio-root"
      data-studio-theme={studioTheme}
      data-testid="lisv2-studio-shell"
    >
      {/* Single persistent <audio> owner across sidebar collapse & sibling group switches */}
      <audio
        ref={audioPlayer.audioRef}
        src={audioPlayer.src ?? undefined}
        preload="metadata"
        aria-label={`Part ${activePart.partNumber} studio audio`}
        onPlay={audioPlayer.audioEventHandlers.onPlay}
        onPause={audioPlayer.audioEventHandlers.onPause}
        onEnded={audioPlayer.audioEventHandlers.onEnded}
        onTimeUpdate={audioPlayer.audioEventHandlers.onTimeUpdate}
        onLoadedMetadata={audioPlayer.audioEventHandlers.onLoadedMetadata}
        onDurationChange={audioPlayer.audioEventHandlers.onDurationChange}
        onError={audioPlayer.audioEventHandlers.onError}
      />

      {otherTabActive && (
        <div role="status" className="lisv2-studio-tab-lease-banner" data-testid="lisv2-studio-tab-lease-banner">
          <span>This draft is open in another tab — autosave is paused here.</span>
          <button
            type="button"
            className="lisv2-studio-btn"
            onClick={() => {
              takeOver();
              onTrackAction?.('listeningV2StudioTabTakeOver', { testId: initialDraft.testId });
              toast.info('This tab now holds the active editing lease.');
            }}
          >
            Take over
          </button>
        </div>
      )}

      {renderExternalAudioChooser && (
        <div
          className="lisv2-studio-audio-chooser-host"
          data-testid="lisv2-studio-audio-chooser-host"
          aria-disabled={syncingAudioSlots.includes(activePart.partNumber)}
        >
          {renderExternalAudioChooser({
            partId: activePart.partId,
            partNumber: activePart.partNumber,
            value: activePart.audio,
            openTriggerToken: audioChooserOpenToken,
            onChange: (nextAudio) =>
              updateActivePart(
                (current) => ({ ...current, audio: nextAudio }),
                { barrier: true, label: nextAudio ? 'Attached part audio' : 'Removed part audio' },
              ),
          })}
        </div>
      )}

      <div
        className="lisv2-amb-grid"
        data-sidebar-hidden={String(sidebarCollapsed)}
      >
        <ListeningV2StudioTopBar
          scopeMode={scopeMode}
          title={doc.title}
          durationMinutes={doc.durationMinutes}
          totalQuestions={numbering.totalQuestions}
          publishedVersionNumber={publishedVersionNumber}
          lifecycleLabel={lifecycleLabel}
          saveStatus={saveStatus}
          blockerCount={validation.blockers.length}
          suggestionCount={validation.suggestions.length}
          sessionNoteCount={sessionImportIssues.length}
          theme={studioTheme}
          sidebarCollapsed={sidebarCollapsed}
          canUndo={undoHistory.canUndo}
          lastUndoLabel={undoHistory.lastUndoLabel}
          editingLocked={editingLocked}
          previewBtnRef={previewBtnRef}
          onToggleTheme={() => setStudioTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
          onExpandSidebar={() => handleToggleSidebar(false)}
          onUndo={handleUndo}
          onBack={handleBackRequest}
          onChangeTitle={(val) =>
            patchDocument((current) => ({ ...current, title: val }), {
              label: 'Edited title',
              coalesceKey: 'doc:title',
            })
          }
          onChangeDuration={(mins) =>
            patchDocument((current) => ({ ...current, durationMinutes: mins }), {
              label: 'Changed duration',
              coalesceKey: 'doc:duration',
            })
          }
          onBuildFullTestFromPart={onBuildFullTestFromPart ? handleBuildFullTestRequest : undefined}
          onOpenImport={() => {
            onTrackAction?.('listeningV2StudioImportOpen', { scopeMode, activePartNumber: effectiveActivePartNumber });
            openImportModalWith();
          }}
          onSaveDraft={() => void handleSave()}
          onOpenHistory={() => void handleOpenHistory()}
          onOpenReviewIssues={() => {
            onTrackAction?.('listeningV2StudioOpenReview', {
              blockers: validation.blockers.length,
              suggestions: validation.suggestions.length,
              notes: sessionImportIssues.length,
            });
            setShowReviewIssues(true);
          }}
          onNextReviewIssue={handleNextReviewIssue}
          onOpenPreview={() => {
            audioPlayer.pause();
            onTrackAction?.('listeningV2StudioPreview', { totalQuestions: numbering.totalQuestions });
            setShowPreview(true);
          }}
          onOpenPublish={handleOpenPublish}
        />

        <ListeningV2StudioSidebar
          part={activePart}
          scopeMode={scopeMode}
          ieltsPartType={doc.ieltsPartType}
          onChangeIeltsPartType={(partType) =>
            patchDocument((current) => ({ ...current, ieltsPartType: partType }), {
              label: 'Changed IELTS part type',
            })
          }
          player={audioPlayer}
          editingLocked={editingLocked}
          initialSearchQuery={transcriptSearchRequest?.partNumber === activePart.partNumber ? transcriptSearchRequest.query : undefined}
          searchTriggerToken={transcriptSearchRequest?.partNumber === activePart.partNumber ? transcriptSearchRequest.token : undefined}
          onCollapseSidebar={() => handleToggleSidebar(true)}
          onRequestChooseAudio={() => setAudioChooserOpenToken((prev) => prev + 1)}
          onUpdatePart={updateActivePart}
          onOpenTranscriptImport={() => {
            onTrackAction?.('listeningV2StudioTranscriptImportOpen', { partNumber: activePart.partNumber });
            setShowTranscriptImport(true);
          }}
          onTrackAction={onTrackAction}
        />

        <div className="lisv2-amb-main">
          {sidebarCollapsed && (
            <ListeningV2MiniAudioStrip
              part={activePart}
              player={audioPlayer}
              onExpandSidebar={() => handleToggleSidebar(false)}
            />
          )}

          <div
            className="lisv2-editorial-sheet"
            aria-busy={editingLocked}
            style={editingLocked ? { pointerEvents: 'none', opacity: 0.72 } : undefined}
          >
            <ListeningV2StudioPartsBar
              scopeMode={scopeMode}
              ownerId={ownerId}
              doc={doc}
              numbering={numbering}
              activePartNumber={effectiveActivePartNumber}
              initialPartRefs={initialPartRefs}
              editingLocked={editingLocked}
              onSelectPart={setActivePartNumber}
              onPatchDocument={patchDocument}
              onSaveDocumentNow={saveDocumentNow}
              onTrackAction={onTrackAction}
            />

            <main aria-label={`Part ${activePart.partNumber} question groups`}>
              <div
                id={scopeMode === 'full-test' ? 'lisv2-studio-part-panel' : undefined}
                role={scopeMode === 'full-test' ? 'tabpanel' : undefined}
                aria-labelledby={scopeMode === 'full-test' ? `lisv2-part-tab-${activePart.partNumber}` : undefined}
                className="lisv2-sheet-body"
              >
                {activePartGroups.length === 0 ? (
                  <ListeningV2StudioEmptyState
                    isEntireDraftEmpty={isEntireDraftEmpty}
                    activePartNumber={activePart.partNumber}
                    activePartHasAudio={activePartHasAudio}
                    onOpenExternalImport={() => {
                      onTrackAction?.('listeningV2StudioEmptyStateAction', { choice: 'external-ai' });
                      onTrackAction?.('listeningV2StudioImportOpen', { scopeMode, activePartNumber: effectiveActivePartNumber, entry: 'empty-state' });
                      openImportModalWith({ tab: 'external' });
                    }}
                    onOpenInAppImport={() => {
                      onTrackAction?.('listeningV2StudioEmptyStateAction', { choice: 'in-app-ai' });
                      onTrackAction?.('listeningV2StudioImportOpen', { scopeMode, activePartNumber: effectiveActivePartNumber, entry: 'empty-state' });
                      openImportModalWith({ tab: 'in-app' });
                    }}
                    onOpenPartImport={(partNum) => {
                      onTrackAction?.('listeningV2StudioImportPartCta', { partNumber: partNum });
                      onTrackAction?.('listeningV2StudioImportOpen', { scopeMode, activePartNumber: partNum, entry: 'part-cta' });
                      openImportModalWith({ tab: 'external', targetSlot: partNum });
                    }}
                    onBuildManually={() => {
                      onTrackAction?.('listeningV2StudioEmptyStateAction', { choice: 'manual', partNumber: activePart.partNumber });
                      setShowAddGroup(true);
                    }}
                  />
                ) : (
                  <>
                    {activePartGroups.map((group, gIdx) => (
                      <ListeningV2StudioGroupCard
                        key={group.taskGroupId}
                        doc={doc}
                        group={group}
                        groupIndex={gIdx}
                        totalGroupsInPart={activePartGroups.length}
                        activePartNumber={effectiveActivePartNumber}
                        numbering={numbering}
                        localIssues={[
                          ...validation.blockers.filter((i) => i.taskGroupId === group.taskGroupId),
                          ...validation.suggestions.filter((i) => i.taskGroupId === group.taskGroupId),
                        ]}
                        highlighted={highlightedGroupId === group.taskGroupId}
                        expanded={effectiveExpandedGroupId === group.taskGroupId}
                        editingLocked={editingLocked}
                        onFindInTranscript={handleFindInTranscript}
                        onTrackAction={onTrackAction}
                        onToggleExpand={() => {
                          groupFocusPending.current = true;
                          setExpandedGroupId(group.taskGroupId);
                        }}
                        onPatchDocument={patchDocument}
                      />
                    ))}
                    <div className="lisv2-studio-canvas-footer">
                      <button
                        type="button"
                        className="lisv2-soft-btn is-xs"
                        data-testid="lisv2-studio-add-group-btn"
                        onClick={() => setShowAddGroup(true)}
                      >
                        + Add question group
                      </button>
                    </div>
                  </>
                )}
              </div>
            </main>
          </div>
        </div>
      </div>

      <AddQuestionGroupModal
        open={showAddGroup}
        onSelectTaskType={(taskType) => {
          onTrackAction?.('listeningV2StudioAddGroup', { taskType, partNumber: effectiveActivePartNumber });
          let createdId = '';
          patchDocument(
            (current) => {
              const { doc: nextDoc, taskGroupId } = createTaskGroupInDocument(
                current,
                effectiveActivePartNumber,
                taskType,
              );
              createdId = taskGroupId;
              return nextDoc;
            },
            { label: `Added ${taskType} group` },
          );
          if (createdId) {
            setExpandedGroupId(createdId);
            setHighlightedGroupId(createdId);
          }
        }}
        onClose={() => setShowAddGroup(false)}
      />

      <ListeningV2ReviewIssuesPanel
        open={showReviewIssues}
        doc={doc}
        report={validation}
        sessionImportIssues={sessionImportIssues}
        onDismissSessionImportIssue={dismissSessionImportIssue}
        onClearSessionImportIssues={clearSessionImportIssues}
        onApplyTrimWordLimit={handleApplyTrimWordLimit}
        onApplyRaiseWordLimit={handleApplyRaiseWordLimit}
        onJumpToIssue={handleJumpToIssue}
        onClose={() => setShowReviewIssues(false)}
      />
      <VersionHistoryModal open={showHistoryModal} versions={versions} loading={loadingVersions} onClose={() => setShowHistoryModal(false)} />
      <RevisionConflictModal conflict={conflictState} busy={conflictBusy} onKeepAsCopy={() => void handleKeepAsCopy()} onReloadLatest={handleReloadLatest} onClose={() => setConflictState(null)} />
      <PublishConfirmModal open={showPublishModal} totalQuestions={numbering.totalQuestions} warningCount={validation.suggestions.length} defaultVisibility={initialVisibility} publishing={publishing} publishError={publishError} publishPreview={publishPreview} onConfirmPublish={(vis, options) => void handleConfirmPublish(vis, options)} onClose={() => { setPublishError(null); setShowPublishModal(false); }} />
      <UnsavedChangesModal
        open={showUnsavedModal}
        saving={saveStatus === 'saving'}
        onStayAndSave={() => { setShowUnsavedModal(false); void handleSave(); }}
        onDiscardAndLeave={() => { setShowUnsavedModal(false); onBackToMaterials(); }}
        onClose={() => setShowUnsavedModal(false)}
      />
      {publishedVersionNumber && (
        <ListeningV2BuildFullTestModal
          open={showBuildDirtyGuard}
          publishedVersionNumber={publishedVersionNumber}
          onPublishFirst={() => {
            setShowBuildDirtyGuard(false);
            handleOpenPublish();
          }}
          onBuildUsingPublished={() => {
            setShowBuildDirtyGuard(false);
            void proceedBuildFullTest();
          }}
          onClose={() => setShowBuildDirtyGuard(false)}
        />
      )}
      <ListeningV2PreviewOverlay
        open={showPreview}
        draftId={initialDraft.testId}
        doc={doc}
        activePartNumber={effectiveActivePartNumber}
        scopeMode={scopeMode}
        returnFocusRef={previewBtnRef}
        onClose={() => setShowPreview(false)}
      />

      <ListeningV2ImportModal
        open={showImportModal}
        scopeMode={scopeMode}
        activePartNumber={effectiveActivePartNumber}
        initialTab={importModalInitialTab}
        initialTargetSlot={importModalInitialSlot}
        doc={doc}
        getCurrentDocument={() => latestDocRef.current}
        onCommitImport={handleCommitImport}
        onTrackAction={onTrackAction}
        onClose={() => setShowImportModal(false)}
      />
      <ListeningV2TranscriptImportModal
        open={showTranscriptImport}
        partNumber={activePart.partNumber}
        scopeMode={scopeMode}
        ieltsPartType={doc.ieltsPartType}
        getCurrentDocument={() => latestDocRef.current}
        onCommitTranscript={handleCommitImport}
        onTrackAction={onTrackAction}
        onClose={() => setShowTranscriptImport(false)}
      />
    </div>
  );
};

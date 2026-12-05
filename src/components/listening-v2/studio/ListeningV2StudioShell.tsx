import React, { useCallback, useMemo, useRef, useState } from 'react';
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
import type { ListeningV2StudioShellProps } from './listeningV2Studio.types';
import { createTaskGroupInDocument } from './listeningV2StudioFactories';
import { ListeningV2AudioScriptDesk } from './ListeningV2AudioScriptDesk';
import { AddQuestionGroupModal } from './AddQuestionGroupModal';
import { ListeningV2ReviewIssuesPanel } from './ListeningV2ReviewIssuesPanel';
import {
  PublishConfirmModal,
  RevisionConflictModal,
  UnsavedChangesModal,
  VersionHistoryModal,
} from './ListeningV2StudioModals';
import { ListeningV2PreviewOverlay } from './ListeningV2PreviewOverlay';
import { ListeningV2ImportModal } from './ListeningV2ImportModal';
import { ListeningV2TranscriptImportModal } from './ListeningV2TranscriptImportModal';
import { ListeningV2StudioEmptyState } from './ListeningV2StudioEmptyState';
import { ListeningV2StudioTopBar } from './ListeningV2StudioTopBar';
import { ListeningV2StudioPartsBar } from './ListeningV2StudioPartsBar';
import { ListeningV2StudioGroupCard } from './ListeningV2StudioGroupCard';
import { useListeningV2DraftSaveQueue } from './useListeningV2DraftSaveQueue';
import type { ListeningV2ReviewIssue } from '../../../services/listening-v2/listeningV2Validation.service';
import type { ListeningV2ImportSummary } from '../../../services/listening-v2/import/listeningV2ImportCompiler';
import './listeningV2Studio.css';

export const ListeningV2StudioShell: React.FC<ListeningV2StudioShellProps> = ({
  ownerId,
  scopeMode = 'full-test',
  materialKind,
  initialPartRefs,
  initialDraft,
  initialVisibility = 'private',
  initialOpenImport = false,
  onBackToMaterials,
  onSaveDraft,
  onDuplicateAsCopy,
  onPublishDraft,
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
  const [dirtySincePublish, setDirtySincePublish] = useState<boolean>(false);
  const [activePartNumber, setActivePartNumber] = useState<ListeningV2PartNumber>(1);
  const [deskCollapsed, setDeskCollapsed] = useState<boolean>(false);
  const [highlightedGroupId, setHighlightedGroupId] = useState<string | null>(null);

  const [showAddGroup, setShowAddGroup] = useState(false);
  const [showReviewIssues, setShowReviewIssues] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(Boolean(initialOpenImport));
  const [importModalInitialTab, setImportModalInitialTab] = useState<'external' | 'in-app'>(
    initialOpenImport === 'in-app' ? 'in-app' : 'external',
  );
  const [importModalInitialSlot, setImportModalInitialSlot] = useState<ListeningV2PartNumber | undefined>(undefined);
  const [sessionImportIssues, setSessionImportIssues] = useState<readonly ListeningV2ReviewIssue[]>([]);
  const [showTranscriptImport, setShowTranscriptImport] = useState(false);
  const [versions, setVersions] = useState<readonly ListeningV2VersionIndexEntry[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [conflictBusy, setConflictBusy] = useState(false);

  const {
    revisionRef,
    saveStatus,
    setSaveStatus,
    conflictState,
    setConflictState,
    syncingAudioSlots,
    syncRevision,
    saveDocumentNow,
  } = useListeningV2DraftSaveQueue({
    initialRevision: initialDraft.revision,
    latestDocRef,
    onSaveDraft,
    onTrackAction,
  });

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

  const patchDocument = useCallback(
    (updater: (current: ListeningV2Document) => ListeningV2Document) => {
      setDoc((prev) => {
        const next = updater(prev);
        latestDocRef.current = next;
        return next;
      });
      setSaveStatus('unsaved');
      setDirtySincePublish(true);
    },
    [setSaveStatus],
  );

  const updateActivePart = useCallback(
    (updater: (part: ListeningV2Part) => ListeningV2Part) => {
      patchDocument((current) => ({
        ...current,
        parts: current.parts.map((p) =>
          p.partNumber === activePartNumber ? updater(p) : p,
        ) as unknown as ListeningV2Document['parts'],
      }));
    },
    [activePartNumber, patchDocument],
  );

  const handleSave = useCallback(
    () => saveDocumentNow(latestDocRef.current, { totalQuestions: numbering.totalQuestions }),
    [saveDocumentNow, numbering.totalQuestions],
  );

  const handleCommitImport = useCallback(
    async (
      nextDoc: ListeningV2Document,
      _summary?: ListeningV2ImportSummary,
      reportIssues?: readonly ListeningV2ReviewIssue[],
    ) => {
      const previousDoc = latestDocRef.current;
      const nextTotal = deriveListeningV2Numbers(nextDoc).totalQuestions;
      const savedRevision = await saveDocumentNow(nextDoc, { silent: true, totalQuestions: nextTotal });
      if (savedRevision === null) {
        latestDocRef.current = previousDoc;
        return false;
      }
      setDoc(nextDoc);
      latestDocRef.current = nextDoc;
      setDirtySincePublish(true);
      if (reportIssues && reportIssues.length > 0) {
        setSessionImportIssues((prev) => [...prev, ...reportIssues]);
      }
      return true;
    },
    [saveDocumentNow],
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
    if (!validation.canPublish) {
      setShowReviewIssues(true);
      toast.warning(`Fix ${validation.blockers.length} blocker(s) before publishing.`);
      return;
    }
    setShowPublishModal(true);
  };

  const handleConfirmPublish = async (
    visibility: ListeningV2Visibility,
    options?: { readonly publishDerivedPartsPublic?: boolean },
  ) => {
    setPublishing(true);
    onTrackAction?.('listeningV2StudioPublish', {
      visibility,
      totalQuestions: numbering.totalQuestions,
      publishDerivedPartsPublic: Boolean(options?.publishDerivedPartsPublic),
    });
    try {
      const expectedRevision = saveStatus === 'saved' ? revisionRef.current : await handleSave();
      if (expectedRevision === null) return;
      const published = await onPublishDraft(visibility, expectedRevision, options);
      setPublishedVersionNumber(published.version.versionNumber);
      syncRevision(expectedRevision + 1);
      setDoc(published.version.document);
      latestDocRef.current = published.version.document;
      setDirtySincePublish(false);
      setSaveStatus('saved');
      setShowPublishModal(false);
      toast.success(
        `Published "${published.version.document.title}" (Version ${published.version.versionNumber}).`,
      );
    } catch (err) {
      if (err instanceof ListeningV2RevisionConflictError) {
        setShowPublishModal(false);
        setConflictState({
          expectedRevision: err.expectedRevision,
          actualRevision: err.actualRevision,
          remoteDraft: err.remoteDraft,
        });
      }
      toast.error(err instanceof Error ? err.message : 'Could not publish test.');
    } finally {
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
      setDoc(copied.document);
      latestDocRef.current = copied.document;
      syncRevision(copied.revision);
      setPublishedVersionNumber(undefined);
      setDirtySincePublish(false);
      setSaveStatus('saved');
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
    setDoc(hydrated);
    latestDocRef.current = hydrated;
    syncRevision(conflictState.remoteDraft.revision);
    setPublishedVersionNumber(conflictState.remoteDraft.publishedVersionNumber);
    setSaveStatus('saved');
    setConflictState(null);
    toast.info('Reloaded latest draft.');
  };

  const handleJumpToIssue = (
    partNumber?: ListeningV2PartNumber,
    taskGroupId?: string,
    interactionId?: string,
  ) => {
    if (partNumber) setActivePartNumber(partNumber);
    if (taskGroupId) {
      setHighlightedGroupId(taskGroupId);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          const el =
            (interactionId ? document.querySelector(`[data-interaction-id="${interactionId}"]`) : null)
            ?? document.querySelector(`[data-task-group-id="${taskGroupId}"]`);
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
          if (el instanceof HTMLElement) {
            const focusTarget = el.querySelector<HTMLElement>('input, select, textarea, button') ?? el;
            if (typeof focusTarget.focus === 'function') focusTarget.focus({ preventScroll: true });
          }
        });
      }
    }
  };

  const activePart = doc.parts.find((p) => p.partNumber === activePartNumber) ?? doc.parts[0];
  const isEntireDraftEmpty = doc.parts.every((p) => p.taskGroupIds.length === 0 && !p.libraryPin);
  const activePartHasAudio = Boolean(
    activePart.audio?.audioUrl?.trim()
    || activePart.audio?.assetId?.trim()
    || activePart.audio?.externalAudio?.assetId?.trim(),
  );
  const activePartGroups = activePart.taskGroupIds
    .map((id) => doc.taskGroups[id])
    .filter((g): g is ListeningV2TaskGroup => Boolean(g));
  const lifecycleLabel = publishedVersionNumber
    ? dirtySincePublish
      ? `Published v${publishedVersionNumber} · Editing draft`
      : `Published v${publishedVersionNumber} · Up to date`
    : 'Draft';

  return (
    <div className="lisv2-studio-root" data-testid="lisv2-studio-shell">
      <ListeningV2StudioTopBar
        scopeMode={scopeMode}
        title={doc.title}
        durationMinutes={doc.durationMinutes}
        totalQuestions={numbering.totalQuestions}
        publishedVersionNumber={publishedVersionNumber}
        lifecycleLabel={lifecycleLabel}
        saveStatus={saveStatus}
        blockerCount={validation.blockers.length}
        warningBadgeCount={validation.suggestions.length + sessionImportIssues.length}
        onBack={() => {
          if (saveStatus === 'unsaved') {
            setShowUnsavedModal(true);
            return;
          }
          onBackToMaterials();
        }}
        onChangeTitle={(val) => patchDocument((current) => ({ ...current, title: val }))}
        onChangeDuration={(mins) => patchDocument((current) => ({ ...current, durationMinutes: mins }))}
        onBuildFullTestFromPart={onBuildFullTestFromPart ? () => void onBuildFullTestFromPart() : undefined}
        onOpenImport={() => {
          onTrackAction?.('listeningV2StudioImportOpen', { scopeMode, activePartNumber });
          openImportModalWith();
        }}
        onSaveDraft={() => void handleSave()}
        onOpenHistory={() => void handleOpenHistory()}
        onOpenReviewIssues={() => setShowReviewIssues(true)}
        onOpenPreview={() => {
          onTrackAction?.('listeningV2StudioPreview', { totalQuestions: numbering.totalQuestions });
          setShowPreview(true);
        }}
        onOpenPublish={handleOpenPublish}
      />

      <ListeningV2StudioPartsBar
        scopeMode={scopeMode}
        ownerId={ownerId}
        doc={doc}
        numbering={numbering}
        activePartNumber={activePartNumber}
        initialPartRefs={initialPartRefs}
        onSelectPart={setActivePartNumber}
        onAddGroup={() => setShowAddGroup(true)}
        onPatchDocument={patchDocument}
        onSaveDocumentNow={saveDocumentNow}
        onTrackAction={onTrackAction}
      />

      <div className="lisv2-studio-workspace">
        <ListeningV2AudioScriptDesk
          part={activePart}
          scopeMode={scopeMode}
          ieltsPartType={doc.ieltsPartType}
          onChangeIeltsPartType={(partType) =>
            patchDocument((current) => ({ ...current, ieltsPartType: partType }))
          }
          audioSyncing={syncingAudioSlots.includes(activePart.partNumber)}
          collapsed={deskCollapsed}
          onToggleCollapse={() => setDeskCollapsed((prev) => !prev)}
          onUpdatePart={updateActivePart}
          onOpenTranscriptImport={() => {
            onTrackAction?.('listeningV2StudioTranscriptImportOpen', { partNumber: activePart.partNumber });
            setShowTranscriptImport(true);
          }}
          renderExternalAudioChooser={renderExternalAudioChooser}
        />

        <main className="lisv2-studio-canvas" aria-label={`Part ${activePart.partNumber} question groups`}>
          {activePartGroups.length === 0 ? (
            <ListeningV2StudioEmptyState
              isEntireDraftEmpty={isEntireDraftEmpty}
              activePartNumber={activePart.partNumber}
              activePartHasAudio={activePartHasAudio}
              onOpenExternalImport={() => {
                onTrackAction?.('listeningV2StudioEmptyStateAction', { choice: 'external-ai' });
                onTrackAction?.('listeningV2StudioImportOpen', { scopeMode, activePartNumber, entry: 'empty-state' });
                openImportModalWith({ tab: 'external' });
              }}
              onOpenInAppImport={() => {
                onTrackAction?.('listeningV2StudioEmptyStateAction', { choice: 'in-app-ai' });
                onTrackAction?.('listeningV2StudioImportOpen', { scopeMode, activePartNumber, entry: 'empty-state' });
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
            activePartGroups.map((group, gIdx) => (
              <ListeningV2StudioGroupCard
                key={group.taskGroupId}
                doc={doc}
                group={group}
                groupIndex={gIdx}
                totalGroupsInPart={activePartGroups.length}
                activePartNumber={activePartNumber}
                numbering={numbering}
                localIssues={[
                  ...validation.blockers.filter((i) => i.taskGroupId === group.taskGroupId),
                  ...validation.suggestions.filter((i) => i.taskGroupId === group.taskGroupId),
                ]}
                highlighted={highlightedGroupId === group.taskGroupId}
                onPatchDocument={patchDocument}
              />
            ))
          )}
        </main>
      </div>

      <AddQuestionGroupModal
        open={showAddGroup}
        onSelectTaskType={(taskType) => {
          onTrackAction?.('listeningV2StudioAddGroup', { taskType, partNumber: activePartNumber });
          const { doc: nextDoc, taskGroupId } = createTaskGroupInDocument(
            latestDocRef.current,
            activePartNumber,
            taskType,
          );
          patchDocument(() => nextDoc);
          setHighlightedGroupId(taskGroupId);
        }}
        onClose={() => setShowAddGroup(false)}
      />

      <ListeningV2ReviewIssuesPanel
        open={showReviewIssues}
        report={validation}
        sessionImportIssues={sessionImportIssues}
        onClearSessionImportIssues={() => setSessionImportIssues([])}
        onJumpToIssue={handleJumpToIssue}
        onClose={() => setShowReviewIssues(false)}
      />
      <VersionHistoryModal open={showHistoryModal} versions={versions} loading={loadingVersions} onClose={() => setShowHistoryModal(false)} />
      <RevisionConflictModal conflict={conflictState} busy={conflictBusy} onKeepAsCopy={() => void handleKeepAsCopy()} onReloadLatest={handleReloadLatest} onClose={() => setConflictState(null)} />
      <PublishConfirmModal open={showPublishModal} totalQuestions={numbering.totalQuestions} warningCount={validation.suggestions.length} defaultVisibility={initialVisibility} publishing={publishing} publishPreview={publishPreview} onConfirmPublish={(vis, options) => void handleConfirmPublish(vis, options)} onClose={() => setShowPublishModal(false)} />
      <UnsavedChangesModal
        open={showUnsavedModal}
        saving={saveStatus === 'saving'}
        onStayAndSave={() => { setShowUnsavedModal(false); void handleSave(); }}
        onDiscardAndLeave={() => { setShowUnsavedModal(false); onBackToMaterials(); }}
        onClose={() => setShowUnsavedModal(false)}
      />
      <ListeningV2PreviewOverlay open={showPreview} draftId={initialDraft.testId} doc={doc} onClose={() => setShowPreview(false)} />

      <ListeningV2ImportModal
        open={showImportModal}
        scopeMode={scopeMode}
        activePartNumber={activePartNumber}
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
        existingSegmentCount={activePart.transcript?.length ?? 0}
        getCurrentDocument={() => latestDocRef.current}
        onCommitTranscript={handleCommitImport}
        onTrackAction={onTrackAction}
        onClose={() => setShowTranscriptImport(false)}
      />
    </div>
  );
};

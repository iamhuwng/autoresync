import React, { useCallback, useMemo, useState } from 'react';
import { toast } from '../../modern';
import {
  LISTENING_V2_WORD_LIMIT_SPECS,
  type ListeningV2CanonicalTaskType,
  type ListeningV2WordLimitRule,
} from '../../../types/listeningV2Taxonomy';
import {
  isTextEntryTaskGroup,
  type ListeningV2Document,
  type ListeningV2Part,
  type ListeningV2PartNumber,
  type ListeningV2TaskGroup,
} from '../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../services/listening-v2/listeningV2Numbering.service';
import { validateListeningV2Document } from '../../../services/listening-v2/listeningV2Validation.service';
import {
  ListeningV2RevisionConflictError,
  type ListeningV2DraftRecord,
  type ListeningV2VersionIndexEntry,
  type ListeningV2Visibility,
} from '../../../services/listening-v2/listeningV2Repository.service';
import type { ListeningV2SaveStatus, ListeningV2StudioShellProps } from './listeningV2Studio.types';
import {
  createTaskGroupInDocument,
  deleteTaskGroupFromDocument,
  duplicateTaskGroupInDocument,
  LISTENING_V2_STUDIO_TASK_CATALOG,
  moveTaskGroupInPart,
} from './listeningV2StudioFactories';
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
import { CompletionEditors } from './editors/CompletionEditors';
import { ChoiceEditors } from './editors/ChoiceEditors';
import { MatchingEditor } from './editors/MatchingEditor';
import { VisualLabellingEditor } from './editors/VisualLabellingEditor';
import { ShortAnswerEditor } from './editors/ShortAnswerEditor';
import './listeningV2Studio.css';

const WORD_LIMIT_OPTIONS = Object.values(LISTENING_V2_WORD_LIMIT_SPECS);

const TASK_LABEL_BY_TYPE: Readonly<Record<ListeningV2CanonicalTaskType, string>> =
  Object.fromEntries(
    LISTENING_V2_STUDIO_TASK_CATALOG.map((item) => [item.taskType, item.label]),
  ) as Record<ListeningV2CanonicalTaskType, string>;

export const ListeningV2StudioShell: React.FC<ListeningV2StudioShellProps> = ({
  initialDraft,
  initialVisibility = 'private',
  onBackToMaterials,
  onSaveDraft,
  onDuplicateAsCopy,
  onPublishDraft,
  onListVersions,
  onTrackAction,
  renderExternalAudioChooser,
}) => {
  const [doc, setDoc] = useState<ListeningV2Document>(initialDraft.document);
  const [revision, setRevision] = useState<number>(initialDraft.revision);
  const [publishedVersionNumber, setPublishedVersionNumber] = useState<number | undefined>(
    initialDraft.publishedVersionNumber,
  );
  const [dirtySincePublish, setDirtySincePublish] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<ListeningV2SaveStatus>('saved');

  const [activePartNumber, setActivePartNumber] = useState<ListeningV2PartNumber>(1);
  const [deskCollapsed, setDeskCollapsed] = useState<boolean>(false);
  const [highlightedGroupId, setHighlightedGroupId] = useState<string | null>(null);

  const [showAddGroup, setShowAddGroup] = useState(false);
  const [showReviewIssues, setShowReviewIssues] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [versions, setVersions] = useState<readonly ListeningV2VersionIndexEntry[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [conflictState, setConflictState] = useState<{
    expectedRevision: number;
    actualRevision: number;
    remoteDraft: ListeningV2DraftRecord;
  } | null>(null);

  const numbering = useMemo(() => deriveListeningV2Numbers(doc), [doc]);
  const validation = useMemo(() => validateListeningV2Document(doc), [doc]);

  const patchDocument = useCallback(
    (updater: (current: ListeningV2Document) => ListeningV2Document) => {
      setDoc((prev) => updater(prev));
      setSaveStatus('unsaved');
      setDirtySincePublish(true);
    },
    [],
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

  const handleSave = useCallback(async () => {
    setSaveStatus('saving');
    onTrackAction?.('listeningV2StudioSaveDraft', { totalQuestions: numbering.totalQuestions });
    try {
      const saved = await onSaveDraft(doc, revision);
      setRevision(saved.revision);
      setSaveStatus('saved');
      toast.success('Draft saved.');
      return true;
    } catch (err) {
      if (err instanceof ListeningV2RevisionConflictError) {
        setSaveStatus('error');
        setConflictState({
          expectedRevision: err.expectedRevision,
          actualRevision: err.actualRevision,
          remoteDraft: err.remoteDraft,
        });
        toast.error('A newer version of this draft exists.');
        return false;
      }
      setSaveStatus('error');
      toast.error(err instanceof Error ? err.message : 'Could not save draft.');
      return false;
    }
  }, [doc, revision, onSaveDraft, onTrackAction, numbering.totalQuestions]);

  const handleOpenPublish = () => {
    if (!validation.canPublish) {
      setShowReviewIssues(true);
      toast.warning(`Fix ${validation.blockers.length} blocker(s) before publishing.`);
      return;
    }
    setShowPublishModal(true);
  };

  const handleConfirmPublish = async (visibility: ListeningV2Visibility) => {
    setPublishing(true);
    onTrackAction?.('listeningV2StudioPublish', { visibility, totalQuestions: numbering.totalQuestions });
    try {
      if (saveStatus !== 'saved') {
        const ok = await handleSave();
        if (!ok) {
          setPublishing(false);
          return;
        }
      }
      const published = await onPublishDraft(visibility);
      setPublishedVersionNumber(published.version.versionNumber);
      setRevision((r) => r + 1);
      setDirtySincePublish(false);
      setSaveStatus('saved');
      setShowPublishModal(false);
      toast.success(
        `Published "${doc.title}" (Version ${published.version.versionNumber}).`,
      );
    } catch (err) {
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
      const list = await onListVersions();
      setVersions(list);
    } catch {
      toast.error('Could not load version history.');
    } finally {
      setLoadingVersions(false);
    }
  };

  const handleKeepAsCopy = async () => {
    setConflictBusy(true);
    try {
      const copied = await onDuplicateAsCopy(doc);
      setDoc(copied.document);
      setRevision(copied.revision);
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
    setDoc(conflictState.remoteDraft.document);
    setRevision(conflictState.remoteDraft.revision);
    setPublishedVersionNumber(conflictState.remoteDraft.publishedVersionNumber);
    setSaveStatus('saved');
    setConflictState(null);
    toast.info('Reloaded latest draft.');
  };

  const handleJumpToIssue = (partNumber?: ListeningV2PartNumber, taskGroupId?: string) => {
    if (partNumber) {
      setActivePartNumber(partNumber);
    }
    if (taskGroupId) {
      setHighlightedGroupId(taskGroupId);
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          const el = document.querySelector(`[data-task-group-id="${taskGroupId}"]`);
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
        });
      }
    }
  };

  const activePart =
    doc.parts.find((p) => p.partNumber === activePartNumber) ?? doc.parts[0];
  const activePartGroups = activePart.taskGroupIds
    .map((id) => doc.taskGroups[id])
    .filter((g): g is ListeningV2TaskGroup => Boolean(g));

  const lifecycleLabel = publishedVersionNumber
    ? dirtySincePublish
      ? `Published v${publishedVersionNumber} · Editing draft`
      : `Published v${publishedVersionNumber} · Up to date`
    : 'Draft';

  const renderGroupEditor = (group: ListeningV2TaskGroup) => {
    const localIssues = [
      ...validation.blockers.filter((i) => i.taskGroupId === group.taskGroupId),
      ...validation.suggestions.filter((i) => i.taskGroupId === group.taskGroupId),
    ];
    const commonProps = {
      doc,
      numbering,
      localIssues,
      onPatchDocument: patchDocument,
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
        return <CompletionEditors {...commonProps} group={group} />;
      case 'multiple-choice':
      case 'multiple-select':
        return <ChoiceEditors {...commonProps} group={group} />;
      case 'matching':
        return <MatchingEditor {...commonProps} group={group} />;
      case 'visual-labelling':
        return <VisualLabellingEditor {...commonProps} group={group} />;
      case 'short-answer':
        return <ShortAnswerEditor {...commonProps} group={group} />;
    }
  };

  return (
    <div className="lisv2-studio-root" data-testid="lisv2-studio-shell">
      <header className="lisv2-studio-topbar">
        <div className="lisv2-studio-topbar-left">
          <button
            type="button"
            className="lisv2-studio-btn"
            onClick={() => {
              if (saveStatus === 'unsaved') {
                setShowUnsavedModal(true);
                return;
              }
              onBackToMaterials();
            }}
          >
            ← Back to Materials
          </button>
          <input
            type="text"
            className="lisv2-studio-title-input"
            aria-label="Test title"
            value={doc.title}
            onChange={(e) => {
              const val = e.target.value;
              patchDocument((current) => ({ ...current, title: val }));
            }}
          />
          <span className="lisv2-studio-meta-pill" data-testid="lisv2-studio-question-count">
            {numbering.totalQuestions} / 40
          </span>
          <label className="lisv2-studio-row" style={{ fontSize: '0.75rem', color: 'var(--studio-muted)' }}>
            <span>Min:</span>
            <input
              type="number"
              min={1}
              max={120}
              aria-label="Duration in minutes"
              className="lisv2-studio-input"
              style={{ width: '64px', padding: '0.25rem 0.375rem' }}
              value={doc.durationMinutes}
              onChange={(e) => {
                const mins = Math.max(1, Number(e.target.value) || 30);
                patchDocument((current) => ({ ...current, durationMinutes: mins }));
              }}
            />
          </label>
        </div>

        <div className="lisv2-studio-topbar-center">
          <span
            className="lisv2-studio-meta-pill"
            data-tone={publishedVersionNumber ? 'published' : undefined}
            data-testid="lisv2-studio-lifecycle-badge"
          >
            {lifecycleLabel}
          </span>
          <span className="lisv2-studio-meta-pill" data-testid="lisv2-studio-save-status">
            {saveStatus === 'saving'
              ? 'Saving…'
              : saveStatus === 'unsaved'
                ? 'Unsaved changes'
                : saveStatus === 'error'
                  ? 'Save failed'
                  : 'Saved'}
          </span>
        </div>

        <div className="lisv2-studio-topbar-right">
          <button
            type="button"
            className="lisv2-studio-btn"
            disabled={saveStatus === 'saving'}
            onClick={() => void handleSave()}
          >
            Save Draft
          </button>
          <button type="button" className="lisv2-studio-btn" onClick={() => void handleOpenHistory()}>
            History
          </button>
          <button
            type="button"
            className="lisv2-studio-btn"
            onClick={() => setShowReviewIssues(true)}
          >
            Review Issues
            {validation.blockers.length > 0 && (
              <span className="lisv2-studio-meta-pill" data-tone="danger">
                {validation.blockers.length}
              </span>
            )}
            {validation.suggestions.length > 0 && (
              <span className="lisv2-studio-meta-pill" data-tone="warn">
                {validation.suggestions.length}
              </span>
            )}
          </button>
          <button
            type="button"
            className="lisv2-studio-btn"
            onClick={() => {
              onTrackAction?.('listeningV2StudioPreview', { totalQuestions: numbering.totalQuestions });
              setShowPreview(true);
            }}
          >
            Preview
          </button>
          <button
            type="button"
            className="lisv2-studio-btn lisv2-studio-btn-primary"
            onClick={handleOpenPublish}
          >
            Publish
          </button>
        </div>
      </header>

      <div className="lisv2-studio-parts-bar">
        <div className="lisv2-studio-part-tabs" role="tablist" aria-label="Listening parts">
          {doc.parts.map((part) => {
            const pNum = numbering.byPartId[part.partId];
            const hasAudio = Boolean(
              part.audio?.audioUrl?.trim()
                || part.audio?.assetId?.trim()
                || part.audio?.externalAudio?.assetId?.trim(),
            );
            return (
              <button
                key={part.partId}
                type="button"
                role="tab"
                aria-selected={part.partNumber === activePartNumber}
                className="lisv2-studio-part-tab"
                data-testid={`lisv2-studio-part-tab-${part.partNumber}`}
                data-active={String(part.partNumber === activePartNumber)}
                onClick={() => setActivePartNumber(part.partNumber)}
              >
                <span>Part {part.partNumber}</span>
                <span>({pNum?.count ?? 0})</span>
                {hasAudio && <span className="lisv2-studio-audio-dot" title="Audio attached" />}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="lisv2-studio-btn lisv2-studio-btn-primary"
          onClick={() => setShowAddGroup(true)}
        >
          + Add Question Group
        </button>
      </div>

      <div className="lisv2-studio-workspace">
        <ListeningV2AudioScriptDesk
          part={activePart}
          collapsed={deskCollapsed}
          onToggleCollapse={() => setDeskCollapsed((prev) => !prev)}
          onUpdatePart={updateActivePart}
          renderExternalAudioChooser={renderExternalAudioChooser}
        />

        <main className="lisv2-studio-canvas" aria-label={`Part ${activePart.partNumber} question groups`}>
          {activePartGroups.length === 0 ? (
            <div className="lisv2-studio-empty">
              <p style={{ margin: '0 0 0.75rem' }}>
                Part {activePart.partNumber} has no question groups yet.
              </p>
              <button
                type="button"
                className="lisv2-studio-btn lisv2-studio-btn-primary"
                onClick={() => setShowAddGroup(true)}
              >
                + Add Question Group
              </button>
            </div>
          ) : (
            activePartGroups.map((group, gIdx) => {
              const gNum = numbering.byTaskGroupId[group.taskGroupId];
              return (
                <section
                  key={group.taskGroupId}
                  className="lisv2-studio-group-card"
                  data-task-group-id={group.taskGroupId}
                  data-highlighted={String(highlightedGroupId === group.taskGroupId)}
                  data-task-type={group.taskType}
                >
                  <div className="lisv2-studio-group-header">
                    <div className="lisv2-studio-row">
                      {gNum && (
                        <span className="lisv2-studio-range-badge">
                          Questions {gNum.displayRange}
                        </span>
                      )}
                      <strong>{TASK_LABEL_BY_TYPE[group.taskType]}</strong>
                    </div>

                    <div className="lisv2-studio-row">
                      <button
                        type="button"
                        className="lisv2-studio-btn"
                        disabled={gIdx === 0}
                        onClick={() =>
                          patchDocument((c) =>
                            moveTaskGroupInPart(c, activePartNumber, group.taskGroupId, -1),
                          )
                        }
                      >
                        Move Up
                      </button>
                      <button
                        type="button"
                        className="lisv2-studio-btn"
                        disabled={gIdx === activePartGroups.length - 1}
                        onClick={() =>
                          patchDocument((c) =>
                            moveTaskGroupInPart(c, activePartNumber, group.taskGroupId, 1),
                          )
                        }
                      >
                        Move Down
                      </button>
                      <button
                        type="button"
                        className="lisv2-studio-btn"
                        onClick={() =>
                          patchDocument(
                            (c) => duplicateTaskGroupInDocument(c, activePartNumber, group.taskGroupId).doc,
                          )
                        }
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        className="lisv2-studio-btn lisv2-studio-btn-danger"
                        onClick={() =>
                          patchDocument((c) =>
                            deleteTaskGroupFromDocument(c, activePartNumber, group.taskGroupId),
                          )
                        }
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  <div className="lisv2-studio-row">
                    <div className="lisv2-studio-field" style={{ flex: 1 }}>
                      <label>Instructions</label>
                      <input
                        type="text"
                        className="lisv2-studio-input"
                        value={group.instructions}
                        onChange={(e) => {
                          const val = e.target.value;
                          patchDocument((current) => ({
                            ...current,
                            taskGroups: {
                              ...current.taskGroups,
                              [group.taskGroupId]: {
                                ...current.taskGroups[group.taskGroupId]!,
                                instructions: val,
                              },
                            },
                          }));
                        }}
                      />
                    </div>

                    {isTextEntryTaskGroup(group) && (
                      <div className="lisv2-studio-field" style={{ width: '240px' }}>
                        <label>Word Limit</label>
                        <select
                          className="lisv2-studio-select"
                          aria-label="Word Limit"
                          value={group.wordLimitRule ?? ''}
                          onChange={(e) => {
                            const raw = e.target.value;
                            patchDocument((current) => {
                              const target = current.taskGroups[group.taskGroupId];
                              if (!target) return current;
                              if (!raw) {
                                const { wordLimitRule: _removed, ...rest } = target;
                                return {
                                  ...current,
                                  taskGroups: {
                                    ...current.taskGroups,
                                    [group.taskGroupId]: rest as ListeningV2TaskGroup,
                                  },
                                };
                              }
                              return {
                                ...current,
                                taskGroups: {
                                  ...current.taskGroups,
                                  [group.taskGroupId]: {
                                    ...target,
                                    wordLimitRule: raw as ListeningV2WordLimitRule,
                                  },
                                },
                              };
                            });
                          }}
                        >
                          <option value="">No word limit set</option>
                          {WORD_LIMIT_OPTIONS.map((spec) => (
                            <option key={spec.rule} value={spec.rule}>
                              {spec.instructionText}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {renderGroupEditor(group)}
                </section>
              );
            })
          )}
        </main>
      </div>

      <AddQuestionGroupModal
        open={showAddGroup}
        onSelectTaskType={(taskType) => {
          onTrackAction?.('listeningV2StudioAddGroup', { taskType, partNumber: activePartNumber });
          const { doc: nextDoc, taskGroupId } = createTaskGroupInDocument(
            doc,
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
        onJumpToIssue={handleJumpToIssue}
        onClose={() => setShowReviewIssues(false)}
      />

      <VersionHistoryModal
        open={showHistoryModal}
        versions={versions}
        loading={loadingVersions}
        onClose={() => setShowHistoryModal(false)}
      />

      <RevisionConflictModal
        conflict={conflictState}
        busy={conflictBusy}
        onKeepAsCopy={() => void handleKeepAsCopy()}
        onReloadLatest={handleReloadLatest}
        onClose={() => setConflictState(null)}
      />

      <PublishConfirmModal
        open={showPublishModal}
        totalQuestions={numbering.totalQuestions}
        warningCount={validation.suggestions.length}
        defaultVisibility={initialVisibility}
        publishing={publishing}
        onConfirmPublish={(vis) => void handleConfirmPublish(vis)}
        onClose={() => setShowPublishModal(false)}
      />

      <UnsavedChangesModal
        open={showUnsavedModal}
        saving={saveStatus === 'saving'}
        onStayAndSave={() => {
          setShowUnsavedModal(false);
          void handleSave();
        }}
        onDiscardAndLeave={() => {
          setShowUnsavedModal(false);
          onBackToMaterials();
        }}
        onClose={() => setShowUnsavedModal(false)}
      />

      <ListeningV2PreviewOverlay
        open={showPreview}
        doc={doc}
        onClose={() => setShowPreview(false)}
      />
    </div>
  );
};

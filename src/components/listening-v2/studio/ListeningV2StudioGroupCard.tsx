import React, { useId } from 'react';
import {
  LISTENING_V2_WORD_LIMIT_SPECS,
  type ListeningV2CanonicalTaskType,
  type ListeningV2WordLimitRule,
} from '../../../types/listeningV2Taxonomy';
import {
  isTextEntryTaskGroup,
  type ListeningV2Document,
  type ListeningV2PartNumber,
  type ListeningV2TaskGroup,
} from '../../../types/listeningV2.types';
import type { DerivedListeningV2Numbering } from '../../../services/listening-v2/listeningV2Numbering.service';
import { stripRichTextTags } from '../../../services/listening-v2/listeningV2RichText';
import type { ListeningV2ReviewIssue } from '../../../services/listening-v2/listeningV2Validation.service';
import type { ListeningV2PatchDocumentFn } from './listeningV2Studio.types';
import {
  deleteTaskGroupFromDocument,
  duplicateTaskGroupInDocument,
  LISTENING_V2_STUDIO_TASK_CATALOG,
  moveTaskGroupInPart,
} from './listeningV2StudioFactories';
import { FlowchartCompletionEditor } from './editors/FlowchartCompletionEditor';
import { FormCompletionEditor } from './editors/FormCompletionEditor';
import { NoteCompletionEditor } from './editors/NoteCompletionEditor';
import { SentenceCompletionEditor } from './editors/SentenceCompletionEditor';
import { SummaryCompletionEditor } from './editors/SummaryCompletionEditor';
import { TableCompletionEditor } from './editors/TableCompletionEditor';
import { ChoiceEditors } from './editors/ChoiceEditors';
import { MatchingEditor } from './editors/MatchingEditor';
import { VisualLabellingEditor } from './editors/VisualLabellingEditor';
import { ShortAnswerEditor } from './editors/ShortAnswerEditor';

const WORD_LIMIT_OPTIONS = Object.values(LISTENING_V2_WORD_LIMIT_SPECS);

const TASK_LABEL_BY_TYPE: Readonly<Record<ListeningV2CanonicalTaskType, string>> =
  Object.fromEntries(
    LISTENING_V2_STUDIO_TASK_CATALOG.map((item) => [item.taskType, item.label]),
  ) as Record<ListeningV2CanonicalTaskType, string>;

export interface ListeningV2StudioGroupCardProps {
  readonly doc: ListeningV2Document;
  readonly group: ListeningV2TaskGroup;
  readonly groupIndex: number;
  readonly totalGroupsInPart: number;
  readonly activePartNumber: ListeningV2PartNumber;
  readonly numbering: DerivedListeningV2Numbering;
  readonly localIssues: readonly ListeningV2ReviewIssue[];
  readonly highlighted: boolean;
  readonly expanded: boolean;
  readonly editingLocked?: boolean;
  readonly onFindInTranscript?: (query: string) => void;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onToggleExpand: () => void;
  readonly onPatchDocument: ListeningV2PatchDocumentFn;
}

function GroupEditorBody({
  doc,
  group,
  numbering,
  localIssues,
  editingLocked,
  onFindInTranscript,
  onTrackAction,
  onPatchDocument,
}: {
  doc: ListeningV2Document;
  group: ListeningV2TaskGroup;
  numbering: DerivedListeningV2Numbering;
  localIssues: readonly ListeningV2ReviewIssue[];
  editingLocked?: boolean;
  onFindInTranscript?: (query: string) => void;
  onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  onPatchDocument: ListeningV2PatchDocumentFn;
}) {
  const commonProps = {
    doc,
    numbering,
    localIssues,
    editingLocked,
    onFindInTranscript,
    onTrackAction,
    onPatchDocument,
  };
  switch (group.taskType) {
    case 'form-completion':
      return <FormCompletionEditor {...commonProps} group={group} />;
    case 'note-completion':
      return <NoteCompletionEditor {...commonProps} group={group} />;
    case 'sentence-completion':
      return <SentenceCompletionEditor {...commonProps} group={group} />;
    case 'flowchart-completion-text':
    case 'flowchart-completion-list':
      return <FlowchartCompletionEditor {...commonProps} group={group} />;
    case 'table-completion':
      return <TableCompletionEditor {...commonProps} group={group} />;
    case 'summary-completion-text':
    case 'summary-completion-list':
      return <SummaryCompletionEditor {...commonProps} group={group} />;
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
}

function getGroupSubtitlePreview(group: ListeningV2TaskGroup): string {
  switch (group.taskType) {
    case 'form-completion':
      return stripRichTextTags(group.formTitle ?? '').trim();
    case 'note-completion':
      return stripRichTextTags(group.notesTitle ?? '').trim();
    case 'table-completion':
      return stripRichTextTags(group.tableTitle ?? '').trim();
    case 'flowchart-completion-text':
    case 'flowchart-completion-list':
      return stripRichTextTags(group.flowchartTitle ?? '').trim();
    case 'summary-completion-text':
    case 'summary-completion-list':
      return stripRichTextTags(group.summaryTitle ?? '').trim();
    case 'visual-labelling':
      return group.imageAlt?.trim() || '';
    default:
      return '';
  }
}

export const ListeningV2StudioGroupCard: React.FC<ListeningV2StudioGroupCardProps> = ({
  doc,
  group,
  groupIndex,
  totalGroupsInPart,
  activePartNumber,
  numbering,
  localIssues,
  highlighted,
  expanded,
  editingLocked,
  onFindInTranscript,
  onTrackAction,
  onToggleExpand,
  onPatchDocument,
}) => {
  const fieldId = useId();
  const gNum = numbering.byTaskGroupId[group.taskGroupId];
  const hasBlocker = localIssues.some((issue) => issue.severity === 'publish-blocker');
  const subtitlePreview = getGroupSubtitlePreview(group);

  if (!expanded) {
    return (
      <section
        className="lisv2-studio-group-card lisv2-studio-group-card-collapsed"
        data-task-group-id={group.taskGroupId}
        data-highlighted={String(highlighted)}
        data-task-type={group.taskType}
        data-expanded="false"
        data-testid={`lisv2-group-collapsed-${group.taskGroupId}`}
      >
        <button
          type="button"
          className="lisv2-studio-group-summary-btn"
          aria-expanded="false"
          disabled={Boolean(editingLocked)}
          onClick={onToggleExpand}
        >
          <span className="lisv2-ed-heading-cluster">
            {gNum && (
              <span className="lisv2-ed-q-label">
                Questions {gNum.displayRange}
              </span>
            )}
            <strong className="lisv2-ed-sibling-title">{TASK_LABEL_BY_TYPE[group.taskType]}</strong>
            {subtitlePreview && (
              <span className="lisv2-ed-sibling-sub">{subtitlePreview}</span>
            )}
            {localIssues.length > 0 && (
              <span
                className="lisv2-ed-inline-issue"
                data-tone={hasBlocker ? 'danger' : 'warn'}
              >
                {localIssues.length} {localIssues.length === 1 ? 'issue' : 'issues'}
              </span>
            )}
          </span>
          <span className="lisv2-studio-group-expand-cue">Edit ›</span>
        </button>
      </section>
    );
  }

  return (
    <section
      className="lisv2-studio-group-card"
      data-task-group-id={group.taskGroupId}
      data-highlighted={String(highlighted)}
      data-task-type={group.taskType}
      data-expanded="true"
      tabIndex={-1}
    >
      <div className="lisv2-studio-group-header">
        <div className="lisv2-ed-heading-cluster">
          {gNum && (
            <span className="lisv2-ed-q-label">
              Questions {gNum.displayRange}
            </span>
          )}
          <h2 className="lisv2-ed-h2" tabIndex={-1}>{TASK_LABEL_BY_TYPE[group.taskType]}</h2>
          {localIssues.length > 0 && (
            <span
              className="lisv2-ed-inline-issue"
              data-tone={hasBlocker ? 'danger' : 'warn'}
            >
              {localIssues.length} {localIssues.length === 1 ? 'issue' : 'issues'}
            </span>
          )}
        </div>

        <div className="lisv2-ed-group-actions">
          <button
            type="button"
            className="lisv2-soft-btn is-xs"
            disabled={Boolean(editingLocked) || groupIndex === 0}
            onClick={() =>
              onPatchDocument((c) => moveTaskGroupInPart(c, activePartNumber, group.taskGroupId, -1))
            }
          >
            Move Up
          </button>
          <button
            type="button"
            className="lisv2-soft-btn is-xs"
            disabled={Boolean(editingLocked) || groupIndex === totalGroupsInPart - 1}
            onClick={() =>
              onPatchDocument((c) => moveTaskGroupInPart(c, activePartNumber, group.taskGroupId, 1))
            }
          >
            Move Down
          </button>
          <button
            type="button"
            className="lisv2-soft-btn is-xs"
            disabled={Boolean(editingLocked)}
            onClick={() =>
              onPatchDocument(
                (c) => duplicateTaskGroupInDocument(c, activePartNumber, group.taskGroupId).doc,
                { label: 'Duplicated question group' },
              )
            }
          >
            Duplicate
          </button>
          <button
            type="button"
            className="lisv2-soft-btn is-xs is-danger"
            disabled={Boolean(editingLocked)}
            onClick={() =>
              onPatchDocument(
                (c) => deleteTaskGroupFromDocument(c, activePartNumber, group.taskGroupId),
                { label: 'Deleted question group' },
              )
            }
          >
            Delete
          </button>
        </div>
      </div>

      <div className="lisv2-ed-instruction-bar">
        <div className="lisv2-studio-field lisv2-ed-instruction-field">
          <label htmlFor={`${fieldId}-instructions`}>Instructions</label>
          <textarea
            id={`${fieldId}-instructions`}
            rows={1}
            className="lisv2-studio-input lisv2-ed-instruction-input"
            disabled={Boolean(editingLocked)}
            value={group.instructions}
            onChange={(e) => {
              const val = e.target.value;
              onPatchDocument(
                (current) => ({
                  ...current,
                  taskGroups: {
                    ...current.taskGroups,
                    [group.taskGroupId]: {
                      ...current.taskGroups[group.taskGroupId]!,
                      instructions: val,
                    },
                  },
                }),
                {
                  label: 'Edited group instructions',
                  coalesceKey: `group:${group.taskGroupId}:instructions`,
                },
              );
            }}
          />
        </div>

        {isTextEntryTaskGroup(group) && (
          <div className="lisv2-studio-field lisv2-ed-limit-field">
            <label htmlFor={`${fieldId}-word-limit`}>Word Limit</label>
            <select
              id={`${fieldId}-word-limit`}
              className="lisv2-studio-select"
              disabled={Boolean(editingLocked)}
              value={group.wordLimitRule ?? ''}
              onChange={(e) => {
                const raw = e.target.value;
                onPatchDocument((current) => {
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
                  {spec.numberOnly
                    ? 'Number only'
                    : `${spec.maxWords} ${spec.maxWords === 1 ? 'word' : 'words'}${spec.allowNumber ? ' and/or a number' : ' max'}`}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <GroupEditorBody
        doc={doc}
        group={group}
        numbering={numbering}
        localIssues={localIssues}
        editingLocked={editingLocked}
        onFindInTranscript={onFindInTranscript}
        onTrackAction={onTrackAction}
        onPatchDocument={onPatchDocument}
      />
    </section>
  );
};

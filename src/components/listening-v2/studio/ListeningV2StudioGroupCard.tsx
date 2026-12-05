import React from 'react';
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
import type { ListeningV2ReviewIssue } from '../../../services/listening-v2/listeningV2Validation.service';
import {
  deleteTaskGroupFromDocument,
  duplicateTaskGroupInDocument,
  LISTENING_V2_STUDIO_TASK_CATALOG,
  moveTaskGroupInPart,
} from './listeningV2StudioFactories';
import { CompletionEditors } from './editors/CompletionEditors';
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
  readonly onPatchDocument: (updater: (current: ListeningV2Document) => ListeningV2Document) => void;
}

function GroupEditorBody({
  doc,
  group,
  numbering,
  localIssues,
  onPatchDocument,
}: {
  doc: ListeningV2Document;
  group: ListeningV2TaskGroup;
  numbering: DerivedListeningV2Numbering;
  localIssues: readonly ListeningV2ReviewIssue[];
  onPatchDocument: (updater: (current: ListeningV2Document) => ListeningV2Document) => void;
}) {
  const commonProps = { doc, numbering, localIssues, onPatchDocument };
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
  onPatchDocument,
}) => {
  const gNum = numbering.byTaskGroupId[group.taskGroupId];

  return (
    <section
      className="lisv2-studio-group-card"
      data-task-group-id={group.taskGroupId}
      data-highlighted={String(highlighted)}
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
            disabled={groupIndex === 0}
            onClick={() =>
              onPatchDocument((c) => moveTaskGroupInPart(c, activePartNumber, group.taskGroupId, -1))
            }
          >
            Move Up
          </button>
          <button
            type="button"
            className="lisv2-studio-btn"
            disabled={groupIndex === totalGroupsInPart - 1}
            onClick={() =>
              onPatchDocument((c) => moveTaskGroupInPart(c, activePartNumber, group.taskGroupId, 1))
            }
          >
            Move Down
          </button>
          <button
            type="button"
            className="lisv2-studio-btn"
            onClick={() =>
              onPatchDocument(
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
              onPatchDocument((c) =>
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
              onPatchDocument((current) => ({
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
                  {spec.instructionText}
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
        onPatchDocument={onPatchDocument}
      />
    </section>
  );
};

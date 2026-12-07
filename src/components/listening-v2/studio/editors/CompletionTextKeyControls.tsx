import React, { useEffect } from 'react';
import { toast } from '../../../modern';
import type {
  ListeningV2Document,
  ListeningV2TaskGroup,
} from '../../../../types/listeningV2.types';
import { LISTENING_V2_WORD_LIMIT_SPECS } from '../../../../types/listeningV2Taxonomy';
import type { DerivedListeningV2Numbering } from '../../../../services/listening-v2/listeningV2Numbering.service';
import type { ListeningV2PatchDocumentFn } from '../listeningV2Studio.types';
import {
  BlankKeyPopover,
  GroupKeysAuditTable,
  type GroupKeyAuditRow,
} from '../primitives';
import {
  commitPrimaryAnswerFromAudit,
  isInteractionOwnedByGroup,
  patchGroupWordLimitAndInstructions,
} from './completionEditorHelpers';

export interface ActiveBlankTarget {
  readonly interactionId: string;
  readonly anchorEl: HTMLElement | null;
}

export interface CompletionTextKeyControlsProps {
  readonly doc: ListeningV2Document;
  readonly group: ListeningV2TaskGroup;
  readonly numbering: DerivedListeningV2Numbering;
  readonly auditRows: readonly GroupKeyAuditRow[];
  readonly activeBlank: ActiveBlankTarget | null;
  readonly editingLocked?: boolean;
  readonly onSelectBlank: (target: ActiveBlankTarget | null) => void;
  readonly onPatchDocument: ListeningV2PatchDocumentFn;
  readonly onFindInTranscript?: (query: string) => void;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onRemoveBlank?: (interactionId: string) => void;
}

export const CompletionTextKeyControls: React.FC<CompletionTextKeyControlsProps> = ({
  doc,
  group,
  numbering,
  auditRows,
  activeBlank,
  editingLocked = false,
  onSelectBlank,
  onPatchDocument,
  onFindInTranscript,
  onTrackAction,
  onRemoveBlank,
}) => {
  const isOwnedActive = Boolean(
    activeBlank && isInteractionOwnedByGroup(doc, group.taskGroupId, activeBlank.interactionId),
  );
  const activeInteraction = isOwnedActive && activeBlank
    ? doc.interactions[activeBlank.interactionId]
    : undefined;

  useEffect(() => {
    if (activeBlank && (!activeInteraction || editingLocked)) {
      onSelectBlank(null);
    }
  }, [activeBlank, activeInteraction, editingLocked, onSelectBlank]);

  return (
    <>
      {!editingLocked && activeBlank && activeInteraction && (
        <BlankKeyPopover
          open
          anchorEl={activeBlank.anchorEl}
          questionLabel={numbering.byInteractionId[activeBlank.interactionId]?.displayRange ?? '?'}
          interactionId={activeBlank.interactionId}
          scoringRule={activeInteraction.scoringRule}
          wordLimitRule={group.wordLimitRule}
          doc={doc}
          taskGroupId={group.taskGroupId}
          onChange={(nextRule) =>
            onPatchDocument(
              (current) => {
                if (!isInteractionOwnedByGroup(current, group.taskGroupId, activeBlank.interactionId)) {
                  return current;
                }
                const target = current.interactions[activeBlank.interactionId]!;
                return {
                  ...current,
                  interactions: {
                    ...current.interactions,
                    [activeBlank.interactionId]: {
                      ...target,
                      scoringRule: nextRule,
                    },
                  },
                };
              },
              {
                label: 'Edited answer key',
                coalesceKey: `int:${activeBlank.interactionId}:scoringRule`,
              },
            )
          }
          onTrimWordLimit={(nextAcceptedAnswers) => {
            const summary = nextAcceptedAnswers.map((ans) => `"${ans}"`).join(', ');
            let mutated = false;
            const applied = onPatchDocument(
              (current) => {
                if (!isInteractionOwnedByGroup(current, group.taskGroupId, activeBlank.interactionId)) {
                  return current;
                }
                const target = current.interactions[activeBlank.interactionId]!;
                mutated = true;
                return {
                  ...current,
                  interactions: {
                    ...current.interactions,
                    [activeBlank.interactionId]: {
                      ...target,
                      scoringRule: {
                        ...target.scoringRule,
                        acceptedAnswers: [...nextAcceptedAnswers],
                      },
                    },
                  },
                };
              },
              { label: `Trimmed answer to ${summary}` },
            );
            if (applied === false || !mutated) return;
            onTrackAction?.('listeningV2StudioWordLimitRepair', {
              strategy: 'trim',
              taskGroupId: group.taskGroupId,
              interactionId: activeBlank.interactionId,
            });
            toast.success(`Trimmed answer to ${summary} · Ctrl+Z to undo`);
          }}
          onRaiseGroupLimit={(nextRule, nextInstructions) => {
            const limitLabel = LISTENING_V2_WORD_LIMIT_SPECS[nextRule].instructionText;
            let mutated = false;
            const applied = onPatchDocument(
              (current) => {
                const nextDoc = patchGroupWordLimitAndInstructions(
                  current,
                  group.taskGroupId,
                  nextRule,
                  nextInstructions,
                );
                if (nextDoc !== current) mutated = true;
                return nextDoc;
              },
              { label: `Raised word limit to ${limitLabel}` },
            );
            if (applied === false || !mutated) return;
            onTrackAction?.('listeningV2StudioWordLimitRepair', {
              strategy: 'raise-limit',
              taskGroupId: group.taskGroupId,
              nextRule,
            });
            toast.success(`Raised group word limit to ${limitLabel} · Ctrl+Z to undo`);
          }}
          onFindInTranscript={
            onFindInTranscript
              ? (query) => {
                  onSelectBlank(null);
                  onFindInTranscript(query);
                }
              : undefined
          }
          onRemoveBlank={onRemoveBlank}
          onClose={() => onSelectBlank(null)}
          restoreFocusTo={activeBlank.anchorEl}
        />
      )}

      <GroupKeysAuditTable
        rows={auditRows}
        disabled={editingLocked}
        onCommitAnswer={(interactionId, nextAnswer) =>
          onPatchDocument(
            (current) =>
              commitPrimaryAnswerFromAudit(current, group.taskGroupId, interactionId, nextAnswer),
            { label: 'Edited answer key' },
          )
        }
        onSelectBlank={(interactionId, anchorEl) => {
          if (editingLocked || !isInteractionOwnedByGroup(doc, group.taskGroupId, interactionId)) {
            return;
          }
          onSelectBlank({ interactionId, anchorEl: anchorEl ?? null });
        }}
      />
    </>
  );
};

import React, { useEffect, useMemo } from 'react';
import { toast } from '../../../modern';
import type { ListeningV2Document } from '../../../../types/listeningV2.types';
import {
  deriveListeningV2Numbers,
  type DerivedListeningV2Numbering,
} from '../../../../services/listening-v2/listeningV2Numbering.service';
import type { ListeningV2PatchDocumentFn } from '../listeningV2Studio.types';
import { updateOptionSetWithAnswerRemap } from '../listeningV2StudioFactories';
import {
  GroupKeysAuditTable,
  OptionBankPanel,
  OptionPickerPopover,
  type GroupKeyAuditRow,
} from '../primitives';
import {
  buildOptionReuseEntries,
  isInteractionOwnedByGroup,
  parseOptionListAuditInput,
  patchOptionInteractionAnswers,
  type ListeningV2OptionListCompletionGroup,
} from './completionEditorHelpers';
import type { ActiveBlankTarget } from './CompletionTextKeyControls';

export interface CompletionOptionKeyControlsProps {
  readonly doc: ListeningV2Document;
  readonly group: ListeningV2OptionListCompletionGroup;
  readonly numbering: DerivedListeningV2Numbering;
  readonly auditRows: readonly GroupKeyAuditRow[];
  readonly activeBlank: ActiveBlankTarget | null;
  readonly editingLocked?: boolean;
  readonly onSelectBlank: (target: ActiveBlankTarget | null) => void;
  readonly onPatchDocument: ListeningV2PatchDocumentFn;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onRemoveBlank?: (interactionId: string) => void;
}

export const CompletionOptionKeyControls: React.FC<CompletionOptionKeyControlsProps> = ({
  doc,
  group,
  numbering,
  auditRows,
  activeBlank,
  editingLocked = false,
  onSelectBlank,
  onPatchDocument,
  onTrackAction,
  onRemoveBlank,
}) => {
  const optionSet = doc.optionSets[group.optionSetId];
  const isOwnedActive = Boolean(
    activeBlank && isInteractionOwnedByGroup(doc, group.taskGroupId, activeBlank.interactionId),
  );
  const activeInteraction =
    isOwnedActive && activeBlank ? doc.interactions[activeBlank.interactionId] : undefined;

  useEffect(() => {
    if (activeBlank && (!activeInteraction || !optionSet || editingLocked)) {
      onSelectBlank(null);
    }
  }, [activeBlank, activeInteraction, optionSet, editingLocked, onSelectBlank]);

  const groupEntries = useMemo(() => buildOptionReuseEntries(doc, group), [doc, group]);

  const handleToggleAllowReuse = (nextAllowReuse: boolean, nextInstructions?: string) => {
    if (editingLocked) return;
    let mutated = false;
    const applied = onPatchDocument(
      (current) => {
        const target = current.taskGroups[group.taskGroupId];
        if (!target || (target.taskType !== 'flowchart-completion-list' && target.taskType !== 'summary-completion-list')) {
          return current;
        }
        mutated = true;
        return {
          ...current,
          taskGroups: {
            ...current.taskGroups,
            [group.taskGroupId]: {
              ...target,
              allowReuse: nextAllowReuse,
              ...(nextInstructions !== undefined ? { instructions: nextInstructions } : {}),
            },
          },
        };
      },
      { label: nextAllowReuse ? 'Enabled option reuse' : 'Disabled option reuse' },
    );
    if (applied === false || !mutated) return;
    onTrackAction?.('listeningV2StudioCompletionItemMutate', {
      taskType: group.taskType,
      taskGroupId: group.taskGroupId,
      operation: 'toggle-reuse',
      allowReuse: nextAllowReuse,
    });
    toast.info(nextAllowReuse ? 'Allowed option reuse · Ctrl+Z to undo' : 'Disabled option reuse · Ctrl+Z to undo');
  };

  return (
    <>
      {!editingLocked && activeBlank && activeInteraction && optionSet && (
        <OptionPickerPopover
          open
          anchorEl={activeBlank.anchorEl}
          questionLabel={numbering.byInteractionId[activeBlank.interactionId]?.displayRange ?? '?'}
          interactionId={activeBlank.interactionId}
          optionSet={optionSet}
          selectedLabels={activeInteraction.scoringRule.acceptedAnswers ?? []}
          allowReuse={group.allowReuse}
          groupEntries={groupEntries}
          groupInstructions={group.instructions}
          onChangeSelected={(nextLabels) => {
            let mutated = false;
            const applied = onPatchDocument(
              (current) => {
                const next = patchOptionInteractionAnswers(
                  current,
                  group.taskGroupId,
                  activeBlank.interactionId,
                  nextLabels,
                );
                if (next !== current) mutated = true;
                return next;
              },
              { label: 'Selected option key' },
            );
            if (applied === false || !mutated) return;
            onTrackAction?.('listeningV2StudioCompletionItemMutate', {
              taskType: group.taskType,
              taskGroupId: group.taskGroupId,
              operation: 'select-option-key',
              interactionId: activeBlank.interactionId,
            });
          }}
          onEnableReuse={(nextInstructions) => handleToggleAllowReuse(true, nextInstructions)}
          onRemoveBlank={onRemoveBlank}
          onClose={() => onSelectBlank(null)}
          restoreFocusTo={activeBlank.anchorEl}
        />
      )}

      {optionSet && (
        <OptionBankPanel
          optionSet={optionSet}
          allowReuse={group.allowReuse}
          groupInstructions={group.instructions}
          disabled={editingLocked}
          onChange={(nextOptionSet, labelRemap, meta) => {
            if (editingLocked) return;
            const kind = meta?.kind ?? (!labelRemap && nextOptionSet.items.length === optionSet.items.length ? 'text' : 'reorder');
            const isTextOnly = kind === 'text';
            let mutated = false;
            let clearedLabels: string[] = [];
            const applied = onPatchDocument(
              (current) => {
                const next = updateOptionSetWithAnswerRemap(current, optionSet.optionSetId, nextOptionSet, labelRemap);
                if (next !== current) {
                  mutated = true;
                  if (kind === 'remove') {
                    const prevNum = deriveListeningV2Numbers(current);
                    const grp = current.taskGroups[group.taskGroupId];
                    clearedLabels = (grp?.interactionIds ?? [])
                      .filter((id) => {
                        const before = current.interactions[id]?.scoringRule.acceptedAnswers ?? [];
                        const after = next.interactions[id]?.scoringRule.acceptedAnswers ?? [];
                        return before.some((a) => a.trim().length > 0) && after.length === 0;
                      })
                      .map((id) => `Q${prevNum.byInteractionId[id]?.displayRange ?? '?'}`);
                  }
                }
                return next;
              },
              isTextOnly
                ? {
                    label: 'Edited option text',
                    coalesceKey: `opt:${optionSet.optionSetId}:text:${meta?.label ?? 'item'}`,
                  }
                : { label: kind === 'add' ? 'Added option' : kind === 'remove' ? 'Removed option' : 'Reordered options' },
            );
            if (applied === false || !mutated || isTextOnly) return;
            onTrackAction?.('listeningV2StudioCompletionItemMutate', {
              taskType: group.taskType,
              taskGroupId: group.taskGroupId,
              operation: 'option-bank',
              kind,
            });
            if (kind === 'add') {
              toast.info(`Added option ${meta?.label ?? ''} · Ctrl+Z to undo`.replace(/\s+·/, ' ·'));
            } else if (kind === 'remove') {
              const clearedSuffix = clearedLabels.length > 0 ? ` (cleared ${clearedLabels.join(', ')})` : '';
              toast.info(`Removed option ${meta?.label ?? ''}${clearedSuffix} · Ctrl+Z to undo`.replace(/\s+·/, ' ·'));
            } else if (kind === 'reorder') {
              toast.info('Reordered options · Ctrl+Z to undo');
            }
          }}
          onToggleAllowReuse={handleToggleAllowReuse}
        />
      )}

      <GroupKeysAuditTable
        rows={auditRows}
        disabled={editingLocked}
        onCommitAnswer={(interactionId, nextAnswer) => {
          if (editingLocked) return;
          const parsed = parseOptionListAuditInput(nextAnswer, optionSet);
          if (!parsed.ok) {
            const validList = (optionSet?.items ?? []).map((i) => i.label).join(', ');
            toast.warning(
              `Unknown option ${parsed.invalidLabels.join(', ')}${validList ? ` — choose from ${validList}` : ''}`,
            );
            return;
          }
          let mutated = false;
          const applied = onPatchDocument(
            (current) => {
              const next = patchOptionInteractionAnswers(current, group.taskGroupId, interactionId, parsed.labels);
              if (next !== current) mutated = true;
              return next;
            },
            { label: 'Edited option key' },
          );
          if (applied === false || !mutated) return;
          onTrackAction?.('listeningV2StudioCompletionItemMutate', {
            taskType: group.taskType,
            taskGroupId: group.taskGroupId,
            operation: 'select-option-key',
            interactionId,
          });
        }}
        onSelectBlank={(interactionId, anchorEl) => {
          if (editingLocked || !isInteractionOwnedByGroup(doc, group.taskGroupId, interactionId)) return;
          onSelectBlank({ interactionId, anchorEl: anchorEl ?? null });
        }}
      />
    </>
  );
};

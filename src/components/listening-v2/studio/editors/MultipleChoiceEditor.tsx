import React, { useEffect, useState } from 'react';
import { toast } from '../../../modern';
import type { ListeningV2MultipleChoiceGroup } from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import {
  nextStudioId,
  pruneUnusedOptionSets,
  updateOptionSetWithAnswerRemap,
} from '../listeningV2StudioFactories';
import { OptionBankPanel, VisualImagePopover } from '../primitives';
import {
  formatRemovedQuestionsToast,
  isInteractionOwnedByGroup,
  moveArrayItem,
} from './completionEditorHelpers';
import './choiceMatchingVisualEditors.css';

interface ActiveOptionImageTarget {
  readonly optionSetId: string;
  readonly optionIndex: number;
  readonly optionLabel: string;
  readonly anchorEl: HTMLElement | null;
}

export const MultipleChoiceEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2MultipleChoiceGroup>
> = ({ group, doc, numbering, onPatchDocument, editingLocked = false }) => {
  const [imageTarget, setImageTarget] = useState<ActiveOptionImageTarget | null>(null);

  useEffect(() => {
    if (editingLocked) setImageTarget(null);
  }, [editingLocked]);

  const addQuestion = () => {
    if (editingLocked) return;
    const iId = nextStudioId('int');
    const optId = nextStudioId('opt');
    let mutated = false;
    const applied = onPatchDocument(
      (current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'multiple-choice') return current;
        mutated = true;
        return {
          ...current,
          optionSets: {
            ...current.optionSets,
            [optId]: {
              optionSetId: optId,
              title: 'Choices',
              items: [
                { label: 'A', text: 'Option A' },
                { label: 'B', text: 'Option B' },
                { label: 'C', text: 'Option C' },
              ],
            },
          },
          interactions: {
            ...current.interactions,
            [iId]: {
              interactionId: iId,
              taskGroupId: group.taskGroupId,
              partId: group.partId,
              optionSetId: optId,
              scoringRule: { acceptedAnswers: ['A'] },
            },
          },
          taskGroups: {
            ...current.taskGroups,
            [group.taskGroupId]: {
              ...g,
              items: [...g.items, { interactionId: iId, prompt: 'New question?', optionSetId: optId }],
              interactionIds: [...g.interactionIds, iId],
            },
          },
        };
      },
      { label: 'Added multiple-choice question' },
    );
    if (applied === false || !mutated) return;
    toast.info('Added question');
  };

  const moveQuestion = (index: number, direction: -1 | 1) => {
    if (editingLocked) return;
    let mutated = false;
    const applied = onPatchDocument(
      (current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'multiple-choice') return current;
        const nextItems = moveArrayItem(g.items, index, direction);
        if (!nextItems) return current;
        mutated = true;
        return {
          ...current,
          taskGroups: {
            ...current.taskGroups,
            [group.taskGroupId]: {
              ...g,
              items: nextItems,
              interactionIds: nextItems.map((i) => i.interactionId),
            },
          },
        };
      },
      { label: 'Reordered multiple-choice questions' },
    );
    if (applied === false || !mutated) return;
    toast.info('Reordered questions');
  };

  const removeQuestion = (interactionId: string) => {
    if (editingLocked || group.items.length <= 1) return;
    let mutated = false;
    let removedNums: readonly number[] = [];
    const applied = onPatchDocument(
      (current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'multiple-choice' || g.items.length <= 1) return current;
        if (!isInteractionOwnedByGroup(current, group.taskGroupId, interactionId)) return current;
        removedNums = deriveListeningV2Numbers(current).byInteractionId[interactionId]?.numbers ?? [];
        mutated = true;
        const nextInts = { ...current.interactions };
        delete nextInts[interactionId];
        const nextItems = g.items.filter((i) => i.interactionId !== interactionId);
        const nextGroups = {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            items: nextItems,
            interactionIds: nextItems.map((i) => i.interactionId),
          },
        };
        return {
          ...current,
          interactions: nextInts,
          taskGroups: nextGroups,
          optionSets: pruneUnusedOptionSets(current.optionSets, nextGroups, nextInts),
        };
      },
      { label: 'Removed multiple-choice question' },
    );
    if (applied === false || !mutated) return;
    toast.info(formatRemovedQuestionsToast(removedNums));
  };

  const updateOptionImage = (optionSetId: string, optionIndex: number, imageUrl?: string) => {
    if (editingLocked) return;
    let mutated = false;
    const applied = onPatchDocument(
      (current) => {
        const optSet = current.optionSets[optionSetId];
        if (!optSet || !optSet.items[optionIndex]) return current;
        mutated = true;
        const nextItems = optSet.items.map((item, idx) => {
          if (idx !== optionIndex) return item;
          if (!imageUrl) {
            const { imageUrl: _removed, ...rest } = item;
            return rest;
          }
          return { ...item, imageUrl };
        });
        return {
          ...current,
          optionSets: { ...current.optionSets, [optionSetId]: { ...optSet, items: nextItems } },
        };
      },
      { label: imageUrl ? 'Attached option image' : 'Removed option image' },
    );
    if (applied === false || !mutated) return;
    toast.info(imageUrl ? 'Attached option image' : 'Removed option image · Ctrl+Z to undo');
  };

  const activeOptSet = imageTarget ? doc.optionSets[imageTarget.optionSetId] : undefined;
  const activeOptionItem = imageTarget ? activeOptSet?.items[imageTarget.optionIndex] : undefined;

  return (
    <div className="lisv2-studio-m3-editor" data-testid="lisv2-multiple-choice-editor">
      {group.items.map((item, idx) => {
        const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
        const optSet = doc.optionSets[item.optionSetId];
        const currentAnswer =
          doc.interactions[item.interactionId]?.scoringRule.acceptedAnswers?.[0]?.toUpperCase() ?? '';

        return (
          <div key={item.interactionId} data-interaction-id={item.interactionId} tabIndex={-1} className="lisv2-studio-m3-item">
            <div className="lisv2-studio-m3-item-header">
              <strong>Question {qLabel}</strong>
              <div className="lisv2-studio-m3-actions">
                <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Move Q${qLabel} up`} disabled={editingLocked || idx === 0} onClick={() => moveQuestion(idx, -1)}>↑</button>
                <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Move Q${qLabel} down`} disabled={editingLocked || idx === group.items.length - 1} onClick={() => moveQuestion(idx, 1)}>↓</button>
                <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-danger" aria-label={`Remove Q${qLabel}`} disabled={editingLocked || group.items.length <= 1} onClick={() => removeQuestion(item.interactionId)}>Remove</button>
              </div>
            </div>

            <input
              type="text"
              className="lisv2-studio-input"
              aria-label={`Question ${qLabel} prompt`}
              disabled={editingLocked}
              value={item.prompt}
              onChange={(e) => {
                const val = e.target.value;
                onPatchDocument(
                  (current) => {
                    const g = current.taskGroups[group.taskGroupId];
                    if (!g || g.taskType !== 'multiple-choice') return current;
                    return {
                      ...current,
                      taskGroups: {
                        ...current.taskGroups,
                        [group.taskGroupId]: {
                          ...g,
                          items: g.items.map((entry) =>
                            entry.interactionId === item.interactionId ? { ...entry, prompt: val } : entry,
                          ),
                        },
                      },
                    };
                  },
                  { label: 'Edited question prompt', coalesceKey: `mc:${item.interactionId}:prompt` },
                );
              }}
            />

            {optSet && (
              <>
                <OptionBankPanel
                  title={`Q${qLabel} Options`}
                  optionSet={optSet}
                  disabled={editingLocked}
                  renderOptionAction={(optItem, optIdx) => (
                    <span className="lisv2-studio-opt-img-slot">
                      {optItem.imageUrl && (
                        <img src={optItem.imageUrl} alt={`Option ${optItem.label}`} className="lisv2-studio-opt-thumb" />
                      )}
                      <button
                        type="button"
                        className="lisv2-studio-btn lisv2-studio-btn-compact"
                        aria-label={`${optItem.imageUrl ? 'Change' : 'Attach'} image for Q${qLabel} option ${optItem.label}`}
                        disabled={editingLocked}
                        onClick={(e) =>
                          setImageTarget({
                            optionSetId: optSet.optionSetId,
                            optionIndex: optIdx,
                            optionLabel: optItem.label,
                            anchorEl: e.currentTarget,
                          })
                        }
                      >
                        {optItem.imageUrl ? 'Image ✓' : 'Image'}
                      </button>
                    </span>
                  )}
                  onChange={(nextOpt, labelRemap, meta) => {
                    if (editingLocked) return;
                    const kind = meta?.kind ?? (!labelRemap ? 'text' : 'reorder');
                    let mutated = false;
                    const applied = onPatchDocument(
                      (current) => {
                        const next = updateOptionSetWithAnswerRemap(current, optSet.optionSetId, nextOpt, labelRemap);
                        if (next !== current) mutated = true;
                        return next;
                      },
                      kind === 'text'
                        ? { label: 'Edited option text', coalesceKey: `opt:${optSet.optionSetId}:${meta?.label ?? 'text'}` }
                        : { label: kind === 'add' ? 'Added option' : kind === 'remove' ? 'Removed option' : 'Reordered options' },
                    );
                    if (applied === false || !mutated) return;
                    if (kind === 'add') toast.info(`Added option ${meta?.label ?? ''}`.trim());
                    else if (kind === 'remove') toast.info(`Removed option ${meta?.label ?? ''} · Ctrl+Z to undo`.trim());
                    else if (kind === 'reorder') toast.info('Reordered options · Ctrl+Z to undo');
                  }}
                />

                {!editingLocked && imageTarget && imageTarget.optionSetId === optSet.optionSetId && activeOptionItem && (
                  <VisualImagePopover
                    open
                    title={`Q${qLabel} Option ${imageTarget.optionLabel} Image`}
                    imageUrl={activeOptionItem.imageUrl ?? ''}
                    disabled={editingLocked}
                    restoreFocusTo={imageTarget.anchorEl}
                    onClose={() => setImageTarget(null)}
                    onApply={({ imageUrl }) => updateOptionImage(imageTarget.optionSetId, imageTarget.optionIndex, imageUrl)}
                    onRemove={() => updateOptionImage(imageTarget.optionSetId, imageTarget.optionIndex, undefined)}
                  />
                )}

                <div className="lisv2-studio-row">
                  <span className="lisv2-prim-label">Correct answer:</span>
                  <div className="lisv2-studio-key-pills" role="group" aria-label={`Q${qLabel} correct answer`}>
                    {optSet.items.map((opt) => {
                      const selected = currentAnswer === opt.label.toUpperCase();
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          className={`lisv2-studio-key-pill${selected ? ' is-selected' : ''}`}
                          aria-pressed={selected}
                          disabled={editingLocked}
                          onClick={() => {
                            if (editingLocked) return;
                            onPatchDocument((current) => {
                              if (!isInteractionOwnedByGroup(current, group.taskGroupId, item.interactionId)) return current;
                              const cur = current.interactions[item.interactionId]!;
                              return {
                                ...current,
                                interactions: {
                                  ...current.interactions,
                                  [item.interactionId]: { ...cur, scoringRule: { ...cur.scoringRule, acceptedAnswers: [opt.label] } },
                                },
                              };
                            }, { label: `Set Q${qLabel} key to ${opt.label}` });
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        );
      })}

      <div>
        <button type="button" className="lisv2-studio-btn" disabled={editingLocked} onClick={addQuestion}>
          + Add question
        </button>
      </div>
    </div>
  );
};

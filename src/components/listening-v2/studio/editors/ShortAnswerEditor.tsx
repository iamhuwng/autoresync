import React from 'react';
import { toast } from '../../../modern';
import type { ListeningV2ShortAnswerGroup } from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import { setShortAnswerSlotCount } from '../../../../services/listening-v2/listeningV2StudioMutations';
import {
  applyRaiseGroupWordLimitRepair,
  applyTrimWordLimitRepair,
} from '../../../../services/listening-v2/listeningV2WordLimitRepair';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { nextStudioId } from '../listeningV2StudioFactories';
import {
  formatRemovedQuestionsToast,
  isInteractionOwnedByGroup,
  moveArrayItem,
} from './completionEditorHelpers';
import { InlineTextAnswerControls } from './InlineTextAnswerControls';
import { ShortAnswerMultiSlotControls } from './ShortAnswerMultiSlotControls';
import './choiceMatchingVisualEditors.css';

export const ShortAnswerEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2ShortAnswerGroup>
> = ({ group, doc, numbering, onPatchDocument, editingLocked = false, onFindInTranscript, onTrackAction }) => {
  const addItem = () => {
    if (editingLocked) return;
    const iId = nextStudioId('int');
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'short-answer') return current;
      mutated = true;
      return {
        ...current,
        interactions: {
          ...current.interactions,
          [iId]: {
            interactionId: iId,
            taskGroupId: group.taskGroupId,
            partId: group.partId,
            scoringRule: { acceptedAnswers: [''], caseSensitive: false, allowThousandsNormalization: true },
          },
        },
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            items: [...g.items, { interactionId: iId, prompt: 'New short-answer question?', slotCount: 1 }],
            interactionIds: [...g.interactionIds, iId],
          },
        },
      };
    }, { label: 'Added short-answer question' });
    if (applied === false || !mutated) return;
    toast.info('Added question');
  };

  const moveItem = (index: number, direction: -1 | 1) => {
    if (editingLocked) return;
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'short-answer') return current;
      const nextItems = moveArrayItem(g.items, index, direction);
      if (!nextItems) return current;
      mutated = true;
      return {
        ...current,
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: { ...g, items: nextItems, interactionIds: nextItems.map((i) => i.interactionId) },
        },
      };
    }, { label: 'Reordered short-answer questions' });
    if (applied === false || !mutated) return;
    toast.info('Reordered questions');
  };

  const removeItem = (interactionId: string) => {
    if (editingLocked || group.items.length <= 1) return;
    let mutated = false;
    let removedNums: readonly number[] = [];
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'short-answer' || g.items.length <= 1) return current;
      if (!isInteractionOwnedByGroup(current, group.taskGroupId, interactionId)) return current;
      removedNums = deriveListeningV2Numbers(current).byInteractionId[interactionId]?.numbers ?? [];
      mutated = true;
      const nextInts = { ...current.interactions };
      delete nextInts[interactionId];
      const nextItems = g.items.filter((i) => i.interactionId !== interactionId);
      return {
        ...current,
        interactions: nextInts,
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            mode: nextItems.some((i) => i.slotCount > 1) ? 'multi-slot' : 'single',
            items: nextItems,
            interactionIds: nextItems.map((i) => i.interactionId),
          },
        },
      };
    }, { label: 'Removed short-answer question' });
    if (applied === false || !mutated) return;
    toast.info(formatRemovedQuestionsToast(removedNums));
  };

  const handleSlotCountChange = (interactionId: string, nextSlotCount: 1 | 2 | 3) => {
    if (editingLocked) return;
    let mutated = false;
    let removedNums: readonly number[] = [];
    const applied = onPatchDocument((current) => {
      const res = setShortAnswerSlotCount(current, group.taskGroupId, interactionId, nextSlotCount);
      if (res.doc !== current) {
        mutated = true;
        removedNums = res.removedQuestionNumbers;
      }
      return res.doc;
    }, { label: `Changed short-answer slots to ${nextSlotCount}` });
    if (applied === false || !mutated) return;
    toast.info(
      removedNums.length > 0
        ? formatRemovedQuestionsToast(removedNums)
        : `Updated to ${nextSlotCount} answer ${nextSlotCount === 1 ? 'slot' : 'slots'}`,
    );
  };

  const handleTrim = (interactionId: string) => {
    if (editingLocked) return;
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const next = applyTrimWordLimitRepair(current, group.taskGroupId, interactionId);
      if (next !== current) mutated = true;
      return next;
    }, { label: 'Trimmed answer to word limit' });
    if (applied === false || !mutated) return;
    onTrackAction?.('listeningV2StudioWordLimitRepair', { strategy: 'trim', taskGroupId: group.taskGroupId, interactionId });
    toast.success('Trimmed answer to fit word limit');
  };

  const handleRaiseLimit = () => {
    if (editingLocked) return;
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const next = applyRaiseGroupWordLimitRepair(current, group.taskGroupId);
      if (next !== current) mutated = true;
      return next;
    }, { label: 'Raised group word limit' });
    if (applied === false || !mutated) return;
    onTrackAction?.('listeningV2StudioWordLimitRepair', { strategy: 'raise-limit', taskGroupId: group.taskGroupId });
    toast.success('Raised group word limit');
  };

  return (
    <div className="lisv2-studio-m3-editor" data-testid="lisv2-short-answer-editor">
      {group.items.map((item, idx) => {
        const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
        const interaction = doc.interactions[item.interactionId];
        if (!interaction) return null;

        return (
          <div key={item.interactionId} data-interaction-id={item.interactionId} tabIndex={-1} className="lisv2-studio-m3-item">
            <div className="lisv2-studio-m3-item-header">
              <strong>{item.slotCount > 1 ? `Questions ${qLabel}` : `Question ${qLabel}`}</strong>
              <div className="lisv2-studio-m3-actions">
                <select
                  className="lisv2-studio-select"
                  style={{ width: '175px' }}
                  aria-label={`Answer slots for Question ${qLabel}`}
                  disabled={editingLocked}
                  value={item.slotCount}
                  onChange={(e) => handleSlotCountChange(item.interactionId, Number(e.target.value) as 1 | 2 | 3)}
                >
                  <option value={1}>Single answer (1 Q)</option>
                  <option value={2}>List TWO items (2 Qs)</option>
                  <option value={3}>List THREE items (3 Qs)</option>
                </select>
                <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Move Q${qLabel} up`} disabled={editingLocked || idx === 0} onClick={() => moveItem(idx, -1)}>↑</button>
                <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Move Q${qLabel} down`} disabled={editingLocked || idx === group.items.length - 1} onClick={() => moveItem(idx, 1)}>↓</button>
                <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-danger" aria-label={`Remove Q${qLabel}`} disabled={editingLocked || group.items.length <= 1} onClick={() => removeItem(item.interactionId)}>Remove</button>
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
                onPatchDocument((current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (!g || g.taskType !== 'short-answer') return current;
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
                }, { label: 'Edited question prompt', coalesceKey: `sa:${item.interactionId}:prompt` });
              }}
            />

            {item.slotCount === 1 ? (
              <InlineTextAnswerControls
                doc={doc}
                taskGroupId={group.taskGroupId}
                interactionId={item.interactionId}
                questionLabel={qLabel}
                scoringRule={interaction.scoringRule}
                wordLimitRule={group.wordLimitRule}
                disabled={editingLocked}
                onFindInTranscript={onFindInTranscript}
                onChangeRule={(nextRule, coalesceKey) =>
                  onPatchDocument((current) => {
                    if (!isInteractionOwnedByGroup(current, group.taskGroupId, item.interactionId)) return current;
                    return { ...current, interactions: { ...current.interactions, [item.interactionId]: { ...current.interactions[item.interactionId]!, scoringRule: nextRule } } };
                  }, coalesceKey ? { label: 'Edited answer key', coalesceKey } : { label: 'Updated answer key' })
                }
                onTrimWordLimit={() => handleTrim(item.interactionId)}
                onRaiseGroupLimit={handleRaiseLimit}
              />
            ) : (
              <ShortAnswerMultiSlotControls
                doc={doc}
                taskGroupId={group.taskGroupId}
                interactionId={item.interactionId}
                questionLabel={qLabel}
                slotCount={item.slotCount}
                scoringRule={interaction.scoringRule}
                wordLimitRule={group.wordLimitRule}
                disabled={editingLocked}
                onFindInTranscript={onFindInTranscript}
                onUpdatePool={(slotIdx, parsed) =>
                  onPatchDocument((current) => {
                    if (!isInteractionOwnedByGroup(current, group.taskGroupId, item.interactionId)) return current;
                    const curInt = current.interactions[item.interactionId]!;
                    const nextGroups = Array.from({ length: item.slotCount }, (_, i) =>
                      i === slotIdx ? [...parsed] : [...(curInt.scoringRule.acceptedAnswerGroups?.[i] ?? [])],
                    );
                    return {
                      ...current,
                      interactions: {
                        ...current.interactions,
                        [item.interactionId]: { ...curInt, scoringRule: { ...curInt.scoringRule, acceptedAnswerGroups: nextGroups } },
                      },
                    };
                  }, { label: 'Edited multi-slot answers', coalesceKey: `sa:${item.interactionId}:pool:${slotIdx}` })
                }
                onChangeRule={(nextRule) =>
                  onPatchDocument((current) => {
                    if (!isInteractionOwnedByGroup(current, group.taskGroupId, item.interactionId)) return current;
                    const cur = current.interactions[item.interactionId]!;
                    return { ...current, interactions: { ...current.interactions, [item.interactionId]: { ...cur, scoringRule: nextRule } } };
                  }, { label: 'Updated answer key' })
                }
                onToggleFlag={(flag, checked) =>
                  onPatchDocument((current) => {
                    if (!isInteractionOwnedByGroup(current, group.taskGroupId, item.interactionId)) return current;
                    const cur = current.interactions[item.interactionId]!;
                    return { ...current, interactions: { ...current.interactions, [item.interactionId]: { ...cur, scoringRule: { ...cur.scoringRule, [flag]: checked } } } };
                  }, { label: flag === 'caseSensitive' ? 'Toggled case sensitivity' : 'Toggled thousands normalization' })
                }
                onTrimWordLimit={() => handleTrim(item.interactionId)}
                onRaiseGroupLimit={handleRaiseLimit}
              />
            )}
          </div>
        );
      })}

      <div>
        <button type="button" className="lisv2-studio-btn" disabled={editingLocked} onClick={addItem}>
          + Add question
        </button>
      </div>
    </div>
  );
};

import React from 'react';
import type { ListeningV2ShortAnswerGroup } from '../../../../types/listeningV2.types';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { nextStudioId } from '../listeningV2StudioFactories';
import { AnswerKeyEditor } from './AnswerKeyEditor';

export const ShortAnswerEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2ShortAnswerGroup>
> = ({ group, doc, numbering, onPatchDocument }) => {
  const addItem = () => {
    const iId = nextStudioId('int');
    onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'short-answer') return current;
      return {
        ...current,
        interactions: {
          ...current.interactions,
          [iId]: {
            interactionId: iId,
            taskGroupId: group.taskGroupId,
            partId: group.partId,
            scoringRule: {
              acceptedAnswers: ['answer'],
              caseSensitive: false,
              allowThousandsNormalization: true,
            },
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
    });
  };

  const removeItem = (interactionId: string) => {
    if (group.items.length <= 1) return;
    onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'short-answer') return current;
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
            interactionIds: g.interactionIds.filter((id) => id !== interactionId),
          },
        },
      };
    });
  };

  const setSlotCount = (interactionId: string, nextSlotCount: 1 | 2 | 3) => {
    onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      const existingInt = current.interactions[interactionId];
      if (!g || g.taskType !== 'short-answer' || !existingInt) return current;

      const nextScoringRule =
        nextSlotCount > 1
          ? {
              ...existingInt.scoringRule,
              acceptedAnswerGroups: Array.from({ length: nextSlotCount }, (_, idx) => {
                const existingGroup = existingInt.scoringRule.acceptedAnswerGroups?.[idx];
                return existingGroup && existingGroup.length > 0 ? existingGroup : [`item ${idx + 1}`];
              }),
            }
          : {
              ...existingInt.scoringRule,
              acceptedAnswers:
                existingInt.scoringRule.acceptedAnswers &&
                existingInt.scoringRule.acceptedAnswers.length > 0
                  ? existingInt.scoringRule.acceptedAnswers
                  : [existingInt.scoringRule.acceptedAnswerGroups?.[0]?.[0] ?? 'answer'],
            };

      const nextItems = g.items.map((item) =>
        item.interactionId === interactionId ? { ...item, slotCount: nextSlotCount } : item,
      );

      return {
        ...current,
        interactions: {
          ...current.interactions,
          [interactionId]: { ...existingInt, scoringRule: nextScoringRule },
        },
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            mode: nextItems.some((i) => i.slotCount > 1) ? 'multi-slot' : 'single',
            items: nextItems,
          },
        },
      };
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      {group.items.map((item) => {
        const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
        const interaction = doc.interactions[item.interactionId];
        if (!interaction) return null;

        return (
          <div key={item.interactionId} data-interaction-id={item.interactionId} tabIndex={-1} className="lisv2-studio-subcard">
            <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
              <strong>{item.slotCount > 1 ? `Questions ${qLabel}` : `Question ${qLabel}`}</strong>
              <div className="lisv2-studio-row">
                <select
                  className="lisv2-studio-select"
                  style={{ width: '170px' }}
                  aria-label={`Answer slots for Question ${qLabel}`}
                  value={item.slotCount}
                  onChange={(e) =>
                    setSlotCount(item.interactionId, Number(e.target.value) as 1 | 2 | 3)
                  }
                >
                  <option value={1}>Single answer (1 Q)</option>
                  <option value={2}>List TWO items (2 Qs)</option>
                  <option value={3}>List THREE items (3 Qs)</option>
                </select>
                {group.items.length > 1 && (
                  <button
                    type="button"
                    className="lisv2-studio-btn lisv2-studio-btn-danger"
                    onClick={() => removeItem(item.interactionId)}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>

            <input
              type="text"
              className="lisv2-studio-input"
              aria-label={`Question ${qLabel} prompt`}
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
                          entry.interactionId === item.interactionId
                            ? { ...entry, prompt: val }
                            : entry,
                        ),
                      },
                    },
                  };
                });
              }}
            />

            {item.slotCount === 1 ? (
              <AnswerKeyEditor
                questionLabel={qLabel}
                scoringRule={interaction.scoringRule}
                wordLimitRule={group.wordLimitRule}
                onChange={(nextRule) =>
                  onPatchDocument((current) => ({
                    ...current,
                    interactions: {
                      ...current.interactions,
                      [item.interactionId]: {
                        ...current.interactions[item.interactionId]!,
                        scoringRule: nextRule,
                      },
                    },
                  }))
                }
              />
            ) : (
              <div className="lisv2-studio-answer-box">
                <strong style={{ fontSize: '0.8125rem' }}>
                  Distinct Item Answer Pools (order-independent, 1-to-1)
                </strong>
                {Array.from({ length: item.slotCount }, (_, slotIdx) => {
                  const groupSynonyms =
                    interaction.scoringRule.acceptedAnswerGroups?.[slotIdx] ?? [''];
                  return (
                    <div key={slotIdx} className="lisv2-studio-field">
                      <label>Item {slotIdx + 1} accepted synonyms (separate with / or ;)</label>
                      <input
                        type="text"
                        className="lisv2-studio-input"
                        aria-label={`Question ${qLabel} Item ${slotIdx + 1} synonyms`}
                        placeholder="e.g. photo ID / passport (commas like 1,500 are preserved)"
                        value={groupSynonyms.join(' / ')}
                        onChange={(e) => {
                          const parsed = e.target.value
                            .split(/[;/]/)
                            .map((s) => s.trim())
                            .filter((s, idx, arr) => s.length > 0 || (idx === 0 && arr.length === 1));
                          onPatchDocument((current) => {
                            const curInt = current.interactions[item.interactionId]!;
                            const nextGroups = Array.from({ length: item.slotCount }, (_, i) =>
                              i === slotIdx
                                ? parsed.length > 0
                                  ? parsed
                                  : ['']
                                : [...(curInt.scoringRule.acceptedAnswerGroups?.[i] ?? [''])],
                            );
                            return {
                              ...current,
                              interactions: {
                                ...current.interactions,
                                [item.interactionId]: {
                                  ...curInt,
                                  scoringRule: {
                                    ...curInt.scoringRule,
                                    acceptedAnswerGroups: nextGroups,
                                  },
                                },
                              },
                            };
                          });
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      <div>
        <button type="button" className="lisv2-studio-btn" onClick={addItem}>
          + Add question
        </button>
      </div>
    </div>
  );
};

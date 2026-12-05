import React from 'react';
import type { ListeningV2MatchingGroup } from '../../../../types/listeningV2.types';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { nextStudioId, updateOptionSetWithAnswerRemap } from '../listeningV2StudioFactories';
import { OptionSetEditor } from './OptionSetEditor';

export const MatchingEditor: React.FC<ListeningV2StudioEditorProps<ListeningV2MatchingGroup>> = ({
  group,
  doc,
  numbering,
  onPatchDocument,
}) => {
  const optSet = doc.optionSets[group.optionSetId];

  const addItem = () => {
    const iId = nextStudioId('int');
    onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'matching') return current;
      return {
        ...current,
        interactions: {
          ...current.interactions,
          [iId]: {
            interactionId: iId,
            taskGroupId: group.taskGroupId,
            partId: group.partId,
            optionSetId: group.optionSetId,
            scoringRule: { acceptedAnswers: [optSet?.items[0]?.label ?? 'A'] },
          },
        },
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            items: [...g.items, { interactionId: iId, prompt: 'New item' }],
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
      if (!g || g.taskType !== 'matching') return current;
      const nextInts = { ...current.interactions };
      delete nextInts[interactionId];
      return {
        ...current,
        interactions: nextInts,
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            items: g.items.filter((i) => i.interactionId !== interactionId),
            interactionIds: g.interactionIds.filter((id) => id !== interactionId),
          },
        },
      };
    });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div className="lisv2-studio-row">
        <div className="lisv2-studio-field" style={{ flex: 1 }}>
          <label>Option Bank Title</label>
          <input
            type="text"
            className="lisv2-studio-input"
            value={group.optionBankTitle}
            onChange={(e) => {
              const val = e.target.value;
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (!g || g.taskType !== 'matching') return current;
                return {
                  ...current,
                  taskGroups: {
                    ...current.taskGroups,
                    [group.taskGroupId]: { ...g, optionBankTitle: val },
                  },
                };
              });
            }}
          />
        </div>

        <div className="lisv2-studio-field" style={{ width: '180px' }}>
          <label>Student Layout</label>
          <select
            className="lisv2-studio-select"
            aria-label="Matching layout"
            value={group.layout}
            onChange={(e) => {
              const val = e.target.value as 'drag-bank' | 'radio-matrix';
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (!g || g.taskType !== 'matching') return current;
                return {
                  ...current,
                  taskGroups: {
                    ...current.taskGroups,
                    [group.taskGroupId]: { ...g, layout: val },
                  },
                };
              });
            }}
          >
            <option value="drag-bank">Drag option bank</option>
            <option value="radio-matrix">Radio grid</option>
          </select>
        </div>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem', fontSize: '0.8125rem', marginTop: '1rem' }}>
          <input
            type="checkbox"
            checked={group.allowReuse}
            onChange={(e) => {
              const checked = e.target.checked;
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (!g || g.taskType !== 'matching') return current;
                return {
                  ...current,
                  taskGroups: {
                    ...current.taskGroups,
                    [group.taskGroupId]: { ...g, allowReuse: checked },
                  },
                };
              });
            }}
          />
          Allow option reuse
        </label>
      </div>

      {optSet && (
        <OptionSetEditor
          title={group.optionBankTitle || 'Option Bank'}
          optionSet={optSet}
          onChange={(nextOpt, labelRemap) =>
            onPatchDocument((current) =>
              updateOptionSetWithAnswerRemap(current, optSet.optionSetId, nextOpt, labelRemap),
            )
          }
        />
      )}

      <div className="lisv2-studio-subcard">
        <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: '0.8125rem' }}>Items to Match</strong>
          <button type="button" className="lisv2-studio-btn" onClick={addItem}>
            + Add item
          </button>
        </div>

        {group.items.map((item) => {
          const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
          const key = doc.interactions[item.interactionId]?.scoringRule.acceptedAnswers?.[0] ?? 'A';

          return (
            <div key={item.interactionId} data-interaction-id={item.interactionId} tabIndex={-1} className="lisv2-studio-row">
              <span className="lisv2-studio-range-badge">Q{qLabel}</span>
              <input
                type="text"
                className="lisv2-studio-input"
                style={{ flex: 1 }}
                aria-label={`Question ${qLabel} item prompt`}
                value={item.prompt}
                onChange={(e) => {
                  const val = e.target.value;
                  onPatchDocument((current) => {
                    const g = current.taskGroups[group.taskGroupId];
                    if (!g || g.taskType !== 'matching') return current;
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
              <select
                className="lisv2-studio-select"
                style={{ width: '90px' }}
                aria-label={`Question ${qLabel} correct letter`}
                value={key}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  onPatchDocument((current) => ({
                    ...current,
                    interactions: {
                      ...current.interactions,
                      [item.interactionId]: {
                        ...current.interactions[item.interactionId]!,
                        scoringRule: { acceptedAnswers: [nextKey] },
                      },
                    },
                  }));
                }}
              >
                {(optSet?.items ?? []).map((opt) => (
                  <option key={opt.label} value={opt.label}>
                    {opt.label}
                  </option>
                ))}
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
          );
        })}
      </div>
    </div>
  );
};

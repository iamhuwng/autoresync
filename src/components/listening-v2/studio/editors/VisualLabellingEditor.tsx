import React, { useState } from 'react';
import type { ListeningV2VisualLabellingGroup } from '../../../../types/listeningV2.types';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import {
  nextStudioId,
  pruneUnusedOptionSets,
  updateOptionSetWithAnswerRemap,
} from '../listeningV2StudioFactories';
import { AnswerKeyEditor } from './AnswerKeyEditor';
import { OptionSetEditor } from './OptionSetEditor';

export const VisualLabellingEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2VisualLabellingGroup>
> = ({ group, doc, numbering, onPatchDocument }) => {
  const [activeItemId, setActiveItemId] = useState<string>(group.items[0]?.interactionId ?? '');
  const optSet = group.optionSetId ? doc.optionSets[group.optionSetId] : undefined;

  const ensureOptionSet = (current: typeof doc, targetGroup: ListeningV2VisualLabellingGroup) => {
    if (targetGroup.optionSetId && current.optionSets[targetGroup.optionSetId]) {
      return { optionSetId: targetGroup.optionSetId, optionSets: current.optionSets };
    }
    const newOptId = nextStudioId('opt');
    return {
      optionSetId: newOptId,
      optionSets: {
        ...current.optionSets,
        [newOptId]: {
          optionSetId: newOptId,
          title: 'Map Labels',
          items: [
            { label: 'A', text: 'Point A' },
            { label: 'B', text: 'Point B' },
            { label: 'C', text: 'Point C' },
            { label: 'D', text: 'Point D' },
          ],
        },
      },
    };
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (group.presentation !== 'hotspot-drag') return;
    const targetId = activeItemId || group.items[0]?.interactionId;
    if (!targetId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
    const y = Math.max(0, Math.min(100, Math.round(((e.clientY - rect.top) / rect.height) * 100)));

    onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'visual-labelling') return current;
      return {
        ...current,
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            items: g.items.map((item) =>
              item.interactionId === targetId ? { ...item, hotspot: { x, y } } : item,
            ),
          },
        },
      };
    });
  };

  const addItem = () => {
    const iId = nextStudioId('int');
    setActiveItemId(iId);
    onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'visual-labelling') return current;
      const isText = g.presentation === 'text-entry';
      return {
        ...current,
        interactions: {
          ...current.interactions,
          [iId]: {
            interactionId: iId,
            taskGroupId: group.taskGroupId,
            partId: group.partId,
            ...(g.optionSetId && !isText ? { optionSetId: g.optionSetId } : {}),
            scoringRule: { acceptedAnswers: [isText ? 'label' : 'A'] },
          },
        },
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            items: [
              ...g.items,
              {
                interactionId: iId,
                label: `Location ${g.items.length + 1}`,
                hotspot: { x: 50, y: 50 },
              },
            ],
            interactionIds: [...g.interactionIds, iId],
          },
        },
      };
    });
  };

  const removeItem = (interactionId: string) => {
    if (group.items.length <= 1) return;
    if (interactionId === activeItemId) {
      const remaining = group.items.find((i) => i.interactionId !== interactionId);
      setActiveItemId(remaining?.interactionId ?? '');
    }
    onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'visual-labelling') return current;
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
        <div className="lisv2-studio-field" style={{ width: '140px' }}>
          <label>Visual Type</label>
          <select
            className="lisv2-studio-select"
            aria-label="Visual type"
            value={group.visualKind}
            onChange={(e) => {
              const val = e.target.value as 'map' | 'plan' | 'diagram';
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (!g || g.taskType !== 'visual-labelling') return current;
                return {
                  ...current,
                  taskGroups: {
                    ...current.taskGroups,
                    [group.taskGroupId]: { ...g, visualKind: val },
                  },
                };
              });
            }}
          >
            <option value="map">Map</option>
            <option value="plan">Plan</option>
            <option value="diagram">Diagram</option>
          </select>
        </div>

        <div className="lisv2-studio-field" style={{ width: '200px' }}>
          <label>Answer Presentation</label>
          <select
            className="lisv2-studio-select"
            aria-label="Visual presentation"
            value={group.presentation}
            onChange={(e) => {
              const val = e.target.value as 'hotspot-drag' | 'split-matrix' | 'text-entry';
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (!g || g.taskType !== 'visual-labelling') return current;
                if (val === 'text-entry') {
                  const nextInts = { ...current.interactions };
                  for (const intId of g.interactionIds) {
                    const existing = nextInts[intId];
                    if (existing) {
                      const { optionSetId: _removed, ...restInt } = existing;
                      nextInts[intId] = restInt;
                    }
                  }
                  const { optionSetId: _removedGroupOpt, ...restGroup } = g;
                  const nextGroups = {
                    ...current.taskGroups,
                    [group.taskGroupId]: { ...restGroup, presentation: val },
                  };
                  return {
                    ...current,
                    interactions: nextInts,
                    taskGroups: nextGroups,
                    optionSets: pruneUnusedOptionSets(current.optionSets, nextGroups, nextInts),
                  };
                }

                const { optionSetId, optionSets } = ensureOptionSet(current, g);
                const targetOptSet = optionSets[optionSetId];
                const validLabels = new Set(targetOptSet?.items.map((i) => i.label) ?? ['A']);
                const fallbackLabel = targetOptSet?.items[0]?.label ?? 'A';
                const nextInts = { ...current.interactions };
                for (const intId of g.interactionIds) {
                  const existing = nextInts[intId];
                  if (existing) {
                    const validAnswers = existing.scoringRule.acceptedAnswers.filter((a) =>
                      validLabels.has(a),
                    );
                    nextInts[intId] = {
                      ...existing,
                      optionSetId,
                      scoringRule: {
                        ...existing.scoringRule,
                        acceptedAnswers: validAnswers.length > 0 ? validAnswers : [fallbackLabel],
                      },
                    };
                  }
                }
                return {
                  ...current,
                  optionSets,
                  interactions: nextInts,
                  taskGroups: {
                    ...current.taskGroups,
                    [group.taskGroupId]: { ...g, presentation: val, optionSetId },
                  },
                };
              });
            }}
          >
            <option value="hotspot-drag">Hotspots on image</option>
            <option value="split-matrix">Split radio matrix</option>
            <option value="text-entry">Text inputs</option>
          </select>
        </div>

        <div className="lisv2-studio-field" style={{ flex: 1 }}>
          <label>Image URL</label>
          <input
            type="url"
            className="lisv2-studio-input"
            aria-label="Visual image URL"
            value={group.imageUrl}
            onChange={(e) => {
              const val = e.target.value;
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (!g || g.taskType !== 'visual-labelling') return current;
                return {
                  ...current,
                  taskGroups: {
                    ...current.taskGroups,
                    [group.taskGroupId]: { ...g, imageUrl: val },
                  },
                };
              });
            }}
          />
        </div>
      </div>

      <div className="lisv2-studio-field">
        <label>Image Description (alt text)</label>
        <input
          type="text"
          className="lisv2-studio-input"
          aria-label="Image description"
          value={group.imageAlt}
          onChange={(e) => {
            const val = e.target.value;
            onPatchDocument((current) => {
              const g = current.taskGroups[group.taskGroupId];
              if (!g || g.taskType !== 'visual-labelling') return current;
              return {
                ...current,
                taskGroups: {
                  ...current.taskGroups,
                  [group.taskGroupId]: { ...g, imageAlt: val },
                },
              };
            });
          }}
        />
      </div>

      {group.imageUrl && (
        <div>
          {group.presentation === 'hotspot-drag' && (
            <p style={{ margin: '0 0 0.375rem', fontSize: '0.8125rem', color: 'var(--studio-muted)' }}>
              Click anywhere on the image to place the active pin.
            </p>
          )}
          <div
            className="lisv2-studio-hotspot-stage"
            data-testid={`lisv2-studio-hotspot-stage-${group.taskGroupId}`}
            onClick={handleStageClick}
          >
            <img src={group.imageUrl} alt={group.imageAlt || 'Visual preview'} />
            {group.presentation === 'hotspot-drag' &&
              group.items.map((item) => {
                const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
                const x = item.hotspot?.x ?? 50;
                const y = item.hotspot?.y ?? 50;
                return (
                  <button
                    key={item.interactionId}
                    type="button"
                    className="lisv2-studio-hotspot-pin"
                    data-active={String(activeItemId === item.interactionId)}
                    style={{ left: `${x}%`, top: `${y}%` }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveItemId(item.interactionId);
                    }}
                  >
                    Q{qLabel} ({x}%, {y}%)
                  </button>
                );
              })}
          </div>
        </div>
      )}

      {group.presentation !== 'text-entry' && optSet && (
        <OptionSetEditor
          title="Map Labels"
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
          <strong style={{ fontSize: '0.8125rem' }}>Locations / Labels</strong>
          <button type="button" className="lisv2-studio-btn" onClick={addItem}>
            + Add location
          </button>
        </div>

        {group.items.map((item) => {
          const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
          const interaction = doc.interactions[item.interactionId];
          const currentKey = interaction?.scoringRule.acceptedAnswers?.[0] ?? 'A';

          return (
            <div key={item.interactionId} data-interaction-id={item.interactionId} tabIndex={-1} className="lisv2-studio-subcard">
              <div className="lisv2-studio-row">
                <button
                  type="button"
                  className={`lisv2-studio-btn ${activeItemId === item.interactionId ? 'lisv2-studio-btn-primary' : ''}`}
                  onClick={() => setActiveItemId(item.interactionId)}
                >
                  Q{qLabel}
                </button>
                <input
                  type="text"
                  className="lisv2-studio-input"
                  style={{ flex: 1 }}
                  aria-label={`Question ${qLabel} location label`}
                  value={item.label}
                  onChange={(e) => {
                    const val = e.target.value;
                    onPatchDocument((current) => {
                      const g = current.taskGroups[group.taskGroupId];
                      if (!g || g.taskType !== 'visual-labelling') return current;
                      return {
                        ...current,
                        taskGroups: {
                          ...current.taskGroups,
                          [group.taskGroupId]: {
                            ...g,
                            items: g.items.map((entry) =>
                              entry.interactionId === item.interactionId
                                ? { ...entry, label: val }
                                : entry,
                            ),
                          },
                        },
                      };
                    });
                  }}
                />

                {group.presentation !== 'text-entry' && optSet && (
                  <select
                    className="lisv2-studio-select"
                    style={{ width: '90px' }}
                    aria-label={`Question ${qLabel} correct label`}
                    value={currentKey}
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
                    {optSet.items.map((opt) => (
                      <option key={opt.label} value={opt.label}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}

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

              {group.presentation === 'text-entry' && interaction && (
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
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

import React from 'react';
import type {
  ListeningV2MultipleChoiceGroup,
  ListeningV2MultipleSelectGroup,
} from '../../../../types/listeningV2.types';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import {
  nextStudioId,
  pruneUnusedOptionSets,
  updateOptionSetWithAnswerRemap,
} from '../listeningV2StudioFactories';
import { OptionSetEditor } from './OptionSetEditor';

export type ChoiceStudioGroup =
  | ListeningV2MultipleChoiceGroup
  | ListeningV2MultipleSelectGroup;

export const ChoiceEditors: React.FC<ListeningV2StudioEditorProps<ChoiceStudioGroup>> = ({
  group,
  doc,
  numbering,
  onPatchDocument,
}) => {
  if (group.taskType === 'multiple-choice') {
    const addQuestion = () => {
      const iId = nextStudioId('int');
      const optId = nextStudioId('opt');
      onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'multiple-choice') return current;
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
      });
    };

    const removeQuestion = (interactionId: string) => {
      if (group.items.length <= 1) return;
      onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'multiple-choice') return current;
        const nextInts = { ...current.interactions };
        delete nextInts[interactionId];
        const nextGroups = {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            items: g.items.filter((i) => i.interactionId !== interactionId),
            interactionIds: g.interactionIds.filter((id) => id !== interactionId),
          },
        };
        return {
          ...current,
          interactions: nextInts,
          taskGroups: nextGroups,
          optionSets: pruneUnusedOptionSets(current.optionSets, nextGroups, nextInts),
        };
      });
    };

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {group.items.map((item) => {
          const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
          const optSet = doc.optionSets[item.optionSetId];
          const currentAnswer =
            doc.interactions[item.interactionId]?.scoringRule.acceptedAnswers?.[0] ?? 'A';

          return (
            <div key={item.interactionId} data-interaction-id={item.interactionId} tabIndex={-1} className="lisv2-studio-subcard">
              <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
                <strong>Question {qLabel}</strong>
                {group.items.length > 1 && (
                  <button
                    type="button"
                    className="lisv2-studio-btn lisv2-studio-btn-danger"
                    onClick={() => removeQuestion(item.interactionId)}
                  >
                    Remove question
                  </button>
                )}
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
                    if (!g || g.taskType !== 'multiple-choice') return current;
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

              {optSet && (
                <>
                  <OptionSetEditor
                    title={`Q${qLabel} Options`}
                    optionSet={optSet}
                    onChange={(nextOpt, labelRemap) =>
                      onPatchDocument((current) =>
                        updateOptionSetWithAnswerRemap(
                          current,
                          optSet.optionSetId,
                          nextOpt,
                          labelRemap,
                        ),
                      )
                    }
                  />
                  <div className="lisv2-studio-row">
                    <span style={{ fontSize: '0.8125rem', fontWeight: 600 }}>Correct answer:</span>
                    {optSet.items.map((opt) => (
                      <label
                        key={opt.label}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                      >
                        <input
                          type="radio"
                          name={`studio-mc-key-${item.interactionId}`}
                          checked={currentAnswer.toUpperCase() === opt.label.toUpperCase()}
                          onChange={() =>
                            onPatchDocument((current) => ({
                              ...current,
                              interactions: {
                                ...current.interactions,
                                [item.interactionId]: {
                                  ...current.interactions[item.interactionId]!,
                                  scoringRule: { acceptedAnswers: [opt.label] },
                                },
                              },
                            }))
                          }
                        />
                        {opt.label}
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
          );
        })}

        <div>
          <button type="button" className="lisv2-studio-btn" onClick={addQuestion}>
            + Add question
          </button>
        </div>
      </div>
    );
  }

  // multiple-select
  const interactionId = group.interactionIds[0]!;
  const qLabel = numbering.byInteractionId[interactionId]?.displayRange ?? '?';
  const optSet = doc.optionSets[group.optionSetId];
  const selectedKeys = new Set(
    (doc.interactions[interactionId]?.scoringRule.acceptedAnswers ?? []).map((a) => a.toUpperCase()),
  );

  const toggleCorrectKey = (label: string) => {
    const upper = label.toUpperCase();
    const next = new Set(selectedKeys);
    if (next.has(upper)) {
      next.delete(upper);
    } else if (next.size < group.selectionLimit) {
      next.add(upper);
    }
    onPatchDocument((current) => ({
      ...current,
      interactions: {
        ...current.interactions,
        [interactionId]: {
          ...current.interactions[interactionId]!,
          scoringRule: { acceptedAnswers: Array.from(next).sort() },
        },
      },
    }));
  };

  return (
    <div data-interaction-id={interactionId} tabIndex={-1} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div className="lisv2-studio-row">
        <div className="lisv2-studio-field" style={{ flex: 1 }}>
          <label>Question prompt (Questions {qLabel})</label>
          <input
            type="text"
            className="lisv2-studio-input"
            value={group.prompt}
            onChange={(e) => {
              const val = e.target.value;
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (!g || g.taskType !== 'multiple-select') return current;
                return {
                  ...current,
                  taskGroups: {
                    ...current.taskGroups,
                    [group.taskGroupId]: { ...g, prompt: val },
                  },
                };
              });
            }}
          />
        </div>
        <div className="lisv2-studio-field" style={{ width: '160px' }}>
          <label>Required selections</label>
          <select
            className="lisv2-studio-select"
            aria-label="Required selections"
            value={group.selectionLimit}
            onChange={(e) => {
              const nextLimit = Number(e.target.value) as 2 | 3;
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (!g || g.taskType !== 'multiple-select') return current;
                const existingInt = current.interactions[interactionId];
                const trimmedAnswers = existingInt
                  ? existingInt.scoringRule.acceptedAnswers.slice(0, nextLimit)
                  : [];
                const syncedInstructions =
                  nextLimit === 3
                    ? g.instructions.replace(/\bChoose\s+TWO\s+letters\b/i, 'Choose THREE letters')
                    : g.instructions.replace(/\bChoose\s+THREE\s+letters\b/i, 'Choose TWO letters');
                return {
                  ...current,
                  interactions: existingInt
                    ? {
                        ...current.interactions,
                        [interactionId]: {
                          ...existingInt,
                          scoringRule: {
                            ...existingInt.scoringRule,
                            acceptedAnswers: trimmedAnswers,
                          },
                        },
                      }
                    : current.interactions,
                  taskGroups: {
                    ...current.taskGroups,
                    [group.taskGroupId]: { ...g, selectionLimit: nextLimit, instructions: syncedInstructions },
                  },
                };
              });
            }}
          >
            <option value={2}>Select TWO (2 questions)</option>
            <option value={3}>Select THREE (3 questions)</option>
          </select>
        </div>
      </div>

      {optSet && (
        <>
          <OptionSetEditor
            title="Options"
            optionSet={optSet}
            onChange={(nextOpt, labelRemap) =>
              onPatchDocument((current) =>
                updateOptionSetWithAnswerRemap(current, optSet.optionSetId, nextOpt, labelRemap),
              )
            }
          />
          <div className="lisv2-studio-answer-box">
            <strong style={{ fontSize: '0.8125rem' }}>
              Correct Answers ({selectedKeys.size}/{group.selectionLimit} selected
              {selectedKeys.size < group.selectionLimit
                ? ` — select ${group.selectionLimit - selectedKeys.size} more`
                : ''}
              )
            </strong>
            <div className="lisv2-studio-row">
              {optSet.items.map((opt) => {
                const checked = selectedKeys.has(opt.label.toUpperCase());
                return (
                  <label
                    key={opt.label}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Correct option ${opt.label}`}
                      checked={checked}
                      disabled={!checked && selectedKeys.size >= group.selectionLimit}
                      onChange={() => toggleCorrectKey(opt.label)}
                    />
                    {opt.label}
                  </label>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

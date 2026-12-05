import React from 'react';
import type {
  ListeningV2FlowchartCompletionListGroup,
  ListeningV2FlowchartCompletionTextGroup,
  ListeningV2FormCompletionGroup,
  ListeningV2NoteCompletionGroup,
  ListeningV2SentenceCompletionGroup,
  ListeningV2SummaryCompletionListGroup,
  ListeningV2SummaryCompletionTextGroup,
  ListeningV2TableCompletionGroup,
} from '../../../../types/listeningV2.types';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import {
  insertBlankIntoDocument,
  nextStudioId,
  pruneOrphanedTemplateInteractions,
  removeTemplateBlankFromDocument,
  updateOptionSetWithAnswerRemap,
} from '../listeningV2StudioFactories';
import { AnswerKeyEditor } from './AnswerKeyEditor';
import { OptionSetEditor } from './OptionSetEditor';

export type CompletionStudioGroup =
  | ListeningV2FormCompletionGroup
  | ListeningV2NoteCompletionGroup
  | ListeningV2TableCompletionGroup
  | ListeningV2SentenceCompletionGroup
  | ListeningV2SummaryCompletionTextGroup
  | ListeningV2SummaryCompletionListGroup
  | ListeningV2FlowchartCompletionTextGroup
  | ListeningV2FlowchartCompletionListGroup;

export const CompletionEditors: React.FC<ListeningV2StudioEditorProps<CompletionStudioGroup>> = ({
  group,
  doc,
  numbering,
  onPatchDocument,
}) => {
  const isOptionList =
    group.taskType === 'summary-completion-list' || group.taskType === 'flowchart-completion-list';
  const optionSet = isOptionList ? doc.optionSets[group.optionSetId] : undefined;

  const renderGroupAnswerKeys = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
      {group.interactionIds.map((interactionId) => {
        const interaction = doc.interactions[interactionId];
        if (!interaction) return null;
        const qLabel = numbering.byInteractionId[interactionId]?.displayRange ?? '?';

        if (isOptionList && optionSet) {
          const currentKey = interaction.scoringRule.acceptedAnswers?.[0] ?? 'A';
          return (
            <div key={interactionId} data-interaction-id={interactionId} tabIndex={-1} className="lisv2-studio-row">
              <span className="lisv2-studio-range-badge">Q{qLabel}</span>
              <span style={{ fontSize: '0.8125rem' }}>Correct option:</span>
              <select
                className="lisv2-studio-select"
                style={{ width: '100px' }}
                aria-label={`Question ${qLabel} correct option`}
                value={currentKey}
                onChange={(e) => {
                  const val = e.target.value;
                  onPatchDocument((current) => ({
                    ...current,
                    interactions: {
                      ...current.interactions,
                      [interactionId]: {
                        ...current.interactions[interactionId]!,
                        scoringRule: { acceptedAnswers: [val] },
                      },
                    },
                  }));
                }}
              >
                {optionSet.items.map((opt) => (
                  <option key={opt.label} value={opt.label}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {group.interactionIds.length > 1 && (
                <button
                  type="button"
                  className="lisv2-studio-btn lisv2-studio-btn-danger"
                  aria-label={`Remove blank Q${qLabel}`}
                  onClick={() =>
                    onPatchDocument((current) =>
                      removeTemplateBlankFromDocument(current, group.taskGroupId, interactionId),
                    )
                  }
                >
                  Remove blank
                </button>
              )}
            </div>
          );
        }

        return (
          <AnswerKeyEditor
            key={interactionId}
            interactionId={interactionId}
            questionLabel={qLabel}
            scoringRule={interaction.scoringRule}
            wordLimitRule={group.wordLimitRule}
            onRemoveBlank={
              group.interactionIds.length > 1
                ? () =>
                    onPatchDocument((current) =>
                      removeTemplateBlankFromDocument(current, group.taskGroupId, interactionId),
                    )
                : undefined
            }
            onChange={(nextRule) =>
              onPatchDocument((current) => ({
                ...current,
                interactions: {
                  ...current.interactions,
                  [interactionId]: {
                    ...current.interactions[interactionId]!,
                    scoringRule: nextRule,
                  },
                },
              }))
            }
          />
        );
      })}
    </div>
  );

  const renderOptionBankControls = () => {
    if (!isOptionList || !optionSet) return null;
    return (
      <>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.375rem', fontSize: '0.8125rem' }}>
          <input
            type="checkbox"
            checked={group.allowReuse}
            onChange={(e) => {
              const checked = e.target.checked;
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (
                  !g ||
                  (g.taskType !== 'summary-completion-list' &&
                    g.taskType !== 'flowchart-completion-list')
                ) {
                  return current;
                }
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
        <OptionSetEditor
          title={optionSet.title || 'Option Bank'}
          optionSet={optionSet}
          onChange={(nextOpt, labelRemap) =>
            onPatchDocument((current) =>
              updateOptionSetWithAnswerRemap(current, optionSet.optionSetId, nextOpt, labelRemap),
            )
          }
        />
      </>
    );
  };

  switch (group.taskType) {
    case 'form-completion':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div className="lisv2-studio-field">
            <label>Form Title</label>
            <input
              type="text"
              className="lisv2-studio-input"
              value={group.formTitle}
              onChange={(e) => {
                const val = e.target.value;
                onPatchDocument((current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (!g || g.taskType !== 'form-completion') return current;
                  return {
                    ...current,
                    taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, formTitle: val } },
                  };
                });
              }}
            />
          </div>

          {group.rows.map((row) => (
            <div key={row.rowId} className="lisv2-studio-row">
              <input
                type="text"
                className="lisv2-studio-input"
                style={{ width: '180px' }}
                placeholder="Row label"
                value={row.label}
                onChange={(e) => {
                  const val = e.target.value;
                  onPatchDocument((current) => {
                    const g = current.taskGroups[group.taskGroupId];
                    if (!g || g.taskType !== 'form-completion') return current;
                    return {
                      ...current,
                      taskGroups: {
                        ...current.taskGroups,
                        [group.taskGroupId]: {
                          ...g,
                          rows: g.rows.map((r) => (r.rowId === row.rowId ? { ...r, label: val } : r)),
                        },
                      },
                    };
                  });
                }}
              />
              <input
                type="text"
                className="lisv2-studio-input"
                style={{ flex: 1 }}
                value={row.template}
                onChange={(e) => {
                  const val = e.target.value;
                  onPatchDocument((current) => {
                    const g = current.taskGroups[group.taskGroupId];
                    if (!g || g.taskType !== 'form-completion') return current;
                    return {
                      ...current,
                      taskGroups: {
                        ...current.taskGroups,
                        [group.taskGroupId]: {
                          ...g,
                          rows: g.rows.map((r) =>
                            r.rowId === row.rowId ? { ...r, template: val } : r,
                          ),
                        },
                      },
                    };
                  });
                }}
              />
              <button
                type="button"
                className="lisv2-studio-btn"
                onClick={() =>
                  onPatchDocument((current) => {
                    const { doc: nextDoc, interactionId } = insertBlankIntoDocument(
                      current,
                      group.taskGroupId,
                      group.partId,
                    );
                    const g = nextDoc.taskGroups[group.taskGroupId];
                    if (!g || g.taskType !== 'form-completion') return nextDoc;
                    return {
                      ...nextDoc,
                      taskGroups: {
                        ...nextDoc.taskGroups,
                        [group.taskGroupId]: {
                          ...g,
                          rows: g.rows.map((r) =>
                            r.rowId === row.rowId
                              ? { ...r, template: `${r.template} {{${interactionId}}}`.trim() }
                              : r,
                          ),
                        },
                      },
                    };
                  })
                }
              >
                + Insert Blank
              </button>
              {group.rows.length > 1 && (
                <button
                  type="button"
                  className="lisv2-studio-btn lisv2-studio-btn-danger"
                  aria-label="Remove form row"
                  onClick={() =>
                    onPatchDocument((current) => {
                      const g = current.taskGroups[group.taskGroupId];
                      if (!g || g.taskType !== 'form-completion') return current;
                      const nextDoc = {
                        ...current,
                        taskGroups: {
                          ...current.taskGroups,
                          [group.taskGroupId]: {
                            ...g,
                            rows: g.rows.filter((r) => r.rowId !== row.rowId),
                          },
                        },
                      };
                      return pruneOrphanedTemplateInteractions(nextDoc, group.taskGroupId);
                    })
                  }
                >
                  Remove
                </button>
              )}
            </div>
          ))}

          <div>
            <button
              type="button"
              className="lisv2-studio-btn"
              onClick={() =>
                onPatchDocument((current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (!g || g.taskType !== 'form-completion') return current;
                  return {
                    ...current,
                    taskGroups: {
                      ...current.taskGroups,
                      [group.taskGroupId]: {
                        ...g,
                        rows: [...g.rows, { rowId: nextStudioId('row'), label: 'Field', template: '' }],
                      },
                    },
                  };
                })
              }
            >
              + Add Row
            </button>
          </div>
          {renderGroupAnswerKeys()}
        </div>
      );

    case 'note-completion':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div className="lisv2-studio-field">
            <label>Notes Title</label>
            <input
              type="text"
              className="lisv2-studio-input"
              value={group.notesTitle}
              onChange={(e) => {
                const val = e.target.value;
                onPatchDocument((current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (!g || g.taskType !== 'note-completion') return current;
                  return {
                    ...current,
                    taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, notesTitle: val } },
                  };
                });
              }}
            />
          </div>

          {group.blocks.map((block) => (
            <div key={block.blockId} className="lisv2-studio-row">
              <select
                className="lisv2-studio-select"
                style={{ width: '130px' }}
                value={block.kind}
                onChange={(e) => {
                  const val = e.target.value as 'heading' | 'subheading' | 'bullet';
                  onPatchDocument((current) => {
                    const g = current.taskGroups[group.taskGroupId];
                    if (!g || g.taskType !== 'note-completion') return current;
                    return {
                      ...current,
                      taskGroups: {
                        ...current.taskGroups,
                        [group.taskGroupId]: {
                          ...g,
                          blocks: g.blocks.map((b) =>
                            b.blockId === block.blockId ? { ...b, kind: val } : b,
                          ),
                        },
                      },
                    };
                  });
                }}
              >
                <option value="heading">Heading</option>
                <option value="subheading">Subheading</option>
                <option value="bullet">Bullet</option>
              </select>
              <input
                type="text"
                className="lisv2-studio-input"
                style={{ flex: 1 }}
                value={block.template}
                onChange={(e) => {
                  const val = e.target.value;
                  onPatchDocument((current) => {
                    const g = current.taskGroups[group.taskGroupId];
                    if (!g || g.taskType !== 'note-completion') return current;
                    return {
                      ...current,
                      taskGroups: {
                        ...current.taskGroups,
                        [group.taskGroupId]: {
                          ...g,
                          blocks: g.blocks.map((b) =>
                            b.blockId === block.blockId ? { ...b, template: val } : b,
                          ),
                        },
                      },
                    };
                  });
                }}
              />
              {block.kind === 'bullet' && (
                <button
                  type="button"
                  className="lisv2-studio-btn"
                  onClick={() =>
                    onPatchDocument((current) => {
                      const { doc: nextDoc, interactionId } = insertBlankIntoDocument(
                        current,
                        group.taskGroupId,
                        group.partId,
                      );
                      const g = nextDoc.taskGroups[group.taskGroupId];
                      if (!g || g.taskType !== 'note-completion') return nextDoc;
                      return {
                        ...nextDoc,
                        taskGroups: {
                          ...nextDoc.taskGroups,
                          [group.taskGroupId]: {
                            ...g,
                            blocks: g.blocks.map((b) =>
                              b.blockId === block.blockId
                                ? { ...b, template: `${b.template} {{${interactionId}}}`.trim() }
                                : b,
                            ),
                          },
                        },
                      };
                    })
                  }
                  >
                    + Insert Blank
                  </button>
                )}
                {group.blocks.length > 1 && (
                  <button
                    type="button"
                    className="lisv2-studio-btn lisv2-studio-btn-danger"
                    aria-label="Remove note line"
                    onClick={() =>
                      onPatchDocument((current) => {
                        const g = current.taskGroups[group.taskGroupId];
                        if (!g || g.taskType !== 'note-completion') return current;
                        const nextDoc = {
                          ...current,
                          taskGroups: {
                            ...current.taskGroups,
                            [group.taskGroupId]: {
                              ...g,
                              blocks: g.blocks.filter((b) => b.blockId !== block.blockId),
                            },
                          },
                        };
                        return pruneOrphanedTemplateInteractions(nextDoc, group.taskGroupId);
                      })
                    }
                  >
                    Remove
                  </button>
                )}
            </div>
          ))}

          <div>
            <button
              type="button"
              className="lisv2-studio-btn"
              onClick={() =>
                onPatchDocument((current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (!g || g.taskType !== 'note-completion') return current;
                  return {
                    ...current,
                    taskGroups: {
                      ...current.taskGroups,
                      [group.taskGroupId]: {
                        ...g,
                        blocks: [
                          ...g.blocks,
                          { blockId: nextStudioId('blk'), kind: 'bullet', indent: 1, template: '' },
                        ],
                      },
                    },
                  };
                })
              }
            >
              + Add Bullet Line
            </button>
          </div>
          {renderGroupAnswerKeys()}
        </div>
      );

    case 'table-completion': {
      const colCount = group.rows[0]?.length ?? 2;
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
            <div className="lisv2-studio-field" style={{ flex: 1 }}>
              <label>Table Title</label>
              <input
                type="text"
                className="lisv2-studio-input"
                value={group.tableTitle}
                onChange={(e) => {
                  const val = e.target.value;
                  onPatchDocument((current) => {
                    const g = current.taskGroups[group.taskGroupId];
                    if (!g || g.taskType !== 'table-completion') return current;
                    return {
                      ...current,
                      taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, tableTitle: val } },
                    };
                  });
                }}
              />
            </div>
            <div className="lisv2-studio-row" style={{ marginTop: '1rem' }}>
              <button
                type="button"
                className="lisv2-studio-btn"
                onClick={() =>
                  onPatchDocument((current) => {
                    const g = current.taskGroups[group.taskGroupId];
                    if (!g || g.taskType !== 'table-completion') return current;
                    const newRow = Array.from({ length: colCount }, () => ({
                      cellId: nextStudioId('cell'),
                      role: 'body' as const,
                      rowSpan: 1,
                      colSpan: 1,
                      template: '',
                    }));
                    return {
                      ...current,
                      taskGroups: {
                        ...current.taskGroups,
                        [group.taskGroupId]: { ...g, rows: [...g.rows, newRow] },
                      },
                    };
                  })
                }
              >
                + Add Row
              </button>
              <button
                type="button"
                className="lisv2-studio-btn"
                onClick={() =>
                  onPatchDocument((current) => {
                    const g = current.taskGroups[group.taskGroupId];
                    if (!g || g.taskType !== 'table-completion') return current;
                    return {
                      ...current,
                      taskGroups: {
                        ...current.taskGroups,
                        [group.taskGroupId]: {
                          ...g,
                          rows: g.rows.map((r, rIdx) => [
                            ...r,
                            {
                              cellId: nextStudioId('cell'),
                              role: rIdx === 0 ? ('header' as const) : ('body' as const),
                              rowSpan: 1,
                              colSpan: 1,
                              template: rIdx === 0 ? `Column ${r.length + 1}` : '',
                            },
                          ]),
                        },
                      },
                    };
                  })
                }
              >
                + Add Column
              </button>
              {group.rows.length > 1 && (
                <button
                  type="button"
                  className="lisv2-studio-btn lisv2-studio-btn-danger"
                  onClick={() =>
                    onPatchDocument((current) => {
                      const g = current.taskGroups[group.taskGroupId];
                      if (!g || g.taskType !== 'table-completion' || g.rows.length <= 1) return current;
                      const nextDoc = {
                        ...current,
                        taskGroups: {
                          ...current.taskGroups,
                          [group.taskGroupId]: {
                            ...g,
                            rows: g.rows.slice(0, -1),
                          },
                        },
                      };
                      return pruneOrphanedTemplateInteractions(nextDoc, group.taskGroupId);
                    })
                  }
                >
                  Remove Row
                </button>
              )}
              {colCount > 1 && (
                <button
                  type="button"
                  className="lisv2-studio-btn lisv2-studio-btn-danger"
                  onClick={() =>
                    onPatchDocument((current) => {
                      const g = current.taskGroups[group.taskGroupId];
                      if (!g || g.taskType !== 'table-completion') return current;
                      const nextDoc = {
                        ...current,
                        taskGroups: {
                          ...current.taskGroups,
                          [group.taskGroupId]: {
                            ...g,
                            rows: g.rows.map((r) => (r.length > 1 ? r.slice(0, -1) : r)),
                          },
                        },
                      };
                      return pruneOrphanedTemplateInteractions(nextDoc, group.taskGroupId);
                    })
                  }
                >
                  Remove Column
                </button>
              )}
            </div>
          </div>

          <div className="lisv2-studio-table-wrap">
            <table className="lisv2-studio-table">
              <tbody>
                {group.rows.map((row, rIdx) => (
                  <tr key={`tr-${rIdx}`}>
                    {row.map((cell, cIdx) => {
                      const Tag = cell.role === 'header' ? 'th' : 'td';
                      return (
                        <Tag key={cell.cellId}>
                          <input
                            type="text"
                            className="lisv2-studio-input"
                            aria-label={`Table row ${rIdx + 1} col ${cIdx + 1} cell`}
                            value={cell.template}
                            onChange={(e) => {
                              const val = e.target.value;
                              onPatchDocument((current) => {
                                const g = current.taskGroups[group.taskGroupId];
                                if (!g || g.taskType !== 'table-completion') return current;
                                return {
                                  ...current,
                                  taskGroups: {
                                    ...current.taskGroups,
                                    [group.taskGroupId]: {
                                      ...g,
                                      rows: g.rows.map((r) =>
                                        r.map((c) =>
                                          c.cellId === cell.cellId ? { ...c, template: val } : c,
                                        ),
                                      ),
                                    },
                                  },
                                };
                              });
                            }}
                          />
                          <div className="lisv2-studio-row" style={{ marginTop: '0.25rem', gap: '0.25rem' }}>
                            <button
                              type="button"
                              className="lisv2-studio-btn"
                              style={{ minHeight: '26px', fontSize: '0.75rem', padding: '0.125rem 0.375rem' }}
                              onClick={() =>
                                onPatchDocument((current) => {
                                  const { doc: nextDoc, interactionId } = insertBlankIntoDocument(
                                    current,
                                    group.taskGroupId,
                                    group.partId,
                                  );
                                  const g = nextDoc.taskGroups[group.taskGroupId];
                                  if (!g || g.taskType !== 'table-completion') return nextDoc;
                                  return {
                                    ...nextDoc,
                                    taskGroups: {
                                      ...nextDoc.taskGroups,
                                      [group.taskGroupId]: {
                                        ...g,
                                        rows: g.rows.map((r) =>
                                          r.map((c) =>
                                            c.cellId === cell.cellId
                                              ? {
                                                  ...c,
                                                  template: `${c.template} {{${interactionId}}}`.trim(),
                                                }
                                              : c,
                                          ),
                                        ),
                                      },
                                    },
                                  };
                                })
                              }
                            >
                              + Blank
                            </button>
                            <button
                              type="button"
                              className="lisv2-studio-btn"
                              style={{ minHeight: '26px', fontSize: '0.75rem', padding: '0.125rem 0.375rem' }}
                              aria-label={`Toggle header role row ${rIdx + 1} col ${cIdx + 1}`}
                              onClick={() =>
                                onPatchDocument((current) => {
                                  const g = current.taskGroups[group.taskGroupId];
                                  if (!g || g.taskType !== 'table-completion') return current;
                                  const nextRole: 'header' | 'body' =
                                    cell.role === 'header' ? 'body' : 'header';
                                  return {
                                    ...current,
                                    taskGroups: {
                                      ...current.taskGroups,
                                      [group.taskGroupId]: {
                                        ...g,
                                        rows: g.rows.map((r) =>
                                          r.map((c) =>
                                            c.cellId === cell.cellId ? { ...c, role: nextRole } : c,
                                          ),
                                        ),
                                      },
                                    },
                                  };
                                })
                              }
                            >
                              {cell.role === 'header' ? 'Header' : 'Body'}
                            </button>
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', fontSize: '0.7rem' }}>
                              R
                              <input
                                type="number"
                                min={1}
                                max={6}
                                aria-label={`Row span row ${rIdx + 1} col ${cIdx + 1}`}
                                className="lisv2-studio-input"
                                style={{ width: '42px', padding: '0.125rem 0.25rem', fontSize: '0.75rem' }}
                                value={cell.rowSpan}
                                onChange={(e) => {
                                  const nextSpan = Math.max(1, Math.min(6, Number(e.target.value) || 1));
                                  onPatchDocument((current) => {
                                    const g = current.taskGroups[group.taskGroupId];
                                    if (!g || g.taskType !== 'table-completion') return current;
                                    return {
                                      ...current,
                                      taskGroups: {
                                        ...current.taskGroups,
                                        [group.taskGroupId]: {
                                          ...g,
                                          rows: g.rows.map((r) =>
                                            r.map((c) =>
                                              c.cellId === cell.cellId ? { ...c, rowSpan: nextSpan } : c,
                                            ),
                                          ),
                                        },
                                      },
                                    };
                                  });
                                }}
                              />
                            </label>
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', fontSize: '0.7rem' }}>
                              C
                              <input
                                type="number"
                                min={1}
                                max={6}
                                aria-label={`Col span row ${rIdx + 1} col ${cIdx + 1}`}
                                className="lisv2-studio-input"
                                style={{ width: '42px', padding: '0.125rem 0.25rem', fontSize: '0.75rem' }}
                                value={cell.colSpan}
                                onChange={(e) => {
                                  const nextSpan = Math.max(1, Math.min(6, Number(e.target.value) || 1));
                                  onPatchDocument((current) => {
                                    const g = current.taskGroups[group.taskGroupId];
                                    if (!g || g.taskType !== 'table-completion') return current;
                                    return {
                                      ...current,
                                      taskGroups: {
                                        ...current.taskGroups,
                                        [group.taskGroupId]: {
                                          ...g,
                                          rows: g.rows.map((r) =>
                                            r.map((c) =>
                                              c.cellId === cell.cellId ? { ...c, colSpan: nextSpan } : c,
                                            ),
                                          ),
                                        },
                                      },
                                    };
                                  });
                                }}
                              />
                            </label>
                          </div>
                        </Tag>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {renderGroupAnswerKeys()}
        </div>
      );
    }

    case 'sentence-completion':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {group.items.map((item) => {
            const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
            return (
              <div key={item.interactionId} data-interaction-id={item.interactionId} tabIndex={-1} className="lisv2-studio-row">
                <span className="lisv2-studio-range-badge">Q{qLabel}</span>
                <input
                  type="text"
                  className="lisv2-studio-input"
                  style={{ flex: 1 }}
                  value={item.template}
                  onChange={(e) => {
                    const val = e.target.value;
                    onPatchDocument((current) => {
                      const g = current.taskGroups[group.taskGroupId];
                      if (!g || g.taskType !== 'sentence-completion') return current;
                      return {
                        ...current,
                        taskGroups: {
                          ...current.taskGroups,
                          [group.taskGroupId]: {
                            ...g,
                            items: g.items.map((entry) =>
                              entry.interactionId === item.interactionId
                                ? { ...entry, template: val }
                                : entry,
                            ),
                          },
                        },
                      };
                    });
                  }}
                />
              </div>
            );
          })}
          <div>
            <button
              type="button"
              className="lisv2-studio-btn"
              onClick={() =>
                onPatchDocument((current) => {
                  const { doc: nextDoc, interactionId } = insertBlankIntoDocument(
                    current,
                    group.taskGroupId,
                    group.partId,
                  );
                  const g = nextDoc.taskGroups[group.taskGroupId];
                  if (!g || g.taskType !== 'sentence-completion') return nextDoc;
                  return {
                    ...nextDoc,
                    taskGroups: {
                      ...nextDoc.taskGroups,
                      [group.taskGroupId]: {
                        ...g,
                        items: [...g.items, { interactionId, template: `New sentence {{${interactionId}}}.` }],
                      },
                    },
                  };
                })
              }
            >
              + Add Sentence
            </button>
          </div>
          {renderGroupAnswerKeys()}
        </div>
      );

    case 'summary-completion-text':
    case 'summary-completion-list':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div className="lisv2-studio-field">
            <label>Summary Title</label>
            <input
              type="text"
              className="lisv2-studio-input"
              value={group.summaryTitle}
              onChange={(e) => {
                const val = e.target.value;
                onPatchDocument((current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (
                    !g ||
                    (g.taskType !== 'summary-completion-text' &&
                      g.taskType !== 'summary-completion-list')
                  ) {
                    return current;
                  }
                  return {
                    ...current,
                    taskGroups: {
                      ...current.taskGroups,
                      [group.taskGroupId]: { ...g, summaryTitle: val },
                    },
                  };
                });
              }}
            />
          </div>

          {group.paragraphs.map((para, pIdx) => (
            <div key={pIdx} className="lisv2-studio-subcard">
              <textarea
                rows={3}
                className="lisv2-studio-textarea"
                value={para}
                onChange={(e) => {
                  const val = e.target.value;
                  onPatchDocument((current) => {
                    const g = current.taskGroups[group.taskGroupId];
                    if (
                      !g ||
                      (g.taskType !== 'summary-completion-text' &&
                        g.taskType !== 'summary-completion-list')
                    ) {
                      return current;
                    }
                    return {
                      ...current,
                      taskGroups: {
                        ...current.taskGroups,
                        [group.taskGroupId]: {
                          ...g,
                          paragraphs: g.paragraphs.map((p, idx) => (idx === pIdx ? val : p)),
                        },
                      },
                    };
                  });
                }}
              />
              <div>
                <button
                  type="button"
                  className="lisv2-studio-btn"
                  onClick={() =>
                    onPatchDocument((current) => {
                      const { doc: nextDoc, interactionId } = insertBlankIntoDocument(
                        current,
                        group.taskGroupId,
                        group.partId,
                        optionSet?.optionSetId,
                      );
                      const g = nextDoc.taskGroups[group.taskGroupId];
                      if (
                        !g ||
                        (g.taskType !== 'summary-completion-text' &&
                          g.taskType !== 'summary-completion-list')
                      ) {
                        return nextDoc;
                      }
                      return {
                        ...nextDoc,
                        taskGroups: {
                          ...nextDoc.taskGroups,
                          [group.taskGroupId]: {
                            ...g,
                            paragraphs: g.paragraphs.map((p, idx) =>
                              idx === pIdx ? `${p} {{${interactionId}}}`.trim() : p,
                            ),
                          },
                        },
                      };
                    })
                  }
                >
                  + Insert Blank
                </button>
              </div>
            </div>
          ))}
          {renderOptionBankControls()}
          {renderGroupAnswerKeys()}
        </div>
      );

    case 'flowchart-completion-text':
    case 'flowchart-completion-list':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div className="lisv2-studio-field">
            <label>Flow-Chart Title</label>
            <input
              type="text"
              className="lisv2-studio-input"
              value={group.flowchartTitle}
              onChange={(e) => {
                const val = e.target.value;
                onPatchDocument((current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (
                    !g ||
                    (g.taskType !== 'flowchart-completion-text' &&
                      g.taskType !== 'flowchart-completion-list')
                  ) {
                    return current;
                  }
                  return {
                    ...current,
                    taskGroups: {
                      ...current.taskGroups,
                      [group.taskGroupId]: { ...g, flowchartTitle: val },
                    },
                  };
                });
              }}
            />
          </div>

          {group.steps.map((step, sIdx) => (
            <div key={step.stepId} className="lisv2-studio-subcard">
              <div className="lisv2-studio-row" style={{ justifyContent: 'space-between' }}>
                <strong style={{ fontSize: '0.8125rem' }}>Step {sIdx + 1}</strong>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.75rem' }}>
                  <input
                    type="checkbox"
                    checked={step.isContextOnly}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      onPatchDocument((current) => {
                        const g = current.taskGroups[group.taskGroupId];
                        if (
                          !g ||
                          (g.taskType !== 'flowchart-completion-text' &&
                            g.taskType !== 'flowchart-completion-list')
                        ) {
                          return current;
                        }
                        return {
                          ...current,
                          taskGroups: {
                            ...current.taskGroups,
                            [group.taskGroupId]: {
                              ...g,
                              steps: g.steps.map((s) =>
                                s.stepId === step.stepId ? { ...s, isContextOnly: checked } : s,
                              ),
                            },
                          },
                        };
                      });
                    }}
                  />
                  Context-only step
                </label>
              </div>
              <div className="lisv2-studio-row">
                <input
                  type="text"
                  className="lisv2-studio-input"
                  style={{ flex: 1 }}
                  value={step.template}
                  onChange={(e) => {
                    const val = e.target.value;
                    onPatchDocument((current) => {
                      const g = current.taskGroups[group.taskGroupId];
                      if (
                        !g ||
                        (g.taskType !== 'flowchart-completion-text' &&
                          g.taskType !== 'flowchart-completion-list')
                      ) {
                        return current;
                      }
                      return {
                        ...current,
                        taskGroups: {
                          ...current.taskGroups,
                          [group.taskGroupId]: {
                            ...g,
                            steps: g.steps.map((s) =>
                              s.stepId === step.stepId ? { ...s, template: val } : s,
                            ),
                          },
                        },
                      };
                    });
                  }}
                />
                {!step.isContextOnly && (
                  <button
                    type="button"
                    className="lisv2-studio-btn"
                    onClick={() =>
                      onPatchDocument((current) => {
                        const { doc: nextDoc, interactionId } = insertBlankIntoDocument(
                          current,
                          group.taskGroupId,
                          group.partId,
                          optionSet?.optionSetId,
                        );
                        const g = nextDoc.taskGroups[group.taskGroupId];
                        if (
                          !g ||
                          (g.taskType !== 'flowchart-completion-text' &&
                            g.taskType !== 'flowchart-completion-list')
                        ) {
                          return nextDoc;
                        }
                        return {
                          ...nextDoc,
                          taskGroups: {
                            ...nextDoc.taskGroups,
                            [group.taskGroupId]: {
                              ...g,
                              steps: g.steps.map((s) =>
                                s.stepId === step.stepId
                                  ? { ...s, template: `${s.template} {{${interactionId}}}`.trim() }
                                  : s,
                              ),
                            },
                          },
                        };
                      })
                    }
                  >
                    + Insert Blank
                  </button>
                )}
                {group.steps.length > 1 && (
                  <button
                    type="button"
                    className="lisv2-studio-btn lisv2-studio-btn-danger"
                    aria-label="Remove flowchart step"
                    onClick={() =>
                      onPatchDocument((current) => {
                        const g = current.taskGroups[group.taskGroupId];
                        if (
                          !g ||
                          (g.taskType !== 'flowchart-completion-text' &&
                            g.taskType !== 'flowchart-completion-list')
                        ) {
                          return current;
                        }
                        const nextDoc = {
                          ...current,
                          taskGroups: {
                            ...current.taskGroups,
                            [group.taskGroupId]: {
                              ...g,
                              steps: g.steps.filter((s) => s.stepId !== step.stepId),
                            },
                          },
                        };
                        return pruneOrphanedTemplateInteractions(nextDoc, group.taskGroupId);
                      })
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          ))}

          <div>
            <button
              type="button"
              className="lisv2-studio-btn"
              onClick={() =>
                onPatchDocument((current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (
                    !g ||
                    (g.taskType !== 'flowchart-completion-text' &&
                      g.taskType !== 'flowchart-completion-list')
                  ) {
                    return current;
                  }
                  return {
                    ...current,
                    taskGroups: {
                      ...current.taskGroups,
                      [group.taskGroupId]: {
                        ...g,
                        steps: [
                          ...g.steps,
                          { stepId: nextStudioId('step'), isContextOnly: false, template: '' },
                        ],
                      },
                    },
                  };
                })
              }
            >
              + Add Step
            </button>
          </div>
          {renderOptionBankControls()}
          {renderGroupAnswerKeys()}
        </div>
      );
  }
};

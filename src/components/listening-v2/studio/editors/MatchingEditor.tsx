import React, { useMemo } from 'react';
import { toast } from '../../../modern';
import type { ListeningV2MatchingGroup } from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import { findOptionReuseConflicts } from '../../../../services/listening-v2/listeningV2OptionReuse';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { nextStudioId, updateOptionSetWithAnswerRemap } from '../listeningV2StudioFactories';
import { appendReuseInstructionIfMissing, OptionBankPanel } from '../primitives';
import { formatRemovedQuestionsToast, isInteractionOwnedByGroup, moveArrayItem } from './completionEditorHelpers';
import { MatchingMatrixTable } from './MatchingMatrixTable';
import './choiceMatchingVisualEditors.css';

export const MatchingEditor: React.FC<ListeningV2StudioEditorProps<ListeningV2MatchingGroup>> = ({
  group,
  doc,
  numbering,
  onPatchDocument,
  editingLocked = false,
}) => {
  const optSet = doc.optionSets[group.optionSetId];

  const reuseConflict = useMemo(() => {
    if (group.allowReuse) {
      return { hasConflict: false, conflictingIds: [] as string[], conflictingLabels: [] as string[] };
    }
    return findOptionReuseConflicts(
      group.items.map((item) => ({
        id: item.interactionId,
        acceptedLabels: doc.interactions[item.interactionId]?.scoringRule.acceptedAnswers ?? [],
      })),
    );
  }, [group.allowReuse, group.items, doc.interactions]);

  const handleToggleReuse = (nextAllowReuse: boolean, nextInstructions?: string) => {
    if (editingLocked) return;
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'matching') return current;
      mutated = true;
      return {
        ...current,
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: { ...g, allowReuse: nextAllowReuse, ...(nextInstructions !== undefined ? { instructions: nextInstructions } : {}) },
        },
      };
    }, { label: nextAllowReuse ? 'Enabled option reuse' : 'Disabled option reuse' });
    if (applied === false || !mutated) return;
    toast.info(nextAllowReuse ? 'Allowed option reuse · Ctrl+Z to undo' : 'Disabled option reuse · Ctrl+Z to undo');
  };

  const addItem = () => {
    if (editingLocked) return;
    const iId = nextStudioId('int');
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'matching') return current;
      mutated = true;
      return {
        ...current,
        interactions: {
          ...current.interactions,
          [iId]: { interactionId: iId, taskGroupId: group.taskGroupId, partId: group.partId, optionSetId: group.optionSetId, scoringRule: { acceptedAnswers: [] } },
        },
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: { ...g, items: [...g.items, { interactionId: iId, prompt: 'New item' }], interactionIds: [...g.interactionIds, iId] },
        },
      };
    }, { label: 'Added matching item' });
    if (applied !== false && mutated) toast.info('Added matching item');
  };

  const moveItem = (index: number, direction: -1 | 1) => {
    if (editingLocked) return;
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'matching') return current;
      const nextItems = moveArrayItem(g.items, index, direction);
      if (!nextItems) return current;
      mutated = true;
      return {
        ...current,
        taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, items: nextItems, interactionIds: nextItems.map((i) => i.interactionId) } },
      };
    }, { label: 'Reordered matching items' });
    if (applied !== false && mutated) toast.info('Reordered items');
  };

  const removeItem = (interactionId: string) => {
    if (editingLocked || group.items.length <= 1) return;
    let mutated = false;
    let removedNums: readonly number[] = [];
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'matching' || g.items.length <= 1) return current;
      if (!isInteractionOwnedByGroup(current, group.taskGroupId, interactionId)) return current;
      removedNums = deriveListeningV2Numbers(current).byInteractionId[interactionId]?.numbers ?? [];
      mutated = true;
      const nextInts = { ...current.interactions };
      delete nextInts[interactionId];
      const nextItems = g.items.filter((i) => i.interactionId !== interactionId);
      return {
        ...current,
        interactions: nextInts,
        taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, items: nextItems, interactionIds: nextItems.map((i) => i.interactionId) } },
      };
    }, { label: 'Removed matching item' });
    if (applied !== false && mutated) toast.info(formatRemovedQuestionsToast(removedNums));
  };

  const selectKey = (interactionId: string, qLabel: string, label: string) => {
    if (editingLocked) return;
    onPatchDocument((current) => {
      if (!isInteractionOwnedByGroup(current, group.taskGroupId, interactionId)) return current;
      const cur = current.interactions[interactionId]!;
      return { ...current, interactions: { ...current.interactions, [interactionId]: { ...cur, scoringRule: { ...cur.scoringRule, acceptedAnswers: [label] } } } };
    }, { label: `Set Q${qLabel} key to ${label}` });
  };

  const updateItemPrompt = (interactionId: string, val: string) => {
    onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'matching') return current;
      return {
        ...current,
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: { ...g, items: g.items.map((entry) => entry.interactionId === interactionId ? { ...entry, prompt: val } : entry) },
        },
      };
    }, { label: 'Edited matching item prompt', coalesceKey: `match:${interactionId}:prompt` });
  };

  return (
    <div className="lisv2-studio-m3-editor" data-testid="lisv2-matching-editor">
      <div className="lisv2-studio-m3-controls">
        <div className="lisv2-studio-field" style={{ flex: 1, minWidth: '180px' }}>
          <label>Option Bank Title</label>
          <input type="text" className="lisv2-studio-input" aria-label="Option Bank Title" disabled={editingLocked} value={group.optionBankTitle} onChange={(e) => {
            const val = e.target.value;
            onPatchDocument((current) => {
              const g = current.taskGroups[group.taskGroupId];
              return !g || g.taskType !== 'matching' ? current : { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, optionBankTitle: val } } };
            }, { label: 'Edited option bank title', coalesceKey: `group:${group.taskGroupId}:bankTitle` });
          }} />
        </div>
        <div className="lisv2-studio-field" style={{ width: '190px' }}>
          <label>Student Layout</label>
          <select className="lisv2-studio-select" aria-label="Matching layout" disabled={editingLocked} value={group.layout} onChange={(e) => {
            const val = e.target.value as 'drag-bank' | 'radio-matrix';
            onPatchDocument((current) => {
              const g = current.taskGroups[group.taskGroupId];
              return !g || g.taskType !== 'matching' ? current : { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, layout: val } } };
            }, { label: `Switched matching layout to ${val}` });
          }}>
            <option value="drag-bank">Drag option bank</option>
            <option value="radio-matrix">Radio grid</option>
          </select>
        </div>
      </div>

      {reuseConflict.hasConflict && (
        <div role="status" className="lisv2-prim-warning-box">
          <div className="lisv2-prim-warning-text">Duplicate option key ({reuseConflict.conflictingLabels.join(', ')}) while option reuse is off.</div>
          <div className="lisv2-prim-warning-actions">
            <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-primary" disabled={editingLocked} onClick={() => handleToggleReuse(true, appendReuseInstructionIfMissing(group.instructions))}>
              Allow reuse
            </button>
          </div>
        </div>
      )}

      {optSet && (
        <OptionBankPanel
          title={group.optionBankTitle || 'Option Bank'} optionSet={optSet} allowReuse={group.allowReuse}
          groupInstructions={group.instructions} disabled={editingLocked} onToggleAllowReuse={handleToggleReuse}
          onChange={(nextOpt, labelRemap, meta) => {
            if (editingLocked) return;
            const kind = meta?.kind ?? (!labelRemap ? 'text' : 'reorder');
            let mutated = false;
            const applied = onPatchDocument((current) => {
              const next = updateOptionSetWithAnswerRemap(current, optSet.optionSetId, nextOpt, labelRemap);
              if (next !== current) mutated = true;
              return next;
            }, kind === 'text' ? { label: 'Edited option text', coalesceKey: `opt:${optSet.optionSetId}:${meta?.label ?? 'text'}` } : { label: kind === 'add' ? 'Added option' : kind === 'remove' ? 'Removed option' : 'Reordered options' });
            if (applied === false || !mutated) return;
            if (kind === 'add') toast.info(`Added option ${meta?.label ?? ''}`.trim());
            else if (kind === 'remove') toast.info(`Removed option ${meta?.label ?? ''} · Ctrl+Z to undo`.trim());
            else if (kind === 'reorder') toast.info('Reordered options · Ctrl+Z to undo');
          }}
        />
      )}

      <div className="lisv2-studio-m3-card">
        <div className="lisv2-studio-m3-item-header">
          <strong className="lisv2-prim-panel-title">Items to Match</strong>
          <button type="button" className="lisv2-studio-btn" disabled={editingLocked} onClick={addItem}>+ Add item</button>
        </div>

        {group.layout === 'radio-matrix' && optSet ? (
          <MatchingMatrixTable
            doc={doc} group={group} optionSet={optSet} numbering={numbering}
            conflictingIds={reuseConflict.conflictingIds} editingLocked={editingLocked}
            onPromptChange={updateItemPrompt} onSelectKey={selectKey} onMoveItem={moveItem} onRemoveItem={removeItem}
          />
        ) : (
          group.items.map((item, idx) => {
            const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
            const key = doc.interactions[item.interactionId]?.scoringRule.acceptedAnswers?.[0]?.toUpperCase() ?? '';
            const isConflicting = reuseConflict.conflictingIds.includes(item.interactionId);
            return (
              <div key={item.interactionId} data-interaction-id={item.interactionId} tabIndex={-1} className="lisv2-studio-m3-item">
                <div className="lisv2-studio-m3-item-header">
                  <div className="lisv2-studio-row" style={{ flex: 1 }}>
                    <span className="lisv2-studio-range-badge">Q{qLabel}</span>
                    <input type="text" className="lisv2-studio-input" style={{ flex: 1 }} aria-label={`Question ${qLabel} item prompt`} disabled={editingLocked} value={item.prompt} onChange={(e) => updateItemPrompt(item.interactionId, e.target.value)} />
                  </div>
                  <div className="lisv2-studio-m3-actions">
                    <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Move Q${qLabel} up`} disabled={editingLocked || idx === 0} onClick={() => moveItem(idx, -1)}>↑</button>
                    <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" aria-label={`Move Q${qLabel} down`} disabled={editingLocked || idx === group.items.length - 1} onClick={() => moveItem(idx, 1)}>↓</button>
                    <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-danger" aria-label={`Remove Q${qLabel}`} disabled={editingLocked || group.items.length <= 1} onClick={() => removeItem(item.interactionId)}>Remove</button>
                  </div>
                </div>
                {optSet && (
                  <div className="lisv2-studio-key-pills" role="group" aria-label={`Q${qLabel} answer letter`}>
                    {optSet.items.map((opt) => {
                      const selected = key === opt.label.toUpperCase();
                      return (
                        <button key={opt.label} type="button" className={`lisv2-studio-key-pill${selected ? ' is-selected' : ''}${selected && isConflicting ? ' is-conflict' : ''}`} aria-pressed={selected} disabled={editingLocked} onClick={() => selectKey(item.interactionId, qLabel, opt.label)}>
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

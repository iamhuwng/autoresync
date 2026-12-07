import React, { useEffect, useState } from 'react';
import { toast } from '../../../modern';
import type { ListeningV2MultipleSelectGroup } from '../../../../types/listeningV2.types';
import { setMultipleSelectLimit } from '../../../../services/listening-v2/listeningV2StudioMutations';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { updateOptionSetWithAnswerRemap } from '../listeningV2StudioFactories';
import { OptionBankPanel, VisualImagePopover } from '../primitives';
import { isInteractionOwnedByGroup } from './completionEditorHelpers';
import './choiceMatchingVisualEditors.css';

interface ActiveOptionImageTarget {
  readonly optionIndex: number;
  readonly optionLabel: string;
  readonly anchorEl: HTMLElement | null;
}

export const MultipleSelectEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2MultipleSelectGroup>
> = ({ group, doc, numbering, onPatchDocument, editingLocked = false }) => {
  const [imageTarget, setImageTarget] = useState<ActiveOptionImageTarget | null>(null);

  useEffect(() => {
    if (editingLocked) setImageTarget(null);
  }, [editingLocked]);

  const interactionId = group.interactionIds[0] ?? group.interactionId;
  const qLabel = numbering.byInteractionId[interactionId]?.displayRange ?? '?';
  const optSet = doc.optionSets[group.optionSetId];
  const selectedKeys = new Set(
    (doc.interactions[interactionId]?.scoringRule.acceptedAnswers ?? [])
      .map((a) => a.trim().toUpperCase())
      .filter(Boolean),
  );

  const selectedCount = selectedKeys.size;
  const excessCount = Math.max(0, selectedCount - group.selectionLimit);
  const missingCount = Math.max(0, group.selectionLimit - selectedCount);

  const badgeTone = excessCount > 0 ? 'danger' : missingCount > 0 ? 'warn' : 'ok';
  const badgeText =
    excessCount > 0
      ? `${selectedCount} / ${group.selectionLimit} selected — uncheck ${excessCount} or switch limit`
      : missingCount > 0
        ? `${selectedCount} / ${group.selectionLimit} selected — select ${missingCount} more`
        : `${selectedCount} / ${group.selectionLimit} selected`;

  const toggleCorrectKey = (label: string) => {
    if (editingLocked) return;
    const upper = label.trim().toUpperCase();
    const next = new Set(selectedKeys);
    if (next.has(upper)) {
      next.delete(upper);
    } else if (next.size < group.selectionLimit) {
      next.add(upper);
    } else {
      return;
    }

    onPatchDocument(
      (current) => {
        if (!isInteractionOwnedByGroup(current, group.taskGroupId, interactionId)) return current;
        const cur = current.interactions[interactionId]!;
        return {
          ...current,
          interactions: {
            ...current.interactions,
            [interactionId]: {
              ...cur,
              scoringRule: { ...cur.scoringRule, acceptedAnswers: Array.from(next).sort() },
            },
          },
        };
      },
      { label: 'Updated multiple-select answer keys' },
    );
  };

  const handleLimitChange = (nextLimit: 2 | 3) => {
    if (editingLocked || nextLimit === group.selectionLimit) return;
    let mutated = false;
    const applied = onPatchDocument(
      (current) => {
        const next = setMultipleSelectLimit(current, group.taskGroupId, nextLimit);
        if (next !== current) mutated = true;
        return next;
      },
      { label: `Switched required selections to ${nextLimit}` },
    );
    if (applied === false || !mutated) return;
    toast.info(`Updated required selections to ${nextLimit} · Ctrl+Z to undo`);
  };

  const updateOptionImage = (optionIndex: number, imageUrl?: string) => {
    if (editingLocked || !optSet) return;
    let mutated = false;
    const applied = onPatchDocument(
      (current) => {
        const existing = current.optionSets[optSet.optionSetId];
        if (!existing || !existing.items[optionIndex]) return current;
        mutated = true;
        const nextItems = existing.items.map((item, idx) => {
          if (idx !== optionIndex) return item;
          if (!imageUrl) {
            const { imageUrl: _removed, ...rest } = item;
            return rest;
          }
          return { ...item, imageUrl };
        });
        return {
          ...current,
          optionSets: { ...current.optionSets, [optSet.optionSetId]: { ...existing, items: nextItems } },
        };
      },
      { label: imageUrl ? 'Attached option image' : 'Removed option image' },
    );
    if (applied === false || !mutated) return;
    toast.info(imageUrl ? 'Attached option image' : 'Removed option image · Ctrl+Z to undo');
  };

  const activeOptionItem = imageTarget ? optSet?.items[imageTarget.optionIndex] : undefined;

  return (
    <div
      data-interaction-id={interactionId}
      data-testid="lisv2-multiple-select-editor"
      tabIndex={-1}
      className="lisv2-studio-m3-editor"
    >
      <div className="lisv2-studio-m3-controls">
        <div className="lisv2-studio-field" style={{ flex: 1, minWidth: '200px' }}>
          <label>Question prompt (Questions {qLabel})</label>
          <input
            type="text"
            className="lisv2-studio-input"
            aria-label={`Question prompt (Questions ${qLabel})`}
            disabled={editingLocked}
            value={group.prompt}
            onChange={(e) => {
              const val = e.target.value;
              onPatchDocument(
                (current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (!g || g.taskType !== 'multiple-select') return current;
                  return {
                    ...current,
                    taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, prompt: val } },
                  };
                },
                { label: 'Edited multiple-select prompt', coalesceKey: `ms:${group.taskGroupId}:prompt` },
              );
            }}
          />
        </div>

        <div className="lisv2-studio-field" style={{ width: '190px' }}>
          <label>Required selections</label>
          <select
            className="lisv2-studio-select"
            aria-label="Required selections"
            disabled={editingLocked}
            value={group.selectionLimit}
            onChange={(e) => handleLimitChange(Number(e.target.value) as 2 | 3)}
          >
            <option value={2}>Select TWO (2 questions)</option>
            <option value={3}>Select THREE (3 questions)</option>
          </select>
        </div>
      </div>

      {optSet && (
        <>
          <OptionBankPanel
            title="Options"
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
                  aria-label={`${optItem.imageUrl ? 'Change' : 'Attach'} image for option ${optItem.label}`}
                  disabled={editingLocked}
                  onClick={(e) =>
                    setImageTarget({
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

          {!editingLocked && imageTarget && activeOptionItem && (
            <VisualImagePopover
              open
              title={`Option ${imageTarget.optionLabel} Image`}
              imageUrl={activeOptionItem.imageUrl ?? ''}
              disabled={editingLocked}
              restoreFocusTo={imageTarget.anchorEl}
              onClose={() => setImageTarget(null)}
              onApply={({ imageUrl }) => updateOptionImage(imageTarget.optionIndex, imageUrl)}
              onRemove={() => updateOptionImage(imageTarget.optionIndex, undefined)}
            />
          )}

          <div className="lisv2-studio-m3-card">
            <div className="lisv2-studio-m3-item-header">
              <strong className="lisv2-prim-panel-title">Correct Answers</strong>
              <span className="lisv2-studio-ms-badge" data-tone={badgeTone} role="status">
                {badgeText}
              </span>
            </div>
            <div className="lisv2-studio-key-pills" role="group" aria-label="Multiple select correct options">
              {optSet.items.map((opt) => {
                const checked = selectedKeys.has(opt.label.toUpperCase());
                const isExcess = checked && excessCount > 0;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    className={`lisv2-studio-key-pill${checked ? ' is-selected' : ''}${isExcess ? ' is-excess' : ''}`}
                    aria-label={`Correct option ${opt.label}`}
                    aria-pressed={checked}
                    disabled={editingLocked || (!checked && selectedCount >= group.selectionLimit)}
                    onClick={() => toggleCorrectKey(opt.label)}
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
};

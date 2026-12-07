import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../../modern';
import type { ListeningV2VisualLabellingGroup } from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import { findOptionReuseConflicts } from '../../../../services/listening-v2/listeningV2OptionReuse';
import { switchVisualLabellingPresentation } from '../../../../services/listening-v2/listeningV2StudioMutations';
import { applyRaiseGroupWordLimitRepair, applyTrimWordLimitRepair } from '../../../../services/listening-v2/listeningV2WordLimitRepair';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { nextStudioId, updateOptionSetWithAnswerRemap } from '../listeningV2StudioFactories';
import { appendReuseInstructionIfMissing, OptionBankPanel, VisualImagePopover } from '../primitives';
import { formatRemovedQuestionsToast, isInteractionOwnedByGroup, moveArrayItem } from './completionEditorHelpers';
import { VisualLabellingItemRow } from './VisualLabellingItemRow';
import { VisualLabellingStage } from './VisualLabellingStage';
import './choiceMatchingVisualEditors.css';

const clampPct = (value: number): number => Math.max(0, Math.min(100, Math.round(value)));

export const VisualLabellingEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2VisualLabellingGroup>
> = ({ group, doc, numbering, onPatchDocument, editingLocked = false, onFindInTranscript, onTrackAction }) => {
  const [activeItemId, setActiveItemId] = useState<string>(group.items[0]?.interactionId ?? '');
  const [imagePopoverOpen, setImagePopoverOpen] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imageBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (editingLocked) setImagePopoverOpen(false);
  }, [editingLocked]);

  const optSet = group.optionSetId ? doc.optionSets[group.optionSetId] : undefined;
  const allowReuse = group.allowReuse ?? false;
  const effectiveActiveId = group.items.some((i) => i.interactionId === activeItemId)
    ? activeItemId
    : (group.items[0]?.interactionId ?? '');

  const reuseConflict = useMemo(() => {
    if (group.presentation === 'text-entry' || allowReuse) {
      return { hasConflict: false, conflictingIds: [] as string[], conflictingLabels: [] as string[] };
    }
    return findOptionReuseConflicts(
      group.items.map((item) => ({
        id: item.interactionId,
        acceptedLabels: doc.interactions[item.interactionId]?.scoringRule.acceptedAnswers ?? [],
      })),
    );
  }, [group.presentation, group.items, allowReuse, doc.interactions]);

  const placePin = (targetId: string, x: number, y: number, announce = false) => {
    if (editingLocked || group.presentation !== 'hotspot-drag') return;
    const nx = clampPct(x);
    const ny = clampPct(y);
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'visual-labelling') return current;
      mutated = true;
      return {
        ...current,
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            items: g.items.map((item) => (item.interactionId === targetId ? { ...item, hotspot: { x: nx, y: ny } } : item)),
          },
        },
      };
    }, { label: 'Positioned visual hotspot' });
    if (applied === false || !mutated || !announce) return;
    toast.info(`Placed Q${numbering.byInteractionId[targetId]?.displayRange ?? '?'} at (${nx}%, ${ny}%)`);
  };

  const handleSwitchPresentation = (nextPresentation: ListeningV2VisualLabellingGroup['presentation']) => {
    if (editingLocked || nextPresentation === group.presentation) return;
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const next = switchVisualLabellingPresentation(current, group.taskGroupId, nextPresentation, {
        createOptionSetId: () => nextStudioId('opt'),
      });
      if (next !== current) mutated = true;
      return next;
    }, { label: `Switched visual mode to ${nextPresentation}` });
    if (applied === false || !mutated) return;
    onTrackAction?.('listeningV2StudioCompletionItemMutate', {
      taskType: group.taskType, taskGroupId: group.taskGroupId, operation: 'switch-presentation', nextPresentation,
    });
    toast.info(`Switched visual labelling to ${nextPresentation} · Ctrl+Z to undo`);
  };

  const handleToggleReuse = (nextAllowReuse: boolean, nextInstructions?: string) => {
    if (editingLocked) return;
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'visual-labelling') return current;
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
      if (!g || g.taskType !== 'visual-labelling') return current;
      mutated = true;
      const isText = g.presentation === 'text-entry';
      return {
        ...current,
        interactions: {
          ...current.interactions,
          [iId]: {
            interactionId: iId, taskGroupId: group.taskGroupId, partId: group.partId,
            ...(g.optionSetId && !isText ? { optionSetId: g.optionSetId } : {}),
            scoringRule: { acceptedAnswers: isText ? [''] : [], ...(isText ? { caseSensitive: false, allowThousandsNormalization: true } : {}) },
          },
        },
        taskGroups: {
          ...current.taskGroups,
          [group.taskGroupId]: {
            ...g,
            items: [...g.items, { interactionId: iId, label: `Location ${g.items.length + 1}`, hotspot: { x: 50, y: 50 } }],
            interactionIds: [...g.interactionIds, iId],
          },
        },
      };
    }, { label: 'Added visual location' });
    if (applied === false || !mutated) return;
    setActiveItemId(iId);
    toast.info('Added location');
  };

  const moveItem = (index: number, direction: -1 | 1) => {
    if (editingLocked) return;
    let mutated = false;
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'visual-labelling') return current;
      const nextItems = moveArrayItem(g.items, index, direction);
      if (!nextItems) return current;
      mutated = true;
      return {
        ...current,
        taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, items: nextItems, interactionIds: nextItems.map((i) => i.interactionId) } },
      };
    }, { label: 'Reordered visual locations' });
    if (applied !== false && mutated) toast.info('Reordered locations');
  };

  const removeItem = (interactionId: string) => {
    if (editingLocked || group.items.length <= 1) return;
    let mutated = false;
    let removedNums: readonly number[] = [];
    const applied = onPatchDocument((current) => {
      const g = current.taskGroups[group.taskGroupId];
      if (!g || g.taskType !== 'visual-labelling' || g.items.length <= 1) return current;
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
    }, { label: 'Removed visual location' });
    if (applied !== false && mutated) toast.info(formatRemovedQuestionsToast(removedNums));
  };

  return (
    <div className="lisv2-studio-m3-editor" data-testid="lisv2-visual-labelling-editor">
      <div className="lisv2-studio-m3-controls">
        <div className="lisv2-studio-field" style={{ width: '140px' }}>
          <label>Visual Type</label>
          <select className="lisv2-studio-select" aria-label="Visual type" disabled={editingLocked} value={group.visualKind} onChange={(e) => {
            const val = e.target.value as ListeningV2VisualLabellingGroup['visualKind'];
            onPatchDocument((current) => {
              const g = current.taskGroups[group.taskGroupId];
              return !g || g.taskType !== 'visual-labelling' ? current : { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, visualKind: val } } };
            }, { label: 'Changed visual type' });
          }}>
            <option value="map">Map</option>
            <option value="plan">Plan</option>
            <option value="diagram">Diagram</option>
          </select>
        </div>
        <div className="lisv2-studio-field" style={{ width: '210px' }}>
          <label>Answer Presentation</label>
          <select className="lisv2-studio-select" aria-label="Visual presentation" disabled={editingLocked} value={group.presentation} onChange={(e) => handleSwitchPresentation(e.target.value as ListeningV2VisualLabellingGroup['presentation'])}>
            <option value="hotspot-drag">Hotspots on image</option>
            <option value="split-matrix">Split radio matrix</option>
            <option value="text-entry">Text inputs</option>
          </select>
        </div>
        <div className="lisv2-studio-field" style={{ flex: 1, minWidth: '180px' }}>
          <label>Visual image URL</label>
          <input type="url" className="lisv2-studio-input" aria-label="Visual image URL" disabled={editingLocked} value={group.imageUrl} onChange={(e) => {
            const val = e.target.value;
            onPatchDocument((current) => {
              const g = current.taskGroups[group.taskGroupId];
              return !g || g.taskType !== 'visual-labelling' ? current : { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, imageUrl: val } } };
            }, { label: 'Edited visual image URL', coalesceKey: `group:${group.taskGroupId}:imageUrl` });
          }} />
        </div>
        <button ref={imageBtnRef} type="button" className="lisv2-studio-btn lisv2-studio-btn-primary" disabled={editingLocked} onClick={() => setImagePopoverOpen((p) => !p)}>
          Upload / Change image
        </button>
      </div>

      {!editingLocked && imagePopoverOpen && (
        <VisualImagePopover
          open title="Map / Diagram Image" imageUrl={group.imageUrl} imageAlt={group.imageAlt} showAltField disabled={editingLocked}
          restoreFocusTo={imageBtnRef.current} onClose={() => setImagePopoverOpen(false)}
          onApply={({ imageUrl, imageAlt }) => {
            let mutated = false;
            const applied = onPatchDocument((current) => {
              const g = current.taskGroups[group.taskGroupId];
              if (!g || g.taskType !== 'visual-labelling') return current;
              mutated = true;
              return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, imageUrl, ...(imageAlt !== undefined ? { imageAlt } : {}) } } };
            }, { label: 'Updated visual image' });
            if (applied !== false && mutated) toast.info('Updated visual image');
          }}
          onRemove={() => {
            let mutated = false;
            const applied = onPatchDocument((current) => {
              const g = current.taskGroups[group.taskGroupId];
              if (!g || g.taskType !== 'visual-labelling') return current;
              mutated = true;
              return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, imageUrl: '' } } };
            }, { label: 'Removed visual image' });
            if (applied !== false && mutated) toast.info('Removed visual image · Ctrl+Z to undo');
          }}
        />
      )}

      <VisualLabellingStage
        group={group} numbering={numbering} activeItemId={effectiveActiveId} stageRef={stageRef}
        editingLocked={editingLocked} onSelectItem={setActiveItemId} onPlacePin={placePin} onOpenImagePopover={() => setImagePopoverOpen(true)}
      />

      {group.presentation !== 'text-entry' && reuseConflict.hasConflict && (
        <div role="status" className="lisv2-prim-warning-box">
          <div className="lisv2-prim-warning-text">Duplicate option key ({reuseConflict.conflictingLabels.join(', ')}) while option reuse is off.</div>
          <div className="lisv2-prim-warning-actions">
            <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact lisv2-studio-btn-primary" disabled={editingLocked} onClick={() => handleToggleReuse(true, appendReuseInstructionIfMissing(group.instructions))}>
              Allow reuse
            </button>
          </div>
        </div>
      )}

      {group.presentation !== 'text-entry' && optSet && (
        <OptionBankPanel
          title={optSet.title || 'Map Labels'} optionSet={optSet} allowReuse={allowReuse} groupInstructions={group.instructions} disabled={editingLocked}
          onToggleAllowReuse={handleToggleReuse}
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
          <strong className="lisv2-prim-panel-title">Locations / Labels</strong>
          <button type="button" className="lisv2-studio-btn" disabled={editingLocked} onClick={addItem}>+ Add location</button>
        </div>
        {group.items.map((item, idx) => {
          const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
          return (
            <VisualLabellingItemRow
              key={item.interactionId} doc={doc} group={group} item={item} index={idx} totalCount={group.items.length}
              questionLabel={qLabel} optionSet={optSet} isActive={effectiveActiveId === item.interactionId}
              isConflicting={reuseConflict.conflictingIds.includes(item.interactionId)} editingLocked={editingLocked}
              onFindInTranscript={onFindInTranscript}
              onArmPin={() => { setActiveItemId(item.interactionId); stageRef.current?.focus(); }}
              onMove={(dir) => moveItem(idx, dir)}
              onRemove={() => removeItem(item.interactionId)}
              onLabelChange={(val) => onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                return !g || g.taskType !== 'visual-labelling' ? current : { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, items: g.items.map((entry) => entry.interactionId === item.interactionId ? { ...entry, label: val } : entry) } } };
              }, { label: 'Edited location label', coalesceKey: `vl:${item.interactionId}:label` })}
              onSelectOption={(label) => {
                if (editingLocked) return;
                onPatchDocument((current) => {
                  if (!isInteractionOwnedByGroup(current, group.taskGroupId, item.interactionId)) return current;
                  const cur = current.interactions[item.interactionId]!;
                  return { ...current, interactions: { ...current.interactions, [item.interactionId]: { ...cur, scoringRule: { ...cur.scoringRule, acceptedAnswers: [label] } } } };
                }, { label: `Set Q${qLabel} key to ${label}` });
              }}
              onChangeRule={(nextRule, coalesceKey) => onPatchDocument((current) => {
                if (!isInteractionOwnedByGroup(current, group.taskGroupId, item.interactionId)) return current;
                return { ...current, interactions: { ...current.interactions, [item.interactionId]: { ...current.interactions[item.interactionId]!, scoringRule: nextRule } } };
              }, coalesceKey ? { label: 'Edited answer key', coalesceKey } : { label: 'Updated answer key' })}
              onTrimWordLimit={() => {
                let mutated = false;
                const applied = onPatchDocument((current) => { const next = applyTrimWordLimitRepair(current, group.taskGroupId, item.interactionId); if (next !== current) mutated = true; return next; }, { label: 'Trimmed answer to word limit' });
                if (applied === false || !mutated) return;
                onTrackAction?.('listeningV2StudioWordLimitRepair', { strategy: 'trim', taskGroupId: group.taskGroupId, interactionId: item.interactionId });
                toast.success('Trimmed answer to fit word limit');
              }}
              onRaiseGroupLimit={() => {
                let mutated = false;
                const applied = onPatchDocument((current) => { const next = applyRaiseGroupWordLimitRepair(current, group.taskGroupId); if (next !== current) mutated = true; return next; }, { label: 'Raised group word limit' });
                if (applied === false || !mutated) return;
                onTrackAction?.('listeningV2StudioWordLimitRepair', { strategy: 'raise-limit', taskGroupId: group.taskGroupId });
                toast.success('Raised group word limit');
              }}
            />
          );
        })}
      </div>
    </div>
  );
};

import React, { useCallback, useMemo, useRef } from 'react';
import { toast } from '../../../modern';
import type {
  ListeningV2FlowchartCompletionListGroup,
  ListeningV2FlowchartCompletionTextGroup,
  ListeningV2TaskGroup,
} from '../../../../types/listeningV2.types';
import { extractTemplateInteractionIds } from '../../../../services/listening-v2/listeningV2TextNormalization';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { nextStudioId } from '../listeningV2StudioFactories';
import { BlankPillProvider, InlineTemplateEditor } from '../primitives';
import {
  buildOptionListAuditRows,
  buildOptionListBlankPills,
  buildTextEntryAuditRows,
  buildTextEntryBlankPills,
  createOptionListInteraction,
  createTextEntryInteraction,
  formatRemovedQuestionsToast,
  moveArrayItem,
  orderInteractionIdsByTemplates,
  stripTemplateTokens,
  stripTemplateTokensPreservingWhitespace,
} from './completionEditorHelpers';
import { CompletionOptionKeyControls } from './CompletionOptionKeyControls';
import { CompletionTextKeyControls } from './CompletionTextKeyControls';
import {
  pruneGroupAndCollectRemovedQuestions,
  useCompletionBlankActions,
  usePendingItemFocus,
} from './useCompletionBlankActions';
import './completionEditors.css';
import './noteFlowchartEditors.css';

export type ListeningV2FlowchartCompletionGroup =
  | ListeningV2FlowchartCompletionTextGroup
  | ListeningV2FlowchartCompletionListGroup;

function isFlowchartGroup(
  g: { readonly taskType: string } | undefined,
): g is ListeningV2FlowchartCompletionGroup {
  return Boolean(g && (g.taskType === 'flowchart-completion-text' || g.taskType === 'flowchart-completion-list'));
}

export const FlowchartCompletionEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2FlowchartCompletionGroup>
> = ({ group, doc, numbering, onPatchDocument, editingLocked = false, onFindInTranscript, onTrackAction }) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusStepIdRef = useRef<string | null>(null);

  const isOptionList = group.taskType === 'flowchart-completion-list';
  const optionSet = isOptionList ? doc.optionSets[group.optionSetId] : undefined;

  const createFlowchartInteraction = useCallback(
    (id: string, g: ListeningV2TaskGroup, seed?: string) =>
      g.taskType === 'flowchart-completion-list'
        ? createOptionListInteraction(id, g.taskGroupId, g.partId, g.optionSetId)
        : createTextEntryInteraction(id, g.taskGroupId, g.partId, seed),
    [],
  );

  const {
    activeBlank, setActiveBlank, handleBlankClick, handleCreateBlank,
    commitTemplateChange, appendBlankToField, handleRemoveBlankFromPopover,
  } = useCompletionBlankActions({
    doc, taskGroupId: group.taskGroupId, taskType: group.taskType,
    editingLocked, onPatchDocument, onTrackAction, createInteraction: createFlowchartInteraction,
  });

  usePendingItemFocus(rootRef, pendingFocusStepIdRef, 'data-step-id', '[role="textbox"]', group.steps);

  const pillsByInteractionId = useMemo(
    () =>
      isOptionList
        ? buildOptionListBlankPills(doc, group, optionSet, numbering, activeBlank?.interactionId)
        : buildTextEntryBlankPills(doc, group, numbering, activeBlank?.interactionId),
    [doc, group, isOptionList, optionSet, numbering, activeBlank?.interactionId],
  );

  const auditRows = useMemo(() => {
    const contextById: Record<string, string> = {};
    group.steps.forEach((step, idx) => {
      for (const id of extractTemplateInteractionIds(step.template)) {
        if (!(id in contextById)) contextById[id] = `Step ${idx + 1}`;
      }
    });
    return isOptionList
      ? buildOptionListAuditRows(doc, group, optionSet, numbering, contextById)
      : buildTextEntryAuditRows(doc, group, numbering, contextById);
  }, [doc, group, isOptionList, optionSet, numbering]);

  const pillContextValue = useMemo(
    () => ({ pillsByInteractionId, onBlankClick: handleBlankClick, disabled: editingLocked }),
    [pillsByInteractionId, handleBlankClick, editingLocked],
  );

  const handleToggleContextOnly = useCallback(
    (stepId: string, nextContextOnly: boolean) => {
      if (editingLocked) return;
      let mutated = false;
      let removedQuestions: readonly number[] = [];
      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[group.taskGroupId];
          if (!isFlowchartGroup(g)) return current;
          const target = g.steps.find((s) => s.stepId === stepId);
          if (!target || target.isContextOnly === nextContextOnly) return current;
          const nextTemplate = nextContextOnly ? stripTemplateTokens(target.template) : target.template;
          const res = pruneGroupAndCollectRemovedQuestions(current, group.taskGroupId, {
            ...g,
            steps: g.steps.map((s) =>
              s.stepId === stepId ? { ...s, isContextOnly: nextContextOnly, template: nextTemplate } : s,
            ),
          });
          mutated = true;
          removedQuestions = res.removedQuestions;
          return res.doc;
        },
        { label: nextContextOnly ? 'Marked step context-only' : 'Enabled blanks on step' },
      );
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: group.taskType, taskGroupId: group.taskGroupId, operation: 'toggle-context-only' });
      if (removedQuestions.length > 0) {
        onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType: group.taskType, taskGroupId: group.taskGroupId });
        toast.info(formatRemovedQuestionsToast(removedQuestions));
      }
    },
    [editingLocked, group.taskGroupId, group.taskType, onPatchDocument, onTrackAction],
  );

  const handleInsertStepAt = useCallback(
    (insertIndex: number) => {
      if (editingLocked) return;
      const newStepId = nextStudioId('step');
      let mutated = false;
      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[group.taskGroupId];
          if (!isFlowchartGroup(g)) return current;
          const nextSteps = [...g.steps];
          nextSteps.splice(insertIndex, 0, { stepId: newStepId, isContextOnly: false, template: '' });
          mutated = true;
          return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, steps: nextSteps } } };
        },
        { label: 'Added flowchart step' },
      );
      if (applied === false || !mutated) return;
      pendingFocusStepIdRef.current = newStepId;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: group.taskType, taskGroupId: group.taskGroupId, operation: 'add' });
      toast.info('Added flowchart step');
    },
    [editingLocked, group.taskGroupId, group.taskType, onPatchDocument, onTrackAction],
  );

  const handleMoveStep = useCallback(
    (stepIndex: number, direction: -1 | 1) => {
      if (editingLocked) return;
      let mutated = false;
      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[group.taskGroupId];
          if (!isFlowchartGroup(g)) return current;
          const nextSteps = moveArrayItem(g.steps, stepIndex, direction);
          if (!nextSteps) return current;
          mutated = true;
          const reordered: ListeningV2FlowchartCompletionGroup = { ...g, steps: nextSteps };
          return {
            ...current,
            taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...reordered, interactionIds: orderInteractionIdsByTemplates(reordered) } },
          };
        },
        { label: 'Reordered flowchart steps' },
      );
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: group.taskType, taskGroupId: group.taskGroupId, operation: 'reorder' });
    },
    [editingLocked, group.taskGroupId, group.taskType, onPatchDocument, onTrackAction],
  );

  const handleRemoveStep = useCallback(
    (stepId: string) => {
      if (editingLocked) return;
      let mutated = false;
      let removedQuestions: readonly number[] = [];
      const applied = onPatchDocument(
        (current) => {
          const g = current.taskGroups[group.taskGroupId];
          if (!isFlowchartGroup(g) || g.steps.length <= 1) return current;
          const res = pruneGroupAndCollectRemovedQuestions(current, group.taskGroupId, {
            ...g,
            steps: g.steps.filter((s) => s.stepId !== stepId),
          });
          mutated = true;
          removedQuestions = res.removedQuestions;
          return res.doc;
        },
        { label: 'Removed flowchart step' },
      );
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: group.taskType, taskGroupId: group.taskGroupId, operation: 'remove' });
      toast.info(removedQuestions.length > 0 ? formatRemovedQuestionsToast(removedQuestions) : 'Removed flowchart step · Ctrl+Z to undo');
    },
    [editingLocked, group.taskGroupId, group.taskType, onPatchDocument, onTrackAction],
  );

  const handleRepairEmbeddedStepBlanks = useCallback(
    (stepId: string) => {
      if (editingLocked) return;
      let mutated = false;
      let removedQuestions: readonly number[] = [];
      const applied = onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!isFlowchartGroup(g)) return current;
        const target = g.steps.find((s) => s.stepId === stepId);
        if (!target || extractTemplateInteractionIds(target.template).length === 0) return current;
        const cleaned = stripTemplateTokens(target.template);
        const res = pruneGroupAndCollectRemovedQuestions(current, group.taskGroupId, {
          ...g,
          steps: g.steps.map((s) => (s.stepId === stepId ? { ...s, template: cleaned } : s)),
        });
        mutated = true;
        removedQuestions = res.removedQuestions;
        return res.doc;
      }, { label: 'Removed embedded blank from context step' });
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType: group.taskType, taskGroupId: group.taskGroupId });
      toast.info(formatRemovedQuestionsToast(removedQuestions));
    },
    [editingLocked, group.taskGroupId, group.taskType, onPatchDocument, onTrackAction],
  );

  return (
    <div ref={rootRef} className="lisv2-comp-editor" data-testid="lisv2-flowchart-completion-editor">
      <div className="lisv2-comp-paper">
        <div className="lisv2-comp-title-field">
          <span className="lisv2-comp-title-label">Flow-Chart Title</span>
          <InlineTemplateEditor
            ariaLabel="Flow-Chart Title"
            className="lisv2-comp-title-editor"
            placeholder="e.g. Water Filtration Process"
            disabled={editingLocked}
            value={group.flowchartTitle}
            onChange={(val) => {
              onPatchDocument(
                (current) => {
                  const g = current.taskGroups[group.taskGroupId];
                  if (!isFlowchartGroup(g)) return current;
                  return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, flowchartTitle: val } } };
                },
                { label: 'Edited flowchart title', coalesceKey: `group:${group.taskGroupId}:flowchartTitle` },
              );
            }}
          />
        </div>

        <BlankPillProvider value={pillContextValue}>
          <div className="lisv2-studio-flow-stack" role="list" aria-label="Flow-chart steps">
            {group.steps.map((step, sIdx) => (
              <React.Fragment key={step.stepId}>
                {sIdx > 0 && <div className="lisv2-studio-flow-arrow" aria-hidden="true">↓</div>}
                <div role="listitem" className="lisv2-studio-flow-step" data-step-id={step.stepId} data-context-only={String(step.isContextOnly)}>
                  <div className="lisv2-studio-flow-step-header">
                    <div className="lisv2-studio-flow-step-meta">
                      <span className="lisv2-studio-flow-step-badge">Step {sIdx + 1}</span>
                      <label className="lisv2-studio-flow-context-toggle">
                        <input type="checkbox" checked={step.isContextOnly} disabled={editingLocked} onChange={(e) => handleToggleContextOnly(step.stepId, e.target.checked)} />
                        <span>Context-only</span>
                      </label>
                    </div>
                    <div className="lisv2-comp-row-actions">
                      {!step.isContextOnly && (
                        <button
                          type="button"
                          className="lisv2-comp-icon-btn"
                          disabled={editingLocked}
                          aria-label={`Insert blank in step ${sIdx + 1}`}
                          onClick={() =>
                            appendBlankToField({
                              fieldKind: `flowchart-step:${step.stepId}`,
                              getTargetTemplate: (g) => {
                                if (!isFlowchartGroup(g)) return null;
                                const target = g.steps.find((s) => s.stepId === step.stepId);
                                return target && !target.isContextOnly ? target.template : null;
                              },
                              applyTemplate: (g, tpl) =>
                                isFlowchartGroup(g)
                                  ? { ...g, steps: g.steps.map((s) => (s.stepId === step.stepId ? { ...s, template: tpl } : s)) }
                                  : g,
                            })
                          }
                        >+ Blank</button>
                      )}
                      <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || sIdx === 0} aria-label={`Move step ${sIdx + 1} up`} title="Move step up" onClick={() => handleMoveStep(sIdx, -1)}>↑</button>
                      <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || sIdx === group.steps.length - 1} aria-label={`Move step ${sIdx + 1} down`} title="Move step down" onClick={() => handleMoveStep(sIdx, 1)}>↓</button>
                      <button type="button" className="lisv2-comp-icon-btn is-danger" disabled={editingLocked || group.steps.length <= 1} aria-label={`Remove step ${sIdx + 1}`} title="Remove step" onClick={() => handleRemoveStep(step.stepId)}>×</button>
                    </div>
                  </div>
                  <div className="lisv2-studio-flow-step-body">
                    {step.isContextOnly ? (() => {
                      const embeddedIds = extractTemplateInteractionIds(step.template);
                      const hasEmbedded = embeddedIds.length > 0;
                      const displayValue = hasEmbedded
                        ? stripTemplateTokensPreservingWhitespace(step.template)
                        : step.template;
                      return (
                        <>
                          <InlineTemplateEditor
                            ariaLabel={`Step ${sIdx + 1} text`}
                            placeholder="Type context step text"
                            disabled={editingLocked}
                            value={displayValue}
                            onChange={(val) => {
                              let removedQuestions: readonly number[] = [];
                              let mutated = false;
                              const applied = onPatchDocument((current) => {
                                const g = current.taskGroups[group.taskGroupId];
                                if (!isFlowchartGroup(g)) return current;
                                const target = g.steps.find((s) => s.stepId === step.stepId);
                                if (!target) return current;
                                const nextGroup: ListeningV2FlowchartCompletionGroup = {
                                  ...g,
                                  steps: g.steps.map((s) => (s.stepId === step.stepId ? { ...s, template: val } : s)),
                                };
                                mutated = true;
                                if (extractTemplateInteractionIds(target.template).length > 0) {
                                  const res = pruneGroupAndCollectRemovedQuestions(current, group.taskGroupId, nextGroup);
                                  removedQuestions = res.removedQuestions;
                                  return res.doc;
                                }
                                return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: nextGroup } };
                              }, hasEmbedded
                                ? { label: 'Removed embedded blank from context step' }
                                : { label: 'Edited flowchart step', coalesceKey: `group:${group.taskGroupId}:step:${step.stepId}:template` });
                              if (applied !== false && mutated && removedQuestions.length > 0) {
                                onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType: group.taskType, taskGroupId: group.taskGroupId });
                                toast.info(formatRemovedQuestionsToast(removedQuestions));
                              }
                            }}
                            onEnter={editingLocked ? undefined : () => handleInsertStepAt(sIdx + 1)}
                          />
                          {hasEmbedded && (
                            <div role="status" className="lisv2-studio-embedded-blank-alert">
                              <span>Context-only step contains {embeddedIds.length} scored blank(s).</span>
                              <div className="lisv2-comp-row-actions">
                                <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" disabled={editingLocked} onClick={() => handleToggleContextOnly(step.stepId, false)}>
                                  Allow blanks
                                </button>
                                <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" disabled={editingLocked} onClick={() => handleRepairEmbeddedStepBlanks(step.stepId)}>
                                  Remove embedded blank
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      );
                    })() : (
                      <InlineTemplateEditor
                        singleLine
                        value={step.template}
                        disabled={editingLocked}
                        ariaLabel={`Step ${sIdx + 1} text`}
                        placeholder="Type step text or ___ for a blank"
                        onCreateBlank={editingLocked ? undefined : handleCreateBlank}
                        onChange={(nextTpl, meta) =>
                          commitTemplateChange({
                            fieldKind: `flowchart-step:${step.stepId}`,
                            editLabel: 'Edited flowchart step',
                            coalesceKey: `group:${group.taskGroupId}:step:${step.stepId}:template`,
                            prevTemplate: step.template,
                            nextTemplate: nextTpl,
                            meta,
                            applyTemplate: (g, tpl) =>
                              isFlowchartGroup(g)
                                ? { ...g, steps: g.steps.map((s) => (s.stepId === step.stepId ? { ...s, template: tpl } : s)) }
                                : g,
                          })
                        }
                        onEnter={editingLocked ? undefined : () => handleInsertStepAt(sIdx + 1)}
                      />
                    )}
                  </div>
                </div>
              </React.Fragment>
            ))}
          </div>
        </BlankPillProvider>

        <div className="lisv2-comp-footer-actions">
          <button type="button" className="lisv2-studio-btn" disabled={editingLocked} onClick={() => handleInsertStepAt(group.steps.length)}>+ Add step</button>
          <p className="lisv2-comp-hint">Type <code>___</code> or highlight text to insert a blank. Press Enter to add a step.</p>
        </div>
      </div>

      {group.taskType === 'flowchart-completion-list' ? (
        <CompletionOptionKeyControls doc={doc} group={group} numbering={numbering} auditRows={auditRows} activeBlank={activeBlank} editingLocked={editingLocked} onSelectBlank={setActiveBlank} onPatchDocument={onPatchDocument} onTrackAction={onTrackAction} onRemoveBlank={handleRemoveBlankFromPopover} />
      ) : (
        <CompletionTextKeyControls doc={doc} group={group} numbering={numbering} auditRows={auditRows} activeBlank={activeBlank} editingLocked={editingLocked} onSelectBlank={setActiveBlank} onPatchDocument={onPatchDocument} onFindInTranscript={onFindInTranscript} onTrackAction={onTrackAction} onRemoveBlank={handleRemoveBlankFromPopover} />
      )}
    </div>
  );
};

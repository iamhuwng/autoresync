import React, { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { toast } from '../../../modern';
import type {
  ListeningV2NoteBlock,
  ListeningV2NoteCompletionGroup,
} from '../../../../types/listeningV2.types';
import { extractTemplateInteractionIds } from '../../../../services/listening-v2/listeningV2TextNormalization';
import { stripRichTextTags } from '../../../../services/listening-v2/listeningV2RichText';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { nextStudioId } from '../listeningV2StudioFactories';
import {
  BlankPillProvider,
  InlineTemplateEditor,
  type InlineTemplateEditorHandle,
} from '../primitives';
import {
  buildTextEntryAuditRows,
  buildTextEntryBlankPills,
  createTextEntryInteraction,
  formatRemovedQuestionsToast,
  moveArrayItem,
  orderInteractionIdsByTemplates,
  stripTemplateTokens,
  stripTemplateTokensPreservingWhitespace,
} from './completionEditorHelpers';
import { CompletionTextKeyControls } from './CompletionTextKeyControls';
import {
  pruneGroupAndCollectRemovedQuestions,
  useCompletionBlankActions,
} from './useCompletionBlankActions';
import './completionEditors.css';
import './noteFlowchartEditors.css';

export const NoteCompletionEditor: React.FC<
  ListeningV2StudioEditorProps<ListeningV2NoteCompletionGroup>
> = ({ group, doc, numbering, onPatchDocument, editingLocked = false, onFindInTranscript, onTrackAction }) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusBlockIdRef = useRef<string | null>(null);
  const blockHandlesRef = useRef<Map<string, InlineTemplateEditorHandle>>(new Map());

  const registerBlockHandle = useCallback(
    (blockId: string, handle: InlineTemplateEditorHandle | null) => {
      if (handle) {
        blockHandlesRef.current.set(blockId, handle);
        if (pendingFocusBlockIdRef.current === blockId) {
          pendingFocusBlockIdRef.current = null;
          handle.focus();
        }
        return;
      }
      blockHandlesRef.current.delete(blockId);
    },
    [],
  );

  const createNoteInteraction = useCallback(
    (id: string, g: { readonly taskGroupId: string; readonly partId: string }, seed?: string) =>
      createTextEntryInteraction(id, g.taskGroupId, g.partId, seed),
    [],
  );

  const {
    activeBlank, setActiveBlank, handleBlankClick, handleCreateBlank,
    commitTemplateChange, appendBlankToField, runButtonBlankInsert, handleRemoveBlankFromPopover,
  } = useCompletionBlankActions({
    doc, taskGroupId: group.taskGroupId, taskType: 'note-completion',
    editingLocked, onPatchDocument, onTrackAction, createInteraction: createNoteInteraction,
  });

  useLayoutEffect(() => {
    const pendingBlockId = pendingFocusBlockIdRef.current;
    if (pendingBlockId && (editingLocked || !group.blocks.some((block) => block.blockId === pendingBlockId))) {
      pendingFocusBlockIdRef.current = null;
    }
  }, [editingLocked, group.blocks]);

  const pillsByInteractionId = useMemo(
    () => buildTextEntryBlankPills(doc, group, numbering, activeBlank?.interactionId),
    [doc, group, numbering, activeBlank?.interactionId],
  );

  const auditRows = useMemo(() => {
    const contextById: Record<string, string> = {};
    let currentHeading = '';
    let bulletIndex = 0;
    for (const block of group.blocks) {
      if (block.kind === 'heading' || block.kind === 'subheading') {
        const plainHeading = stripRichTextTags(block.template).trim();
        if (plainHeading) currentHeading = plainHeading;
      } else {
        bulletIndex += 1;
        const context = currentHeading || `Bullet ${bulletIndex}`;
        for (const id of extractTemplateInteractionIds(block.template)) {
          if (!(id in contextById)) contextById[id] = context;
        }
      }
    }
    return buildTextEntryAuditRows(doc, group, numbering, contextById);
  }, [doc, group, numbering]);

  const pillContextValue = useMemo(
    () => ({ pillsByInteractionId, onBlankClick: handleBlankClick, disabled: editingLocked }),
    [pillsByInteractionId, handleBlankClick, editingLocked],
  );

  const handleInsertBlockAt = useCallback(
    (insertIndex: number, kind: ListeningV2NoteBlock['kind'], indent: 0 | 1 | 2) => {
      if (editingLocked) return;
      const newBlockId = nextStudioId('blk');
      pendingFocusBlockIdRef.current = newBlockId;
      let mutated = false;
      const applied = onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'note-completion') return current;
        const nextBlocks = [...g.blocks];
        nextBlocks.splice(insertIndex, 0, { blockId: newBlockId, kind, indent, template: '' });
        mutated = true;
        return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, blocks: nextBlocks } } };
      }, { label: kind === 'bullet' ? 'Added note bullet' : 'Added note heading' });
      if (applied === false || !mutated) {
        if (pendingFocusBlockIdRef.current === newBlockId) pendingFocusBlockIdRef.current = null;
        return;
      }
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'note-completion', taskGroupId: group.taskGroupId, operation: 'add', kind });
      toast.info(kind === 'bullet' ? 'Added bullet' : 'Added heading');
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleBlockBlankButtonClick = useCallback(
    (blockId: string) => {
      if (editingLocked) return;
      const handle = blockHandlesRef.current.get(blockId);
      if (handle?.hasActiveCursor() && runButtonBlankInsert(handle.insertBlankAtCursor)) return;
      appendBlankToField({
        fieldKind: `note-block:${blockId}`,
        getTargetTemplate: (g) => {
          if (g.taskType !== 'note-completion') return null;
          const target = g.blocks.find((b) => b.blockId === blockId);
          return target?.kind === 'bullet' ? target.template : null;
        },
        applyTemplate: (g, tpl) =>
          g.taskType === 'note-completion'
            ? { ...g, blocks: g.blocks.map((b) => (b.blockId === blockId ? { ...b, template: tpl } : b)) }
            : g,
      });
    },
    [appendBlankToField, editingLocked, runButtonBlankInsert],
  );

  const handleChangeBlockKind = useCallback(
    (blockId: string, nextKind: ListeningV2NoteBlock['kind']) => {
      if (editingLocked) return;
      let mutated = false;
      let removedQuestions: readonly number[] = [];
      const applied = onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'note-completion') return current;
        const target = g.blocks.find((b) => b.blockId === blockId);
        if (!target || target.kind === nextKind) return current;
        const nextTemplate = nextKind === 'bullet' ? target.template : stripTemplateTokens(target.template);
        const res = pruneGroupAndCollectRemovedQuestions(current, group.taskGroupId, {
          ...g,
          blocks: g.blocks.map((b) => (b.blockId === blockId ? { ...b, kind: nextKind, template: nextTemplate } : b)),
        });
        mutated = true;
        removedQuestions = res.removedQuestions;
        return res.doc;
      }, { label: `Changed note block to ${nextKind}` });
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'note-completion', taskGroupId: group.taskGroupId, operation: 'change-kind', kind: nextKind });
      if (removedQuestions.length > 0) {
        onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType: 'note-completion', taskGroupId: group.taskGroupId });
        toast.info(formatRemovedQuestionsToast(removedQuestions));
      }
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleIndentBlock = useCallback(
    (blockId: string, delta: -1 | 1) => {
      if (editingLocked) return;
      let mutated = false;
      const applied = onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'note-completion') return current;
        const target = g.blocks.find((b) => b.blockId === blockId);
        if (!target) return current;
        const nextIndent = Math.max(0, Math.min(2, target.indent + delta)) as 0 | 1 | 2;
        if (nextIndent === target.indent) return current;
        mutated = true;
        return {
          ...current,
          taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, blocks: g.blocks.map((b) => (b.blockId === blockId ? { ...b, indent: nextIndent } : b)) } },
        };
      }, { label: delta > 0 ? 'Indented note block' : 'Outdented note block' });
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'note-completion', taskGroupId: group.taskGroupId, operation: 'indent' });
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleMoveBlock = useCallback(
    (blockIndex: number, direction: -1 | 1) => {
      if (editingLocked) return;
      let mutated = false;
      const applied = onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'note-completion') return current;
        const nextBlocks = moveArrayItem(g.blocks, blockIndex, direction);
        if (!nextBlocks) return current;
        mutated = true;
        const reordered: ListeningV2NoteCompletionGroup = { ...g, blocks: nextBlocks };
        return {
          ...current,
          taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...reordered, interactionIds: orderInteractionIdsByTemplates(reordered) } },
        };
      }, { label: 'Reordered note blocks' });
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'note-completion', taskGroupId: group.taskGroupId, operation: 'reorder' });
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleRemoveBlock = useCallback(
    (blockId: string) => {
      if (editingLocked) return;
      let mutated = false;
      let removedQuestions: readonly number[] = [];
      const applied = onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'note-completion' || g.blocks.length <= 1) return current;
        const res = pruneGroupAndCollectRemovedQuestions(current, group.taskGroupId, {
          ...g,
          blocks: g.blocks.filter((b) => b.blockId !== blockId),
        });
        mutated = true;
        removedQuestions = res.removedQuestions;
        return res.doc;
      }, { label: 'Removed note block' });
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionItemMutate', { taskType: 'note-completion', taskGroupId: group.taskGroupId, operation: 'remove' });
      toast.info(removedQuestions.length > 0 ? formatRemovedQuestionsToast(removedQuestions) : 'Removed note block · Ctrl+Z to undo');
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const handleRepairEmbeddedHeadingBlanks = useCallback(
    (blockId: string) => {
      if (editingLocked) return;
      let mutated = false;
      let removedQuestions: readonly number[] = [];
      const applied = onPatchDocument((current) => {
        const g = current.taskGroups[group.taskGroupId];
        if (!g || g.taskType !== 'note-completion') return current;
        const target = g.blocks.find((b) => b.blockId === blockId);
        if (!target || extractTemplateInteractionIds(target.template).length === 0) return current;
        const cleaned = stripTemplateTokens(target.template);
        const res = pruneGroupAndCollectRemovedQuestions(current, group.taskGroupId, {
          ...g,
          blocks: g.blocks.map((b) => (b.blockId === blockId ? { ...b, template: cleaned } : b)),
        });
        mutated = true;
        removedQuestions = res.removedQuestions;
        return res.doc;
      }, { label: 'Removed embedded blank from heading' });
      if (applied === false || !mutated) return;
      onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType: 'note-completion', taskGroupId: group.taskGroupId });
      toast.info(formatRemovedQuestionsToast(removedQuestions));
    },
    [editingLocked, group.taskGroupId, onPatchDocument, onTrackAction],
  );

  const renderInsertSeam = (
    insertIndex: number,
    bulletIndent: 0 | 1 | 2,
    positionLabel: string,
  ) => (
    <div className="lisv2-comp-row-seam">
      <span className="lisv2-comp-row-seam-line" aria-hidden="true" />
      <div className="lisv2-comp-row-seam-actions">
        <button
          type="button"
          className="lisv2-comp-row-seam-btn"
          aria-label={`Insert bullet ${positionLabel}`}
          title={`Insert bullet ${positionLabel}`}
          onClick={() => handleInsertBlockAt(insertIndex, 'bullet', bulletIndent)}
        >
          <span aria-hidden="true">+ Bullet</span>
        </button>
        <button
          type="button"
          className="lisv2-comp-row-seam-btn"
          aria-label={`Insert heading ${positionLabel}`}
          title={`Insert heading ${positionLabel}`}
          onClick={() => handleInsertBlockAt(insertIndex, 'heading', 0)}
        >
          <span aria-hidden="true">+ Heading</span>
        </button>
      </div>
    </div>
  );

  return (
    <div ref={rootRef} className="lisv2-comp-editor" data-testid="lisv2-note-completion-editor">
      <div className="lisv2-comp-paper">
        <div className="lisv2-comp-title-field">
          <span className="lisv2-comp-title-label">Notes Title</span>
          <InlineTemplateEditor
            singleLine
            className="lisv2-comp-title-editor"
            ariaLabel="Notes Title"
            placeholder="e.g. Research Presentation Notes"
            disabled={editingLocked}
            value={group.notesTitle}
            onChange={(val) => {
              onPatchDocument((current) => {
                const g = current.taskGroups[group.taskGroupId];
                if (!g || g.taskType !== 'note-completion') return current;
                return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: { ...g, notesTitle: val } } };
              }, { label: 'Edited notes title', coalesceKey: `group:${group.taskGroupId}:notesTitle` });
            }}
          />
        </div>

        <BlankPillProvider value={pillContextValue}>
          <div
            className="lisv2-studio-note-blocks"
            role="list"
            aria-label="Note outline blocks"
            data-locked={String(editingLocked)}
          >
            {group.blocks.map((block, bIdx) => (
              <div key={block.blockId} role="listitem" className="lisv2-studio-note-block-slot">
                {!editingLocked && bIdx === 0 &&
                  renderInsertSeam(0, block.kind === 'bullet' ? block.indent : 1, 'before block 1')}
                <div
                  className="lisv2-studio-note-block"
                  data-block-id={block.blockId}
                  data-block-kind={block.kind}
                  data-indent={block.indent}
                  onKeyDown={(e) => {
                    if (editingLocked || !(e.ctrlKey || e.metaKey) || e.altKey) return;
                    if (e.key === ']') { e.preventDefault(); handleIndentBlock(block.blockId, 1); }
                    else if (e.key === '[') { e.preventDefault(); handleIndentBlock(block.blockId, -1); }
                  }}
                >
                <div className="lisv2-studio-note-content">
                  {block.kind === 'bullet' ? (
                    <>
                      <span className="lisv2-studio-note-bullet-marker" aria-hidden="true">{block.indent >= 2 ? '◦' : '•'}</span>
                      <div className="lisv2-studio-note-editor-cell">
                        <InlineTemplateEditor
                          singleLine
                          value={block.template}
                          disabled={editingLocked}
                          ariaLabel={`Note block ${bIdx + 1} bullet`}
                          placeholder="Type note bullet or ___ for a blank"
                          blankTriggerScope={`note-block:${block.blockId}`}
                          onCreateBlank={editingLocked ? undefined : handleCreateBlank}
                          onChange={(nextTpl, meta) =>
                            commitTemplateChange({
                              fieldKind: `note-block:${block.blockId}`,
                              editLabel: 'Edited note bullet',
                              coalesceKey: `group:${group.taskGroupId}:block:${block.blockId}:template`,
                              prevTemplate: block.template,
                              nextTemplate: nextTpl,
                              meta,
                              applyTemplate: (g, tpl) =>
                                g.taskType === 'note-completion'
                                  ? { ...g, blocks: g.blocks.map((b) => (b.blockId === block.blockId ? { ...b, template: tpl } : b)) }
                                  : g,
                            })
                          }
                          onEnter={editingLocked ? undefined : () => handleInsertBlockAt(bIdx + 1, 'bullet', block.indent)}
                          onHandleReady={(handle) => registerBlockHandle(block.blockId, handle)}
                        />
                      </div>
                    </>
                  ) : (() => {
                    const embeddedIds = extractTemplateInteractionIds(block.template);
                    const hasEmbedded = embeddedIds.length > 0;
                    const displayValue = hasEmbedded
                      ? stripTemplateTokensPreservingWhitespace(block.template)
                      : block.template;
                    return (
                      <div className="lisv2-studio-note-editor-cell">
                        <InlineTemplateEditor
                          singleLine
                          className={`lisv2-studio-note-heading-editor is-${block.kind}`}
                          ariaLabel={`Note block ${bIdx + 1} ${block.kind}`}
                          placeholder={block.kind === 'heading' ? 'Section heading' : 'Subheading'}
                          disabled={editingLocked}
                          value={displayValue}
                          onChange={(val) => {
                            let removedQuestions: readonly number[] = [];
                            let mutated = false;
                            const applied = onPatchDocument((current) => {
                              const g = current.taskGroups[group.taskGroupId];
                              if (!g || g.taskType !== 'note-completion') return current;
                              const target = g.blocks.find((b) => b.blockId === block.blockId);
                              if (!target) return current;
                              const nextGroup: ListeningV2NoteCompletionGroup = {
                                ...g,
                                blocks: g.blocks.map((b) => (b.blockId === block.blockId ? { ...b, template: val } : b)),
                              };
                              mutated = true;
                              if (extractTemplateInteractionIds(target.template).length > 0) {
                                const res = pruneGroupAndCollectRemovedQuestions(current, group.taskGroupId, nextGroup);
                                removedQuestions = res.removedQuestions;
                                return res.doc;
                              }
                              return { ...current, taskGroups: { ...current.taskGroups, [group.taskGroupId]: nextGroup } };
                            }, hasEmbedded
                              ? { label: 'Removed embedded blank from heading' }
                              : { label: `Edited note ${block.kind}`, coalesceKey: `group:${group.taskGroupId}:block:${block.blockId}:template` });
                            if (applied !== false && mutated && removedQuestions.length > 0) {
                              onTrackAction?.('listeningV2StudioCompletionBlankRemove', { taskType: 'note-completion', taskGroupId: group.taskGroupId });
                              toast.info(formatRemovedQuestionsToast(removedQuestions));
                            }
                          }}
                          onEnter={editingLocked ? undefined : () => handleInsertBlockAt(bIdx + 1, 'bullet', block.kind === 'heading' ? 1 : 2)}
                          onHandleReady={(handle) => registerBlockHandle(block.blockId, handle)}
                        />
                        {hasEmbedded && (
                          <div role="status" className="lisv2-studio-embedded-blank-alert">
                            <span>Headings cannot contain scored blanks ({embeddedIds.length} found).</span>
                            <button type="button" className="lisv2-studio-btn lisv2-studio-btn-compact" disabled={editingLocked} onClick={() => handleRepairEmbeddedHeadingBlanks(block.blockId)}>
                              Remove embedded blank
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                <div className="lisv2-comp-row-actions">
                  {block.kind === 'bullet' && (
                    <button
                      type="button"
                      className="lisv2-comp-icon-btn"
                      disabled={editingLocked}
                      aria-label={`Insert blank in block ${bIdx + 1}`}
                      title="Insert blank at cursor (Ctrl+Shift+B)"
                      data-lisv2-blank-trigger={`note-block:${block.blockId}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleBlockBlankButtonClick(block.blockId)}
                    >+ Blank</button>
                  )}
                  <select className="lisv2-studio-note-kind-select" aria-label={`Block ${bIdx + 1} type`} disabled={editingLocked} value={block.kind} onChange={(e) => handleChangeBlockKind(block.blockId, e.target.value as ListeningV2NoteBlock['kind'])}>
                    <option value="heading">Heading</option>
                    <option value="subheading">Subheading</option>
                    <option value="bullet">Bullet</option>
                  </select>
                  <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || block.indent <= 0} aria-label={`Outdent block ${bIdx + 1}`} title="Outdent (Ctrl+[)" onClick={() => handleIndentBlock(block.blockId, -1)}>⇤</button>
                  <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || block.indent >= 2} aria-label={`Indent block ${bIdx + 1}`} title="Indent (Ctrl+])" onClick={() => handleIndentBlock(block.blockId, 1)}>⇥</button>
                  <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || bIdx === 0} aria-label={`Move block ${bIdx + 1} up`} title="Move block up" onClick={() => handleMoveBlock(bIdx, -1)}>↑</button>
                  <button type="button" className="lisv2-comp-icon-btn" disabled={editingLocked || bIdx === group.blocks.length - 1} aria-label={`Move block ${bIdx + 1} down`} title="Move block down" onClick={() => handleMoveBlock(bIdx, 1)}>↓</button>
                  <button type="button" className="lisv2-comp-icon-btn is-danger" disabled={editingLocked || group.blocks.length <= 1} aria-label={`Remove block ${bIdx + 1}`} title="Remove block" onClick={() => handleRemoveBlock(block.blockId)}>×</button>
                </div>
                </div>
                {!editingLocked && bIdx < group.blocks.length - 1 &&
                  renderInsertSeam(
                    bIdx + 1,
                    block.kind === 'heading' ? 1 : block.kind === 'subheading' ? 2 : block.indent,
                    `between block ${bIdx + 1} and block ${bIdx + 2}`,
                  )}
              </div>
            ))}
          </div>
        </BlankPillProvider>

        <div className="lisv2-comp-footer-actions">
          <div className="lisv2-comp-row-actions">
            <button type="button" className="lisv2-studio-btn" disabled={editingLocked} onClick={() => handleInsertBlockAt(group.blocks.length, 'bullet', 1)}>+ Add bullet</button>
            <button type="button" className="lisv2-studio-btn" disabled={editingLocked} onClick={() => handleInsertBlockAt(group.blocks.length, 'heading', 0)}>+ Add heading</button>
          </div>
          <p className="lisv2-comp-hint">Type <code>___</code> or press <code>Ctrl+Shift+B</code> in bullets for a blank. Hover between blocks or press Enter to insert, <code>Ctrl+[</code>/<code>Ctrl+]</code> to indent.</p>
        </div>
      </div>

      <CompletionTextKeyControls doc={doc} group={group} numbering={numbering} auditRows={auditRows} activeBlank={activeBlank} editingLocked={editingLocked} onSelectBlank={setActiveBlank} onPatchDocument={onPatchDocument} onFindInTranscript={onFindInTranscript} onTrackAction={onTrackAction} onRemoveBlank={handleRemoveBlankFromPopover} />
    </div>
  );
};

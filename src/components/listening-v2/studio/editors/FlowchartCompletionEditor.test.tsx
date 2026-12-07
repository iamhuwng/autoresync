import React, { useRef, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import type {
  ListeningV2Document,
  ListeningV2FlowchartCompletionListGroup,
  ListeningV2FlowchartCompletionTextGroup,
} from '../../../../types/listeningV2.types';
import { deriveListeningV2Numbers } from '../../../../services/listening-v2/listeningV2Numbering.service';
import {
  createBlankListeningV2Document,
  createTaskGroupInDocument,
  nextStudioId,
  updateOptionSetWithAnswerRemap,
} from '../listeningV2StudioFactories';
import { validateListeningV2Document } from '../../../../services/listening-v2/listeningV2Validation.service';
import {
  FlowchartCompletionEditor,
  type ListeningV2FlowchartCompletionGroup,
} from './FlowchartCompletionEditor';
import { createOptionListInteraction } from './completionEditorHelpers';
import { toast } from '../../../modern';

vi.mock('../../../modern', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

function buildTextFlowchartDoc() {
  const base = createBlankListeningV2Document('Flowchart Text Test');
  const created = createTaskGroupInDocument(base, 1, 'flowchart-completion-text');
  const groupId = created.taskGroupId;
  const g = created.doc.taskGroups[groupId] as ListeningV2FlowchartCompletionTextGroup;
  const i1 = g.interactionIds[0]!;
  const i2 = nextStudioId('int');

  const doc: ListeningV2Document = {
    ...created.doc,
    taskGroups: {
      ...created.doc.taskGroups,
      [groupId]: {
        ...g,
        instructions: 'Write ONE WORD ONLY for each answer.',
        wordLimitRule: 'one-word-only',
        flowchartTitle: 'Recycling Process',
        steps: [
          { stepId: nextStudioId('step'), isContextOnly: true, template: 'Bottles are collected' },
          { stepId: nextStudioId('step'), isContextOnly: false, template: `Sorted by {{${i1}}}` },
          { stepId: nextStudioId('step'), isContextOnly: false, template: `Melted into {{${i2}}}` },
        ],
        interactionIds: [i1, i2],
      },
    },
    interactions: {
      ...created.doc.interactions,
      [i1]: {
        ...created.doc.interactions[i1]!,
        scoringRule: { acceptedAnswers: ['the colour'], caseSensitive: false, allowThousandsNormalization: true },
      },
      [i2]: {
        interactionId: i2,
        taskGroupId: groupId,
        partId: g.partId,
        scoringRule: { acceptedAnswers: ['pellets'], caseSensitive: false, allowThousandsNormalization: true },
      },
    },
  };

  return { doc, groupId, i1, i2 };
}

function buildListFlowchartDoc() {
  const base = createBlankListeningV2Document('Flowchart List Test');
  const created = createTaskGroupInDocument(base, 1, 'flowchart-completion-list');
  const groupId = created.taskGroupId;
  const g = created.doc.taskGroups[groupId] as ListeningV2FlowchartCompletionListGroup;
  const i1 = g.interactionIds[0]!;
  const i2 = nextStudioId('int');

  const doc: ListeningV2Document = {
    ...created.doc,
    taskGroups: {
      ...created.doc.taskGroups,
      [groupId]: {
        ...g,
        instructions: 'Choose the correct letter, A–D.',
        flowchartTitle: 'Research Workflow',
        allowReuse: false,
        steps: [
          { stepId: nextStudioId('step'), isContextOnly: false, template: `First stage: {{${i1}}}` },
          { stepId: nextStudioId('step'), isContextOnly: false, template: `Second stage: {{${i2}}}` },
        ],
        interactionIds: [i1, i2],
      },
    },
    interactions: {
      ...created.doc.interactions,
      [i1]: { interactionId: i1, taskGroupId: groupId, partId: g.partId, optionSetId: g.optionSetId, scoringRule: { acceptedAnswers: ['A'] } },
      [i2]: { interactionId: i2, taskGroupId: groupId, partId: g.partId, optionSetId: g.optionSetId, scoringRule: { acceptedAnswers: ['A'] } },
    },
  };

  return { doc, groupId, i1, i2, optionSetId: g.optionSetId };
}

const FlowchartHarness: React.FC<{
  readonly initialDoc: ListeningV2Document;
  readonly groupId: string;
  readonly editingLocked?: boolean;
  readonly onFindInTranscript?: (query: string) => void;
  readonly onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
  readonly onPatchSpy?: (options?: { readonly label?: string; readonly coalesceKey?: string }) => void;
  readonly docRef?: React.MutableRefObject<ListeningV2Document>;
}> = ({ initialDoc, groupId, editingLocked = false, onFindInTranscript, onTrackAction, onPatchSpy, docRef }) => {
  const [doc, setDoc] = useState(initialDoc);
  const latestDocRef = useRef(initialDoc);
  latestDocRef.current = doc;
  if (docRef) docRef.current = doc;
  const numbering = deriveListeningV2Numbers(doc);
  const group = doc.taskGroups[groupId] as ListeningV2FlowchartCompletionGroup;
  return (
    <FlowchartCompletionEditor
      doc={doc}
      group={group}
      numbering={numbering}
      localIssues={[]}
      editingLocked={editingLocked}
      onFindInTranscript={onFindInTranscript}
      onTrackAction={onTrackAction}
      onPatchDocument={(updater, options) => {
        if (editingLocked) return false;
        onPatchSpy?.(options);
        const next = updater(latestDocRef.current);
        latestDocRef.current = next;
        if (docRef) docRef.current = next;
        setDoc(next);
        return true;
      }}
    />
  );
};

describe('FlowchartCompletionEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates option-list interactions with empty acceptedAnswers (never defaulting to A)', () => {
    const created = createOptionListInteraction('i_new', 'g1', 'part-1', 'opt_1');
    expect(created.optionSetId).toBe('opt_1');
    expect(created.scoringRule.acceptedAnswers).toEqual([]);
  });

  it('supports text-entry BlankKeyPopover Trim/Raise, Find in transcript, reorder, and context-only pruning', async () => {
    const { doc, groupId, i1, i2 } = buildTextFlowchartDoc();
    const docRef = { current: doc };
    const onFindInTranscript = vi.fn();
    const onTrackAction = vi.fn();
    const { container } = render(
      <FlowchartHarness
        initialDoc={doc}
        groupId={groupId}
        docRef={docRef}
        onFindInTranscript={onFindInTranscript}
        onTrackAction={onTrackAction}
      />,
    );

    expect(container.textContent).not.toContain(`{{${i1}}}`);
    expect(container.textContent).not.toContain(`{{${i2}}}`);
    expect(screen.queryByRole('button', { name: 'Insert blank in step 1' })).toBeNull();

    // Open BlankKeyPopover for Q1 ("the colour" violates one-word-only)
    fireEvent.click(await screen.findByRole('button', { name: /Q1/i }));
    const dialog = screen.getByRole('dialog', { name: /Q1 answer key/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /Trim/i }));
    expect(docRef.current.interactions[i1]!.scoringRule.acceptedAnswers).toEqual(['colour']);
    expect(onTrackAction).toHaveBeenCalledWith('listeningV2StudioWordLimitRepair', expect.objectContaining({ strategy: 'trim' }));

    // Find in transcript callback
    fireEvent.click(within(dialog).getByRole('button', { name: /Find in transcript/i }));
    expect(onFindInTranscript).toHaveBeenCalledWith('colour');

    // Reorder step 3 up -> swaps Q order in interactionIds
    fireEvent.click(screen.getByRole('button', { name: 'Move step 3 up' }));
    expect((docRef.current.taskGroups[groupId] as ListeningV2FlowchartCompletionTextGroup).interactionIds).toEqual([i2, i1]);

    // Marking step 2 (now containing i2 = Q1) as Context-only strips blanks, prunes orphans, and announces
    const checkboxes = screen.getAllByRole('checkbox', { name: /Context-only/i });
    fireEvent.click(checkboxes[1]!);
    expect(docRef.current.interactions[i2]).toBeUndefined();
    expect(toast.info).toHaveBeenCalledWith('Removed Q1 · Ctrl+Z to undo');

    // + Add step focuses the newly added step textbox
    fireEvent.click(screen.getByRole('button', { name: '+ Add step' }));
    expect(toast.info).toHaveBeenCalledWith('Added flowchart step');
    await waitFor(() => {
      expect(document.activeElement?.getAttribute('role')).toBe('textbox');
    });
  });

  it('supports option-list OptionPickerPopover, reuse conflict 1-click Allow reuse, OptionBankPanel remap, and audit validation', async () => {
    const { doc, groupId, i1, i2, optionSetId } = buildListFlowchartDoc();
    const docRef = { current: doc };
    const onTrackAction = vi.fn();
    render(<FlowchartHarness initialDoc={doc} groupId={groupId} docRef={docRef} onTrackAction={onTrackAction} />);

    // Open OptionPickerPopover on Q1 (conflicts with Q2 on 'A' while allowReuse=false)
    fireEvent.click(await screen.findByRole('button', { name: /Q1/i }));
    const dialog = screen.getByRole('dialog', { name: /Q1 option picker/i });
    expect(within(dialog).getByText(/Option conflict/i)).toBeInTheDocument();

    // 1-click Allow reuse updates group.allowReuse + instructions + toast
    fireEvent.click(within(dialog).getByRole('button', { name: 'Allow reuse' }));
    const afterReuse = docRef.current.taskGroups[groupId] as ListeningV2FlowchartCompletionListGroup;
    expect(afterReuse.allowReuse).toBe(true);
    expect(afterReuse.instructions).toContain('You may use any letter more than once.');
    expect(toast.info).toHaveBeenCalledWith('Allowed option reuse · Ctrl+Z to undo');

    // Select option B for Q1
    fireEvent.click(within(dialog).getByRole('button', { name: /^B\s/i }));
    expect(docRef.current.interactions[i1]!.scoringRule.acceptedAnswers).toEqual(['B']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close option picker' }));

    // OptionBankPanel: move option B up -> B becomes A and A becomes B; answers remap cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Move option B up' }));
    expect(docRef.current.interactions[i1]!.scoringRule.acceptedAnswers).toEqual(['A']);
    expect(docRef.current.interactions[i2]!.scoringRule.acceptedAnswers).toEqual(['B']);

    // OptionBankPanel: add option
    const prevCount = docRef.current.optionSets[optionSetId]!.items.length;
    fireEvent.click(screen.getByRole('button', { name: '+ Add option' }));
    expect(docRef.current.optionSets[optionSetId]!.items.length).toBe(prevCount + 1);

    // GroupKeysAuditTable: rejects unknown letter 'Z' with warning toast, accepts lowercase 'c' -> ['C']
    fireEvent.click(screen.getByRole('button', { name: /Keys \(2\)/i }));
    const q1Audit = screen.getByLabelText('Q1 answer key');
    fireEvent.focus(q1Audit);
    fireEvent.change(q1Audit, { target: { value: 'Z' } });
    fireEvent.blur(q1Audit);
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Unknown option Z'));
    expect(docRef.current.interactions[i1]!.scoringRule.acceptedAnswers).toEqual(['A']);

    fireEvent.focus(q1Audit);
    fireEvent.change(q1Audit, { target: { value: 'c' } });
    fireEvent.blur(q1Audit);
    expect(docRef.current.interactions[i1]!.scoringRule.acceptedAnswers).toEqual(['C']);
  });

  it('enforces editingLocked and blocks foreign-group pill clicks', async () => {
    const { doc, groupId } = buildListFlowchartDoc();
    const other = createTaskGroupInDocument(doc, 1, 'form-completion');
    const foreignId = other.doc.taskGroups[other.taskGroupId]!.interactionIds[0]!;
    const g = other.doc.taskGroups[groupId] as ListeningV2FlowchartCompletionListGroup;
    const withForeign: ListeningV2Document = {
      ...other.doc,
      taskGroups: {
        ...other.doc.taskGroups,
        [groupId]: {
          ...g,
          steps: [...g.steps, { stepId: nextStudioId('step'), isContextOnly: false, template: `Bad {{${foreignId}}}` }],
        },
      },
    };

    const { rerender } = render(<FlowchartHarness initialDoc={withForeign} groupId={groupId} editingLocked={false} />);
    fireEvent.click(await screen.findByRole('button', { name: /Q\?/i }));
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('Unresolved placeholder'));
    expect(screen.queryByRole('dialog')).toBeNull();

    // Open valid popover then lock editing
    fireEvent.click(await screen.findByRole('button', { name: /Q1/i }));
    expect(screen.getByRole('dialog', { name: /Q1 option picker/i })).toBeInTheDocument();
    rerender(<FlowchartHarness initialDoc={withForeign} groupId={groupId} editingLocked={true} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Flow-Chart Title' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: /Keys \(2\)/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+ Add step' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '+ Add option' })).toBeDisabled();
  });

  it('preserves whitespace on context-only steps, repairs embedded blanks atomically, remaps omitted-optionSetId and lowercase keys, announces option removal, and uses per-option undo coalesceKey', () => {
    const { doc, groupId, i1, i2 } = buildListFlowchartDoc();
    const g = doc.taskGroups[groupId] as ListeningV2FlowchartCompletionListGroup;
    const preContextDoc: ListeningV2Document = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        [groupId]: {
          ...g,
          steps: [
            { stepId: nextStudioId('step'), isContextOnly: true, template: `<em>Legacy</em> <strong>{{${i1}}}</strong>` },
            { stepId: nextStudioId('step'), isContextOnly: false, template: `Active {{${i2}}}` },
          ],
        },
      },
      interactions: {
        ...doc.interactions,
        [i2]: { ...doc.interactions[i2]!, scoringRule: { acceptedAnswers: [] } },
      },
    };
    const docRef = { current: preContextDoc };
    const patchOptionsLog: Array<{ label?: string; coalesceKey?: string } | undefined> = [];
    const onTrackAction = vi.fn();

    const { container } = render(
      <FlowchartHarness
        initialDoc={preContextDoc}
        groupId={groupId}
        docRef={docRef}
        onPatchSpy={(opts) => patchOptionsLog.push(opts)}
        onTrackAction={onTrackAction}
      />,
    );

    // Pre-existing context-only step shows visible repair notice (never hides scored blank silently)
    expect(container.textContent).not.toContain(`{{${i1}}}`);
    expect(screen.getByRole('status')).toHaveTextContent(/Context-only step contains 1 scored blank/i);

    // Clicking Remove embedded blank removes token + owned interaction atomically -> zero orphan-group-interaction
    fireEvent.click(screen.getByRole('button', { name: /Remove embedded blank/i }));
    const afterRepair = docRef.current;
    const afterRepairGroup = afterRepair.taskGroups[groupId] as ListeningV2FlowchartCompletionListGroup;
    expect(afterRepairGroup.steps[0]!.template).toBe('<em>Legacy</em>');
    expect(afterRepairGroup.interactionIds).not.toContain(i1);
    expect(afterRepair.interactions[i1]).toBeUndefined();
    const validationAfterRepair = validateListeningV2Document(afterRepair);
    expect(validationAfterRepair.blockers.some((b) => b.code === 'orphan-group-interaction')).toBe(false);

    // Sequential space typing in context-only step preserves trailing space
    const stepEditor = (screen.getByRole('textbox', { name: 'Step 1 text' }) as HTMLElement & { editor: Editor }).editor;
    expect(stepEditor.getHTML()).toContain('<em>Legacy</em>');
    act(() => { stepEditor.commands.setContent('<p>Key Topic </p>', { emitUpdate: true, parseOptions: { preserveWhitespace: 'full' } }); });
    expect(stepEditor.getText()).toBe('Key Topic ');
    act(() => { stepEditor.commands.insertContentAt(stepEditor.state.doc.content.size - 1, 'w'); });
    expect(stepEditor.getText()).toBe('Key Topic w');

    // Moving option B up leaves unkeyed i2 empty (does NOT silently assign ['A'])
    fireEvent.click(screen.getByRole('button', { name: 'Move option B up' }));
    expect(docRef.current.interactions[i2]!.scoringRule.acceptedAnswers).toEqual([]);

    // Editing option A vs option B uses distinct coalesceKeys so Undo does not merge them
    patchOptionsLog.length = 0;
    fireEvent.change(screen.getByLabelText('Step Options option A'), { target: { value: 'Edited A' } });
    fireEvent.change(screen.getByLabelText('Step Options option B'), { target: { value: 'Edited B' } });
    expect(patchOptionsLog[0]?.coalesceKey).not.toBe(patchOptionsLog[1]?.coalesceKey);

    // Removing option A announces via toast.info
    vi.clearAllMocks();
    fireEvent.click(screen.getByRole('button', { name: 'Remove option A' }));
    expect(toast.info).toHaveBeenCalledWith(expect.stringContaining('Removed option A'));

    // Direct factory remap: handles omitted interaction.optionSetId AND lowercase 'a' key
    const baseList = buildListFlowchartDoc();
    const listGroup = baseList.doc.taskGroups[baseList.groupId] as ListeningV2FlowchartCompletionListGroup;
    const optSet = baseList.doc.optionSets[listGroup.optionSetId]!;
    const { optionSetId: _omitted, ...i1WithoutOptId } = baseList.doc.interactions[baseList.i1]!;
    const shapeDoc: ListeningV2Document = {
      ...baseList.doc,
      interactions: {
        ...baseList.doc.interactions,
        [baseList.i1]: { ...i1WithoutOptId, scoringRule: { acceptedAnswers: ['A'] } },
        [baseList.i2]: { ...baseList.doc.interactions[baseList.i2]!, scoringRule: { acceptedAnswers: ['a'] } },
      },
    };
    const swappedSet = {
      ...optSet,
      items: [
        { label: 'A', text: optSet.items[1]!.text },
        { label: 'B', text: optSet.items[0]!.text },
        ...optSet.items.slice(2),
      ],
    };
    const remapped = updateOptionSetWithAnswerRemap(shapeDoc, listGroup.optionSetId, swappedSet, { A: 'B', B: 'A', C: 'C' });
    expect(remapped.interactions[baseList.i1]!.scoringRule.acceptedAnswers).toEqual(['B']);
    expect(remapped.interactions[baseList.i2]!.scoringRule.acceptedAnswers).toEqual(['B']);
  });
});

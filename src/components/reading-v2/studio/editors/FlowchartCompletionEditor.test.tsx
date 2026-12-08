import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createReadingV2CanonicalFixture } from '../../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import { deriveReadingV2VisibleNumbers } from '../../../../services/reading-v2/readingV2Numbering.service';
import type { ReadingV2Document } from '../../../../types/readingV2.types';
import { FlowchartCompletionEditor } from './FlowchartCompletionEditor';

const renderFlowchartEditor = (documentOverride?: ReadingV2Document) => {
  const document = documentOverride ?? createReadingV2CanonicalFixture('flowchart-completion');
  const taskGroup = Object.values(document.taskGroups)[0]!;
  const interactions = taskGroup.interactionIds.map((id) => document.interactions[id]!);
  const authoringNumbers = deriveReadingV2VisibleNumbers([taskGroup], document.interactions);
  const numberByInteractionId = new Map(authoringNumbers.map((entry) => [entry.interactionId, entry.displayNumber]));
  const onDocumentChange = vi.fn();
  const onInteractionChange = vi.fn();
  const onInteractionRemove = vi.fn();
  const onQuestionLinkNavigation = vi.fn();
  const onQuestionLinkRepair = vi.fn();

  render(
    <FlowchartCompletionEditor
      document={document}
      taskGroup={taskGroup}
      interactions={interactions}
      optionSets={document.optionSets}
      numberByInteractionId={numberByInteractionId}
      authoringNumbers={authoringNumbers}
      onTaskGroupChange={vi.fn()}
      onInteractionChange={onInteractionChange}
      onInteractionRemove={onInteractionRemove}
      onOptionSetChange={vi.fn()}
      onDocumentChange={onDocumentChange}
      onQuestionLinkNavigation={onQuestionLinkNavigation}
      onQuestionLinkRepair={onQuestionLinkRepair}
      onAddQuestion={vi.fn()}
    />,
  );

  return {
    document,
    taskGroup,
    onDocumentChange,
    onInteractionChange,
    onInteractionRemove,
    onQuestionLinkNavigation,
    onQuestionLinkRepair,
  };
};

describe('FlowchartCompletionEditor', () => {
  it('renders ordered flowchart steps with blank markers, pipe-delimited answers, and add step', () => {
    const { onInteractionChange, onDocumentChange } = renderFlowchartEditor();

    const editor = screen.getByLabelText('Flowchart Completion dedicated editor');
    expect(within(editor).getByLabelText('Flowchart steps')).toBeInTheDocument();
    expect(within(editor).getByText('[1]')).toBeInTheDocument();

    fireEvent.change(within(editor).getByLabelText('Flowchart answer for Question 1'), {
      target: { value: 'sulphur | sulfur' },
    });
    expect(onInteractionChange).toHaveBeenCalledWith(
      expect.objectContaining({
        scoringRule: expect.objectContaining({ acceptableAnswers: ['sulphur', 'sulfur'] }),
      }),
    );

    fireEvent.click(within(editor).getByRole('button', { name: 'Add Step' }));
    const nextDoc = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const flowStimulus = Object.values(nextDoc.stimuli).find((s) => s.content.kind === 'flowchart-content');
    expect(flowStimulus?.content.kind === 'flowchart-content' && flowStimulus.content.steps.length).toBeGreaterThan(2);
  });

  it('reorders steps and confirms removal of linked steps via onInteractionRemove', () => {
    const { onDocumentChange, onInteractionRemove } = renderFlowchartEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Move flowchart step 1 down' }));
    expect(onDocumentChange).toHaveBeenCalled();

    const removeButtons = screen.getAllByRole('button', { name: 'Remove Step' });
    fireEvent.click(removeButtons[0]!);
    expect(screen.getByRole('alert')).toHaveTextContent(/Remove flowchart step 1/i);
    fireEvent.click(screen.getByRole('button', { name: 'Remove step' }));
    expect(onInteractionRemove).toHaveBeenCalled();
  });

  it('warns when an accepted answer exceeds the group word limit', () => {
    const doc = createReadingV2CanonicalFixture('flowchart-completion');
    const tg = Object.values(doc.taskGroups)[0]!;
    const firstInt = doc.interactions[tg.interactionIds[0]!]!;
    const overLimitDoc: ReadingV2Document = {
      ...doc,
      taskGroups: { ...doc.taskGroups, [tg.taskGroupId]: { ...tg, answerRule: { ...tg.answerRule, wordLimit: 1 } } },
      interactions: {
        ...doc.interactions,
        [firstInt.interactionId]: {
          ...firstInt,
          scoringRule: { ...firstInt.scoringRule, acceptableAnswers: ['two words'] },
        },
      },
    };

    renderFlowchartEditor(overLimitDoc);
    expect(screen.getByText(/Exceeds 1-word limit: two words/i)).toBeInTheDocument();
  });

  it('reorders taskGroup.interactionIds atomically with flowchart steps so numbering stays ordered', () => {
    const { document, taskGroup, onDocumentChange } = renderFlowchartEditor();
    const initialInteractionIds = [...taskGroup.interactionIds];
    expect(initialInteractionIds.length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: 'Move flowchart step 1 down' }));
    const nextDoc = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const nextGroup = nextDoc.taskGroups[taskGroup.taskGroupId]!;
    expect(nextGroup.interactionIds[0]).toBe(initialInteractionIds[1]);
    expect(nextGroup.interactionIds[1]).toBe(initialInteractionIds[0]);
    expect(nextDoc.interactions[initialInteractionIds[0]!]?.scoringRule).toEqual(
      document.interactions[initialInteractionIds[0]!]?.scoringRule,
    );
  });

  it('supports Clear blank to remove the linked interaction while keeping the flowchart step text intact', () => {
    const { taskGroup, onDocumentChange } = renderFlowchartEditor();
    const clearButtons = screen.getAllByRole('button', { name: 'Clear blank' });
    fireEvent.click(clearButtons[0]!);

    const nextDoc = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const nextGroup = nextDoc.taskGroups[taskGroup.taskGroupId]!;
    const flowStimulus = Object.values(nextDoc.stimuli).find((s) => s.content.kind === 'flowchart-content');
    expect(nextGroup.interactionIds.length).toBe(taskGroup.interactionIds.length - 1);
    expect(flowStimulus?.content.kind === 'flowchart-content' && flowStimulus.content.steps[0]?.anchorId).toBeUndefined();
    expect(flowStimulus?.content.kind === 'flowchart-content' && flowStimulus.content.steps.length).toBeGreaterThanOrEqual(2);
  });

  it('blocks an open delete confirmation when editingLocked turns true', () => {
    const doc = createReadingV2CanonicalFixture('flowchart-completion');
    const tg = Object.values(doc.taskGroups)[0]!;
    const interactions = tg.interactionIds.map((id) => doc.interactions[id]!);
    const authoringNumbers = deriveReadingV2VisibleNumbers([tg], doc.interactions);
    const numberByInteractionId = new Map(authoringNumbers.map((entry) => [entry.interactionId, entry.displayNumber]));
    const onInteractionRemove = vi.fn();

    const baseProps = {
      document: doc,
      taskGroup: tg,
      interactions,
      optionSets: doc.optionSets,
      numberByInteractionId,
      authoringNumbers,
      onTaskGroupChange: vi.fn(),
      onInteractionChange: vi.fn(),
      onInteractionRemove,
      onOptionSetChange: vi.fn(),
      onDocumentChange: vi.fn(),
      onAddQuestion: vi.fn(),
    };

    const { rerender } = render(<FlowchartCompletionEditor {...baseProps} editingLocked={false} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove Step' })[0]!);
    expect(screen.getByRole('alert')).toBeInTheDocument();

    rerender(<FlowchartCompletionEditor {...baseProps} editingLocked={true} />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onInteractionRemove).not.toHaveBeenCalled();
  });
});

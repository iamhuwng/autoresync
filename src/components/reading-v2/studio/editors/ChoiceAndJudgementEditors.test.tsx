import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createReadingV2CanonicalFixture } from '../../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import { createQuestionForTaskGroup } from '../../../../services/reading-v2/readingV2StudioMutations';
import type { ReadingV2CanonicalTaskType } from '../../../../types/readingV2Taxonomy';
import { ChoiceEditor } from './ChoiceEditor';
import { JudgementEditor } from './JudgementEditor';

const buildProps = (taskType: ReadingV2CanonicalTaskType) => {
  const doc = createReadingV2CanonicalFixture(taskType);
  const taskGroup = Object.values(doc.taskGroups)[0]!;
  const interactions = taskGroup.interactionIds.map((id) => doc.interactions[id]!);
  const optionSet = taskGroup.optionSetRefs.map((id) => doc.optionSets[id]).find(Boolean);
  const numberByInteractionId = new Map(interactions.map((item, idx) => [item.interactionId, idx + 1]));
  const authoringNumbers = interactions.map((item, idx) => ({
    interactionId: item.interactionId,
    displayNumber: idx + 1,
    label: `Q${idx + 1}`,
  }));

  return {
    document: doc,
    taskGroup,
    interactions,
    optionSet,
    optionSets: doc.optionSets,
    numberByInteractionId,
    authoringNumbers,
    onTaskGroupChange: vi.fn(),
    onInteractionChange: vi.fn(),
    onInteractionRemove: vi.fn(),
    onOptionSetChange: vi.fn(),
    onDocumentChange: vi.fn(),
    onAddQuestion: vi.fn(),
  };
};

describe('ChoiceEditor', () => {
  it('renders data-option-id on every option input and updates single-choice answer key via radio', () => {
    const props = buildProps('multiple-choice');
    render(<ChoiceEditor {...props} />);

    const optInputA = screen.getByLabelText('Question 1 option A');
    expect(optInputA).toHaveAttribute('data-option-id');

    fireEvent.click(screen.getByLabelText('Mark option C correct for Question 1'));
    expect(props.onInteractionChange).toHaveBeenCalledWith(expect.objectContaining({
      scoringRule: expect.objectContaining({ acceptableAnswers: ['C'] }),
      placeholder: false,
    }));
  });

  it('syncs multi-select selectionLimit to instructionBlocks, responseShape, reviewLabel, and maxScore', () => {
    const props = buildProps('multiple-select');
    render(<ChoiceEditor {...props} />);

    const countInput = screen.getByLabelText('Selection count for Question 1');
    fireEvent.change(countInput, { target: { value: '3' } });

    expect(props.onTaskGroupChange).toHaveBeenCalledWith(expect.objectContaining({
      answerRule: expect.objectContaining({
        responseShape: expect.objectContaining({ kind: 'multi-select', selectionLimit: 3 }),
      }),
    }));
    expect(props.onInteractionChange).toHaveBeenCalledWith(expect.objectContaining({
      responseShape: expect.objectContaining({ kind: 'multi-select', selectionLimit: 3 }),
      reviewLabel: expect.objectContaining({ answerSlotCount: 3 }),
      scoringRule: expect.objectContaining({ maxScore: 3, orderMatters: false }),
    }));
  });

  it('confirms inline before removing a choice question', () => {
    const props = buildProps('multiple-choice');
    render(<ChoiceEditor {...props} />);

    const firstFieldset = screen.getByText('Question 1').closest('fieldset') as HTMLElement;
    fireEvent.click(within(firstFieldset).getByRole('button', { name: 'Delete question' }));
    const alert = within(firstFieldset).getByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: 'Delete question' }));

    expect(props.onInteractionRemove).toHaveBeenCalledWith(props.interactions[0]!.interactionId, props.taskGroup);
  });

  it('inherits the group selectionLimit when adding a question to a Choose THREE letters multi-select group', () => {
    const props = buildProps('multiple-select');
    const threeLimitGroup = {
      ...props.taskGroup,
      answerRule: {
        ...props.taskGroup.answerRule,
        responseShape: {
          kind: 'multi-select' as const,
          optionSetId: props.taskGroup.optionSetRefs[0]!,
          selectionLimit: 3,
        },
      },
    };
    const result = createQuestionForTaskGroup(
      { ...props.document, taskGroups: { ...props.document.taskGroups, [threeLimitGroup.taskGroupId]: threeLimitGroup } },
      threeLimitGroup,
    );
    const created = result.document.interactions[result.interactionId]!;
    expect(created.responseShape).toEqual(expect.objectContaining({ kind: 'multi-select', selectionLimit: 3 }));
    expect(created.scoringRule.maxScore).toBe(3);
    expect(created.reviewLabel?.answerSlotCount).toBe(3);
  });
});

describe('JudgementEditor', () => {
  it('keeps TRUE / FALSE / NOT GIVEN locked and never renders YES / NO labels', () => {
    const props = buildProps('true-false-not-given');
    render(<JudgementEditor {...props} />);

    expect(screen.queryByRole('button', { name: 'YES' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'NO' })).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'NOT GIVEN' })[0]!);
    expect(props.onInteractionChange).toHaveBeenCalledWith(expect.objectContaining({
      scoringRule: expect.objectContaining({ acceptableAnswers: ['Not Given'] }),
    }));
  });

  it('keeps YES / NO / NOT GIVEN locked and never renders TRUE / FALSE labels', () => {
    const props = buildProps('yes-no-not-given');
    render(<JudgementEditor {...props} />);

    expect(screen.queryByRole('button', { name: 'TRUE' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'FALSE' })).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'YES' })[0]!);
    expect(props.onInteractionChange).toHaveBeenCalledWith(expect.objectContaining({
      scoringRule: expect.objectContaining({ acceptableAnswers: ['Yes'] }),
    }));
  });
});

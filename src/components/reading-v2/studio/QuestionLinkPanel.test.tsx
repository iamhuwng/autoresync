import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createReadingV2CanonicalFixture } from '../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import { deriveReadingV2VisibleNumbers } from '../../../services/reading-v2/readingV2Numbering.service';
import type { ReadingV2Document, ReadingV2Interaction } from '../../../types/readingV2.types';
import { QuestionLinkPanel } from './QuestionLinkPanel';

const setupPanel = (
  taskType: 'true-false-not-given' | 'table-completion' | 'sentence-completion' | 'matching-features',
  options?: {
    withoutPrimaryAnchor?: boolean;
    firstAnswer?: string;
    selectFirst?: boolean;
  },
) => {
  const document = createReadingV2CanonicalFixture(taskType);
  const taskGroup = Object.values(document.taskGroups)[0]!;
  const interactions: ReadingV2Interaction[] = taskGroup.interactionIds.map((id, idx) => {
    const base = document.interactions[id]!;
    if (idx !== 0) return base;
    return {
      ...base,
      primaryAnchorId: options?.withoutPrimaryAnchor ? undefined : base.primaryAnchorId,
      scoringRule:
        options?.firstAnswer !== undefined
          ? { ...base.scoringRule, acceptableAnswers: [options.firstAnswer] }
          : base.scoringRule,
    };
  });
  const optionSet = taskGroup.optionSetRefs[0] ? document.optionSets[taskGroup.optionSetRefs[0]] : undefined;
  const numbers = deriveReadingV2VisibleNumbers([taskGroup], document.interactions);
  const numberByInteractionId = new Map(numbers.map((n) => [n.interactionId, n.displayNumber]));
  const onInteractionChange = vi.fn();
  const onOptionSetChange = vi.fn();
  const onQuestionLinkNavigation = vi.fn();
  const onQuestionLinkRepair = vi.fn();

  render(
    <QuestionLinkPanel
      document={document as ReadingV2Document}
      taskGroup={taskGroup}
      interactions={interactions}
      optionSet={optionSet}
      numberByInteractionId={numberByInteractionId}
      selectedQuestionLink={
        options?.selectFirst
          ? {
              anchorId: interactions[0]!.primaryAnchorId,
              interactionId: interactions[0]!.interactionId,
              taskGroupId: taskGroup.taskGroupId,
              source: 'diagnostic',
            }
          : null
      }
      onInteractionChange={onInteractionChange}
      onOptionSetChange={onOptionSetChange}
      onQuestionLinkNavigation={onQuestionLinkNavigation}
      onQuestionLinkRepair={onQuestionLinkRepair}
    />,
  );

  return {
    document,
    taskGroup,
    interactions,
    onInteractionChange,
    onOptionSetChange,
    onQuestionLinkNavigation,
    onQuestionLinkRepair,
  };
};

describe('QuestionLinkPanel', () => {
  it('hides question link checks when linked questions do not need attention', () => {
    setupPanel('true-false-not-given');
    expect(screen.queryByLabelText(/Question links for/i)).not.toBeInTheDocument();
  });

  it('navigates from question rows to linked source blocks and highlights the selected link', () => {
    const { taskGroup, interactions, onQuestionLinkNavigation } = setupPanel('table-completion', { selectFirst: true });
    const linkPanel = screen.getByLabelText(/Question links for/i);
    const selectedRow = within(linkPanel).getByText('Q1').closest('.rv2-question-links-row');
    expect(selectedRow).toHaveAttribute('data-linked-selected', 'true');

    fireEvent.click(within(linkPanel).getAllByRole('button', { name: 'Reveal linked block' })[0]!);
    expect(onQuestionLinkNavigation).toHaveBeenCalledWith(
      expect.objectContaining({
        anchorId: interactions[0]!.primaryAnchorId,
        interactionId: interactions[0]!.interactionId,
        taskGroupId: taskGroup.taskGroupId,
        source: 'question',
      }),
    );
  });

  it('repairs orphan questions by linking them to the passage anchor', () => {
    const { document, interactions, onInteractionChange, onQuestionLinkRepair } = setupPanel('sentence-completion', {
      withoutPrimaryAnchor: true,
    });
    const passageStimulus = Object.values(document.stimuli).find((s) => s.kind === 'passage')!;
    const passageAnchorId = passageStimulus.anchorIds[0]!;

    fireEvent.click(screen.getByRole('button', { name: 'Link to passage' }));

    expect(onInteractionChange).toHaveBeenCalledWith(
      expect.objectContaining({
        interactionId: interactions[0]!.interactionId,
        primaryAnchorId: passageAnchorId,
        contextAnchorIds: [passageAnchorId],
      }),
    );
    expect(onQuestionLinkRepair).toHaveBeenCalledWith(
      'orphan-question-linked-to-passage',
      expect.objectContaining({ anchorId: passageAnchorId, interactionId: interactions[0]!.interactionId }),
    );
  });

  it('repairs stale option answers by adding the missing option to the bank', () => {
    const { onOptionSetChange, onQuestionLinkRepair } = setupPanel('matching-features', { firstAnswer: 'Z' });

    fireEvent.click(screen.getByRole('button', { name: 'Add missing option' }));

    expect(onOptionSetChange).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.arrayContaining([expect.objectContaining({ label: 'Z', text: 'Z' })]),
      }),
    );
    expect(onQuestionLinkRepair).toHaveBeenCalledWith(
      'stale-option-added-to-bank',
      expect.objectContaining({ answer: 'Z' }),
    );
  });
});

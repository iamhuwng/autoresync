import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createReadingV2CanonicalFixture } from '../../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import { readReadingV2InstructionFacts } from '../../../../services/reading-v2/readingV2InstructionTemplates.service';
import type { ReadingV2CanonicalTaskType } from '../../../../types/readingV2Taxonomy';
import { MatchingEditor } from './MatchingEditor';

const MATCHING_TYPES = [
  'matching-headings',
  'matching-information',
  'matching-features',
  'matching-sentence-endings',
] as const satisfies readonly ReadingV2CanonicalTaskType[];

const buildProps = (taskType: (typeof MATCHING_TYPES)[number]) => {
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

describe('MatchingEditor', () => {
  it.each(MATCHING_TYPES)('renders split option bank with data-option-id and syncs optionReuse to answerRule & instructions for %s', (taskType) => {
    const props = buildProps(taskType);
    render(<MatchingEditor {...props} />);

    const firstLabel = taskType === 'matching-headings' ? 'i' : 'A';
    expect(screen.getByLabelText(`Option ${firstLabel} text`)).toHaveAttribute('data-option-id');
    expect(screen.getByRole('combobox', { name: 'Correct match for Question 1' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Allowed' }));
    expect(props.onTaskGroupChange).toHaveBeenCalledWith(expect.objectContaining({
      answerRule: expect.objectContaining({ optionReuse: 'allowed' }),
      instructionBlocks: expect.arrayContaining([
        expect.objectContaining({
          text: expect.stringMatching(/more than once/i),
        }),
      ]),
    }));

    fireEvent.click(screen.getByRole('button', { name: 'No reuse' }));
    expect(props.onTaskGroupChange).toHaveBeenCalledWith(expect.objectContaining({
      answerRule: expect.objectContaining({ optionReuse: 'disallowed' }),
    }));
  });

  it('auto-generates Roman numeral ix for matching-headings and renders Track C placement slot seam', () => {
    const props = buildProps('matching-headings');
    render(
      <MatchingEditor
        {...props}
        renderHeadingPlacementSlot={() => <div data-testid="track-c-heading-placement-seam">Inline toggle</div>}
      />,
    );

    expect(screen.getByTestId('track-c-heading-placement-seam')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add heading' }));
    expect(props.onOptionSetChange).toHaveBeenCalledWith(expect.objectContaining({
      options: expect.arrayContaining([expect.objectContaining({ label: 'ix' })]),
    }));
  });

  it('replaces "You may use a letter more than once." cleanly when switching to No reuse', () => {
    const props = buildProps('matching-features');
    const taskGroup = {
      ...props.taskGroup,
      instructionBlocks: [{ id: 'ins-1', text: 'NB You may use a letter more than once.' }],
    };
    render(<MatchingEditor {...props} taskGroup={taskGroup} />);

    fireEvent.click(screen.getByRole('button', { name: 'No reuse' }));
    expect(props.onTaskGroupChange).toHaveBeenCalledWith(expect.objectContaining({
      instructionBlocks: [{ id: 'ins-1', text: 'Use each letter only once.' }],
    }));
  });

  it('replaces "NB You may use the same letter more than once." cleanly so instruction facts match No reuse', () => {
    const props = buildProps('matching-features');
    const taskGroup = {
      ...props.taskGroup,
      instructionBlocks: [
        { id: 'ins-1', text: 'Write the correct letter, A-E, in boxes 1-3. NB You may use the same letter more than once.' },
      ],
    };
    render(<MatchingEditor {...props} taskGroup={taskGroup} />);

    fireEvent.click(screen.getByRole('button', { name: 'No reuse' }));
    const updatedGroup = props.onTaskGroupChange.mock.calls[0]?.[0];
    const combinedText = updatedGroup.instructionBlocks.map((b: { text: string }) => b.text).join('\n');
    expect(combinedText).toContain('Write the correct letter, A-E, in boxes 1-3.');
    expect(combinedText).toContain('Use each letter only once.');
    expect(readReadingV2InstructionFacts(combinedText).optionReuse).toBe('disallowed');
  });
});

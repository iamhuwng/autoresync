import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createReadingV2CanonicalFixture } from '../../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import { readReadingV2InstructionFacts } from '../../../../services/reading-v2/readingV2InstructionTemplates.service';
import { serializeMatchingHeadingsLayout } from '../../../../services/reading-v2/readingV2MatchingHeadingsLayout';
import { serializeReadingV2MatchingLayout } from '../../../../services/reading-v2/readingV2MatchingLayout';
import { validateReadingV2Draft } from '../../../../services/reading-v2/readingV2Validation.service';
import type { ReadingV2AnchorId, ReadingV2Document } from '../../../../types/readingV2.types';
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

  it('toggles matching-headings placement to passage-inline, clears mismatched legacy anchors, and shows paragraph link pickers', () => {
    const base = buildProps('matching-headings');
    const stimulusId = Object.keys(base.document.stimuli)[0]!;
    const baseStimulus = base.document.stimuli[stimulusId]!;
    if (baseStimulus.content.kind !== 'passage-content') {
      throw new Error('Expected passage stimulus');
    }

    const docWithLabelledParagraphs: ReadingV2Document = {
      ...base.document,
      stimuli: {
        ...base.document.stimuli,
        [stimulusId]: {
          ...baseStimulus,
          anchorIds: ['anchor-p-a' as ReadingV2AnchorId, 'anchor-p-b' as ReadingV2AnchorId],
          content: {
            kind: 'passage-content',
            paragraphs: [
              { anchorId: 'anchor-p-a' as ReadingV2AnchorId, label: 'A', text: 'First paragraph text.' },
              { anchorId: 'anchor-p-b' as ReadingV2AnchorId, label: 'B', text: 'Second paragraph text.' },
            ],
          },
        },
      },
    };

    const interactions = base.interactions.map((item, idx) => ({
      ...item,
      promptText: idx === 0 ? 'Paragraph A' : 'Paragraph B',
      // Row 0 matches Paragraph A; Row 1 deliberately points to Paragraph A (duplicate / legacy cycling)
      primaryAnchorId: 'anchor-p-a' as ReadingV2AnchorId,
    }));

    const onTaskGroupChange = vi.fn();
    const onInteractionChange = vi.fn();

    const { rerender } = render(
      <MatchingEditor
        {...base}
        document={docWithLabelledParagraphs}
        interactions={interactions}
        onTaskGroupChange={onTaskGroupChange}
        onInteractionChange={onInteractionChange}
      />,
    );

    expect(screen.getByRole('button', { name: 'Right pane (default)' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Inline above passage paragraphs' }));

    expect(onTaskGroupChange).toHaveBeenCalledWith(expect.objectContaining({
      layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
    }));
    // Second interaction had duplicate/mismatched anchor, so it must be cleared for explicit teacher confirmation
    expect(onInteractionChange).toHaveBeenCalledWith(expect.not.objectContaining({
      primaryAnchorId: 'anchor-p-a',
    }));

    const inlineGroup = {
      ...base.taskGroup,
      layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
    };
    const reconciledInteractions = [
      interactions[0]!,
      { ...interactions[1]!, primaryAnchorId: undefined },
    ];

    rerender(
      <MatchingEditor
        {...base}
        document={docWithLabelledParagraphs}
        taskGroup={inlineGroup}
        interactions={reconciledInteractions}
        onTaskGroupChange={onTaskGroupChange}
        onInteractionChange={onInteractionChange}
      />,
    );

    expect(screen.getByText('Missing paragraph link')).toBeInTheDocument();
    const pickerQ2 = screen.getByTestId('matching-heading-paragraph-link-2') as HTMLSelectElement;
    // Paragraph A is already used by Q1 so it must be disabled in Q2's picker
    const optionA = Array.from(pickerQ2.options).find((opt) => opt.value === 'anchor-p-a');
    const optionB = Array.from(pickerQ2.options).find((opt) => opt.value === 'anchor-p-b');
    expect(optionA?.disabled).toBe(true);
    expect(optionB?.disabled).toBe(false);

    fireEvent.change(pickerQ2, { target: { value: 'anchor-p-b' } });
    expect(onInteractionChange).toHaveBeenCalledWith(expect.objectContaining({
      interactionId: reconciledInteractions[1]!.interactionId,
      primaryAnchorId: 'anchor-p-b',
    }));
  });

  it('blocks publish validation for invalid passage-inline matching-headings while leaving right-pane untouched', () => {
    const doc = createReadingV2CanonicalFixture('matching-headings');
    const rightPaneResult = validateReadingV2Draft(doc);
    expect(rightPaneResult.blockingIssues.some((item) => item.code === 'invalid-matching-headings-inline-layout')).toBe(false);

    const taskGroup = Object.values(doc.taskGroups)[0]!;
    const invalidInlineDoc: ReadingV2Document = {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        [taskGroup.taskGroupId]: {
          ...taskGroup,
          layoutHint: serializeMatchingHeadingsLayout('passage-inline'),
        },
      },
      interactions: Object.fromEntries(
        Object.entries(doc.interactions).map(([id, interaction]) => [
          id,
          { ...interaction, primaryAnchorId: undefined },
        ]),
      ),
    };

    const invalidResult = validateReadingV2Draft(invalidInlineDoc);
    expect(invalidResult.canPublish).toBe(false);
    expect(invalidResult.blockingIssues.some((item) => item.code === 'invalid-matching-headings-inline-layout')).toBe(true);
  });

  it('renders Answer layout toggle (Drag and drop vs Radio matrix) for matching-information and matching-features', () => {
    for (const taskType of ['matching-information', 'matching-features', 'matching-sentence-endings'] as const) {
      const doc = createReadingV2CanonicalFixture(taskType);
      const taskGroup = Object.values(doc.taskGroups)[0]!;
      const interactions = taskGroup.interactionIds.map((id) => doc.interactions[id]!);
      const optionSet = Object.values(doc.optionSets)[0];
      const onTaskGroupChange = vi.fn();

      const { unmount } = render(
        <MatchingEditor
          document={doc}
          taskGroup={taskGroup}
          interactions={interactions}
          optionSet={optionSet}
          numberByInteractionId={new Map(interactions.map((item, idx) => [item.interactionId, idx + 1]))}
          onTaskGroupChange={onTaskGroupChange}
          onInteractionChange={vi.fn()}
          onInteractionRemove={vi.fn()}
          onOptionSetChange={vi.fn()}
          onAddQuestion={vi.fn()}
        />,
      );

      expect(screen.getByTestId('matching-display-mode-control')).toBeInTheDocument();
      expect(screen.queryByTestId('matching-headings-placement-control')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Drag and drop (default)' })).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(screen.getByRole('button', { name: 'Radio matrix (grid)' }));
      expect(onTaskGroupChange).toHaveBeenCalledWith(expect.objectContaining({
        layoutHint: serializeReadingV2MatchingLayout('radio-matrix'),
      }));
      unmount();
    }
  });
});

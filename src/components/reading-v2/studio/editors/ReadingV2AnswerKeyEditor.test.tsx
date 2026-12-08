import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createReadingV2CanonicalFixture } from '../../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import type { ReadingV2Document } from '../../../../types/readingV2.types';
import { toast } from '../../../modern';
import { ReadingV2GroupKeysAuditTable } from '../ReadingV2GroupKeysAuditTable';
import { ReadingV2TextAnswerKeyEditor } from './ReadingV2TextAnswerKeyEditor';

describe('ReadingV2TextAnswerKeyEditor & ReadingV2AnswerKeyVariancePanel', () => {
  it('adds and removes synonym chips via Enter and pipe, excludes/restores auto-variants, and tests live answers', () => {
    const doc = createReadingV2CanonicalFixture('sentence-completion');
    const taskGroup = Object.values(doc.taskGroups)[0]!;
    const baseInteraction = doc.interactions[taskGroup.interactionIds[0]!]!;
    let currentInteraction = {
      ...baseInteraction,
      scoringRule: { maxScore: 1, acceptableAnswers: ['colour'] },
    };

    const onInteractionChange = vi.fn((next) => {
      currentInteraction = next;
    });

    const { rerender } = render(
      <ReadingV2TextAnswerKeyEditor
        document={doc}
        taskGroup={taskGroup}
        interaction={currentInteraction}
        questionNumber={1}
        ariaLabel="Accepted answers for Question 1"
        wordLimit={2}
        onInteractionChange={onInteractionChange}
      />,
    );

    // Add synonym via Enter
    const synInput = screen.getByLabelText('Add synonym for Question 1');
    fireEvent.change(synInput, { target: { value: 'hue' } });
    fireEvent.keyDown(synInput, { key: 'Enter' });
    expect(onInteractionChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scoringRule: expect.objectContaining({ acceptableAnswers: ['colour', 'hue'] }),
      }),
    );

    rerender(
      <ReadingV2TextAnswerKeyEditor
        document={doc}
        taskGroup={taskGroup}
        interaction={currentInteraction}
        questionNumber={1}
        ariaLabel="Accepted answers for Question 1"
        wordLimit={2}
        onInteractionChange={onInteractionChange}
      />,
    );

    // Live "Test an answer" sandbox accepts US spelling auto-variant
    const testInput = screen.getByLabelText('Test an answer');
    fireEvent.change(testInput, { target: { value: 'color' } });
    expect(screen.getByText('Accepted · UK / US spelling format')).toBeInTheDocument();

    // Exclude auto-variant "color"
    fireEvent.click(screen.getByRole('button', { name: 'Exclude auto variant color' }));
    expect(currentInteraction.scoringRule.excludedAutoVariants).toEqual(['color']);

    rerender(
      <ReadingV2TextAnswerKeyEditor
        document={doc}
        taskGroup={taskGroup}
        interaction={currentInteraction}
        questionNumber={1}
        ariaLabel="Accepted answers for Question 1"
        wordLimit={2}
        onInteractionChange={onInteractionChange}
      />,
    );

    // Live sandbox now rejects "color"
    expect(screen.getByText('Not accepted')).toBeInTheDocument();

    // Restore excluded auto-variant
    fireEvent.click(screen.getByRole('button', { name: 'Restore 1 excluded' }));
    expect(currentInteraction.scoringRule.excludedAutoVariants).toBeUndefined();

    // Remove synonym chip "hue"
    fireEvent.click(screen.getByRole('button', { name: 'Remove synonym hue' }));
    expect(currentInteraction.scoringRule.acceptableAnswers).toEqual(['colour']);
  });

  it('preserves synonyms when clearing and replacing the primary answer and keeps exclusions across mid-edit typing', () => {
    const doc = createReadingV2CanonicalFixture('sentence-completion');
    const taskGroup = Object.values(doc.taskGroups)[0]!;
    const baseInteraction = doc.interactions[taskGroup.interactionIds[0]!]!;
    let currentInteraction = {
      ...baseInteraction,
      scoringRule: { maxScore: 1, acceptableAnswers: ['colour', 'archive'], excludedAutoVariants: ['color'] },
    };

    const onInteractionChange = vi.fn((next) => {
      currentInteraction = next;
    });

    const { rerender } = render(
      <ReadingV2TextAnswerKeyEditor
        document={doc}
        taskGroup={taskGroup}
        interaction={currentInteraction}
        questionNumber={1}
        ariaLabel="Accepted answers for Question 1"
        wordLimit={2}
        onInteractionChange={onInteractionChange}
      />,
    );

    const primaryInput = screen.getByLabelText('Accepted answers for Question 1');
    fireEvent.focus(primaryInput);

    // Intermediate unclosed paren must NOT drop excludedAutoVariants
    fireEvent.change(primaryInput, { target: { value: 'colour (shade' } });
    expect(currentInteraction.scoringRule.excludedAutoVariants).toEqual(['color']);
    fireEvent.change(primaryInput, { target: { value: 'colour (shade)' } });
    expect(currentInteraction.scoringRule.excludedAutoVariants).toEqual(['color']);

    // Clearing primary and typing a replacement must preserve the synonym "archive"
    fireEvent.change(primaryInput, { target: { value: '' } });
    rerender(
      <ReadingV2TextAnswerKeyEditor
        document={doc}
        taskGroup={taskGroup}
        interaction={currentInteraction}
        questionNumber={1}
        ariaLabel="Accepted answers for Question 1"
        wordLimit={2}
        onInteractionChange={onInteractionChange}
      />,
    );
    fireEvent.change(primaryInput, { target: { value: 'museum' } });
    fireEvent.blur(primaryInput);
    expect(currentInteraction.scoringRule.acceptableAnswers).toEqual(['museum', 'archive']);
  });

  it('offers one-click Trim and Raise word-limit repair actions with toast announcements', () => {
    const toastSpy = vi.spyOn(toast, 'success').mockImplementation(() => 'toast-1');
    const baseDoc = structuredClone(createReadingV2CanonicalFixture('sentence-completion')) as ReadingV2Document;
    const baseGroup = Object.values(baseDoc.taskGroups)[0]!;
    const firstId = baseGroup.interactionIds[0]!;
    const doc: ReadingV2Document = {
      ...baseDoc,
      taskGroups: {
        ...baseDoc.taskGroups,
        [baseGroup.taskGroupId]: {
          ...baseGroup,
          instructionBlocks: [
            { id: baseGroup.instructionBlocks[0]!.id, text: 'Choose ONE WORD ONLY from the passage for each answer.' },
          ],
          answerRule: { ...baseGroup.answerRule, wordLimit: 1, responseShape: { kind: 'free-text', wordLimit: 1 } },
        },
      },
      interactions: {
        ...baseDoc.interactions,
        [firstId]: {
          ...baseDoc.interactions[firstId]!,
          responseShape: { kind: 'free-text', wordLimit: 1 },
          scoringRule: { maxScore: 1, acceptableAnswers: ['(the) library'] },
        },
      },
    };
    const taskGroup = doc.taskGroups[baseGroup.taskGroupId]!;
    const interaction = doc.interactions[firstId]!;
    const onDocumentChange = vi.fn();

    render(
      <ReadingV2TextAnswerKeyEditor
        document={doc}
        taskGroup={taskGroup}
        interaction={interaction}
        questionNumber={1}
        ariaLabel="Accepted answers for Question 1"
        wordLimit={1}
        onInteractionChange={vi.fn()}
        onDocumentChange={onDocumentChange}
      />,
    );

    // Trim repair
    fireEvent.click(screen.getByRole('button', { name: 'Trim to "library"' }));
    expect(onDocumentChange).toHaveBeenCalledWith(
      expect.objectContaining({
        interactions: expect.objectContaining({
          [firstId]: expect.objectContaining({
            scoringRule: expect.objectContaining({ acceptableAnswers: ['library'] }),
          }),
        }),
      }),
    );
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('Ctrl+Z to undo'));

    // Raise repair
    fireEvent.click(screen.getByRole('button', { name: /Raise limit to NO MORE THAN TWO WORDS/i }));
    expect(onDocumentChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        taskGroups: expect.objectContaining({
          [baseGroup.taskGroupId]: expect.objectContaining({
            answerRule: expect.objectContaining({ wordLimit: 2 }),
          }),
        }),
      }),
    );
    toastSpy.mockRestore();
  });
});

describe('ReadingV2GroupKeysAuditTable', () => {
  it('edits text keys inline with Enter commit and Escape cancel', () => {
    const doc = createReadingV2CanonicalFixture('sentence-completion');
    const taskGroup = Object.values(doc.taskGroups)[0]!;
    const interactions = taskGroup.interactionIds.map((id) => doc.interactions[id]!);
    const numberByInteractionId = new Map(interactions.map((item, idx) => [item.interactionId, idx + 1]));
    const onInteractionChange = vi.fn();

    render(
      <ReadingV2GroupKeysAuditTable
        taskGroup={taskGroup}
        interactions={interactions}
        optionSets={doc.optionSets}
        numberByInteractionId={numberByInteractionId}
        onInteractionChange={onInteractionChange}
      />,
    );

    const q1Input = screen.getByLabelText('Q1 answer key') as HTMLInputElement;
    fireEvent.focus(q1Input);
    fireEvent.change(q1Input, { target: { value: 'harbour | port' } });
    fireEvent.keyDown(q1Input, { key: 'Enter' });

    expect(onInteractionChange).toHaveBeenCalledWith(
      expect.objectContaining({
        interactionId: interactions[0]!.interactionId,
        scoringRule: expect.objectContaining({ acceptableAnswers: ['harbour', 'port'] }),
      }),
    );

    // Escape cancels without committing
    const q2Input = screen.getByLabelText('Q2 answer key') as HTMLInputElement;
    fireEvent.focus(q2Input);
    fireEvent.change(q2Input, { target: { value: 'discarded' } });
    fireEvent.keyDown(q2Input, { key: 'Escape' });
    expect(onInteractionChange).toHaveBeenCalledTimes(1);
  });

  it('validates option-based and TFNG keys and warns on invalid input', () => {
    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => 'warn-1');
    const mcqDoc = createReadingV2CanonicalFixture('multiple-choice');
    const mcqGroup = Object.values(mcqDoc.taskGroups)[0]!;
    const mcqInteractions = mcqGroup.interactionIds.map((id) => mcqDoc.interactions[id]!);
    const mcqNumbers = new Map(mcqInteractions.map((item, idx) => [item.interactionId, idx + 1]));
    const onInteractionChange = vi.fn();

    render(
      <ReadingV2GroupKeysAuditTable
        taskGroup={mcqGroup}
        interactions={mcqInteractions}
        optionSet={Object.values(mcqDoc.optionSets)[0]}
        optionSets={mcqDoc.optionSets}
        numberByInteractionId={mcqNumbers}
        onInteractionChange={onInteractionChange}
      />,
    );

    const mcqInput = screen.getByLabelText('Q1 answer key');
    fireEvent.focus(mcqInput);
    fireEvent.change(mcqInput, { target: { value: 'Z' } });
    fireEvent.keyDown(mcqInput, { key: 'Enter' });

    expect(onInteractionChange).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid option'));

    // Valid lowercase option normalizes to canonical label
    fireEvent.focus(mcqInput);
    fireEvent.change(mcqInput, { target: { value: 'b' } });
    fireEvent.keyDown(mcqInput, { key: 'Enter' });
    expect(onInteractionChange).toHaveBeenCalledWith(
      expect.objectContaining({
        scoringRule: expect.objectContaining({ acceptableAnswers: ['B'] }),
      }),
    );
    warnSpy.mockRestore();
  });

  it('toggles Punctuation sensitive strictness and reflects it in the live answer sandbox', () => {
    const doc = createReadingV2CanonicalFixture('sentence-completion');
    const taskGroup = Object.values(doc.taskGroups)[0]!;
    const baseInteraction = doc.interactions[taskGroup.interactionIds[0]!]!;
    let currentInteraction = {
      ...baseInteraction,
      scoringRule: { maxScore: 1, acceptableAnswers: ['part-time'] },
    };

    const onInteractionChange = vi.fn((next) => {
      currentInteraction = next;
    });

    const { rerender } = render(
      <ReadingV2TextAnswerKeyEditor
        document={doc}
        taskGroup={taskGroup}
        interaction={currentInteraction}
        questionNumber={1}
        ariaLabel="Accepted answers for Question 1"
        wordLimit={2}
        onInteractionChange={onInteractionChange}
      />,
    );

    const testInput = screen.getByLabelText('Test an answer');
    fireEvent.change(testInput, { target: { value: 'part time' } });
    expect(screen.getByText('Accepted · Primary answer')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Punctuation sensitive'));
    expect(currentInteraction.scoringRule.punctuationSensitive).toBe(true);

    rerender(
      <ReadingV2TextAnswerKeyEditor
        document={doc}
        taskGroup={taskGroup}
        interaction={currentInteraction}
        questionNumber={1}
        ariaLabel="Accepted answers for Question 1"
        wordLimit={2}
        onInteractionChange={onInteractionChange}
      />,
    );

    expect(screen.getByText('Exact punctuation')).toBeInTheDocument();
    expect(screen.getByText('Not accepted')).toBeInTheDocument();
  });
});

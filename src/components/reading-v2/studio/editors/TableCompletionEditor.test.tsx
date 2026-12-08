import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createReadingV2CanonicalFixture } from '../../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import { deriveReadingV2VisibleNumbers } from '../../../../services/reading-v2/readingV2Numbering.service';
import type { ReadingV2Document, ReadingV2Interaction } from '../../../../types/readingV2.types';
import { TableCompletionEditor } from './TableCompletionEditor';

const getTableGroupFixture = () => {
  const document = createReadingV2CanonicalFixture('table-completion');
  const taskGroup = Object.values(document.taskGroups)[0]!;
  const interactions = taskGroup.interactionIds.map((id) => document.interactions[id]!);
  return {
    document,
    taskGroup,
    interactions,
    authoringNumbers: deriveReadingV2VisibleNumbers([taskGroup], document.interactions),
  };
};

const renderEditor = (
  overrides: Partial<{
    document: ReadingV2Document;
    interactions: readonly ReadingV2Interaction[];
    selectedLinkAnchorId: string | null;
  }> = {},
) => {
  const fixture = getTableGroupFixture();
  const document = overrides.document ?? fixture.document;
  const taskGroup = Object.values(document.taskGroups)[0]!;
  const interactions =
    overrides.interactions ?? taskGroup.interactionIds.map((id) => document.interactions[id]!);
  const authoringNumbers = deriveReadingV2VisibleNumbers([taskGroup], document.interactions);
  const numberByInteractionId = new Map(authoringNumbers.map((entry) => [entry.interactionId, entry.displayNumber]));
  const onDocumentChange = vi.fn();
  const onTableCompletionAction = vi.fn();
  const onQuestionLinkNavigation = vi.fn();
  const onQuestionLinkRepair = vi.fn();

  render(
    <TableCompletionEditor
      document={document}
      taskGroup={taskGroup}
      interactions={interactions}
      optionSets={document.optionSets}
      numberByInteractionId={numberByInteractionId}
      authoringNumbers={authoringNumbers}
      selectedQuestionLink={
        overrides.selectedLinkAnchorId
          ? { anchorId: overrides.selectedLinkAnchorId, taskGroupId: taskGroup.taskGroupId, source: 'block' }
          : null
      }
      onTaskGroupChange={vi.fn()}
      onInteractionChange={vi.fn()}
      onInteractionRemove={vi.fn()}
      onOptionSetChange={vi.fn()}
      onDocumentChange={onDocumentChange}
      onTableCompletionAction={onTableCompletionAction}
      onQuestionLinkNavigation={onQuestionLinkNavigation}
      onQuestionLinkRepair={onQuestionLinkRepair}
      onAddQuestion={vi.fn()}
    />,
  );

  return {
    document,
    taskGroup,
    onDocumentChange,
    onTableCompletionAction,
    onQuestionLinkNavigation,
    onQuestionLinkRepair,
  };
};

const selectTableCell = (row: number, column: number) => {
  fireEvent.click(screen.getByLabelText(`Table cell ${row}.${column} text`));
};

const enableCellSelectionMode = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Select Cells' }));
};

describe('TableCompletionEditor', () => {
  it('highlights and navigates linked table blanks from the table grid and answer card', () => {
    const fixture = getTableGroupFixture();
    const firstAnchorId = fixture.interactions[0]!.primaryAnchorId!;
    const { onQuestionLinkNavigation } = renderEditor({ selectedLinkAnchorId: firstAnchorId });

    const blankIndicator = screen.getByRole('button', { name: 'Reveal Question 1 table blank' });
    expect(blankIndicator).toHaveAttribute('data-linked-selected', 'true');
    expect(screen.getByLabelText('Correct answers for Question 1').closest('.rv2-table-answer-row')).toHaveAttribute(
      'data-linked-selected',
      'true',
    );

    fireEvent.click(blankIndicator);
    expect(onQuestionLinkNavigation).toHaveBeenCalledWith(
      expect.objectContaining({
        anchorId: firstAnchorId,
        interactionId: fixture.interactions[0]!.interactionId,
        taskGroupId: fixture.taskGroup.taskGroupId,
        source: 'block',
      }),
    );
  });

  it('repairs table blanks that still have anchors but lost their linked interaction', () => {
    const fixture = getTableGroupFixture();
    const orphanedInteractionId = fixture.interactions[0]!.interactionId;
    const orphanedAnchorId = fixture.interactions[0]!.primaryAnchorId!;
    const remainingInteractions = { ...fixture.document.interactions };
    delete remainingInteractions[orphanedInteractionId];
    const orphanedDocument: ReadingV2Document = {
      ...fixture.document,
      interactions: remainingInteractions,
      taskGroups: {
        ...fixture.document.taskGroups,
        [fixture.taskGroup.taskGroupId]: {
          ...fixture.taskGroup,
          interactionIds: fixture.taskGroup.interactionIds.filter((id) => id !== orphanedInteractionId),
        },
      },
    };
    const { onDocumentChange, onQuestionLinkNavigation, onQuestionLinkRepair } = renderEditor({
      document: orphanedDocument,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Create linked question' }));

    const repairedDocument = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const repairedTaskGroup = repairedDocument.taskGroups[fixture.taskGroup.taskGroupId]!;
    const repairedInteraction = repairedTaskGroup.interactionIds
      .map((id) => repairedDocument.interactions[id])
      .find((item) => item?.primaryAnchorId === orphanedAnchorId);

    expect(repairedInteraction).toEqual(
      expect.objectContaining({
        primaryAnchorId: orphanedAnchorId,
        responseShape: { kind: 'structured-entry', structure: 'table' },
      }),
    );
    expect(onQuestionLinkRepair).toHaveBeenCalledWith(
      'table-blank-linked-question-created',
      expect.objectContaining({ anchorId: orphanedAnchorId }),
    );
    expect(onQuestionLinkNavigation).toHaveBeenCalledWith(
      expect.objectContaining({ anchorId: orphanedAnchorId, source: 'repair' }),
    );
  });

  it('edits table title, cells, word limit, and pipe-delimited answers in canonical draft state', () => {
    const { onDocumentChange, onTableCompletionAction } = renderEditor();

    expect(screen.getByLabelText('Table cell 2.1 text')).toHaveValue('_____');
    expect(screen.getByLabelText('Inline blanks for table cell 2.1')).toHaveTextContent('1');

    fireEvent.change(screen.getByLabelText('Table title'), { target: { value: 'Medicinal plants table' } });
    expect(onDocumentChange).toHaveBeenCalledWith(
      expect.objectContaining({
        stimuli: expect.objectContaining({
          'stimulus-table-completion': expect.objectContaining({ title: 'Medicinal plants table' }),
        }),
      }),
    );
    expect(onTableCompletionAction).toHaveBeenCalledWith('table-title-updated', expect.anything());

    fireEvent.change(screen.getByLabelText('Table cell 2.1 text'), { target: { value: 'Gingko' } });
    expect(onDocumentChange).toHaveBeenCalledWith(
      expect.objectContaining({
        stimuli: expect.objectContaining({
          'stimulus-table-completion': expect.objectContaining({
            content: expect.objectContaining({
              rows: expect.arrayContaining([expect.arrayContaining([expect.objectContaining({ text: 'Gingko' })])]),
            }),
          }),
        }),
      }),
    );

    fireEvent.change(screen.getByLabelText('Table completion word limit'), { target: { value: '3' } });
    expect(onDocumentChange).toHaveBeenCalledWith(
      expect.objectContaining({
        taskGroups: expect.objectContaining({
          'task-group-table-completion': expect.objectContaining({
            answerRule: expect.objectContaining({ wordLimit: 3 }),
          }),
        }),
      }),
    );

    fireEvent.change(screen.getByLabelText('Correct answers for Question 2'), {
      target: { value: 'China, east | Chinese region' },
    });
    expect(onDocumentChange).toHaveBeenCalledWith(
      expect.objectContaining({
        interactions: expect.objectContaining({
          'interaction-table-completion-2': expect.objectContaining({
            placeholder: false,
            scoringRule: expect.objectContaining({
              acceptableAnswers: ['China, east', 'Chinese region'],
            }),
          }),
        }),
      }),
    );

    expect(screen.queryByLabelText('Student Preview')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show student preview' }));
    expect(screen.getByLabelText('Student Preview')).toBeInTheDocument();
  });

  it('turns a table cell into a blank with an anchor and a structured interaction', () => {
    const { onDocumentChange, taskGroup } = renderEditor();

    selectTableCell(1, 1);
    fireEvent.click(screen.getByRole('button', { name: 'Insert blank' }));

    const nextDocument = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const nextTaskGroup = nextDocument.taskGroups[taskGroup.taskGroupId]!;
    const blankAnchorIds = nextTaskGroup.stimulusRefs[0]?.anchorIds ?? [];
    const linkedInteractions = nextTaskGroup.interactionIds.map((id) => nextDocument.interactions[id]!);

    expect(blankAnchorIds.length).toBe(3);
    expect(Object.values(nextDocument.anchors).filter((a) => a.kind === 'table-cell')).toHaveLength(3);
    expect(linkedInteractions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          responseShape: { kind: 'structured-entry', structure: 'table' },
          primaryAnchorId: expect.stringContaining('table-r1-c1'),
        }),
      ]),
    );
  });

  it('uses the table toolbar to mark selected blanks and keep the header row explicit', () => {
    const { onDocumentChange, onTableCompletionAction, taskGroup } = renderEditor();

    selectTableCell(1, 1);
    fireEvent.click(screen.getByRole('button', { name: 'Insert blank' }));

    const blankDocument = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const blankTable = blankDocument.stimuli[blankDocument.taskGroups[taskGroup.taskGroupId]!.stimulusRefs[0]!.stimulusId]!;
    if (blankTable.content.kind !== 'table-content') throw new Error('Expected table fixture');
    expect(blankTable.content.rows[0]?.[0]).toEqual(
      expect.objectContaining({ isBlank: true, anchorId: expect.stringContaining('table-r1-c1'), text: 'Feature _____' }),
    );
    expect(onTableCompletionAction).toHaveBeenCalledWith(
      'table-inline-blanks-inserted',
      expect.objectContaining({ selectedCellCount: 1 }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Header Row' }));
    const headerDocument = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const headerTable = headerDocument.stimuli[headerDocument.taskGroups[taskGroup.taskGroupId]!.stimulusRefs[0]!.stimulusId]!;
    if (headerTable.content.kind !== 'table-content') throw new Error('Expected table fixture');
    expect(headerTable.content.rows[0]?.map((c) => c.role)).toEqual(['header', 'header']);
    expect(onTableCompletionAction).toHaveBeenCalledWith(
      'table-header-row-marked',
      expect.objectContaining({ taskGroupId: taskGroup.taskGroupId }),
    );
  });

  it('inserts a table blank at the active cell caret instead of only appending', () => {
    const { onDocumentChange, taskGroup } = renderEditor();
    const cellInput = screen.getByLabelText('Table cell 1.1 text') as HTMLInputElement;

    act(() => {
      fireEvent.focus(cellInput);
      cellInput.setSelectionRange(3, 3);
      fireEvent.select(cellInput);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Insert blank' }));

    const nextDocument = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const tableStimulus = nextDocument.stimuli[nextDocument.taskGroups[taskGroup.taskGroupId]!.stimulusRefs[0]!.stimulusId]!;
    if (tableStimulus.content.kind !== 'table-content') throw new Error('Expected table fixture');
    expect(tableStimulus.content.rows[0]?.[0]).toEqual(expect.objectContaining({ isBlank: true, text: 'Fea _____ ture' }));
  });

  it('applies pasted spreadsheet text as editable table rows and blank questions', () => {
    const { onDocumentChange, taskGroup, onTableCompletionAction } = renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
    fireEvent.change(screen.getByLabelText('Paste table from spreadsheet'), {
      target: { value: 'Feature\tDetail\nPlant\t___\nUse\t[blank]' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply Pasted Table' }));

    const nextDocument = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const nextTaskGroup = nextDocument.taskGroups[taskGroup.taskGroupId]!;
    const tableStimulus = nextDocument.stimuli[nextTaskGroup.stimulusRefs[0]!.stimulusId]!;

    expect(tableStimulus.content).toEqual(
      expect.objectContaining({
        kind: 'table-content',
        rows: [
          [expect.objectContaining({ text: 'Feature', role: 'header' }), expect.objectContaining({ text: 'Detail', role: 'header' })],
          [expect.objectContaining({ text: 'Plant', role: 'body' }), expect.objectContaining({ text: '_____', isBlank: true })],
          [expect.objectContaining({ text: 'Use', role: 'body' }), expect.objectContaining({ text: '_____', isBlank: true })],
        ],
      }),
    );
    expect(nextTaskGroup.interactionIds).toHaveLength(2);
    expect(onTableCompletionAction).toHaveBeenCalledWith('table-paste-applied', expect.objectContaining({ blankCount: 2 }));
  });

  it('persists rectangular merge and split with durable blank question links and restores source text', () => {
    const { onDocumentChange, taskGroup } = renderEditor();

    enableCellSelectionMode();
    selectTableCell(2, 1);
    selectTableCell(2, 2);
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));

    const mergedDocument = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const mergedTaskGroup = mergedDocument.taskGroups[taskGroup.taskGroupId]!;
    const mergedTable = mergedDocument.stimuli[mergedTaskGroup.stimulusRefs[0]!.stimulusId]!;
    if (mergedTable.content.kind !== 'table-content') throw new Error('Expected table fixture');

    expect(mergedTable.content.rows[1]?.[0]).toEqual(
      expect.objectContaining({
        colSpan: 2,
        rowSpan: 1,
        isBlank: true,
        anchorIds: ['anchor-table-completion-1', 'anchor-table-completion-2'],
      }),
    );

    cleanup();
    const splitRender = renderEditor({ document: mergedDocument });
    selectTableCell(2, 1);
    fireEvent.click(screen.getByRole('button', { name: 'Split' }));

    const splitDocument = splitRender.onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const splitTable = splitDocument.stimuli[splitDocument.taskGroups[taskGroup.taskGroupId]!.stimulusRefs[0]!.stimulusId]!;
    if (splitTable.content.kind !== 'table-content') throw new Error('Expected table fixture');
    expect(splitTable.content.rows[1]).toHaveLength(2);
    expect(JSON.stringify(splitTable.content.rows[1])).not.toContain('splitSourceCells');
  });

  it('blocks removing rows or columns crossed by merged cells', () => {
    const { onDocumentChange } = renderEditor();

    enableCellSelectionMode();
    selectTableCell(2, 1);
    selectTableCell(2, 2);
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));

    const columnMergedDocument = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    cleanup();
    renderEditor({ document: columnMergedDocument });

    expect(screen.getByRole('button', { name: 'Delete column' })).toBeDisabled();
    expect(screen.getByText('Split merged cells that extend into the last column before removing it.')).toBeInTheDocument();

    cleanup();
    const rowRender = renderEditor();
    enableCellSelectionMode();
    selectTableCell(1, 1);
    selectTableCell(2, 1);
    fireEvent.click(screen.getByRole('button', { name: 'Merge' }));

    const rowMergedDocument = rowRender.onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    cleanup();
    renderEditor({ document: rowMergedDocument });

    expect(screen.getByRole('button', { name: 'Delete row' })).toBeDisabled();
    expect(screen.getByText('Split merged cells that extend into the last row before removing it.')).toBeInTheDocument();
  });
});

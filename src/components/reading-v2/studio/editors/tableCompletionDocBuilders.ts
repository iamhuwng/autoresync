import {
  readingV2Ids,
  type ReadingV2Document,
  type ReadingV2Interaction,
  type ReadingV2TableCellContent,
  type ReadingV2TaskGroup,
} from '../../../../types/readingV2.types';
import {
  countInlineBlankMarkers,
  createCellId,
  createTableResponseShape,
  createUniqueTableAnchorId,
  createUniqueTableInteractionId,
  getBlankCells,
  getCellAnchorIds,
  normalizeInlineBlankText,
  normalizeTableRows,
  TABLE_BLANK_MARKER,
  type TableStimulus,
} from './tableCompletionHelpers';

export const createStarterTableDocument = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
): ReadingV2Document => {
  const stimulusId = readingV2Ids.stimulusId(`${taskGroup.taskGroupId}-table`);
  const anchorOne = createUniqueTableAnchorId(document, taskGroup, 1, 1);
  const anchorTwo = createUniqueTableAnchorId(document, taskGroup, 2, 1);
  const existingInteractions = taskGroup.interactionIds
    .map((id) => document.interactions[id])
    .filter((item): item is ReadingV2Interaction => Boolean(item));
  const interactionOneId =
    existingInteractions[0]?.interactionId ?? createUniqueTableInteractionId(document, taskGroup, anchorOne);
  const interactionTwoId =
    existingInteractions[1]?.interactionId ?? createUniqueTableInteractionId(document, taskGroup, anchorTwo);

  const tableStimulus: TableStimulus = {
    stimulusId,
    kind: 'table-shell',
    title: taskGroup.groupTitle ?? 'Table Completion',
    content: {
      kind: 'table-content',
      rows: [
        [
          { cellId: createCellId(taskGroup, 0, 0), text: 'Category', role: 'header', rowSpan: 1, colSpan: 1 },
          { cellId: createCellId(taskGroup, 0, 1), text: 'Answer', role: 'header', rowSpan: 1, colSpan: 1 },
        ],
        [
          { cellId: createCellId(taskGroup, 1, 0), text: 'Item 1', role: 'body', rowSpan: 1, colSpan: 1 },
          { cellId: createCellId(taskGroup, 1, 1), anchorId: anchorOne, anchorIds: [anchorOne], text: TABLE_BLANK_MARKER, role: 'body', isBlank: true, rowSpan: 1, colSpan: 1 },
        ],
        [
          { cellId: createCellId(taskGroup, 2, 0), text: 'Item 2', role: 'body', rowSpan: 1, colSpan: 1 },
          { cellId: createCellId(taskGroup, 2, 1), anchorId: anchorTwo, anchorIds: [anchorTwo], text: TABLE_BLANK_MARKER, role: 'body', isBlank: true, rowSpan: 1, colSpan: 1 },
        ],
      ],
    },
    anchorIds: [anchorOne, anchorTwo],
  };

  const section = document.sections[taskGroup.sectionId];
  const nextStimulusIds = section?.stimulusIds.includes(stimulusId)
    ? section.stimulusIds
    : [...(section?.stimulusIds ?? []), stimulusId];
  const responseShape = createTableResponseShape();

  return {
    ...document,
    sections: section
      ? { ...document.sections, [section.sectionId]: { ...section, stimulusIds: nextStimulusIds } }
      : document.sections,
    stimuli: { ...document.stimuli, [stimulusId]: tableStimulus },
    anchors: {
      ...document.anchors,
      [anchorOne]: { anchorId: anchorOne, stimulusId, kind: 'table-cell', label: 'Question blank 1' },
      [anchorTwo]: { anchorId: anchorTwo, stimulusId, kind: 'table-cell', label: 'Question blank 2' },
    },
    taskGroups: {
      ...document.taskGroups,
      [taskGroup.taskGroupId]: {
        ...taskGroup,
        stimulusRefs: [{ stimulusId, anchorIds: [anchorOne, anchorTwo] }],
        interactionIds: [interactionOneId, interactionTwoId],
        answerRule: { ...taskGroup.answerRule, responseShape, wordLimit: taskGroup.answerRule.wordLimit ?? 2 },
      },
    },
    interactions: {
      ...document.interactions,
      [interactionOneId]: {
        ...existingInteractions[0],
        interactionId: interactionOneId,
        taskGroupId: taskGroup.taskGroupId,
        responseShape,
        scoringRule: existingInteractions[0]?.scoringRule ?? { maxScore: 1, acceptableAnswers: [] },
        reviewLabel: existingInteractions[0]?.reviewLabel ?? {},
        promptText: existingInteractions[0]?.promptText ?? 'Table blank 1',
        primaryAnchorId: anchorOne,
        placeholder: !existingInteractions[0]?.scoringRule.acceptableAnswers?.some((a) => a.trim()),
      },
      [interactionTwoId]: {
        ...existingInteractions[1],
        interactionId: interactionTwoId,
        taskGroupId: taskGroup.taskGroupId,
        responseShape,
        scoringRule: existingInteractions[1]?.scoringRule ?? { maxScore: 1, acceptableAnswers: [] },
        reviewLabel: existingInteractions[1]?.reviewLabel ?? {},
        promptText: existingInteractions[1]?.promptText ?? 'Table blank 2',
        primaryAnchorId: anchorTwo,
        placeholder: !existingInteractions[1]?.scoringRule.acceptableAnswers?.some((a) => a.trim()),
      },
    },
  };
};

export const rebuildTableDocument = (
  document: ReadingV2Document,
  taskGroup: ReadingV2TaskGroup,
  stimulus: TableStimulus,
  rows: readonly (readonly ReadingV2TableCellContent[])[],
): ReadingV2Document => {
  const normalizedInputRows = normalizeTableRows(rows, taskGroup);
  const previousTableAnchorIds = new Set(
    stimulus.content.rows.flatMap((row) => row.flatMap((cell) => getCellAnchorIds(cell))),
  );
  const interactionsByAnchorId = new Map(
    taskGroup.interactionIds
      .map((id) => document.interactions[id])
      .filter((item): item is ReadingV2Interaction => Boolean(item?.primaryAnchorId))
      .map((item) => [item.primaryAnchorId as string, item]),
  );
  const unassignedInteractions = taskGroup.interactionIds
    .map((id) => document.interactions[id])
    .filter((item): item is ReadingV2Interaction => Boolean(item) && !item.primaryAnchorId);
  const responseShape = createTableResponseShape();

  const nextRows = normalizedInputRows.map((row, rowIndex) =>
    row.map((cell, cellIndex) => {
      const text = normalizeInlineBlankText(cell.text);
      const inlineBlankCount = countInlineBlankMarkers(text);
      if (inlineBlankCount === 0) {
        const { anchorId: _anchorId, anchorIds: _anchorIds, ...rest } = cell;
        return { ...rest, text, isBlank: false };
      }
      const existingAnchorIds = getCellAnchorIds(cell);
      const anchorIds = Array.from({ length: inlineBlankCount }, (_, blankIndex) =>
        existingAnchorIds[blankIndex] ?? createUniqueTableAnchorId(document, taskGroup, rowIndex, cellIndex, blankIndex),
      );
      return { ...cell, text, anchorId: anchorIds[0], anchorIds, isBlank: true };
    }),
  );

  const nextBlankCells = getBlankCells(nextRows);
  const nextAnchorIds = nextBlankCells
    .map(({ anchorId }) => anchorId)
    .filter((anchorId, index, list) => list.indexOf(anchorId) === index);
  const nextInteractions: Record<string, ReadingV2Interaction> = { ...document.interactions };
  const nextInteractionIds: ReadingV2Interaction['interactionId'][] = [];

  nextBlankCells.forEach(({ rowIndex, cellIndex, anchorId }, blankIndex) => {
    const existing = interactionsByAnchorId.get(anchorId) ?? unassignedInteractions.shift();
    const interactionId = existing?.interactionId ?? createUniqueTableInteractionId(document, taskGroup, anchorId);
    nextInteractionIds.push(interactionId);
    nextInteractions[interactionId] = {
      ...existing,
      interactionId,
      taskGroupId: taskGroup.taskGroupId,
      responseShape,
      scoringRule: existing?.scoringRule ?? { maxScore: 1, acceptableAnswers: [] },
      reviewLabel: existing?.reviewLabel ?? {},
      promptText: !document.anchors[anchorId]
        ? `Table blank at row ${rowIndex + 1}, column ${cellIndex + 1}`
        : existing?.promptText ?? `Table blank ${blankIndex + 1}`,
      primaryAnchorId: anchorId,
      placeholder: !existing?.scoringRule.acceptableAnswers?.some((a) => a.trim().length > 0),
      contextAnchorIds: [anchorId],
    };
  });

  taskGroup.interactionIds
    .filter((id) => !nextInteractionIds.includes(id))
    .forEach((id) => {
      delete nextInteractions[id];
    });

  const nextAnchors = { ...document.anchors };
  previousTableAnchorIds.forEach((anchorId) => {
    if (!nextAnchorIds.includes(anchorId)) delete nextAnchors[anchorId];
  });
  nextAnchorIds.forEach((anchorId, index) => {
    nextAnchors[anchorId] = {
      ...nextAnchors[anchorId],
      anchorId,
      stimulusId: stimulus.stimulusId,
      kind: 'table-cell',
      label: nextAnchors[anchorId]?.label ?? `Question blank ${index + 1}`,
    };
  });

  return {
    ...document,
    stimuli: {
      ...document.stimuli,
      [stimulus.stimulusId]: { ...stimulus, content: { kind: 'table-content', rows: nextRows }, anchorIds: nextAnchorIds },
    },
    anchors: nextAnchors,
    taskGroups: {
      ...document.taskGroups,
      [taskGroup.taskGroupId]: {
        ...taskGroup,
        answerRule: { ...taskGroup.answerRule, responseShape, wordLimit: taskGroup.answerRule.wordLimit ?? 2 },
        stimulusRefs: [{ stimulusId: stimulus.stimulusId, anchorIds: nextAnchorIds }],
        interactionIds: nextInteractionIds,
        validationState: {
          issues: taskGroup.validationState.issues.filter(
            (issue) => !taskGroup.interactionIds.includes(readingV2Ids.interactionId(issue.objectId ?? 'missing')),
          ),
        },
      },
    },
    interactions: nextInteractions,
  };
};

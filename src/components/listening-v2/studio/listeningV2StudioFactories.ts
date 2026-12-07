import {
  LISTENING_V2_ENGINE,
  LISTENING_V2_SCHEMA_VERSION,
  type ListeningV2CanonicalTaskType,
} from '../../../types/listeningV2Taxonomy';
import type {
  ListeningV2Document,
  ListeningV2Interaction,
  ListeningV2OptionSet,
  ListeningV2Part,
  ListeningV2PartNumber,
  ListeningV2TaskGroup,
} from '../../../types/listeningV2.types';
import type { ListeningV2StudioTaskMeta } from './listeningV2Studio.types';
import { extractTemplateInteractionIds } from '../../../services/listening-v2/listeningV2TextNormalization';
import { removeRichTemplateBlanks } from '../../../services/listening-v2/listeningV2RichText';

export const LISTENING_V2_STUDIO_TASK_CATALOG: readonly ListeningV2StudioTaskMeta[] = [
  {
    taskType: 'form-completion',
    family: 'Completion',
    label: 'Form Completion',
    description: 'Structured rows with labels and fill-in-the-blank fields (ideal for Part 1).',
    keywords: ['form', 'booking', 'application', 'part 1', 'blank'],
  },
  {
    taskType: 'note-completion',
    family: 'Completion',
    label: 'Note Completion',
    description: 'Headings and indented bullet notes with inline blanks (ideal for Parts 1 & 4).',
    keywords: ['notes', 'bullets', 'lecture', 'part 4', 'outline'],
  },
  {
    taskType: 'sentence-completion',
    family: 'Completion',
    label: 'Sentence Completion',
    description: 'Numbered sentences with one or more inline blanks.',
    keywords: ['sentence', 'gap', 'fill'],
  },
  {
    taskType: 'summary-completion-text',
    family: 'Completion',
    label: 'Summary Completion (Type Answer)',
    description: 'Paragraph summary where students type missing words.',
    keywords: ['summary', 'paragraph', 'text', 'write'],
  },
  {
    taskType: 'summary-completion-list',
    family: 'Completion',
    label: 'Summary Completion (Option Bank)',
    description: 'Paragraph summary where students choose from a lettered word list.',
    keywords: ['summary', 'word bank', 'list', 'drag', 'options'],
  },
  {
    taskType: 'short-answer',
    family: 'Completion',
    label: 'Short-Answer Questions',
    description: 'Direct questions supporting single answers or "List TWO / THREE" items.',
    keywords: ['short', 'list two', 'list three', 'question'],
  },
  {
    taskType: 'table-completion',
    family: 'Structured Layout',
    label: 'Table Completion',
    description: 'Visual table grid with header cells, merged cells, and inline blanks.',
    keywords: ['table', 'grid', 'columns', 'rows', 'schedule'],
  },
  {
    taskType: 'flowchart-completion-text',
    family: 'Structured Layout',
    label: 'Flow-Chart Completion (Type Answer)',
    description: 'Step-by-step process boxes where students type missing words.',
    keywords: ['flowchart', 'process', 'steps', 'sequence'],
  },
  {
    taskType: 'flowchart-completion-list',
    family: 'Structured Layout',
    label: 'Flow-Chart Completion (Option Bank)',
    description: 'Step-by-step process boxes filled from a shared lettered option bank.',
    keywords: ['flowchart', 'process', 'steps', 'options', 'drag'],
  },
  {
    taskType: 'multiple-choice',
    family: 'Multiple Choice',
    label: 'Multiple Choice (Single Answer)',
    description: 'Standard A / B / C radio questions with one correct option.',
    keywords: ['mcq', 'choice', 'single', 'radio'],
  },
  {
    taskType: 'multiple-select',
    family: 'Multiple Choice',
    label: 'Multiple Choice (Choose TWO / THREE)',
    description: 'Checkbox set where students pick 2 or 3 answers for continuous question numbers.',
    keywords: ['choose two', 'choose three', 'multi', 'checkbox', 'select'],
  },
  {
    taskType: 'matching',
    family: 'Matching',
    label: 'Matching',
    description: 'Match numbered items to a lettered option bank (drag bank or radio grid).',
    keywords: ['matching', 'match', 'speakers', 'opinions', 'grid'],
  },
  {
    taskType: 'visual-labelling',
    family: 'Visual Labelling',
    label: 'Map / Plan / Diagram Labelling',
    description: 'Label locations on an image via clickable hotspots, split matrix, or text inputs.',
    keywords: ['map', 'plan', 'diagram', 'image', 'hotspot', 'label'],
  },
];

let studioSeq = 0;
export function nextStudioId(prefix: string): string {
  studioSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${studioSeq.toString(36)}`;
}

export function createBlankListeningV2Document(
  title = 'Untitled Listening Test',
  documentId = nextStudioId('lisv2_doc'),
): ListeningV2Document {
  return {
    engine: LISTENING_V2_ENGINE,
    schemaVersion: LISTENING_V2_SCHEMA_VERSION,
    documentId,
    title,
    description: '',
    difficulty: 'Intermediate',
    tags: [],
    durationMinutes: 30,
    parts: [
      { partId: 'part-1', partNumber: 1, title: 'Part 1', taskGroupIds: [] },
      { partId: 'part-2', partNumber: 2, title: 'Part 2', taskGroupIds: [] },
      { partId: 'part-3', partNumber: 3, title: 'Part 3', taskGroupIds: [] },
      { partId: 'part-4', partNumber: 4, title: 'Part 4', taskGroupIds: [] },
    ],
    taskGroups: {},
    interactions: {},
    optionSets: {},
  };
}

function updatePart(
  parts: ListeningV2Document['parts'],
  partNumber: ListeningV2PartNumber,
  updater: (part: ListeningV2Part) => ListeningV2Part,
): ListeningV2Document['parts'] {
  return parts.map((p) => (p.partNumber === partNumber ? updater(p) : p)) as unknown as ListeningV2Document['parts'];
}

function makeDefaultOptionSet(optionSetId: string, title: string, count = 4): ListeningV2OptionSet {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  return {
    optionSetId,
    title,
    items: letters.slice(0, count).map((label) => ({
      label,
      text: `Option ${label}`,
    })),
  };
}

function makeTextInteraction(
  interactionId: string,
  taskGroupId: string,
  partId: string,
  acceptedAnswer = 'answer',
): ListeningV2Interaction {
  return {
    interactionId,
    taskGroupId,
    partId,
    scoringRule: {
      acceptedAnswers: [acceptedAnswer],
      caseSensitive: false,
      allowThousandsNormalization: true,
    },
  };
}

export function createTaskGroupInDocument(
  doc: ListeningV2Document,
  partNumber: ListeningV2PartNumber,
  taskType: ListeningV2CanonicalTaskType,
): { readonly doc: ListeningV2Document; readonly taskGroupId: string } {
  const part = doc.parts.find((p) => p.partNumber === partNumber) ?? doc.parts[0];
  const partId = part.partId;
  const taskGroupId = nextStudioId('grp');

  const newInteractions: Record<string, ListeningV2Interaction> = {};
  const newOptionSets: Record<string, ListeningV2OptionSet> = {};
  let group: ListeningV2TaskGroup;

  switch (taskType) {
    case 'form-completion': {
      const i1 = nextStudioId('int');
      newInteractions[i1] = makeTextInteraction(i1, taskGroupId, partId, 'Harrison');
      group = {
        taskGroupId,
        partId,
        taskType: 'form-completion',
        instructions: 'Complete the form below.',
        wordLimitRule: 'one-word-and-or-number',
        formTitle: 'Registration Form',
        rows: [{ rowId: nextStudioId('row'), label: 'Name', template: `{{${i1}}}` }],
        interactionIds: [i1],
      };
      break;
    }

    case 'note-completion': {
      const i1 = nextStudioId('int');
      newInteractions[i1] = makeTextInteraction(i1, taskGroupId, partId, 'library');
      group = {
        taskGroupId,
        partId,
        taskType: 'note-completion',
        instructions: 'Complete the notes below.',
        wordLimitRule: 'one-word-only',
        notesTitle: 'Lecture Notes',
        blocks: [
          { blockId: nextStudioId('blk'), kind: 'heading', indent: 0, template: 'Key Topic' },
          {
            blockId: nextStudioId('blk'),
            kind: 'bullet',
            indent: 1,
            template: `Main facility: {{${i1}}}`,
          },
        ],
        interactionIds: [i1],
      };
      break;
    }

    case 'table-completion': {
      const i1 = nextStudioId('int');
      newInteractions[i1] = makeTextInteraction(i1, taskGroupId, partId, 'Tuesday');
      group = {
        taskGroupId,
        partId,
        taskType: 'table-completion',
        instructions: 'Complete the table below.',
        wordLimitRule: 'one-word-and-or-number',
        tableTitle: 'Schedule Summary',
        rows: [
          [
            { cellId: nextStudioId('cell'), role: 'header', rowSpan: 1, colSpan: 1, template: 'Item' },
            { cellId: nextStudioId('cell'), role: 'header', rowSpan: 1, colSpan: 1, template: 'Details' },
          ],
          [
            { cellId: nextStudioId('cell'), role: 'body', rowSpan: 1, colSpan: 1, template: 'Session 1' },
            { cellId: nextStudioId('cell'), role: 'body', rowSpan: 1, colSpan: 1, template: `Held on {{${i1}}}` },
          ],
        ],
        interactionIds: [i1],
      };
      break;
    }

    case 'sentence-completion': {
      const i1 = nextStudioId('int');
      newInteractions[i1] = makeTextInteraction(i1, taskGroupId, partId, 'solar');
      group = {
        taskGroupId,
        partId,
        taskType: 'sentence-completion',
        instructions: 'Complete the sentences below.',
        wordLimitRule: 'two-words-only',
        items: [{ interactionId: i1, template: `The centre uses {{${i1}}} energy.` }],
        interactionIds: [i1],
      };
      break;
    }

    case 'summary-completion-text': {
      const i1 = nextStudioId('int');
      newInteractions[i1] = makeTextInteraction(i1, taskGroupId, partId, 'funding');
      group = {
        taskGroupId,
        partId,
        taskType: 'summary-completion-text',
        instructions: 'Complete the summary below.',
        wordLimitRule: 'one-word-only',
        summaryTitle: 'Project Summary',
        paragraphs: [`The project succeeded due to extra {{${i1}}} from local partners.`],
        interactionIds: [i1],
      };
      break;
    }

    case 'summary-completion-list': {
      const i1 = nextStudioId('int');
      const optId = nextStudioId('opt');
      newOptionSets[optId] = makeDefaultOptionSet(optId, 'Options', 4);
      newInteractions[i1] = {
        interactionId: i1,
        taskGroupId,
        partId,
        optionSetId: optId,
        scoringRule: { acceptedAnswers: [] },
      };
      group = {
        taskGroupId,
        partId,
        taskType: 'summary-completion-list',
        instructions: 'Complete the summary using the list of words below.',
        summaryTitle: 'Research Overview',
        paragraphs: [`The team focused on {{${i1}}} during the first stage.`],
        optionSetId: optId,
        allowReuse: false,
        interactionIds: [i1],
      };
      break;
    }

    case 'flowchart-completion-text': {
      const i1 = nextStudioId('int');
      newInteractions[i1] = makeTextInteraction(i1, taskGroupId, partId, 'filtered');
      group = {
        taskGroupId,
        partId,
        taskType: 'flowchart-completion-text',
        instructions: 'Complete the flow-chart below.',
        wordLimitRule: 'one-word-only',
        flowchartTitle: 'Process Steps',
        steps: [
          { stepId: nextStudioId('step'), isContextOnly: true, template: 'Raw material arrives' },
          { stepId: nextStudioId('step'), isContextOnly: false, template: `Water is {{${i1}}}` },
        ],
        interactionIds: [i1],
      };
      break;
    }

    case 'flowchart-completion-list': {
      const i1 = nextStudioId('int');
      const optId = nextStudioId('opt');
      newOptionSets[optId] = makeDefaultOptionSet(optId, 'Step Options', 4);
      newInteractions[i1] = {
        interactionId: i1,
        taskGroupId,
        partId,
        optionSetId: optId,
        scoringRule: { acceptedAnswers: ['A'] },
      };
      group = {
        taskGroupId,
        partId,
        taskType: 'flowchart-completion-list',
        instructions: 'Choose the correct letter from the box for each step.',
        flowchartTitle: 'Production Stages',
        steps: [
          { stepId: nextStudioId('step'), isContextOnly: true, template: 'Initial briefing' },
          { stepId: nextStudioId('step'), isContextOnly: false, template: `Next stage: {{${i1}}}` },
        ],
        optionSetId: optId,
        allowReuse: false,
        interactionIds: [i1],
      };
      break;
    }

    case 'multiple-choice': {
      const i1 = nextStudioId('int');
      const optId = nextStudioId('opt');
      newOptionSets[optId] = makeDefaultOptionSet(optId, 'Choices', 3);
      newInteractions[i1] = {
        interactionId: i1,
        taskGroupId,
        partId,
        optionSetId: optId,
        scoringRule: { acceptedAnswers: ['A'] },
      };
      group = {
        taskGroupId,
        partId,
        taskType: 'multiple-choice',
        instructions: 'Choose the correct letter, A, B or C.',
        items: [{ interactionId: i1, prompt: 'What is the speaker mainly discussing?', optionSetId: optId }],
        interactionIds: [i1],
      };
      break;
    }

    case 'multiple-select': {
      const i1 = nextStudioId('int');
      const optId = nextStudioId('opt');
      newOptionSets[optId] = makeDefaultOptionSet(optId, 'Options', 5);
      newInteractions[i1] = {
        interactionId: i1,
        taskGroupId,
        partId,
        optionSetId: optId,
        scoringRule: { acceptedAnswers: ['A', 'C'] },
      };
      group = {
        taskGroupId,
        partId,
        taskType: 'multiple-select',
        instructions: 'Choose TWO letters, A–E.',
        prompt: 'Which TWO facilities are included in the membership?',
        optionSetId: optId,
        selectionLimit: 2,
        interactionId: i1,
        interactionIds: [i1],
      };
      break;
    }

    case 'matching': {
      const i1 = nextStudioId('int');
      const optId = nextStudioId('opt');
      newOptionSets[optId] = makeDefaultOptionSet(optId, 'Categories', 4);
      newInteractions[i1] = {
        interactionId: i1,
        taskGroupId,
        partId,
        optionSetId: optId,
        scoringRule: { acceptedAnswers: ['A'] },
      };
      group = {
        taskGroupId,
        partId,
        taskType: 'matching',
        instructions: 'Match each item with the correct option.',
        optionBankTitle: 'Options',
        optionSetId: optId,
        allowReuse: false,
        layout: 'drag-bank',
        items: [{ interactionId: i1, prompt: 'First topic' }],
        interactionIds: [i1],
      };
      break;
    }

    case 'visual-labelling': {
      const i1 = nextStudioId('int');
      const optId = nextStudioId('opt');
      newOptionSets[optId] = makeDefaultOptionSet(optId, 'Map Labels', 5);
      newInteractions[i1] = {
        interactionId: i1,
        taskGroupId,
        partId,
        optionSetId: optId,
        scoringRule: { acceptedAnswers: ['A'] },
      };
      group = {
        taskGroupId,
        partId,
        taskType: 'visual-labelling',
        instructions: 'Label the map below. Write the correct letter, A–E.',
        visualKind: 'map',
        presentation: 'hotspot-drag',
        imageUrl: 'https://placehold.co/640x360?text=Map+Image',
        imageAlt: 'Site map',
        optionSetId: optId,
        allowReuse: false,
        items: [{ interactionId: i1, label: 'Main Entrance', hotspot: { x: 50, y: 50 } }],
        interactionIds: [i1],
      };
      break;
    }

    case 'short-answer': {
      const i1 = nextStudioId('int');
      newInteractions[i1] = makeTextInteraction(i1, taskGroupId, partId, 'passport');
      group = {
        taskGroupId,
        partId,
        taskType: 'short-answer',
        instructions: 'Answer the questions below.',
        wordLimitRule: 'two-words-and-or-number',
        mode: 'single',
        items: [{ interactionId: i1, prompt: 'What must visitors bring?', slotCount: 1 }],
        interactionIds: [i1],
      };
      break;
    }
  }

  return {
    taskGroupId,
    doc: {
      ...doc,
      parts: updatePart(doc.parts, partNumber, (p) => ({
        ...p,
        taskGroupIds: [...p.taskGroupIds, taskGroupId],
      })),
      taskGroups: { ...doc.taskGroups, [taskGroupId]: group },
      interactions: { ...doc.interactions, ...newInteractions },
      optionSets: { ...doc.optionSets, ...newOptionSets },
    },
  };
}

export function moveTaskGroupInPart(
  doc: ListeningV2Document,
  partNumber: ListeningV2PartNumber,
  taskGroupId: string,
  direction: -1 | 1,
): ListeningV2Document {
  return {
    ...doc,
    parts: updatePart(doc.parts, partNumber, (part) => {
      const idx = part.taskGroupIds.indexOf(taskGroupId);
      const nextIdx = idx + direction;
      if (idx < 0 || nextIdx < 0 || nextIdx >= part.taskGroupIds.length) return part;
      const copy = [...part.taskGroupIds];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved!);
      return { ...part, taskGroupIds: copy };
    }),
  };
}

function collectOptionSetIdsInGroup(
  group: ListeningV2TaskGroup,
  interactions: Readonly<Record<string, ListeningV2Interaction>>,
): Set<string> {
  const ids = new Set<string>();
  if ('optionSetId' in group && typeof group.optionSetId === 'string' && group.optionSetId) {
    ids.add(group.optionSetId);
  }
  if (group.taskType === 'multiple-choice') {
    for (const item of group.items) {
      if (item.optionSetId) ids.add(item.optionSetId);
    }
  }
  for (const intId of group.interactionIds) {
    const optId = interactions[intId]?.optionSetId;
    if (optId) ids.add(optId);
  }
  return ids;
}

export function pruneUnusedOptionSets(
  optionSets: Readonly<Record<string, ListeningV2OptionSet>>,
  taskGroups: Readonly<Record<string, ListeningV2TaskGroup>>,
  interactions: Readonly<Record<string, ListeningV2Interaction>>,
): Record<string, ListeningV2OptionSet> {
  const used = new Set<string>();
  for (const group of Object.values(taskGroups)) {
    for (const optId of collectOptionSetIdsInGroup(group, interactions)) {
      used.add(optId);
    }
  }
  for (const interaction of Object.values(interactions)) {
    if (interaction.optionSetId) used.add(interaction.optionSetId);
  }
  const next: Record<string, ListeningV2OptionSet> = {};
  for (const [id, set] of Object.entries(optionSets)) {
    if (used.has(id)) next[id] = set;
  }
  return next;
}

export function deleteTaskGroupFromDocument(
  doc: ListeningV2Document,
  partNumber: ListeningV2PartNumber,
  taskGroupId: string,
): ListeningV2Document {
  const group = doc.taskGroups[taskGroupId];
  const nextTaskGroups = { ...doc.taskGroups };
  delete nextTaskGroups[taskGroupId];

  const nextInteractions = { ...doc.interactions };
  if (group) {
    for (const id of group.interactionIds) {
      delete nextInteractions[id];
    }
  }

  const nextOptionSets = pruneUnusedOptionSets(doc.optionSets, nextTaskGroups, nextInteractions);

  return {
    ...doc,
    parts: updatePart(doc.parts, partNumber, (part) => ({
      ...part,
      taskGroupIds: part.taskGroupIds.filter((id) => id !== taskGroupId),
    })),
    taskGroups: nextTaskGroups,
    interactions: nextInteractions,
    optionSets: nextOptionSets,
  };
}

export function duplicateTaskGroupInDocument(
  doc: ListeningV2Document,
  partNumber: ListeningV2PartNumber,
  taskGroupId: string,
): { readonly doc: ListeningV2Document; readonly taskGroupId: string } {
  const original = doc.taskGroups[taskGroupId];
  if (!original) return { doc, taskGroupId };

  const newGroupId = nextStudioId('grp');
  const idMap = new Map<string, string>();
  const optMap = new Map<string, string>();
  const nextOptionSets = { ...doc.optionSets };
  const nextInteractions = { ...doc.interactions };

  for (const oldOptId of collectOptionSetIdsInGroup(original, doc.interactions)) {
    const existingOpt = doc.optionSets[oldOptId];
    if (existingOpt) {
      const newOptId = nextStudioId('opt');
      optMap.set(oldOptId, newOptId);
      nextOptionSets[newOptId] = {
        ...(JSON.parse(JSON.stringify(existingOpt)) as ListeningV2OptionSet),
        optionSetId: newOptId,
      };
    }
  }

  for (const oldId of original.interactionIds) {
    const newId = nextStudioId('int');
    idMap.set(oldId, newId);
    const oldInt = doc.interactions[oldId];
    if (oldInt) {
      const clonedInt = JSON.parse(JSON.stringify(oldInt)) as ListeningV2Interaction;
      const mappedOptId =
        clonedInt.optionSetId && optMap.has(clonedInt.optionSetId)
          ? optMap.get(clonedInt.optionSetId)
          : clonedInt.optionSetId;
      nextInteractions[newId] = {
        ...clonedInt,
        interactionId: newId,
        taskGroupId: newGroupId,
        ...(mappedOptId ? { optionSetId: mappedOptId } : {}),
      };
    }
  }

  // Remap interaction IDs and optionSet IDs inside cloned group JSON safely
  let rawGroup = JSON.stringify(original);
  for (const [oldId, newId] of idMap.entries()) {
    rawGroup = rawGroup.split(oldId).join(newId);
  }
  for (const [oldOptId, newOptId] of optMap.entries()) {
    rawGroup = rawGroup.split(oldOptId).join(newOptId);
  }
  const clonedGroup = {
    ...(JSON.parse(rawGroup) as ListeningV2TaskGroup),
    taskGroupId: newGroupId,
  };

  return {
    taskGroupId: newGroupId,
    doc: {
      ...doc,
      parts: updatePart(doc.parts, partNumber, (part) => {
        const idx = part.taskGroupIds.indexOf(taskGroupId);
        const copy = [...part.taskGroupIds];
        copy.splice(idx >= 0 ? idx + 1 : copy.length, 0, newGroupId);
        return { ...part, taskGroupIds: copy };
      }),
      taskGroups: { ...doc.taskGroups, [newGroupId]: clonedGroup },
      interactions: nextInteractions,
      optionSets: nextOptionSets,
    },
  };
}

function resolveInteractionOptionSetId(
  doc: ListeningV2Document,
  interaction: ListeningV2Interaction,
): string | undefined {
  if (interaction.optionSetId) return interaction.optionSetId;
  const parentGroup = doc.taskGroups[interaction.taskGroupId];
  if (!parentGroup) return undefined;
  if ('optionSetId' in parentGroup && typeof parentGroup.optionSetId === 'string' && parentGroup.optionSetId) {
    return parentGroup.optionSetId;
  }
  if (parentGroup.taskType === 'multiple-choice') {
    return parentGroup.items.find((item) => item.interactionId === interaction.interactionId)?.optionSetId;
  }
  return undefined;
}

export function updateOptionSetWithAnswerRemap(
  doc: ListeningV2Document,
  optionSetId: string,
  nextOptionSet: ListeningV2OptionSet,
  labelRemap?: Readonly<Record<string, string | null>>,
): ListeningV2Document {
  const nextOptionSets = { ...doc.optionSets, [optionSetId]: nextOptionSet };
  if (!labelRemap) {
    return { ...doc, optionSets: nextOptionSets };
  }

  const canonicalByUpper = new Map<string, string>();
  for (const item of nextOptionSet.items) {
    const upper = item.label.trim().toUpperCase();
    if (upper && !canonicalByUpper.has(upper)) {
      canonicalByUpper.set(upper, item.label);
    }
  }
  const normalizedRemap = new Map<string, string | null>();
  for (const [oldLabel, newLabel] of Object.entries(labelRemap)) {
    const oldUpper = oldLabel.trim().toUpperCase();
    if (!oldUpper) continue;
    normalizedRemap.set(oldUpper, newLabel ? newLabel.trim().toUpperCase() : null);
  }

  const fallbackLabel = nextOptionSet.items[0]?.label ?? 'A';
  const nextInteractions = { ...doc.interactions };

  for (const [intId, interaction] of Object.entries(doc.interactions)) {
    if (resolveInteractionOptionSetId(doc, interaction) !== optionSetId) continue;
    const remapped = Array.from(
      new Set(
        interaction.scoringRule.acceptedAnswers
          .map((ans) => {
            const upper = ans.trim().toUpperCase();
            if (!upper) return null;
            const mappedUpper = normalizedRemap.has(upper) ? normalizedRemap.get(upper) : upper;
            return mappedUpper ? (canonicalByUpper.get(mappedUpper) ?? null) : null;
          })
          .filter((ans): ans is string => Boolean(ans)),
      ),
    );
    const parentGroup = doc.taskGroups[interaction.taskGroupId];
    let finalAnswers = remapped;
    if (parentGroup?.taskType === 'multiple-select') {
      // Never auto-promote a distractor when a correct option is deleted;
      // keep surviving remapped answers only so incomplete keys remain visible and blocked at publish.
      finalAnswers = remapped.slice(0, parentGroup.selectionLimit);
    } else if (
      parentGroup?.taskType === 'flowchart-completion-list' ||
      parentGroup?.taskType === 'summary-completion-list' ||
      parentGroup?.taskType === 'matching' ||
      parentGroup?.taskType === 'visual-labelling'
    ) {
      // Preserve empty/unkeyed option-list, matching, and visual-labelling keys and never
      // auto-assign a fallback letter when options are reordered or the last accepted option is removed.
      finalAnswers = remapped;
    } else if (finalAnswers.length === 0) {
      finalAnswers = [fallbackLabel];
    }
    nextInteractions[intId] = {
      ...interaction,
      scoringRule: {
        ...interaction.scoringRule,
        acceptedAnswers: finalAnswers,
      },
    };
  }

  return {
    ...doc,
    optionSets: nextOptionSets,
    interactions: nextInteractions,
  };
}

function getGroupTemplates(group: ListeningV2TaskGroup): readonly string[] | null {
  switch (group.taskType) {
    case 'form-completion':
      return group.rows.flatMap((r) => [r.label, r.template]);
    case 'note-completion':
      return group.blocks.map((b) => b.template);
    case 'table-completion':
      return group.rows.flatMap((row) => row.map((cell) => cell.template));
    case 'sentence-completion':
      return group.items.map((item) => item.template);
    case 'summary-completion-text':
    case 'summary-completion-list':
      return group.paragraphs;
    case 'flowchart-completion-text':
    case 'flowchart-completion-list':
      return group.steps.map((s) => s.template);
    default:
      return null;
  }
}

export function pruneOrphanedTemplateInteractions(
  doc: ListeningV2Document,
  taskGroupId: string,
): ListeningV2Document {
  const group = doc.taskGroups[taskGroupId];
  if (!group) return doc;
  const templates = getGroupTemplates(group);
  if (!templates) return doc;

  const referencedIds = new Set<string>();
  for (const tpl of templates) {
    for (const id of extractTemplateInteractionIds(tpl)) {
      referencedIds.add(id);
    }
  }

  const nextInteractionIds = group.interactionIds.filter((id) => referencedIds.has(id));
  if (nextInteractionIds.length === group.interactionIds.length) {
    return doc;
  }

  const nextInteractions = { ...doc.interactions };
  for (const id of group.interactionIds) {
    if (!referencedIds.has(id) && nextInteractions[id]?.taskGroupId === taskGroupId) {
      delete nextInteractions[id];
    }
  }

  return {
    ...doc,
    taskGroups: {
      ...doc.taskGroups,
      [taskGroupId]: {
        ...group,
        interactionIds: nextInteractionIds,
      },
    },
    interactions: nextInteractions,
  };
}

export function removeTemplateBlankFromDocument(
  doc: ListeningV2Document,
  taskGroupId: string,
  interactionId: string,
): ListeningV2Document {
  const group = doc.taskGroups[taskGroupId];
  if (!group) return doc;

  const stripToken = (text: string) => removeRichTemplateBlanks(text, interactionId, true);

  let updatedGroup: ListeningV2TaskGroup = group;
  switch (group.taskType) {
    case 'form-completion':
      updatedGroup = {
        ...group,
        rows: group.rows.map((r) => ({
          ...r,
          label: stripToken(r.label),
          template: stripToken(r.template),
        })),
      };
      break;
    case 'note-completion':
      updatedGroup = {
        ...group,
        blocks: group.blocks.map((b) => ({ ...b, template: stripToken(b.template) })),
      };
      break;
    case 'table-completion':
      updatedGroup = {
        ...group,
        rows: group.rows.map((row) =>
          row.map((cell) => ({ ...cell, template: stripToken(cell.template) })),
        ),
      };
      break;
    case 'sentence-completion':
      updatedGroup = {
        ...group,
        items: group.items.map((item) => ({ ...item, template: stripToken(item.template) })),
      };
      break;
    case 'summary-completion-text':
    case 'summary-completion-list':
      updatedGroup = {
        ...group,
        paragraphs: group.paragraphs.map((p) => stripToken(p)),
      };
      break;
    case 'flowchart-completion-text':
    case 'flowchart-completion-list':
      updatedGroup = {
        ...group,
        steps: group.steps.map((s) => ({ ...s, template: stripToken(s.template) })),
      };
      break;
    default:
      return doc;
  }

  return pruneOrphanedTemplateInteractions(
    {
      ...doc,
      taskGroups: { ...doc.taskGroups, [taskGroupId]: updatedGroup },
    },
    taskGroupId,
  );
}

export function insertBlankIntoDocument(
  doc: ListeningV2Document,
  taskGroupId: string,
  partId: string,
  optionSetId?: string,
): { readonly doc: ListeningV2Document; readonly interactionId: string } {
  const interactionId = nextStudioId('int');
  const interaction: ListeningV2Interaction = optionSetId
    ? {
        interactionId,
        taskGroupId,
        partId,
        optionSetId,
        scoringRule: { acceptedAnswers: ['A'] },
      }
    : makeTextInteraction(interactionId, taskGroupId, partId, 'answer');

  const group = doc.taskGroups[taskGroupId];
  if (!group) return { doc, interactionId };

  return {
    interactionId,
    doc: {
      ...doc,
      taskGroups: {
        ...doc.taskGroups,
        [taskGroupId]: {
          ...group,
          interactionIds: [...group.interactionIds, interactionId],
        },
      },
      interactions: {
        ...doc.interactions,
        [interactionId]: interaction,
      },
    },
  };
}

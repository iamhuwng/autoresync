import {
  readingV2Ids,
  type ReadingV2Anchor,
  type ReadingV2AnchorId,
  type ReadingV2AnchorKind,
  type ReadingV2Interaction,
  type ReadingV2Option,
  type ReadingV2OptionSet,
  type ReadingV2ResponseShape,
  type ReadingV2Section,
  type ReadingV2StimulusContent,
  type ReadingV2StimulusNode,
  type ReadingV2TaskGroup,
} from '../../../types/readingV2.types';
import {
  getReadingV2TaskFamily,
  type ReadingV2CanonicalTaskType,
} from '../../../types/readingV2Taxonomy';

const DIAGRAM_SVG_DATA_URI =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="%23ffffff"/><rect x="24" y="30" width="120" height="140" fill="none" stroke="%23475569" stroke-width="4"/><circle cx="230" cy="100" r="48" fill="none" stroke="%23475569" stroke-width="4"/></svg>';

export interface MutableHarnessDocBuilder {
  readonly sectionIds: ReadingV2Section['sectionId'][];
  readonly sections: Record<string, ReadingV2Section>;
  readonly stimuli: Record<string, ReadingV2StimulusNode>;
  readonly anchors: Record<string, ReadingV2Anchor>;
  readonly taskGroups: Record<string, ReadingV2TaskGroup>;
  readonly interactions: Record<string, ReadingV2Interaction>;
  readonly optionSets: Record<string, ReadingV2OptionSet>;
}

export const createHarnessDocBuilder = (): MutableHarnessDocBuilder => ({
  sectionIds: [],
  sections: {},
  stimuli: {},
  anchors: {},
  taskGroups: {},
  interactions: {},
  optionSets: {},
});

export const addHarnessStimulus = (
  builder: MutableHarnessDocBuilder,
  input: {
    readonly id: string;
    readonly kind: ReadingV2StimulusNode['kind'];
    readonly title: string;
    readonly content: ReadingV2StimulusContent;
    readonly anchors: readonly { readonly id: string; readonly kind: ReadingV2AnchorKind; readonly label: string }[];
  },
): ReadingV2StimulusNode['stimulusId'] => {
  const stimulusId = readingV2Ids.stimulusId(input.id);
  const anchorIds = input.anchors.map((entry) => {
    const anchorId = readingV2Ids.anchorId(entry.id);
    builder.anchors[anchorId] = { anchorId, stimulusId, kind: entry.kind, label: entry.label };
    return anchorId;
  });
  builder.stimuli[stimulusId] = { stimulusId, kind: input.kind, title: input.title, content: input.content, anchorIds };
  return stimulusId;
};

export const addHarnessOptionSet = (
  builder: MutableHarnessDocBuilder,
  id: string,
  taskGroupId: ReadingV2TaskGroup['taskGroupId'],
  options: readonly [string, string][],
): ReadingV2OptionSet['optionSetId'] => {
  const optionSetId = readingV2Ids.optionSetId(id);
  builder.optionSets[optionSetId] = {
    optionSetId,
    taskGroupId,
    options: options.map(([label, text]): ReadingV2Option => ({
      optionId: `${id}-${label.toLowerCase()}`,
      label,
      text,
    })),
  };
  return optionSetId;
};

interface GroupItemSpec {
  readonly id: string;
  readonly displayNumber: number;
  readonly answerSlotCount?: number;
  readonly promptText: string;
  readonly primaryAnchorId: ReadingV2AnchorId;
  readonly acceptableAnswers: readonly string[];
  readonly maxScore?: number;
  readonly orderMatters?: boolean;
}

export const addHarnessTaskGroup = (
  builder: MutableHarnessDocBuilder,
  input: {
    readonly sectionId: ReadingV2Section['sectionId'];
    readonly id: string;
    readonly taskType: ReadingV2CanonicalTaskType;
    readonly groupTitle: string;
    readonly instruction: string;
    readonly stimulusId: ReadingV2StimulusNode['stimulusId'];
    readonly responseShape: ReadingV2ResponseShape;
    readonly wordLimit?: number;
    readonly optionReuse?: 'allowed' | 'disallowed';
    readonly optionSetId?: ReadingV2OptionSet['optionSetId'];
    readonly layoutHint?: string;
    readonly items: readonly GroupItemSpec[];
  },
): ReadingV2TaskGroup['taskGroupId'] => {
  const taskGroupId = readingV2Ids.taskGroupId(input.id);
  const interactionIds = input.items.map((item) => {
    const interactionId = readingV2Ids.interactionId(item.id);
    builder.interactions[interactionId] = {
      interactionId,
      taskGroupId,
      responseShape: input.responseShape,
      scoringRule: {
        maxScore: item.maxScore ?? 1,
        acceptableAnswers: item.acceptableAnswers,
        caseSensitive: false,
        punctuationSensitive: false,
        ...(item.orderMatters !== undefined ? { orderMatters: item.orderMatters } : {}),
      },
      reviewLabel: {
        displayNumber: item.displayNumber,
        ...(item.answerSlotCount ? { answerSlotCount: item.answerSlotCount } : {}),
      },
      promptText: item.promptText,
      primaryAnchorId: item.primaryAnchorId,
    };
    return interactionId;
  });

  builder.taskGroups[taskGroupId] = {
    taskGroupId,
    sectionId: input.sectionId,
    officialTaskType: input.taskType,
    engineeringFamily: getReadingV2TaskFamily(input.taskType),
    groupTitle: input.groupTitle,
    instructionBlocks: [{ id: `${input.id}-instr`, text: input.instruction }],
    answerRule: {
      responseShape: input.responseShape,
      ...(input.wordLimit !== undefined ? { wordLimit: input.wordLimit } : {}),
      ...(input.optionReuse !== undefined ? { optionReuse: input.optionReuse } : {}),
      casing: 'ignored',
      punctuation: 'ignored',
    },
    stimulusRefs: [{ stimulusId: input.stimulusId }],
    optionSetRefs: input.optionSetId ? [input.optionSetId] : [],
    interactionIds,
    ...(input.layoutHint ? { layoutHint: input.layoutHint } : {}),
    validationState: { issues: [] },
  };
  return taskGroupId;
};

export const addHarnessPassageOne = (builder: MutableHarnessDocBuilder): void => {
  const sectionId = readingV2Ids.sectionId('sec-p1');
  const a1 = readingV2Ids.anchorId('p1-a1');
  const a2 = readingV2Ids.anchorId('p1-a2');
  const a3 = readingV2Ids.anchorId('p1-a3');
  const stimulusId = addHarnessStimulus(builder, {
    id: 'stim-p1-passage', kind: 'passage', title: 'Harbor Tidal Observatory',
    content: {
      kind: 'passage-content',
      paragraphs: [
        { anchorId: a1, label: 'A', text: 'Engineers built the coastal gauge house from seasoned timber along a 1,200 metres breakwater.' },
        { anchorId: a2, label: 'B', text: 'Each bronze float rose inside a vertical copper well, driving a brass wheel that inked tide height onto paper drums.' },
        { anchorId: a3, label: 'C', text: 'Archivists later digitized the paper rolls to compare storm surges across three decades of harbor records.' },
      ],
    },
    anchors: [
      { id: a1, kind: 'paragraph', label: 'Paragraph A' },
      { id: a2, kind: 'paragraph', label: 'Paragraph B' },
      { id: a3, kind: 'paragraph', label: 'Paragraph C' },
    ],
  });
  const sumListOptId = addHarnessOptionSet(builder, 'opt-p1-summary-list', readingV2Ids.taskGroupId('tg-p1-summary-list'), [
    ['A', 'paper drums'], ['B', 'stone piers'], ['C', 'copper well'],
  ]);
  const taskGroupIds = [
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p1-sentence', taskType: 'sentence-completion', groupTitle: 'Sentence Completion',
      instruction: 'Choose NO MORE THAN TWO WORDS AND/OR A NUMBER from the passage for each answer.',
      stimulusId, responseShape: { kind: 'free-text', wordLimit: 2 }, wordLimit: 2,
      items: [
        { id: 'int-q1', displayNumber: 1, promptText: 'The gauge house was framed using seasoned _____.', primaryAnchorId: a1, acceptableAnswers: ['timber', 'hardwood'] },
        { id: 'int-q2', displayNumber: 2, promptText: 'The outer breakwater extends for _____.', primaryAnchorId: a1, acceptableAnswers: ['1,200 metres', '1200 metres'] },
      ],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p1-summary-text', taskType: 'summary-completion-text', groupTitle: 'Summary From Text',
      instruction: 'Complete the summary below. Write ONE WORD ONLY from the passage for each answer.',
      stimulusId, responseShape: { kind: 'free-text', wordLimit: 1 }, wordLimit: 1,
      layoutHint: JSON.stringify({ kind: 'summary-text', segments: ['A float moved inside a', 'well to turn a geared wheel.'] }),
      items: [{ id: 'int-q3', displayNumber: 3, promptText: 'A float moved inside a _____ well.', primaryAnchorId: a2, acceptableAnswers: ['copper'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p1-summary-list', taskType: 'summary-completion-list', groupTitle: 'Summary From List',
      instruction: 'Complete the summary using the list of words, A-C, below.',
      stimulusId, responseShape: { kind: 'single-choice', optionSetId: sumListOptId }, optionSetId: sumListOptId,
      layoutHint: JSON.stringify({ kind: 'summary-list', segments: ['Tide heights were inked onto', 'for long-term archiving.'] }),
      items: [{ id: 'int-q4', displayNumber: 4, promptText: 'Tide heights were inked onto [blank] for archiving.', primaryAnchorId: a2, acceptableAnswers: ['A'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p1-notes', taskType: 'note-completion', groupTitle: 'Observatory Notes',
      instruction: 'Complete the notes below. Write NO MORE THAN TWO WORDS from the passage for each answer.',
      stimulusId, responseShape: { kind: 'free-text', wordLimit: 2 }, wordLimit: 2,
      layoutHint: JSON.stringify({ kind: 'note-completion-layout', subheading: 'Archive Digitization', sections: [{ heading: 'Historical Review', questionNumbers: [5] }] }),
      items: [{ id: 'int-q5', displayNumber: 5, promptText: 'Digitized rolls helped compare _____ across decades.', primaryAnchorId: a3, acceptableAnswers: ['storm surges'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p1-tfng', taskType: 'true-false-not-given', groupTitle: 'True / False / Not Given',
      instruction: 'Do the following statements agree with the information in the passage? TRUE, FALSE, NOT GIVEN.',
      stimulusId, responseShape: { kind: 'binary-judgement', vocabulary: 'TFNG' },
      items: [{ id: 'int-q6', displayNumber: 6, promptText: 'The observatory float was cast from bronze.', primaryAnchorId: a2, acceptableAnswers: ['TRUE'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p1-short', taskType: 'short-answer', groupTitle: 'Short Answer',
      instruction: 'Answer the question below. Write NO MORE THAN TWO WORDS from the passage.',
      stimulusId, responseShape: { kind: 'free-text', wordLimit: 2 }, wordLimit: 2,
      items: [{ id: 'int-q7', displayNumber: 7, promptText: 'Who digitized the historical paper rolls?', primaryAnchorId: a3, acceptableAnswers: ['archivists'] }],
    }),
  ];
  builder.sectionIds.push(sectionId);
  builder.sections[sectionId] = { sectionId, title: 'Passage 1: Harbor Tidal Observatory', stimulusIds: [stimulusId], taskGroupIds };
};

export const addHarnessPassageTwo = (builder: MutableHarnessDocBuilder): void => {
  const sectionId = readingV2Ids.sectionId('sec-p2');
  const a1 = readingV2Ids.anchorId('p2-a1');
  const a2 = readingV2Ids.anchorId('p2-a2');
  const a3 = readingV2Ids.anchorId('p2-a3');
  const stimulusId = addHarnessStimulus(builder, {
    id: 'stim-p2-passage', kind: 'passage', title: 'Alpine Seed Vault',
    content: {
      kind: 'passage-content',
      paragraphs: [
        { anchorId: a1, label: 'A', text: 'Botanist Dr. Lin designed cold rock chambers that keep highland grain samples dry without continuous electric chillers.' },
        { anchorId: a2, label: 'B', text: 'Curator M. Patel argues that community seed swaps remain vital because frozen vaults cannot adapt crops to warmer springs.' },
        { anchorId: a3, label: 'C', text: 'Annual germination audits test both barley viability and foil-pouch seals before cataloging new harvests.' },
      ],
    },
    anchors: [
      { id: a1, kind: 'paragraph', label: 'Paragraph A' },
      { id: a2, kind: 'paragraph', label: 'Paragraph B' },
      { id: a3, kind: 'paragraph', label: 'Paragraph C' },
    ],
  });
  const optHeadings = addHarnessOptionSet(builder, 'opt-p2-headings', readingV2Ids.taskGroupId('tg-p2-headings'), [['i', 'Passive cold storage'], ['ii', 'Living field exchange'], ['iii', 'Annual quality checks']]);
  const optInfo = addHarnessOptionSet(builder, 'opt-p2-info', readingV2Ids.taskGroupId('tg-p2-info'), [['A', 'Paragraph A'], ['B', 'Paragraph B'], ['C', 'Paragraph C']]);
  const optFeatures = addHarnessOptionSet(builder, 'opt-p2-features', readingV2Ids.taskGroupId('tg-p2-features'), [['A', 'Dr. Lin'], ['B', 'M. Patel']]);
  const optEndings = addHarnessOptionSet(builder, 'opt-p2-endings', readingV2Ids.taskGroupId('tg-p2-endings'), [['A', 'reduce reliance on powered cooling.'], ['B', 'replace all regional farming networks.'], ['C', 'verify pouch integrity each year.']]);
  const optMcq = addHarnessOptionSet(builder, 'opt-p2-mcq', readingV2Ids.taskGroupId('tg-p2-mcq'), [['A', 'Rock chambers'], ['B', 'Glass domes'], ['C', 'Timber silos']]);
  const optMulti = addHarnessOptionSet(builder, 'opt-p2-multi', readingV2Ids.taskGroupId('tg-p2-multi'), [['A', 'Soil pH'], ['B', 'Barley viability'], ['C', 'Rainfall totals'], ['D', 'Foil-pouch seals']]);
  const taskGroupIds = [
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p2-headings', taskType: 'matching-headings', groupTitle: 'Matching Headings',
      instruction: 'Choose the correct heading for Paragraph A from the list of headings below.',
      stimulusId, responseShape: { kind: 'matching', optionSetId: optHeadings, optionReuse: 'disallowed' },
      optionReuse: 'disallowed', optionSetId: optHeadings,
      items: [{ id: 'int-q8', displayNumber: 8, promptText: 'Paragraph A', primaryAnchorId: a1, acceptableAnswers: ['i'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p2-info', taskType: 'matching-information', groupTitle: 'Matching Information',
      instruction: 'Which paragraph contains the following information? You may use any letter more than once.',
      stimulusId, responseShape: { kind: 'matching', optionSetId: optInfo, optionReuse: 'allowed' },
      optionReuse: 'allowed', optionSetId: optInfo,
      items: [{ id: 'int-q9', displayNumber: 9, promptText: 'A reason why frozen storage alone is insufficient.', primaryAnchorId: a2, acceptableAnswers: ['B'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p2-features', taskType: 'matching-features', groupTitle: 'Matching Features',
      instruction: 'Match each statement with the correct specialist, A or B. You may use any letter more than once.',
      stimulusId, responseShape: { kind: 'matching', optionSetId: optFeatures, optionReuse: 'allowed' },
      optionReuse: 'allowed', optionSetId: optFeatures,
      items: [{ id: 'int-q10', displayNumber: 10, promptText: 'Emphasizes seasonal crop adaptation through local swaps.', primaryAnchorId: a2, acceptableAnswers: ['B'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p2-endings', taskType: 'matching-sentence-endings', groupTitle: 'Matching Sentence Endings',
      instruction: 'Complete each sentence with the correct ending, A-C, below.',
      stimulusId, responseShape: { kind: 'matching', optionSetId: optEndings, optionReuse: 'disallowed' },
      optionReuse: 'disallowed', optionSetId: optEndings,
      items: [{ id: 'int-q11', displayNumber: 11, promptText: 'The rock chambers were engineered to', primaryAnchorId: a1, acceptableAnswers: ['A'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p2-ynng', taskType: 'yes-no-not-given', groupTitle: 'Yes / No / Not Given',
      instruction: 'Do the following statements agree with the claims of the writer? YES, NO, NOT GIVEN.',
      stimulusId, responseShape: { kind: 'binary-judgement', vocabulary: 'YNNG' },
      items: [{ id: 'int-q12', displayNumber: 12, promptText: 'Community seed swaps remain necessary alongside frozen vaults.', primaryAnchorId: a2, acceptableAnswers: ['YES'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p2-mcq', taskType: 'multiple-choice', groupTitle: 'Multiple Choice',
      instruction: 'Choose the correct letter, A, B or C.',
      stimulusId, responseShape: { kind: 'single-choice', optionSetId: optMcq }, optionSetId: optMcq,
      items: [{ id: 'int-q13', displayNumber: 13, promptText: 'Where are highland grain samples kept dry?', primaryAnchorId: a1, acceptableAnswers: ['A'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p2-multi', taskType: 'multiple-select', groupTitle: 'Choose Two Letters',
      instruction: 'Choose TWO letters, A-D.',
      stimulusId, responseShape: { kind: 'multi-select', optionSetId: optMulti, selectionLimit: 2 }, optionSetId: optMulti,
      items: [{
        id: 'int-q14-15', displayNumber: 14, answerSlotCount: 2, maxScore: 2, orderMatters: false,
        promptText: 'Which TWO items are checked during annual germination audits?', primaryAnchorId: a3, acceptableAnswers: ['B', 'D'],
      }],
    }),
  ];
  builder.sectionIds.push(sectionId);
  builder.sections[sectionId] = { sectionId, title: 'Passage 2: Alpine Seed Vault', stimulusIds: [stimulusId], taskGroupIds };
};

export const addHarnessPassageThree = (builder: MutableHarnessDocBuilder): void => {
  const sectionId = readingV2Ids.sectionId('sec-p3');
  const p3a1 = readingV2Ids.anchorId('p3-a1');
  const passageId = addHarnessStimulus(builder, {
    id: 'stim-p3-passage', kind: 'passage', title: 'Ceramic Acoustic Tiles',
    content: {
      kind: 'passage-content',
      paragraphs: [{ anchorId: p3a1, label: 'A', text: 'Porous clay slabs are pressed, kiln-fired at 950 degrees, and backed with felt channels and hollow resonators to dampen lobby echo.' }],
    },
    anchors: [{ id: p3a1, kind: 'paragraph', label: 'Paragraph A' }],
  });
  const tblA1 = readingV2Ids.anchorId('p3-tbl-1');
  const tblA2 = readingV2Ids.anchorId('p3-tbl-2');
  const tableId = addHarnessStimulus(builder, {
    id: 'stim-p3-table', kind: 'table-shell', title: 'Acoustic Tile Layers',
    content: {
      kind: 'table-content',
      rows: [
        [{ cellId: 'c-h1', text: 'Layer', role: 'header', rowSpan: 1, colSpan: 1 }, { cellId: 'c-h2', text: 'Material & Function', role: 'header', rowSpan: 1, colSpan: 2 }],
        [{ cellId: 'c-r1', text: 'Acoustic Backing', role: 'body', rowSpan: 2, colSpan: 1 }, { cellId: 'c-b1', anchorId: tblA1, anchorIds: [tblA1], text: 'Soft _____ channels', role: 'body', isBlank: true, rowSpan: 1, colSpan: 1 }, { cellId: 'c-d1', text: 'Absorbs mid-tones', role: 'body', rowSpan: 1, colSpan: 1 }],
        [{
          cellId: 'c-b2', anchorId: tblA2, anchorIds: [tblA2], text: 'Hollow _____ cavities', role: 'body', isBlank: true, rowSpan: 1, colSpan: 2,
          splitSourceCells: [
            { anchorId: tblA2, anchorIds: [tblA2], text: 'Hollow _____', role: 'body', isBlank: true },
            { text: 'cavities', role: 'body' },
          ],
        }],
      ],
    },
    anchors: [{ id: tblA1, kind: 'table-cell', label: 'Table Blank 16' }, { id: tblA2, kind: 'table-cell', label: 'Table Blank 17' }],
  });
  const flowA1 = readingV2Ids.anchorId('p3-flow-1');
  const flowId = addHarnessStimulus(builder, {
    id: 'stim-p3-flow', kind: 'flowchart-shell', title: 'Tile Firing Sequence',
    content: {
      kind: 'flowchart-content',
      steps: [
        { anchorId: flowA1, stepId: 'step-press', text: 'Press porous _____ slabs', nextStepIds: ['step-fire'] },
        { stepId: 'step-fire', text: 'Kiln-fire at 950 degrees' },
      ],
    },
    anchors: [{ id: flowA1, kind: 'flow-step', label: 'Flowchart Blank 18' }],
  });
  const diagA1 = readingV2Ids.anchorId('p3-diag-1');
  const diagA2 = readingV2Ids.anchorId('p3-diag-2');
  const diagramId = addHarnessStimulus(builder, {
    id: 'stim-p3-diagram', kind: 'diagram-shell', title: 'Tile Cross Section',
    content: {
      kind: 'diagram-content', imageAlt: 'Cross section of acoustic ceramic tile', imageUrl: DIAGRAM_SVG_DATA_URI,
      hotspots: [
        { anchorId: diagA1, label: 'Outer face', xPercent: 28, yPercent: 35 },
        { anchorId: diagA2, label: 'Legacy center pin', xPercent: 50, yPercent: 50 },
      ],
    },
    anchors: [{ id: diagA1, kind: 'diagram-hotspot', label: 'Diagram Pin 19' }, { id: diagA2, kind: 'diagram-hotspot', label: 'Diagram Pin 20' }],
  });
  const taskGroupIds = [
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p3-table', taskType: 'table-completion', groupTitle: 'Table Completion',
      instruction: 'Complete the table below. Write ONE WORD ONLY from the passage for each answer.',
      stimulusId: tableId, responseShape: { kind: 'structured-entry', structure: 'table' }, wordLimit: 1,
      items: [
        { id: 'int-q16', displayNumber: 16, promptText: 'Soft _____ channels', primaryAnchorId: tblA1, acceptableAnswers: ['felt'] },
        { id: 'int-q17', displayNumber: 17, promptText: 'Hollow _____ cavities', primaryAnchorId: tblA2, acceptableAnswers: ['resonators'] },
      ],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p3-flow', taskType: 'flowchart-completion', groupTitle: 'Flowchart Completion',
      instruction: 'Complete the flow-chart below. Write ONE WORD ONLY from the passage.',
      stimulusId: flowId, responseShape: { kind: 'structured-entry', structure: 'flowchart' }, wordLimit: 1,
      items: [{ id: 'int-q18', displayNumber: 18, promptText: 'Press porous _____ slabs', primaryAnchorId: flowA1, acceptableAnswers: ['clay'] }],
    }),
    addHarnessTaskGroup(builder, {
      sectionId, id: 'tg-p3-diagram', taskType: 'diagram-labeling', groupTitle: 'Diagram Labeling',
      instruction: 'Label the diagram below. Write NO MORE THAN TWO WORDS from the passage for each answer.',
      stimulusId: diagramId, responseShape: { kind: 'structured-entry', structure: 'diagram' }, wordLimit: 2,
      items: [
        { id: 'int-q19', displayNumber: 19, promptText: 'Outer face material', primaryAnchorId: diagA1, acceptableAnswers: ['porous clay'] },
        { id: 'int-q20', displayNumber: 20, promptText: 'Acoustic target reduced by tiles', primaryAnchorId: diagA2, acceptableAnswers: ['lobby echo'] },
      ],
    }),
  ];
  builder.sectionIds.push(sectionId);
  builder.sections[sectionId] = { sectionId, title: 'Passage 3: Ceramic Acoustic Tiles', stimulusIds: [passageId, tableId, flowId, diagramId], taskGroupIds };
};

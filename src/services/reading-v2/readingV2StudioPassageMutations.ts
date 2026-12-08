import {
  readingV2Ids,
  type ReadingV2Anchor,
  type ReadingV2Document,
  type ReadingV2PassageParagraph,
  type ReadingV2StimulusId,
  type ReadingV2StimulusNode,
} from '../../types/readingV2.types';
import { ensurePassageDocument, getPassageIdsByNumber } from './readingV2StudioFactories';

export type ReadingV2PassageBlockKind = 'passage' | 'table' | 'flowchart' | 'diagram';

const moveItem = <T,>(items: readonly T[], fromIndex: number, toIndex: number): readonly T[] => {
  if (fromIndex < 0 || toIndex < 0 || fromIndex >= items.length || toIndex >= items.length) {
    return items;
  }

  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);

  if (moved === undefined) {
    return items;
  }

  next.splice(toIndex, 0, moved);
  return next;
};

export const reorderReadingV2TopLevelTaskGroups = (
  document: ReadingV2Document,
  sectionId: string,
  fromIndex: number,
  toIndex: number,
): ReadingV2Document => {
  const section = document.sections[sectionId];

  if (!section) {
    throw new Error(`Cannot reorder Reading V2 task groups for missing section ${sectionId}.`);
  }

  return {
    ...document,
    sections: {
      ...document.sections,
      [sectionId]: {
        ...section,
        taskGroupIds: moveItem(section.taskGroupIds, fromIndex, toIndex),
      },
    },
  };
};

export const reorderReadingV2LinkedStimuli = (
  document: ReadingV2Document,
  sectionId: string,
  fromIndex: number,
  toIndex: number,
): ReadingV2Document => {
  const section = document.sections[sectionId];

  if (!section) {
    throw new Error(`Cannot reorder Reading V2 stimuli for missing section ${sectionId}.`);
  }

  return {
    ...document,
    sections: {
      ...document.sections,
      [sectionId]: {
        ...section,
        stimulusIds: moveItem(section.stimulusIds, fromIndex, toIndex),
      },
    },
  };
};

export const updateReadingV2PassageTitle = (
  document: ReadingV2Document,
  passageNumber: number,
  title: string,
): ReadingV2Document => {
  const ensured = ensurePassageDocument(document, passageNumber);
  const { sectionId, stimulusId } = ensured;
  const section = sectionId ? ensured.document.sections[sectionId] : undefined;
  const stimulus = stimulusId ? ensured.document.stimuli[stimulusId] : undefined;

  if (!section || !stimulus) {
    return ensured.document;
  }

  return {
    ...ensured.document,
    sections: {
      ...ensured.document.sections,
      [section.sectionId]: { ...section, title },
    },
    stimuli: {
      ...ensured.document.stimuli,
      [stimulus.stimulusId]: { ...stimulus, title },
    },
  };
};

export const updateReadingV2PassageText = (
  document: ReadingV2Document,
  passageNumber: number,
  paragraphs: readonly ReadingV2PassageParagraph[],
): ReadingV2Document | null => {
  const ensured = ensurePassageDocument(document, passageNumber);
  const { stimulusId } = ensured;
  const stimulus = stimulusId ? ensured.document.stimuli[stimulusId] : undefined;
  if (!stimulus || stimulus.content.kind !== 'passage-content') return null;

  const oldIds = new Set(stimulus.content.paragraphs.map((paragraph) => paragraph.anchorId).filter(Boolean));
  const paragraphIds = paragraphs.map((paragraph) => paragraph.anchorId);
  const nextIds = new Set(paragraphIds.filter((id): id is ReadingV2Anchor['anchorId'] => Boolean(id)));
  if (nextIds.size !== paragraphIds.length || paragraphIds.some((id) =>
    id && !oldIds.has(id) && ensured.document.anchors[id],
  )) return null;
  const removed = [...oldIds].filter((id): id is ReadingV2Anchor['anchorId'] => id !== undefined && !nextIds.has(id));
  const referenced = Object.values(ensured.document.taskGroups).some((group) =>
    group.stimulusRefs.some((ref) => ref.anchorIds?.some((id) => id !== undefined && removed.includes(id))),
  ) || Object.values(ensured.document.interactions).some((interaction) =>
    (interaction.primaryAnchorId && removed.includes(interaction.primaryAnchorId))
      || interaction.contextAnchorIds?.some((id) => id !== undefined && removed.includes(id)),
  );
  if (referenced) return null;

  const anchors = { ...ensured.document.anchors };
  removed.forEach((id) => delete anchors[id]);
  paragraphs.forEach((paragraph) => {
    if (!paragraph.anchorId) return;
    anchors[paragraph.anchorId] = anchors[paragraph.anchorId] ?? {
      anchorId: paragraph.anchorId,
      stimulusId: stimulus.stimulusId,
      kind: 'paragraph',
      ...(paragraph.label ? { label: paragraph.label } : {}),
    };
  });
  return {
    ...ensured.document,
    anchors,
    stimuli: {
      ...ensured.document.stimuli,
      [stimulus.stimulusId]: {
        ...stimulus,
        content: { kind: 'passage-content', paragraphs },
        anchorIds: [...stimulus.anchorIds.filter((id) => !oldIds.has(id)), ...nextIds],
      },
    },
  };
};

export const removeReadingV2ManualPassage = (
  document: ReadingV2Document,
  passageNumber: number,
): { readonly document: ReadingV2Document; readonly removed: boolean; readonly reason?: string } => {
  if (document.sectionIds.length <= 1) {
    return { document, removed: false, reason: 'at-least-one-passage-required' };
  }

  const { sectionId } = getPassageIdsByNumber(document, passageNumber);
  const section = sectionId ? document.sections[sectionId] : undefined;

  if (!section) {
    return { document, removed: false, reason: 'passage-not-found' };
  }

  if (section.taskGroupIds.length > 0) {
    return { document, removed: false, reason: 'passage-has-question-groups' };
  }

  const stimulusIdsToRemove = new Set(section.stimulusIds);
  const anchorIdsToRemove = new Set(
    Object.values(document.anchors)
      .filter((anchor) => stimulusIdsToRemove.has(anchor.stimulusId))
      .map((anchor) => anchor.anchorId),
  );
  const nextSections = { ...document.sections };
  const nextStimuli = { ...document.stimuli };
  const nextAnchors = { ...document.anchors };

  delete nextSections[section.sectionId];
  stimulusIdsToRemove.forEach((stimulusId) => { delete nextStimuli[stimulusId]; });
  anchorIdsToRemove.forEach((anchorId) => { delete nextAnchors[anchorId]; });

  return {
    removed: true,
    document: {
      ...document,
      sectionIds: document.sectionIds.filter((currentSectionId) => currentSectionId !== section.sectionId),
      sections: nextSections,
      stimuli: nextStimuli,
      anchors: nextAnchors,
    },
  };
};

const createBlockAnchors = (
  document: ReadingV2Document,
  stimulusId: ReadingV2StimulusId,
  kind: ReadingV2Anchor['kind'],
  count: number,
): readonly ReadingV2Anchor[] => {
  const start = Object.keys(document.anchors).length + 1;

  return Array.from({ length: count }, (_, index) => {
    const anchorId = readingV2Ids.anchorId(`${stimulusId}-${kind}-${start + index}`);
    return { anchorId, stimulusId, kind, label: `${kind} ${index + 1}` };
  });
};

export const convertReadingV2PassageBlock = (
  document: ReadingV2Document,
  stimulusId: ReadingV2StimulusId,
  kind: ReadingV2PassageBlockKind,
): ReadingV2Document => {
  const stimulus = document.stimuli[stimulusId];
  if (!stimulus) {
    return document;
  }

  const nextAnchors =
    kind === 'table'
      ? createBlockAnchors(document, stimulusId, 'table-cell', 2)
      : kind === 'flowchart'
        ? createBlockAnchors(document, stimulusId, 'flow-step', 2)
        : kind === 'diagram'
          ? createBlockAnchors(document, stimulusId, 'diagram-hotspot', 2)
          : createBlockAnchors(document, stimulusId, 'paragraph', 1);
  const nextAnchorIds = [
    ...stimulus.anchorIds,
    ...nextAnchors
      .map((anchor) => anchor.anchorId)
      .filter((anchorId) => !stimulus.anchorIds.includes(anchorId)),
  ];
  const nextStimulus: ReadingV2StimulusNode =
    kind === 'table'
      ? {
          ...stimulus,
          kind: 'table-shell',
          content: {
            kind: 'table-content',
            rows: [
              [{ text: 'Heading', role: 'header' }, { text: 'Answer', role: 'header' }],
              [
                { anchorId: nextAnchors[0]?.anchorId, text: '', role: 'body' },
                { anchorId: nextAnchors[1]?.anchorId, text: '', role: 'body', isBlank: true },
              ],
            ],
          },
          anchorIds: nextAnchorIds,
        }
      : kind === 'flowchart'
        ? {
            ...stimulus,
            kind: 'flowchart-shell',
            content: {
              kind: 'flowchart-content',
              steps: [
                { anchorId: nextAnchors[0]?.anchorId, stepId: 'step-1', text: 'First step', nextStepIds: ['step-2'] },
                { anchorId: nextAnchors[1]?.anchorId, stepId: 'step-2', text: 'Second step' },
              ],
            },
            anchorIds: nextAnchorIds,
          }
        : kind === 'diagram'
          ? {
              ...stimulus,
              kind: 'diagram-shell',
              content: {
                kind: 'diagram-content',
                imageAlt: 'Diagram for this passage',
                hotspots: [
                  { anchorId: nextAnchors[0]?.anchorId ?? readingV2Ids.anchorId(`${stimulusId}-diagram-fallback-1`), label: 'Label 1', xPercent: 35, yPercent: 45 },
                  { anchorId: nextAnchors[1]?.anchorId ?? readingV2Ids.anchorId(`${stimulusId}-diagram-fallback-2`), label: 'Label 2', xPercent: 65, yPercent: 55 },
                ],
              },
              anchorIds: nextAnchorIds,
            }
          : {
              ...stimulus,
              kind: 'passage',
              content: {
                kind: 'passage-content',
                paragraphs: [{ anchorId: nextAnchors[0]?.anchorId, label: 'Paragraph 1', text: '' }],
              },
              anchorIds: nextAnchorIds,
            };

  return {
    ...document,
    stimuli: { ...document.stimuli, [stimulusId]: nextStimulus },
    anchors: {
      ...document.anchors,
      ...Object.fromEntries(nextAnchors.map((anchor) => [anchor.anchorId, anchor])),
    },
  };
};

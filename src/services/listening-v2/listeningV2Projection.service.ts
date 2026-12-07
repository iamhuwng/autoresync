import type {
  ListeningV2Difficulty,
  ListeningV2Document,
  ListeningV2OptionSet,
  ListeningV2PartAudio,
  ListeningV2PartNumber,
  ListeningV2PublishedMaterialKind,
  ListeningV2TaskGroup,
  ListeningV2TranscriptSegment,
} from '../../types/listeningV2.types';
import {
  LISTENING_V2_ENGINE,
  LISTENING_V2_SCHEMA_VERSION,
  type ListeningV2CanonicalTaskType,
} from '../../types/listeningV2Taxonomy';
import {
  deriveListeningV2Numbers,
  getInteractionSlotCount,
  type DerivedListeningV2Numbering,
} from './listeningV2Numbering.service';

export interface ListeningV2StudentPartAudio {
  readonly audioUrl: string;
  readonly streamUrl?: string;
  readonly assetId?: string;
  readonly durationSeconds?: number;
  readonly waitTimeBefore?: number;
  readonly playLimit?: number;
}

export interface ListeningV2StudentPart {
  readonly partId: string;
  readonly partNumber: ListeningV2PartNumber;
  readonly title: string;
  readonly audio?: ListeningV2StudentPartAudio;
  readonly transcript?: readonly ListeningV2TranscriptSegment[];
  readonly taskGroupIds: readonly string[];
}

/** Student-safe interaction: strictly omits `scoringRule`, `acceptedAnswers`, and `acceptedAnswerGroups`. */
export interface ListeningV2StudentInteraction {
  readonly interactionId: string;
  readonly taskGroupId: string;
  readonly partId: string;
  readonly taskType: ListeningV2CanonicalTaskType;
  readonly prompt?: string;
  readonly optionSetId?: string;
  readonly slotCount: number;
  readonly numbers: readonly number[];
  readonly start: number;
  readonly end: number;
  readonly displayRange: string;
}

export interface ListeningV2StudentProjection {
  readonly projectionKind: 'student' | 'preview';
  readonly engine: typeof LISTENING_V2_ENGINE;
  readonly schemaVersion: typeof LISTENING_V2_SCHEMA_VERSION;
  readonly documentId: string;
  readonly testId?: string;
  readonly versionId?: string;
  readonly materialKind?: ListeningV2PublishedMaterialKind;
  readonly ieltsPartType?: ListeningV2PartNumber;
  readonly title: string;
  readonly description: string;
  readonly difficulty: ListeningV2Difficulty;
  readonly tags: readonly string[];
  readonly targetBand?: string;
  readonly durationMinutes: number;
  readonly totalQuestions: number;
  readonly parts: readonly ListeningV2StudentPart[];
  readonly taskGroups: Readonly<Record<string, ListeningV2TaskGroup>>;
  readonly interactions: Readonly<Record<string, ListeningV2StudentInteraction>>;
  readonly optionSets: Readonly<Record<string, ListeningV2OptionSet>>;
  readonly numbering: DerivedListeningV2Numbering;
}

export interface BuildListeningV2ProjectionMeta {
  readonly testId?: string;
  readonly versionId?: string;
  readonly materialKind?: ListeningV2PublishedMaterialKind;
  readonly ieltsPartType?: ListeningV2PartNumber;
  readonly includeTranscript?: boolean;
}

function projectStudentAudio(
  audio: ListeningV2PartAudio | undefined,
): ListeningV2StudentPartAudio | undefined {
  if (!audio) return undefined;
  const assetId = audio.externalAudio?.assetId ?? audio.assetId;
  return {
    audioUrl: audio.externalAudio ? '' : audio.audioUrl,
    ...(audio.streamUrl && !audio.externalAudio ? { streamUrl: audio.streamUrl } : {}),
    ...(assetId ? { assetId } : {}),
    ...(audio.durationSeconds !== undefined ? { durationSeconds: audio.durationSeconds } : {}),
    ...(audio.waitTimeBefore !== undefined ? { waitTimeBefore: audio.waitTimeBefore } : {}),
    ...(audio.playLimit !== undefined ? { playLimit: audio.playLimit } : {}),
  };
}

/** Explicitly copies known OptionSet fields (no blind object pass-through). */
function copyOptionSet(source: ListeningV2OptionSet): ListeningV2OptionSet {
  return {
    optionSetId: source.optionSetId,
    ...(source.title !== undefined ? { title: source.title } : {}),
    items: source.items.map((item) => ({
      label: item.label,
      text: item.text,
      ...(item.imageUrl !== undefined ? { imageUrl: item.imageUrl } : {}),
    })),
  };
}

/** Explicitly copies known TaskGroup fields (no blind object pass-through). */
function copyTaskGroup(group: ListeningV2TaskGroup): ListeningV2TaskGroup {
  const base = {
    taskGroupId: group.taskGroupId,
    partId: group.partId,
    instructions: group.instructions,
    ...(group.wordLimitRule !== undefined ? { wordLimitRule: group.wordLimitRule } : {}),
    interactionIds: [...group.interactionIds],
  };

  switch (group.taskType) {
    case 'form-completion':
      return {
        ...base,
        taskType: 'form-completion',
        formTitle: group.formTitle,
        ...(group.exampleRow
          ? { exampleRow: { label: group.exampleRow.label, value: group.exampleRow.value } }
          : {}),
        rows: group.rows.map((r) => ({ rowId: r.rowId, label: r.label, template: r.template })),
      };
    case 'note-completion':
      return {
        ...base,
        taskType: 'note-completion',
        notesTitle: group.notesTitle,
        blocks: group.blocks.map((b) => ({
          blockId: b.blockId,
          kind: b.kind,
          indent: b.indent,
          template: b.template,
        })),
      };
    case 'table-completion':
      return {
        ...base,
        taskType: 'table-completion',
        tableTitle: group.tableTitle,
        rows: group.rows.map((row) =>
          row.map((c) => ({
            cellId: c.cellId,
            role: c.role,
            rowSpan: c.rowSpan,
            colSpan: c.colSpan,
            template: c.template,
          })),
        ),
      };
    case 'sentence-completion':
      return {
        ...base,
        taskType: 'sentence-completion',
        items: group.items.map((i) => ({ interactionId: i.interactionId, template: i.template })),
      };
    case 'summary-completion-text':
      return {
        ...base,
        taskType: 'summary-completion-text',
        summaryTitle: group.summaryTitle,
        paragraphs: [...group.paragraphs],
      };
    case 'summary-completion-list':
      return {
        ...base,
        taskType: 'summary-completion-list',
        summaryTitle: group.summaryTitle,
        paragraphs: [...group.paragraphs],
        optionSetId: group.optionSetId,
        allowReuse: group.allowReuse,
      };
    case 'flowchart-completion-text':
      return {
        ...base,
        taskType: 'flowchart-completion-text',
        flowchartTitle: group.flowchartTitle,
        steps: group.steps.map((s) => ({
          stepId: s.stepId,
          isContextOnly: s.isContextOnly,
          template: s.template,
        })),
      };
    case 'flowchart-completion-list':
      return {
        ...base,
        taskType: 'flowchart-completion-list',
        flowchartTitle: group.flowchartTitle,
        steps: group.steps.map((s) => ({
          stepId: s.stepId,
          isContextOnly: s.isContextOnly,
          template: s.template,
        })),
        optionSetId: group.optionSetId,
        allowReuse: group.allowReuse,
      };
    case 'multiple-choice':
      return {
        ...base,
        taskType: 'multiple-choice',
        items: group.items.map((i) => ({
          interactionId: i.interactionId,
          prompt: i.prompt,
          optionSetId: i.optionSetId,
        })),
      };
    case 'multiple-select':
      return {
        ...base,
        taskType: 'multiple-select',
        prompt: group.prompt,
        interactionId: group.interactionId,
        optionSetId: group.optionSetId,
        selectionLimit: group.selectionLimit,
      };
    case 'matching':
      return {
        ...base,
        taskType: 'matching',
        layout: group.layout,
        allowReuse: group.allowReuse,
        optionSetId: group.optionSetId,
        optionBankTitle: group.optionBankTitle,
        items: group.items.map((i) => ({ interactionId: i.interactionId, prompt: i.prompt })),
      };
    case 'visual-labelling':
      return {
        ...base,
        taskType: 'visual-labelling',
        visualKind: group.visualKind,
        presentation: group.presentation,
        imageUrl: group.imageUrl,
        imageAlt: group.imageAlt,
        ...(group.allowReuse !== undefined ? { allowReuse: group.allowReuse } : {}),
        ...(group.optionSetId !== undefined ? { optionSetId: group.optionSetId } : {}),
        items: group.items.map((i) => ({
          interactionId: i.interactionId,
          label: i.label,
          ...(i.hotspot ? { hotspot: { x: i.hotspot.x, y: i.hotspot.y } } : {}),
        })),
      };
    case 'short-answer':
      return {
        ...base,
        taskType: 'short-answer',
        mode: group.mode,
        items: group.items.map((i) => ({
          interactionId: i.interactionId,
          prompt: i.prompt,
          slotCount: i.slotCount,
        })),
      };
  }
}

function buildProjection(
  doc: ListeningV2Document,
  projectionKind: 'student' | 'preview',
  meta: BuildListeningV2ProjectionMeta = {},
): ListeningV2StudentProjection {
  const numbering = deriveListeningV2Numbers(doc);

  const parts = doc.parts.map((part): ListeningV2StudentPart => {
    const audio = projectStudentAudio(part.audio);
    return {
      partId: part.partId,
      partNumber: part.partNumber,
      title: part.title,
      ...(audio ? { audio } : {}),
      ...(meta.includeTranscript && part.transcript
        ? {
            transcript: part.transcript.map((seg) => ({
              segmentId: seg.segmentId,
              startSeconds: seg.startSeconds,
              ...(seg.endSeconds !== undefined ? { endSeconds: seg.endSeconds } : {}),
              ...(seg.speaker !== undefined ? { speaker: seg.speaker } : {}),
              text: seg.text,
            })),
          }
        : {}),
      taskGroupIds: [...part.taskGroupIds],
    };
  }) as unknown as [
    ListeningV2StudentPart,
    ListeningV2StudentPart,
    ListeningV2StudentPart,
    ListeningV2StudentPart,
  ];

  const taskGroups: Record<string, ListeningV2TaskGroup> = {};
  for (const [id, group] of Object.entries(doc.taskGroups)) {
    taskGroups[id] = copyTaskGroup(group);
  }

  const optionSets: Record<string, ListeningV2OptionSet> = {};
  for (const [id, optionSet] of Object.entries(doc.optionSets)) {
    optionSets[id] = copyOptionSet(optionSet);
  }

  const interactions: Record<string, ListeningV2StudentInteraction> = {};
  for (const derived of numbering.orderedInteractions) {
    const source = doc.interactions[derived.interactionId];
    const group = doc.taskGroups[derived.taskGroupId];
    if (!source || !group) continue;
    interactions[derived.interactionId] = {
      interactionId: source.interactionId,
      taskGroupId: source.taskGroupId,
      partId: source.partId,
      taskType: group.taskType,
      ...(source.prompt !== undefined ? { prompt: source.prompt } : {}),
      ...(source.optionSetId !== undefined ? { optionSetId: source.optionSetId } : {}),
      slotCount: getInteractionSlotCount(group, source.interactionId),
      numbers: derived.numbers,
      start: derived.start,
      end: derived.end,
      displayRange: derived.displayRange,
    };
  }

  return {
    projectionKind,
    engine: LISTENING_V2_ENGINE,
    schemaVersion: LISTENING_V2_SCHEMA_VERSION,
    documentId: doc.documentId,
    ...(meta.testId !== undefined ? { testId: meta.testId } : {}),
    ...(meta.versionId !== undefined ? { versionId: meta.versionId } : {}),
    ...(meta.materialKind !== undefined ? { materialKind: meta.materialKind } : {}),
    ...((meta.ieltsPartType ?? doc.ieltsPartType) !== undefined
      ? { ieltsPartType: meta.ieltsPartType ?? doc.ieltsPartType }
      : {}),
    title: doc.title,
    description: doc.description,
    difficulty: doc.difficulty,
    tags: [...doc.tags],
    ...(doc.targetBand !== undefined ? { targetBand: doc.targetBand } : {}),
    durationMinutes: doc.durationMinutes,
    totalQuestions: numbering.totalQuestions,
    parts,
    taskGroups,
    interactions,
    optionSets,
    numbering,
  };
}

/**
 * Builds the student-safe delivery projection.
 * Strips all `scoringRule`, `acceptedAnswers`, `acceptedAnswerGroups`, and private `transcript`
 * (unless explicitly enabled) so answer keys can never leak to the student browser.
 */
export function buildListeningV2StudentProjection(
  doc: ListeningV2Document,
  meta: BuildListeningV2ProjectionMeta = {},
): ListeningV2StudentProjection {
  return buildProjection(doc, 'student', meta);
}

/**
 * Builds the teacher Studio Live Preview projection using the exact same derived contract.
 */
export function buildListeningV2PreviewProjection(
  doc: ListeningV2Document,
  meta: Omit<BuildListeningV2ProjectionMeta, 'testId' | 'versionId'> = {},
): ListeningV2StudentProjection {
  return buildProjection(doc, 'preview', meta);
}

/**
 * Pure projection helper that slices a multi-part projection down to a single Part
 * while preserving original full-document Q# numbering in `numbering.byInteractionId`
 * and `numbering.byTaskGroupId` (so Parts 2–4 keep Q11–Q40).
 */
export function sliceProjectionToPart(
  projection: ListeningV2StudentProjection,
  partNumber: ListeningV2PartNumber,
): ListeningV2StudentProjection {
  const targetPart = projection.parts.find((part) => part.partNumber === partNumber);
  if (!targetPart) return projection;

  const orderedInteractions = projection.numbering.orderedInteractions.filter(
    (item) => item.partNumber === partNumber,
  );
  const partQuestionCount =
    projection.numbering.byPartId[targetPart.partId]?.count ??
    orderedInteractions.reduce((sum, item) => sum + item.numbers.length, 0);

  return {
    ...projection,
    totalQuestions: partQuestionCount,
    parts: [targetPart],
    numbering: {
      ...projection.numbering,
      totalQuestions: partQuestionCount,
      orderedInteractions,
    },
  };
}

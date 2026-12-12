import { READING_V2_ENGINE } from '../../../config/readingV2FeatureFlags';
import type { HomeworkAssignment } from '../../../types/homework.types';
import {
  READING_V2_SCHEMA_VERSION,
  readingV2Ids,
  type ReadingV2AuthoringContext,
  type ReadingV2Document,
  type ReadingV2PublishedSnapshot,
  type ReadingV2ResponseShape,
} from '../../../types/readingV2.types';
import { composeReadingPassageSetProjection } from '../readingV2PassageHomeworkLaunch.service';
import {
  generateReadingV2StudentSafeProjection,
  type ReadingV2DerivedProjection,
} from '../readingV2Projection.service';
import {
  buildReadingV2TeacherSelectedPassageComposition,
  buildReadingV2TeacherSelectedPassageDocument,
} from '../readingV2TeacherComposition.service';
import {
  addHarnessPassageOne,
  addHarnessPassageThree,
  addHarnessPassageTwo,
  addHarnessStimulus,
  addHarnessTaskGroup,
  createHarnessDocBuilder,
} from './readingV2ContractHarnessPassages';

export const HARNESS_OWNER_ID = 'teacher-harness-1';
export const HARNESS_STUDENT_ID = 'student-harness-1';
export const HARNESS_TIMESTAMP = '2026-06-15T10:00:00.000Z';

export const createAllSixteenTypesFullTestDocument = (): ReadingV2Document => {
  const builder = createHarnessDocBuilder();
  addHarnessPassageOne(builder);
  addHarnessPassageTwo(builder);
  addHarnessPassageThree(builder);
  return {
    deliveryEngine: READING_V2_ENGINE,
    plane: 'canonical',
    schemaVersion: READING_V2_SCHEMA_VERSION,
    documentId: readingV2Ids.documentId('doc-harness-all-16'),
    title: 'Contract Harness Full Reading Test (All 16 Types)',
    sectionIds: builder.sectionIds,
    sections: builder.sections,
    stimuli: builder.stimuli,
    anchors: builder.anchors,
    taskGroups: builder.taskGroups,
    interactions: builder.interactions,
    optionSets: builder.optionSets,
    validationState: { issues: [] },
  };
};

export const createStandalonePassageDocument = (suffix: string, title: string): ReadingV2Document => {
  const builder = createHarnessDocBuilder();
  const sectionId = readingV2Ids.sectionId(`sec-standalone-${suffix}`);
  const a1 = readingV2Ids.anchorId(`standalone-${suffix}-a1`);
  const stimulusId = addHarnessStimulus(builder, {
    id: `stim-standalone-${suffix}`,
    kind: 'passage',
    title,
    content: {
      kind: 'passage-content',
      paragraphs: [{ anchorId: a1, label: 'A', text: `Synthetic observatory note ${suffix} records clear quartz lenses.` }],
    },
    anchors: [{ id: a1, kind: 'paragraph', label: 'Paragraph A' }],
  });
  const tgId = addHarnessTaskGroup(builder, {
    sectionId,
    id: `tg-standalone-${suffix}`,
    taskType: 'sentence-completion',
    groupTitle: 'Sentence Completion',
    instruction: 'Write ONE WORD ONLY from the passage for each answer.',
    stimulusId,
    responseShape: { kind: 'free-text', wordLimit: 1 },
    wordLimit: 1,
    items: [{
      id: `int-standalone-${suffix}-1`,
      displayNumber: 1,
      promptText: 'The lenses are ground from clear _____.',
      primaryAnchorId: a1,
      acceptableAnswers: ['quartz'],
    }],
  });
  builder.sectionIds.push(sectionId);
  builder.sections[sectionId] = { sectionId, title, stimulusIds: [stimulusId], taskGroupIds: [tgId] };
  return {
    deliveryEngine: READING_V2_ENGINE,
    plane: 'canonical',
    schemaVersion: READING_V2_SCHEMA_VERSION,
    documentId: readingV2Ids.documentId(`doc-standalone-${suffix}`),
    title,
    sectionIds: builder.sectionIds,
    sections: builder.sections,
    stimuli: builder.stimuli,
    anchors: builder.anchors,
    taskGroups: builder.taskGroups,
    interactions: builder.interactions,
    optionSets: builder.optionSets,
    validationState: { issues: [] },
  };
};

/**
 * Simulates a legacy pre-aa0d1a9e stored projection:
 * - multiple-select interaction omits displayNumberEnd
 * - matching interaction omits optionReuse on responseShape
 * - one free-text group has group-level wordLimit only; another has responseShape-level wordLimit only
 */
export const createLegacyPreAa0d1a9eProjection = (): ReadingV2DerivedProjection => {
  const snapshot: ReadingV2PublishedSnapshot = {
    materialId: readingV2Ids.materialId('mat-legacy-pre-aa0d1a9e'),
    snapshotVersionId: readingV2Ids.snapshotVersionId('snap-legacy-v1'),
    ownerId: HARNESS_OWNER_ID,
    document: createAllSixteenTypesFullTestDocument(),
    publishedAt: HARNESS_TIMESTAMP,
    publishedBy: HARNESS_OWNER_ID,
  };
  const base = generateReadingV2StudentSafeProjection(snapshot, HARNESS_TIMESTAMP);
  const taskGroups = base.content.taskGroups.map((group) => {
    if (group.officialTaskType === 'multiple-select') {
      return {
        ...group,
        interactions: group.interactions.map(({ displayNumberEnd: _omitted, ...rest }) => rest),
      };
    }
    if (group.officialTaskType === 'matching-headings') {
      return {
        ...group,
        interactions: group.interactions.map((interaction) => {
          if (interaction.responseShape.kind !== 'matching') return interaction;
          const legacyShape = { kind: 'matching', optionSetId: interaction.responseShape.optionSetId } as unknown as ReadingV2ResponseShape;
          return { ...interaction, responseShape: legacyShape };
        }),
      };
    }
    if (group.officialTaskType === 'sentence-completion') {
      return {
        ...group,
        wordLimit: 2,
        interactions: group.interactions.map((interaction) =>
          interaction.responseShape.kind === 'free-text'
            ? { ...interaction, responseShape: { kind: 'free-text' as const } }
            : interaction,
        ),
      };
    }
    if (group.officialTaskType === 'short-answer') {
      const { wordLimit: _omitted, ...restGroup } = group;
      return {
        ...restGroup,
        interactions: group.interactions.map((interaction) =>
          interaction.responseShape.kind === 'free-text'
            ? { ...interaction, responseShape: { kind: 'free-text' as const, wordLimit: 1 } }
            : interaction,
        ),
      };
    }
    return group;
  });

  return {
    ...base,
    projectionId: 'student-safe:mat-legacy-pre-aa0d1a9e:snap-legacy-v1',
    content: { ...base.content, taskGroups },
  };
};

export const createComposedMasterFullTestFixture = () => {
  const doc1 = createStandalonePassageDocument('alpha', 'Alpha Lens Study');
  const doc2 = createStandalonePassageDocument('beta', 'Beta Prism Study');
  const snap1: ReadingV2PublishedSnapshot = {
    materialId: readingV2Ids.materialId('mat-passage-alpha'),
    snapshotVersionId: readingV2Ids.snapshotVersionId('snap-alpha-v1'),
    ownerId: HARNESS_OWNER_ID, document: doc1, publishedAt: HARNESS_TIMESTAMP, publishedBy: HARNESS_OWNER_ID,
  };
  const snap2: ReadingV2PublishedSnapshot = {
    materialId: readingV2Ids.materialId('mat-passage-beta'),
    snapshotVersionId: readingV2Ids.snapshotVersionId('snap-beta-v1'),
    ownerId: HARNESS_OWNER_ID, document: doc2, publishedAt: HARNESS_TIMESTAMP, publishedBy: HARNESS_OWNER_ID,
  };
  const composition = buildReadingV2TeacherSelectedPassageComposition({
    teacherId: HARNESS_OWNER_ID,
    now: HARNESS_TIMESTAMP,
    passages: [
      { materialId: snap1.materialId, title: doc1.title, questionCount: 1, publishedSnapshotVersionId: snap1.snapshotVersionId, ownerId: HARNESS_OWNER_ID, visibility: 'private' },
      { materialId: snap2.materialId, title: doc2.title, questionCount: 1, publishedSnapshotVersionId: snap2.snapshotVersionId, ownerId: HARNESS_OWNER_ID, visibility: 'private' },
    ],
  });
  const document = buildReadingV2TeacherSelectedPassageDocument({ composition, snapshots: [snap1, snap2] });
  const masterSnapshot: ReadingV2PublishedSnapshot = {
    materialId: composition.testMaterialId,
    snapshotVersionId: composition.publishedVersionId,
    ownerId: HARNESS_OWNER_ID,
    document,
    publishedAt: HARNESS_TIMESTAMP,
    publishedBy: HARNESS_OWNER_ID,
  };
  const projection = generateReadingV2StudentSafeProjection(masterSnapshot, HARNESS_TIMESTAMP);
  return { composition, masterSnapshot, projection, sourceSnapshots: [snap1, snap2] as const };
};

export const createFrozenHomeworkPassageSetFixture = () => {
  const { sourceSnapshots } = createComposedMasterFullTestFixture();
  const [snap1, snap2] = sourceSnapshots;
  const proj1 = generateReadingV2StudentSafeProjection(snap1, HARNESS_TIMESTAMP);
  const proj2 = generateReadingV2StudentSafeProjection(snap2, HARNESS_TIMESTAMP);
  const homework: Pick<HomeworkAssignment, 'id' | 'materialId' | 'materialType' | 'readingPassageSet'> = {
    id: 'hw-harness-set-1',
    materialId: 'hw-mat-set-1',
    materialType: 'reading-passage-set',
    readingPassageSet: {
      titleSnapshot: 'Frozen Optics Homework Set',
      items: [
        { order: 1, passageMaterialId: snap1.materialId, snapshotVersionId: snap1.snapshotVersionId, titleSnapshot: snap1.document.title, questionCount: 1, testTypeIds: ['ielts-academic'] },
        { order: 2, passageMaterialId: snap2.materialId, snapshotVersionId: snap2.snapshotVersionId, titleSnapshot: snap2.document.title, questionCount: 1, testTypeIds: ['ielts-academic'] },
      ],
    },
  };
  const projection = composeReadingPassageSetProjection({
    homework,
    projections: [proj1, proj2],
    generatedAt: HARNESS_TIMESTAMP,
  });
  return { homework, projection, passageProjections: [proj1, proj2] as const };
};

export const createPublishedRecoveryDraftFixture = () => {
  const document = createStandalonePassageDocument('recovery', 'Recovery Optics Passage');
  const authoringContext: ReadingV2AuthoringContext = {
    origin: { kind: 'import', sourceId: 'harness-import-src-1' },
    scope: { kind: 'supplied', requirementIds: [] },
    requirements: [],
    interpretations: [],
    unboundTargets: [],
  };
  return {
    materialId: readingV2Ids.materialId('mat-harness-recovery-1'),
    ownerId: HARNESS_OWNER_ID,
    document,
    authoringContext,
    authoringMetadata: {
      title: document.title,
      materialKind: 'reading-passage',
      visibility: 'private',
      provenanceSummary: 'harness synthetic source',
    },
  };
};

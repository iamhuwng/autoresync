import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'firebase/database';
import {
  ReadingV2RuntimeShell,
  type ReadingV2RuntimeSubmitPayload,
} from '../components/reading-v2/runtime/ReadingV2RuntimeShell';
import {
  createAllSixteenTypesFullTestDocument,
  createComposedMasterFullTestFixture,
  createFrozenHomeworkPassageSetFixture,
  createLegacyPreAa0d1a9eProjection,
  createPublishedRecoveryDraftFixture,
  createStandalonePassageDocument,
  HARNESS_OWNER_ID,
  HARNESS_STUDENT_ID,
  HARNESS_TIMESTAMP,
} from '../services/reading-v2/fixtures/readingV2ContractHarnessFixtures';
import { scoreReadingV2Answer } from '../services/reading-v2/readingV2AnswerScoring';
import {
  assertReadingV2ProjectionIsStudentSanitized,
  generateReadingV2PreviewProjection,
  generateReadingV2ReviewProjection,
  generateReadingV2SessionSafeProjection,
  generateReadingV2StudentSafeProjection,
  type ReadingV2DerivedProjection,
} from '../services/reading-v2/readingV2Projection.service';
import { publishReadingV2Material } from '../services/reading-v2/readingV2PublishPipeline.service';
import { createReadingV2Repository } from '../services/reading-v2/readingV2Repository.service';
import {
  isReadingV2SavedResult,
  sanitizeReadingV2ResultForReleasePolicy,
} from '../services/reading-v2/readingV2ResultAdapter.service';
import { assertReadingV2RuntimeProjection } from '../services/reading-v2/readingV2RuntimeBoundary.service';
import { loadReadingV2PublishedRevisionSource } from '../services/reading-v2/readingV2StudioFirebaseHydration.service';
import { processReadingV2TrustedSubmission } from '../services/reading-v2/readingV2TrustedSubmissionProcessor.service';
import { validateReadingV2Draft } from '../services/reading-v2/readingV2Validation.service';
import {
  readingV2Ids,
  type ReadingV2PublishedSnapshot,
} from '../types/readingV2.types';
import { READING_V2_CANONICAL_TASK_TYPES } from '../types/readingV2Taxonomy';

vi.mock('firebase/database', () => ({
  get: vi.fn(),
  ref: vi.fn((_database, path) => path),
}));

vi.mock('../services/firebase', () => ({
  database: {},
}));

const originalInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
const originalInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');

const setDesktopViewport = (): void => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1366 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  window.dispatchEvent(new Event('resize'));
};

const restoreViewport = (): void => {
  if (originalInnerWidth) Object.defineProperty(window, 'innerWidth', originalInnerWidth);
  if (originalInnerHeight) Object.defineProperty(window, 'innerHeight', originalInnerHeight);
  window.dispatchEvent(new Event('resize'));
};

const createFullTestSnapshot = (): ReadingV2PublishedSnapshot => ({
  materialId: readingV2Ids.materialId('mat-harness-all-16'),
  snapshotVersionId: readingV2Ids.snapshotVersionId('snap-harness-all-16-v1'),
  ownerId: HARNESS_OWNER_ID,
  document: createAllSixteenTypesFullTestDocument(),
  publishedAt: HARNESS_TIMESTAMP,
  publishedBy: HARNESS_OWNER_ID,
});

const fillAllSixteenPassageOne = (projection: ReadingV2DerivedProjection): void => {
  const sumOpt = projection.content.optionSets.find((set) => set.taskGroupId === 'tg-p1-summary-list')?.options[0];
  fireEvent.change(screen.getByRole('textbox', { name: 'Question 1 answer' }), { target: { value: 'TIMBER' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Question 2 answer' }), { target: { value: '1200 metres' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Question 3 answer' }), { target: { value: 'copper' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Question 4 answer' }), { target: { value: sumOpt?.optionId } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Question 5 answer' }), { target: { value: 'storm surges' } });
  fireEvent.click(within(screen.getByLabelText('Question 6')).getByRole('radio', { name: 'TRUE' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Question 7 answer' }), { target: { value: 'archivists' } });
};

const fillAllSixteenPassageTwo = (projection: ReadingV2DerivedProjection): void => {
  const optionIdFor = (taskGroupId: string, label: string): string =>
    projection.content.optionSets
      .find((set) => set.taskGroupId === taskGroupId)
      ?.options.find((opt) => opt.label === label)?.optionId ?? '';

  fireEvent.change(screen.getByRole('combobox', { name: 'Question 8 answer' }), { target: { value: optionIdFor('tg-p2-headings', 'i') } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Question 9 answer' }), { target: { value: optionIdFor('tg-p2-info', 'B') } });
  fireEvent.click(within(screen.getByLabelText('Question 10 tap to assign choices')).getByRole('button', { name: 'B' }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Question 11 answer' }), { target: { value: optionIdFor('tg-p2-endings', 'A') } });
  fireEvent.click(within(screen.getByLabelText('Question 12')).getByRole('radio', { name: 'YES' }));
  fireEvent.click(within(screen.getByLabelText('Question 13')).getAllByRole('radio')[0]!);
  const multiCheckboxes = within(screen.getByLabelText('Questions 14-15')).getAllByRole('checkbox');
  fireEvent.click(multiCheckboxes[1]!);
  fireEvent.click(multiCheckboxes[3]!);
};

const fillAllSixteenPassageThree = (): void => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Question 16 structured answer' }), { target: { value: 'felt' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Question 17 structured answer' }), { target: { value: 'resonators' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Question 18 structured answer' }), { target: { value: 'clay' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Question 19 structured answer' }), { target: { value: 'porous clay' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Question 20 structured answer' }), { target: { value: 'lobby echo' } });
};

afterEach(() => {
  cleanup();
  restoreViewport();
  vi.mocked(get).mockReset();
  vi.clearAllMocks();
});

describe('Reading V2 Phase 0b Contract Regression Harness', () => {
  describe('1. Projection contracts & student/session sanitization', () => {
    it('validates all-16-types, standalone, composed master, frozen homework, and legacy pre-aa0d1a9e projections', () => {
      const fullSnapshot = createFullTestSnapshot();
      const studentSafe = generateReadingV2StudentSafeProjection(fullSnapshot, HARNESS_TIMESTAMP);
      const sessionSafe = generateReadingV2SessionSafeProjection({
        sessionCode: 'HARN01',
        studentSafeProjection: studentSafe,
        generatedAt: HARNESS_TIMESTAMP,
      });
      const preview = generateReadingV2PreviewProjection({
        draftId: 'draft-harness-1',
        ownerId: HARNESS_OWNER_ID,
        document: fullSnapshot.document,
        generatedAt: HARNESS_TIMESTAMP,
      });
      const standaloneSnapshot: ReadingV2PublishedSnapshot = {
        materialId: readingV2Ids.materialId('mat-standalone-single'),
        snapshotVersionId: readingV2Ids.snapshotVersionId('snap-standalone-v1'),
        ownerId: HARNESS_OWNER_ID,
        document: createStandalonePassageDocument('single', 'Single Optics Passage'),
        publishedAt: HARNESS_TIMESTAMP,
        publishedBy: HARNESS_OWNER_ID,
      };
      const standalone = generateReadingV2StudentSafeProjection(standaloneSnapshot, HARNESS_TIMESTAMP);
      const composed = createComposedMasterFullTestFixture();
      const homework = createFrozenHomeworkPassageSetFixture();
      const legacy = createLegacyPreAa0d1a9eProjection();

      const allRuntimeProjections = [studentSafe, sessionSafe, preview, standalone, composed.projection, homework.projection, legacy];
      allRuntimeProjections.forEach((projection) => {
        expect(() => assertReadingV2RuntimeProjection(projection)).not.toThrow();
        expect(() => assertReadingV2ProjectionIsStudentSanitized(projection)).not.toThrow();
      });

      const coveredTypes = new Set(studentSafe.content.taskGroups.map((group) => group.officialTaskType));
      expect(coveredTypes).toEqual(new Set(READING_V2_CANONICAL_TASK_TYPES));

      const multiSelect = studentSafe.content.taskGroups.find((group) => group.officialTaskType === 'multiple-select')?.interactions[0];
      expect(multiSelect?.displayNumber).toBe(14);
      expect(multiSelect?.displayNumberEnd).toBe(15);

      const tableStimulus = studentSafe.content.stimuli.find((stimulus) => stimulus.content.kind === 'table-content');
      expect(tableStimulus?.content.kind === 'table-content' && tableStimulus.content.rows.flat().some((cell) => (cell.rowSpan ?? 1) > 1)).toBe(true);
      expect(tableStimulus?.content.kind === 'table-content' && tableStimulus.content.rows.flat().some((cell) => (cell.colSpan ?? 1) > 1)).toBe(true);

      const diagramStimulus = studentSafe.content.stimuli.find((stimulus) => stimulus.content.kind === 'diagram-content');
      expect(diagramStimulus?.content.kind === 'diagram-content' && diagramStimulus.content.hotspots.some((pin) => pin.xPercent === 50 && pin.yPercent === 50)).toBe(true);

      expect(composed.projection.content.sections.map((section) => section.sectionId)).toEqual(['passage-1:sec-standalone-alpha', 'passage-2:sec-standalone-beta']);
      expect(composed.projection.content.taskGroups.flatMap((group) => group.interactions.map((item) => item.displayNumber))).toEqual([1, 2]);
      expect(homework.projection.compositionNumbering?.totalQuestionCount).toBe(2);
      expect(homework.projection.content.sections.map((section) => section.sectionId)).toEqual(['passage-1:sec-standalone-alpha', 'passage-2:sec-standalone-beta']);

      const legacyMulti = legacy.content.taskGroups.find((group) => group.officialTaskType === 'multiple-select')?.interactions[0];
      const legacyMatch = legacy.content.taskGroups.find((group) => group.officialTaskType === 'matching-headings')?.interactions[0];
      const legacyGroupLimit = legacy.content.taskGroups.find((group) => group.officialTaskType === 'sentence-completion');
      const legacyShapeLimit = legacy.content.taskGroups.find((group) => group.officialTaskType === 'short-answer');
      expect(legacyMulti?.displayNumberEnd).toBeUndefined();
      expect(legacyMatch?.responseShape.kind === 'matching' ? legacyMatch.responseShape.optionReuse : 'unexpected').toBeUndefined();
      expect(legacyGroupLimit?.wordLimit).toBe(2);
      expect(legacyGroupLimit?.interactions[0]?.responseShape.kind === 'free-text' ? legacyGroupLimit.interactions[0].responseShape.wordLimit : 'unexpected').toBeUndefined();
      expect(legacyShapeLimit?.wordLimit).toBeUndefined();
      expect(legacyShapeLimit?.interactions[0]?.responseShape.kind === 'free-text' ? legacyShapeLimit.interactions[0].responseShape.wordLimit : undefined).toBe(1);

      const serializedStudent = JSON.stringify(studentSafe);
      expect(serializedStudent).not.toContain('acceptableAnswers');
      expect(serializedStudent).not.toContain('scoringRule');
      expect(serializedStudent).not.toContain('hardwood');
    });
  });

  describe('2. Structural Runtime contract (ReadingV2RuntimeShell)', () => {
    it('renders all 16 canonical task types, accepts user input, and emits the canonical submit payload', async () => {
      setDesktopViewport();
      const snapshot = createFullTestSnapshot();
      const projection = generateReadingV2StudentSafeProjection(snapshot, HARNESS_TIMESTAMP);
      const onSubmit = vi.fn<(payload: ReadingV2RuntimeSubmitPayload) => void>();

      render(<ReadingV2RuntimeShell projection={projection} onSubmit={onSubmit} />);

      const passageNav = screen.getByLabelText('Passage navigator');
      const passageButtons = within(passageNav).getAllByRole('button', { name: /^Part \d/ });
      expect(passageButtons).toHaveLength(3);

      fillAllSixteenPassageOne(projection);
      fireEvent.click(passageButtons[1]!);
      fillAllSixteenPassageTwo(projection);
      fireEvent.click(passageButtons[2]!);
      fillAllSixteenPassageThree();

      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      expect(screen.getByLabelText('Pre-submit review summary')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Submit' }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const payload = onSubmit.mock.calls[0]![0];
      expect(payload.projectionId).toBe(projection.projectionId);
      expect(payload.sourceSnapshotVersionId).toBe(projection.sourceSnapshotVersionId);
      expect(payload.materialId).toBe(projection.materialId);

      const expectedValues: Record<string, string | readonly string[]> = {
        'int-q1': 'TIMBER', 'int-q2': '1200 metres', 'int-q3': 'copper', 'int-q4': 'A',
        'int-q5': 'storm surges', 'int-q6': 'True', 'int-q7': 'archivists', 'int-q8': 'i',
        'int-q9': 'B', 'int-q10': 'B', 'int-q11': 'A', 'int-q12': 'Yes', 'int-q13': 'A',
        'int-q14-15': ['B', 'D'], 'int-q16': 'felt', 'int-q17': 'resonators',
        'int-q18': 'clay', 'int-q19': 'porous clay', 'int-q20': 'lobby echo',
      };
      const expectedInteractions = projection.content.taskGroups.flatMap((group) => group.interactions);
      expect(payload.answers).toHaveLength(expectedInteractions.length);
      expectedInteractions.forEach((interaction) => {
        const answer = payload.answers.find((entry) => entry.interactionId === interaction.interactionId);
        expect(answer).toBeDefined();
        expect(answer?.taskGroupId).toBe(interaction.taskGroupId);
        expect(answer?.visibleNumber).toBe(interaction.displayNumber);
        expect(answer?.value).toEqual(expectedValues[interaction.interactionId]);
      });

      const reviewProjection = generateReadingV2ReviewProjection(snapshot, HARNESS_TIMESTAMP);
      const gradedRuntime = await processReadingV2TrustedSubmission({
        payload,
        context: {
          studentId: HARNESS_STUDENT_ID, studentName: 'Harness Student', resultId: 'res-runtime-1',
          attemptId: 'att-runtime-1', mode: 'solo-practice', ownerId: HARNESS_OWNER_ID, submittedAt: HARNESS_TIMESTAMP,
        },
        dependencies: {
          loadPublishedSnapshot: () => snapshot, loadReviewProjection: () => reviewProjection, persistPlan: vi.fn(),
        },
      });
      expect(gradedRuntime.totalScore).toBe(20);
      expect(gradedRuntime.maxScore).toBe(20);
    });

    it('renders and submits a legacy pre-aa0d1a9e projection without regressions', async () => {
      setDesktopViewport();
      const legacyProjection = createLegacyPreAa0d1a9eProjection();
      const onSubmit = vi.fn<(payload: ReadingV2RuntimeSubmitPayload) => void>();

      render(<ReadingV2RuntimeShell projection={legacyProjection} onSubmit={onSubmit} />);

      fireEvent.change(screen.getByRole('textbox', { name: 'Question 1 answer' }), { target: { value: 'hardwood' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Question 7 answer' }), { target: { value: 'archivists' } });
      const passageNav = screen.getByLabelText('Passage navigator');
      const passageButtons = within(passageNav).getAllByRole('button', { name: /^Part \d/ });
      fireEvent.click(passageButtons[1]!);

      const headingOpt = legacyProjection.content.optionSets.find((set) => set.taskGroupId === 'tg-p2-headings')?.options[0];
      fireEvent.change(screen.getByRole('combobox', { name: 'Question 8 answer' }), { target: { value: headingOpt?.optionId } });
      const legacyMultiCheckboxes = within(screen.getByLabelText('Question 14')).getAllByRole('checkbox');
      fireEvent.click(legacyMultiCheckboxes[1]!);
      fireEvent.click(legacyMultiCheckboxes[3]!);

      fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Submit' }));

      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const payload = onSubmit.mock.calls[0]![0];
      expect(payload.answers.find((entry) => entry.interactionId === 'int-q1')?.value).toBe('hardwood');
      expect(payload.answers.find((entry) => entry.interactionId === 'int-q7')?.value).toBe('archivists');
      expect(payload.answers.find((entry) => entry.interactionId === 'int-q8')?.value).toBe(headingOpt?.label);
      expect(payload.answers.find((entry) => entry.interactionId === 'int-q14-15')?.value).toHaveLength(2);
    });
  });

  describe('3. Trusted Scoring & Result Adapter contracts', () => {
    it('grades all-16-types submissions, multi-select slots, accepted variants, word-limit rules, and release policy', async () => {
      const snapshot = createFullTestSnapshot();
      const reviewProjection = generateReadingV2ReviewProjection(snapshot, HARNESS_TIMESTAMP);
      const optionIdFor = (taskGroupId: string, label: string): string =>
        reviewProjection.content.optionSets
          .find((set) => set.taskGroupId === taskGroupId)
          ?.options.find((opt) => opt.label === label)?.optionId ?? label;

      const submittedAnswers = [
        { interactionId: 'int-q1', taskGroupId: 'tg-p1-sentence', visibleNumber: 1, value: 'HARDWOOD' },
        { interactionId: 'int-q2', taskGroupId: 'tg-p1-sentence', visibleNumber: 2, value: '1200 metres' },
        { interactionId: 'int-q3', taskGroupId: 'tg-p1-summary-text', visibleNumber: 3, value: 'Copper' },
        { interactionId: 'int-q4', taskGroupId: 'tg-p1-summary-list', visibleNumber: 4, value: optionIdFor('tg-p1-summary-list', 'A') },
        { interactionId: 'int-q5', taskGroupId: 'tg-p1-notes', visibleNumber: 5, value: 'storm surges!' },
        { interactionId: 'int-q6', taskGroupId: 'tg-p1-tfng', visibleNumber: 6, value: 'T' },
        { interactionId: 'int-q7', taskGroupId: 'tg-p1-short', visibleNumber: 7, value: 'Archivists' },
        { interactionId: 'int-q8', taskGroupId: 'tg-p2-headings', visibleNumber: 8, value: optionIdFor('tg-p2-headings', 'i') },
        { interactionId: 'int-q9', taskGroupId: 'tg-p2-info', visibleNumber: 9, value: optionIdFor('tg-p2-info', 'B') },
        { interactionId: 'int-q10', taskGroupId: 'tg-p2-features', visibleNumber: 10, value: optionIdFor('tg-p2-features', 'B') },
        { interactionId: 'int-q11', taskGroupId: 'tg-p2-endings', visibleNumber: 11, value: optionIdFor('tg-p2-endings', 'A') },
        { interactionId: 'int-q12', taskGroupId: 'tg-p2-ynng', visibleNumber: 12, value: 'Y' },
        { interactionId: 'int-q13', taskGroupId: 'tg-p2-mcq', visibleNumber: 13, value: optionIdFor('tg-p2-mcq', 'A') },
        { interactionId: 'int-q14-15', taskGroupId: 'tg-p2-multi', visibleNumber: 14, value: [optionIdFor('tg-p2-multi', 'D'), optionIdFor('tg-p2-multi', 'B')] },
        { interactionId: 'int-q16', taskGroupId: 'tg-p3-table', visibleNumber: 16, value: 'felt' },
        { interactionId: 'int-q17', taskGroupId: 'tg-p3-table', visibleNumber: 17, value: 'resonators' },
        { interactionId: 'int-q18', taskGroupId: 'tg-p3-flow', visibleNumber: 18, value: 'clay' },
        { interactionId: 'int-q19', taskGroupId: 'tg-p3-diagram', visibleNumber: 19, value: 'porous clay' },
        { interactionId: 'int-q20', taskGroupId: 'tg-p3-diagram', visibleNumber: 20, value: 'lobby echo' },
      ];

      const persistPlan = vi.fn();
      const trustedResult = await processReadingV2TrustedSubmission({
        payload: {
          projectionId: 'student-safe:mat-harness-all-16:snap-harness-all-16-v1',
          sourceSnapshotVersionId: snapshot.snapshotVersionId,
          materialId: snapshot.materialId,
          answers: submittedAnswers,
        },
        context: {
          studentId: HARNESS_STUDENT_ID,
          studentName: 'Harness Student',
          resultId: 'res-harness-1',
          attemptId: 'att-harness-1',
          mode: 'solo-practice',
          ownerId: HARNESS_OWNER_ID,
          submittedAt: HARNESS_TIMESTAMP,
        },
        dependencies: {
          loadPublishedSnapshot: () => snapshot,
          loadReviewProjection: () => reviewProjection,
          persistPlan,
        },
      });

      expect(trustedResult.totalScore).toBe(20);
      expect(trustedResult.maxScore).toBe(20);
      expect(trustedResult.percentage).toBe(100);
      expect(persistPlan).toHaveBeenCalledTimes(1);
      expect(isReadingV2SavedResult(trustedResult.savedResult)).toBe(true);
      expect(trustedResult.reviewPayload.taskGroups).toHaveLength(16);

      // Mixed-answer submission through trusted processor proves per-item scoring and partial multi-select credit
      const mixedAnswers = submittedAnswers.map((entry) => {
        if (entry.interactionId === 'int-q1') return { ...entry, value: 'wrong-answer' };
        if (entry.interactionId === 'int-q14-15') return { ...entry, value: ['B', 'A'] };
        return entry;
      });
      const mixedResult = await processReadingV2TrustedSubmission({
        payload: {
          projectionId: 'student-safe:mat-harness-all-16:snap-harness-all-16-v1',
          sourceSnapshotVersionId: snapshot.snapshotVersionId,
          materialId: snapshot.materialId,
          answers: mixedAnswers,
        },
        context: {
          studentId: HARNESS_STUDENT_ID,
          studentName: 'Harness Student',
          resultId: 'res-harness-mixed',
          attemptId: 'att-harness-mixed',
          mode: 'solo-practice',
          ownerId: HARNESS_OWNER_ID,
          submittedAt: HARNESS_TIMESTAMP,
        },
        dependencies: {
          loadPublishedSnapshot: () => snapshot,
          loadReviewProjection: () => reviewProjection,
          persistPlan: vi.fn(),
        },
      });
      expect(mixedResult.totalScore).toBe(18);
      expect(mixedResult.maxScore).toBe(20);
      expect(mixedResult.percentage).toBe(90);
      expect(mixedResult.savedResult.readingV2?.result.interactions.find((i) => i.interactionId === 'int-q1')?.score).toBe(0);
      expect(mixedResult.savedResult.readingV2?.result.interactions.find((i) => i.interactionId === 'int-q14-15')?.answerSlotScores).toEqual([1, 0]);

      const multiInteraction = snapshot.document.interactions['int-q14-15']!;
      const multiOptSet = snapshot.document.optionSets['opt-p2-multi'];
      expect(scoreReadingV2Answer(['B', 'A'], multiInteraction, multiOptSet)).toEqual({
        score: 1,
        answerSlotScores: [1, 0],
        answerSlotAnswers: ['B', 'A'],
      });

      const sentenceInteraction = snapshot.document.interactions['int-q1']!;
      expect(scoreReadingV2Answer('seasoned coastal timber beam', sentenceInteraction).score).toBe(0);

      const invalidWordLimitDoc = structuredClone(snapshot.document);
      invalidWordLimitDoc.interactions['int-q3'] = {
        ...invalidWordLimitDoc.interactions['int-q3']!,
        scoringRule: { ...invalidWordLimitDoc.interactions['int-q3']!.scoringRule, acceptableAnswers: ['too many words'] },
      };
      expect(validateReadingV2Draft(invalidWordLimitDoc).issues.some((issue) => issue.severity === 'error')).toBe(true);

      const withheldResult = sanitizeReadingV2ResultForReleasePolicy(trustedResult.savedResult, {
        showScore: true,
        showCorrectAnswers: false,
        showExplanations: false,
        showFeedback: false,
      });
      const withheldInteractions = withheldResult.readingV2?.reviewPayload?.taskGroups.flatMap((group) => group.interactions) ?? [];
      expect(withheldInteractions.length).toBeGreaterThan(0);
      expect(withheldInteractions.every((item) => item.correctAnswer === undefined)).toBe(true);
      expect(withheldResult.questionResults.every((question) => question.correctAnswer === '')).toBe(true);
      expect(withheldResult.readingV2?.result.interactions.every((item) => item.scoredAnswer === '')).toBe(true);
    });
  });

  describe('4. Draft reopen & republish recovery contract', () => {
    it('round-trips publish -> recovery -> reopen -> republish with incremented revision and intact canonical data', async () => {
      const fixture = createPublishedRecoveryDraftFixture();
      const repository = createReadingV2Repository();
      const records: Record<string, unknown> = {};

      const applyCommitPlan = (
        materialId: string,
        snapshotVersionId: string,
        commitPlan: ReturnType<typeof publishReadingV2Material>['commitPlan'],
      ) => {
        for (const operation of commitPlan.operations) {
          if (operation.kind === 'storage-write') records[operation.path] = operation.value;
          if (operation.kind === 'published-snapshot') {
            records[`reading_v2/published_snapshots/${materialId}/${snapshotVersionId}`] = operation.snapshot;
          }
          if (operation.kind === 'material-metadata') {
            records[`reading_v2/material_metadata/${materialId}`] = operation.metadata;
          }
        }
      };

      const v1SnapshotId = readingV2Ids.snapshotVersionId('snap-recovery-v1');
      const v1 = publishReadingV2Material({
        repository, materialId: fixture.materialId, ownerId: fixture.ownerId, document: fixture.document,
        publishedBy: fixture.ownerId, snapshotVersionId: v1SnapshotId, publishedAt: '2026-06-15T10:00:00.000Z',
        skipReadingPassageExtraction: true,
        metadata: { title: fixture.document.title, materialKind: 'reading-passage', visibility: 'private' },
        authoringMetadata: fixture.authoringMetadata, authoringContext: fixture.authoringContext,
        workflowOrigin: { mode: 'create-from-import' },
      });
      applyCommitPlan(fixture.materialId, v1SnapshotId, v1.commitPlan);

      vi.mocked(get).mockImplementation(async (path: unknown) => {
        const key = String(path);
        return { exists: () => records[key] !== undefined, val: () => records[key] } as never;
      });

      const reopenedV1 = await loadReadingV2PublishedRevisionSource(fixture.materialId, { ownerId: fixture.ownerId, role: 'teacher' });
      expect(reopenedV1.status).toBe('loaded');
      expect(reopenedV1.snapshot?.document).toEqual(fixture.document);
      expect(reopenedV1.authoringContext).toEqual(fixture.authoringContext);
      expect(reopenedV1.recovery?.authoring.sourceRefs).toEqual([{ sourceId: 'harness-import-src-1' }]);
      expect(reopenedV1.workflowOrigin?.publicationBase).toMatchObject({ materialRevision: 1, snapshotVersionId: v1SnapshotId });

      const revisedDocument = { ...reopenedV1.snapshot!.document, title: 'Recovery Optics Passage (Revised)' };
      const v2SnapshotId = readingV2Ids.snapshotVersionId('snap-recovery-v2');
      const v2 = publishReadingV2Material({
        repository, materialId: fixture.materialId, ownerId: fixture.ownerId, document: revisedDocument,
        publishedBy: fixture.ownerId, snapshotVersionId: v2SnapshotId,
        expectedMaterialRevision: reopenedV1.workflowOrigin?.publicationBase?.materialRevision,
        publishedAt: '2026-06-15T11:00:00.000Z', skipReadingPassageExtraction: true,
        metadata: { title: revisedDocument.title, materialKind: 'reading-passage', visibility: 'private' },
        authoringMetadata: { ...fixture.authoringMetadata, title: revisedDocument.title },
        authoringContext: reopenedV1.authoringContext,
        workflowOrigin: { mode: 'revise-published', sourceMaterialId: fixture.materialId, sourceSnapshotVersionId: v1SnapshotId },
      });
      applyCommitPlan(fixture.materialId, v2SnapshotId, v2.commitPlan);

      const reopenedV2 = await loadReadingV2PublishedRevisionSource(fixture.materialId, { ownerId: fixture.ownerId, role: 'teacher' });
      expect(reopenedV2.status).toBe('loaded');
      expect(reopenedV2.snapshot?.document).toEqual(revisedDocument);
      expect(reopenedV2.authoringContext).toEqual(fixture.authoringContext);
      expect(reopenedV2.workflowOrigin?.publicationBase).toMatchObject({ materialRevision: 2, snapshotVersionId: v2SnapshotId });
    });
  });
});

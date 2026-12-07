import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import { buildListeningV2StudentProjection } from './listeningV2Projection.service';
import {
  buildLegacyPreM4CourseDraftKey,
  buildListeningV2CourseDraftKey,
  LISTENING_V2_CLIENT_VERSION,
  resolveCoursePlacementForPractice,
} from './listeningV2CoursePlacement.service';
import { ListeningV2DeliveryClientError } from './listeningV2DeliveryClient';
import { ListeningV2PracticeHost } from '../../components/listening-v2/runtime/ListeningV2PracticeHost';
import { storage } from '../../core/platform/storage';

const mockNavigateTo = vi.fn();
const mockTrackAction = vi.fn();
const mockStartCourseAttempt = vi.fn();
const mockLoadPartProjection = vi.fn();
const mockResolvePartAudio = vi.fn();
const mockSubmitAttempt = vi.fn();

vi.mock('../firebase', () => ({
  database: {},
}));

vi.mock('../../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../../components/modern', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('./listeningV2DeliveryClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./listeningV2DeliveryClient')>();
  return {
    ...actual,
    startListeningV2CourseAttemptClient: (...args: unknown[]) => mockStartCourseAttempt(...args),
    loadListeningV2PartProjection: (...args: unknown[]) => mockLoadPartProjection(...args),
    resolveListeningV2PartAudio: (...args: unknown[]) => mockResolvePartAudio(...args),
  };
});

vi.mock('./listeningV2SubmitClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./listeningV2SubmitClient')>();
  return {
    ...actual,
    submitListeningV2Attempt: (...args: unknown[]) => mockSubmitAttempt(...args),
  };
});

describe('Listening V2 M5B Client Cutover Scenarios (a), (f)/(g), (i), (j), (k), (l), (m), (n)', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    window.localStorage.clear();
    if (!window.HTMLMediaElement.prototype.play) {
      window.HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
    }
    if (!window.HTMLMediaElement.prototype.pause) {
      window.HTMLMediaElement.prototype.pause = vi.fn();
    }
  });

  it('bumps LISTENING_V2_CLIENT_VERSION to m5', () => {
    expect(LISTENING_V2_CLIENT_VERSION).toBe('m5');
  });

  it('(a) & (l) resolves copied private Part Course URL with empty location.state and detects same-module ambiguity', async () => {
    const resolved = await resolveCoursePlacementForPractice(
      { materialId: 'part-private-1', courseId: 'course-1', moduleId: 'mod-1', placementId: 'pl-priv' },
      {
        readPlacementById: async () => ({
          id: 'pl-priv',
          courseId: 'course-1',
          moduleId: 'mod-1',
          materialId: 'part-private-1',
          materialKind: 'listening-v2-part',
          snapshotVersionId: 'part_v1',
          titleSnapshot: 'Private Part',
        }),
        readPlacementsByModule: async () => null,
      },
    );
    expect(resolved.status).toBe('resolved');

    const ambiguous = await resolveCoursePlacementForPractice(
      { materialId: 'part-private-1', courseId: 'course-1', moduleId: 'mod-1' },
      {
        readPlacementById: async () => null,
        readPlacementsByModule: async () => ({
          'pl-1': { courseId: 'course-1', moduleId: 'mod-1', materialId: 'part-private-1', materialKind: 'listening-v2-part' },
          'pl-2': { courseId: 'course-1', moduleId: 'mod-1', materialId: 'part-private-1', materialKind: 'listening-v2-part' },
        }),
      },
    );
    expect(ambiguous.status).toBe('ambiguous');
  });

  it('(i) promotes M4 draft to M5 when m4DraftAttachAllowed is true and stamps courseAttemptId + clientVersion: m5', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(doc, {
      testId: 'lisv2_test_1',
      versionId: 'v1',
      materialKind: 'listening-v2-full-test',
    });
    const firstId = projection.numbering.orderedInteractions[0].interactionId;
    const draftKey = buildListeningV2CourseDraftKey({
      studentId: 'student-1',
      testId: 'lisv2_test_1',
      versionId: 'v1',
      courseId: 'course-1',
      placementId: 'pl-1',
    });
    await storage.set(draftKey, {
      version: 1,
      answers: { [firstId]: 'M4_SAVED' },
      highlights: [],
      notes: [],
      flaggedInteractionIds: [],
      contrast: 'black-on-white',
      textSize: 'regular',
      activePartNumber: 1,
      placementId: 'pl-1',
      moduleId: 'mod-1',
      pinnedVersionId: 'v1',
      clientVersion: 'm4',
      draftSubmissionId: 'sub-m4-retry',
      updatedAt: 1000,
    });

    mockStartCourseAttempt.mockResolvedValueOnce({
      projection,
      courseAttemptId: 'att-m5-attached',
      placementId: 'pl-1',
      versionId: 'v1',
      materialKind: 'listening-v2-full-test',
      m4DraftAttachAllowed: true,
      supersededDraftVersion: false,
    });

    render(
      <ListeningV2PracticeHost
        testId="lisv2_test_1"
        versionId="v1"
        studentId="student-1"
        skipSoundCheck
        practiceContext={{
          mode: 'course_material',
          courseId: 'course-1',
          moduleId: 'mod-1',
          placementId: 'pl-1',
        }}
      />,
    );

    expect(await screen.findByTestId('lisv2-runtime-shell')).toBeInTheDocument();
    expect(mockStartCourseAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        courseId: 'course-1',
        moduleId: 'mod-1',
        materialId: 'lisv2_test_1',
        placementId: 'pl-1',
        m4DraftSubmissionId: 'sub-m4-retry',
        m4DraftVersionId: 'v1',
      }),
    );
    await waitFor(() => {
      expect((screen.getByLabelText('Question 1') as HTMLInputElement).value).toBe('M4_SAVED');
    });
    await waitFor(async () => {
      const persisted = await storage.get<Record<string, unknown>>(draftKey);
      expect(persisted).toMatchObject({
        courseAttemptId: 'att-m5-attached',
        clientVersion: 'm5',
      });
    });
  });

  it('(j) refuses stale M5 draft on same-version retake (courseAttemptId mismatch) and clears it', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(doc, {
      testId: 'lisv2_test_retake',
      versionId: 'v1',
      materialKind: 'listening-v2-full-test',
    });
    const firstId = projection.numbering.orderedInteractions[0].interactionId;
    const draftKey = buildListeningV2CourseDraftKey({
      studentId: 'student-1',
      testId: 'lisv2_test_retake',
      versionId: 'v1',
      courseId: 'course-1',
      placementId: 'pl-1',
    });
    await storage.set(draftKey, {
      version: 1,
      answers: { [firstId]: 'STALE_ATT_1' },
      highlights: [],
      notes: [],
      flaggedInteractionIds: [],
      contrast: 'black-on-white',
      textSize: 'regular',
      activePartNumber: 1,
      placementId: 'pl-1',
      moduleId: 'mod-1',
      pinnedVersionId: 'v1',
      clientVersion: 'm5',
      courseAttemptId: 'att-1',
      draftSubmissionId: 'sub-1',
      updatedAt: 1000,
    });

    mockStartCourseAttempt.mockResolvedValueOnce({
      projection,
      courseAttemptId: 'att-2',
      placementId: 'pl-1',
      versionId: 'v1',
      materialKind: 'listening-v2-full-test',
      m4DraftAttachAllowed: false,
      supersededDraftVersion: false,
    });

    render(
      <ListeningV2PracticeHost
        testId="lisv2_test_retake"
        versionId="v1"
        studentId="student-1"
        skipSoundCheck
        practiceContext={{
          mode: 'course_material',
          courseId: 'course-1',
          moduleId: 'mod-1',
          placementId: 'pl-1',
        }}
      />,
    );

    expect(await screen.findByTestId('lisv2-runtime-shell')).toBeInTheDocument();
    expect((screen.getByLabelText('Question 1') as HTMLInputElement).value).toBe('');
  });

  it('(f)/(g) shows non-destructive superseded-version notice and keeps v1 draft untouched locally', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const v2Projection = buildListeningV2StudentProjection(doc, {
      testId: 'lisv2_test_superseded',
      versionId: 'v2',
      materialKind: 'listening-v2-full-test',
    });
    const firstId = v2Projection.numbering.orderedInteractions[0].interactionId;
    const v1Key = buildListeningV2CourseDraftKey({
      studentId: 'student-1',
      testId: 'lisv2_test_superseded',
      versionId: 'v1',
      courseId: 'course-1',
      placementId: 'pl-1',
    });
    await storage.set(v1Key, {
      version: 1,
      answers: { [firstId]: 'OLD_V1_ANSWER' },
      placementId: 'pl-1',
      moduleId: 'mod-1',
      pinnedVersionId: 'v1',
      clientVersion: 'm4',
      draftSubmissionId: 'sub-v1',
      updatedAt: 1000,
    });

    mockStartCourseAttempt.mockResolvedValueOnce({
      projection: v2Projection,
      courseAttemptId: 'att-v2-1',
      placementId: 'pl-1',
      versionId: 'v2',
      materialKind: 'listening-v2-full-test',
      m4DraftAttachAllowed: false,
      supersededDraftVersion: true,
    });

    render(
      <ListeningV2PracticeHost
        testId="lisv2_test_superseded"
        versionId="v2"
        studentId="student-1"
        skipSoundCheck
        practiceContext={{
          mode: 'course_material',
          courseId: 'course-1',
          moduleId: 'mod-1',
          placementId: 'pl-1',
        }}
      />,
    );

    expect(await screen.findByTestId('lisv2-runtime-shell')).toBeInTheDocument();
    expect(mockStartCourseAttempt).toHaveBeenCalledWith(
      expect.objectContaining({
        m4DraftSubmissionId: 'sub-v1',
        m4DraftVersionId: 'v1',
      }),
    );
    expect(await screen.findByTestId('lisv2-legacy-draft-notice')).toHaveTextContent(
      /newer version/i,
    );
    expect((screen.getByLabelText('Question 1') as HTMLInputElement).value).toBe('');
    expect(await storage.get(v1Key)).toMatchObject({ answers: { [firstId]: 'OLD_V1_ANSWER' } });
  });

  it('(k) & (m) never auto-migrates pre-M4 untagged draft and renders pre-mount ListeningV2SessionReloadDialog on 409', async () => {
    const legacyKey = buildLegacyPreM4CourseDraftKey({
      studentId: 'student-1',
      testId: 'lisv2_409',
      versionId: 'v1',
      courseId: 'course-1',
    });
    await storage.set(legacyKey, { version: 1, answers: { q1: 'PRESERVED' }, updatedAt: 500 });

    mockStartCourseAttempt.mockRejectedValueOnce(
      new ListeningV2DeliveryClientError(
        'course_session_reload_required_please_reload_page_answers_saved',
        409,
        'Please reload the page to submit — your saved answers are preserved.',
      ),
    );

    render(
      <ListeningV2PracticeHost
        testId="lisv2_409"
        versionId="v1"
        studentId="student-1"
        skipSoundCheck
        practiceContext={{
          mode: 'course_material',
          courseId: 'course-1',
          moduleId: 'mod-1',
          placementId: 'pl-1',
        }}
      />,
    );

    const dialog = await screen.findByTestId('lisv2-session-reload-dialog');
    expect(dialog).toHaveTextContent('Please reload the page to submit — your saved answers are preserved.');
    expect(screen.queryByTestId('lisv2-runtime-shell')).not.toBeInTheDocument();
    expect(await storage.get(legacyKey)).toMatchObject({ answers: { q1: 'PRESERVED' } });
  });

  it('(n) passes courseAttemptId + placementId on audio delivery & submit and surfaces reload dialog on Part-boundary 409', async () => {
    const doc = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(doc, {
      testId: 'lisv2_m5_audio',
      versionId: 'v1',
      materialKind: 'listening-v2-full-test',
    });
    mockStartCourseAttempt.mockResolvedValueOnce({
      projection,
      courseAttemptId: 'att-audio-1',
      placementId: 'pl-1',
      versionId: 'v1',
      materialKind: 'listening-v2-full-test',
      m4DraftAttachAllowed: false,
      supersededDraftVersion: false,
    });
    mockResolvePartAudio
      .mockResolvedValueOnce('https://audio.test/part-1.mp3')
      .mockRejectedValueOnce(
        new ListeningV2DeliveryClientError(
          'course_session_reload_required_please_reload_page_answers_saved',
          409,
          'Please reload the page to submit — your saved answers are preserved.',
        ),
      );

    render(
      <ListeningV2PracticeHost
        testId="lisv2_m5_audio"
        versionId="v1"
        studentId="student-1"
        skipSoundCheck
        practiceContext={{
          mode: 'course_material',
          courseId: 'course-1',
          moduleId: 'mod-1',
          placementId: 'pl-1',
        }}
      />,
    );

    expect(await screen.findByTestId('lisv2-runtime-shell')).toBeInTheDocument();
    const draftKey = buildListeningV2CourseDraftKey({
      studentId: 'student-1',
      testId: 'lisv2_m5_audio',
      versionId: 'v1',
      courseId: 'course-1',
      placementId: 'pl-1',
    });
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'KEEP_ME' } });
    await waitFor(async () => {
      const saved = await storage.get<Record<string, unknown>>(draftKey);
      expect(saved?.answers).toBeDefined();
    });

    // Trigger Part 1 -> Part 2 audio transition via audio 'ended' event
    const audioEl = document.querySelector('audio');
    expect(audioEl).not.toBeNull();
    await act(async () => {
      fireEvent.ended(audioEl!);
    });

    const reloadDialog = await screen.findByTestId('lisv2-session-reload-dialog');
    expect(reloadDialog).toHaveTextContent(
      'Please reload the page to submit — your saved answers are preserved.',
    );
    expect(screen.getByRole('button', { name: /Reload Page/i })).toBeInTheDocument();
    expect(mockResolvePartAudio).toHaveBeenCalledWith(
      expect.objectContaining({
        placementId: 'pl-1',
        courseAttemptId: 'att-audio-1',
      }),
      expect.objectContaining({ partNumber: 2 }),
    );
    // Saved answers remain intact locally
    const savedAfter409 = await storage.get<Record<string, unknown>>(draftKey);
    expect(Object.values((savedAfter409?.answers as Record<string, string>) ?? {})).toContain(
      'KEEP_ME',
    );
  });
});

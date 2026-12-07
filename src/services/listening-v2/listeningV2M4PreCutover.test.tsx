import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useListeningV2DraftSaveQueue } from '../../components/listening-v2/studio/useListeningV2DraftSaveQueue';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import { createEmptyListeningV2Document, type ListeningV2Document } from '../../types/listeningV2.types';
import {
  LISTENING_V2_PATHS,
  ListeningV2PublishBlockedError,
  type ListeningV2DraftRecord,
  type ListeningV2StoreAdapter,
} from './listeningV2Publish.service';
import {
  createListeningV2Draft,
  publishListeningV2Draft,
  saveListeningV2Draft,
} from './listeningV2Repository.service';
import {
  buildLegacyPreM4CourseDraftKey,
  buildListeningV2CourseDraftKey,
  resolveCoursePlacementForPractice,
} from './listeningV2CoursePlacement.service';
import { buildListeningV2PreCutoverBackfillUpdates } from '../materialCatalog/materialSummaryReconciliation.service';
import { buildListeningV2StudentProjection } from './listeningV2Projection.service';
import { ListeningV2DeliveryClientError } from './listeningV2DeliveryClient';
import { ListeningV2PracticeHost } from '../../components/listening-v2/runtime/ListeningV2PracticeHost';
import { ListeningV2RuntimeShell } from '../../components/listening-v2/runtime/ListeningV2RuntimeShell';
import { storage } from '../../core/platform/storage';

const mockNavigateTo = vi.fn();
const mockTrackAction = vi.fn();
const mockLoadPartProjection = vi.fn();
const mockStartCourseAttempt = vi.fn();
const mockResolvePartAudio = vi.fn();
const mockSubmitAttempt = vi.fn();
const mockGetStudentProjection = vi.fn();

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
    loadListeningV2PartProjection: (...args: unknown[]) => mockLoadPartProjection(...args),
    startListeningV2CourseAttemptClient: (...args: unknown[]) => mockStartCourseAttempt(...args),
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

vi.mock('./listeningV2Repository.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./listeningV2Repository.service')>();
  return {
    ...actual,
    getListeningV2StudentProjection: (...args: unknown[]) => mockGetStudentProjection(...args),
  };
});

function createInMemoryStore(): { adapter: ListeningV2StoreAdapter; store: Map<string, unknown> } {
  const store = new Map<string, unknown>();
  const adapter: ListeningV2StoreAdapter = {
    read: async <T,>(path: string) => (store.has(path) ? structuredClone(store.get(path)) as T : null),
    write: async (path, value) => {
      if (value === null) store.delete(path);
      else store.set(path, structuredClone(value));
    },
    patch: async (updates) => {
      for (const [k, v] of Object.entries(updates)) {
        if (v === null) store.delete(k);
        else store.set(k, structuredClone(v));
      }
    },
  };
  return { adapter, store };
}

function createSinglePartDocument(partSlot: 1 | 2 | 3 | 4 = 3): ListeningV2Document {
  const full = createCanonical40QuestionListeningV2Document();
  const empty = createEmptyListeningV2Document();
  const target = {
    ...full.parts[partSlot - 1]!,
    audio: {
      ...full.parts[partSlot - 1]!.audio!,
      durationSeconds: 310, // ceil(310/60) + 1 = 7 min
    },
  };
  const parts = empty.parts.map((blank) => (blank.partNumber === partSlot ? target : blank)) as ListeningV2Document['parts'];
  const keptGroups = new Set(target.taskGroupIds);
  const taskGroups = Object.fromEntries(
    Object.entries(full.taskGroups).filter(([id]) => keptGroups.has(id)),
  );
  const keptInteractions = new Set(
    Object.values(taskGroups).flatMap((g) => g.interactionIds),
  );
  const interactions = Object.fromEntries(
    Object.entries(full.interactions).filter(([id]) => keptInteractions.has(id)),
  );
  return {
    ...full,
    title: 'Campus Library Orientation',
    durationMinutes: 30,
    parts,
    taskGroups,
    interactions,
  };
}

describe('Listening V2 M4 core classification, canonical naming & Course pre-cutover safeguards', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await storage.clear();
  });

  it('auto-classifies a 1-Part draft as standalone listening-v2-part, derives duration, skips tests/ bridge, and blocks unmodified library pin duplicate', async () => {
    const { adapter, store } = createInMemoryStore();
    const singlePartDoc = createSinglePartDocument(3);
    const created = await createListeningV2Draft({
      testId: 'lisv2_test_solo_1',
      ownerId: 'teacher-1',
      document: singlePartDoc,
      adapter,
    });
    expect(store.get(LISTENING_V2_PATHS.materialMetadata(created.testId))).toMatchObject({
      materialKind: 'listening-v2-draft',
      state: 'draft',
    });

    const published = await publishListeningV2Draft({
      testId: created.testId,
      ownerId: 'teacher-1',
      expectedRevision: 1,
      visibility: 'public',
      adapter,
    });

    expect(published.materialKind).toBe('listening-v2-part');
    expect(published.version.materialKind).toBe('listening-v2-part');
    expect(published.version.publishedVisibility).toBe('public');
    expect(published.version.document.durationMinutes).toBe(7); // auto-derived from 310s audio
    expect(published.version.document.ieltsPartType).toBe(3);
    expect(published.projection.materialKind).toBe('listening-v2-part');
    expect(store.has(LISTENING_V2_PATHS.catalogBridge(created.testId))).toBe(false);
    expect(store.get(LISTENING_V2_PATHS.materialMetadata(created.testId))).toMatchObject({
      materialKind: 'listening-v2-part',
      state: 'published',
      ieltsPartType: 3,
      everPublicVersionIds: { [published.version.versionId]: true },
    });

    // Attempting to publish a fresh 1-Part draft that is an unmodified libraryPin of an existing Part is blocked
    const dupDoc: ListeningV2Document = {
      ...singlePartDoc,
      parts: singlePartDoc.parts.map((part) =>
        part.partNumber === 3
          ? {
              ...part,
              libraryPin: {
                partMaterialId: created.testId,
                versionId: published.version.versionId,
                versionNumber: 1,
              },
            }
          : part,
      ) as ListeningV2Document['parts'],
    };
    await createListeningV2Draft({
      testId: 'lisv2_test_dup_pin',
      ownerId: 'teacher-1',
      document: dupDoc,
      adapter,
    });
    await expect(
      publishListeningV2Draft({
        testId: 'lisv2_test_dup_pin',
        ownerId: 'teacher-1',
        expectedRevision: 1,
        visibility: 'private',
        adapter,
      }),
    ).rejects.toThrow(ListeningV2PublishBlockedError);
  });

  it('publishes 2-4 Part Master with canonical derived titles, opt-in publishDerivedPartsPublic, and lightweight rename version', async () => {
    const { adapter, store } = createInMemoryStore();
    const full = createCanonical40QuestionListeningV2Document();
    const masterDoc: ListeningV2Document = {
      ...full,
      title: 'Cambridge 18 Test 1',
    };
    await createListeningV2Draft({
      testId: 'lisv2_test_master_1',
      ownerId: 'teacher-1',
      document: masterDoc,
      adapter,
    });

    const v1 = await publishListeningV2Draft({
      testId: 'lisv2_test_master_1',
      ownerId: 'teacher-1',
      expectedRevision: 1,
      visibility: 'public',
      publishDerivedPartsPublic: true,
      adapter,
    });

    expect(v1.materialKind).toBe('listening-v2-full-test');
    const slot1Ref = v1.version.partRefs![0]!;
    const slot1Meta = store.get(LISTENING_V2_PATHS.materialMetadata(slot1Ref.partMaterialId)) as Record<string, any>;
    const slot1Ver = store.get(LISTENING_V2_PATHS.version(slot1Ref.versionId)) as Record<string, any>;
    expect(slot1Meta.visibility).toBe('public');
    expect(slot1Meta.everPublicVersionIds).toEqual({ [slot1Ref.versionId]: true });
    expect(slot1Ver.publishedVisibility).toBe('public');
    expect(slot1Ver.document.title).toContain('Cambridge 18 Test 1 — Part 1');
    expect(slot1Ver.document.parts[0].title).not.toContain('Cambridge 18 Test 1 — Part 1');

    // Rename Master without editing Part 1 content -> lightweight Part version updates canonical title
    const renamed: ListeningV2Document = { ...masterDoc, title: 'Cambridge 18 Test 1 (2026)' };
    await saveListeningV2Draft({
      testId: 'lisv2_test_master_1',
      ownerId: 'teacher-1',
      expectedRevision: 2,
      document: renamed,
      adapter,
    });
    const v2 = await publishListeningV2Draft({
      testId: 'lisv2_test_master_1',
      ownerId: 'teacher-1',
      expectedRevision: 3,
      visibility: 'public',
      adapter,
    });
    const renamedSlot1Ref = v2.version.partRefs![0]!;
    expect(renamedSlot1Ref.partMaterialId).toBe(slot1Ref.partMaterialId);
    expect(renamedSlot1Ref.versionId).not.toBe(slot1Ref.versionId);
    const renamedVer = store.get(LISTENING_V2_PATHS.version(renamedSlot1Ref.versionId)) as Record<string, any>;
    expect(renamedVer.document.title).toContain('Cambridge 18 Test 1 (2026) — Part 1');
  });

  it('builds idempotent M4 pre-cutover backfill updates for legacy published Masters and public everPublicVersionIds', () => {
    const updates = buildListeningV2PreCutoverBackfillUpdates({
      legacy_master_1: {
        engine: 'listening-v2',
        testId: 'legacy_master_1',
        ownerId: 'teacher-1',
        title: 'Legacy Master',
        visibility: 'public',
        state: 'published',
        latestVersionId: 'legacy_v1',
        updatedAt: 1000,
      },
      already_clean_part: {
        engine: 'listening-v2',
        testId: 'already_clean_part',
        ownerId: 'teacher-1',
        materialKind: 'listening-v2-part',
        title: 'Clean Part',
        visibility: 'public',
        state: 'published',
        latestVersionId: 'part_v1',
        everPublicVersionIds: { part_v1: true },
        updatedAt: 1000,
      },
    });
    expect(updates).toEqual({
      'listening_v2/material_metadata/legacy_master_1/materialKind': 'listening-v2-full-test',
      'listening_v2/material_metadata/legacy_master_1/everPublicVersionIds/legacy_v1': true,
    });
  });

  it('resolves copied private Part Course placement by exact placementId, detects ambiguity, and isolates deleted-duplicate & pre-M4 drafts', async () => {
    const resolved = await resolveCoursePlacementForPractice(
      {
        materialId: 'lisv2_test_private_part',
        courseId: 'course-1',
        moduleId: 'mod-1',
        placementId: 'pl-exact',
      },
      {
        readPlacementById: async (id) =>
          id === 'pl-exact'
            ? {
                courseId: 'course-1',
                moduleId: 'mod-1',
                materialId: 'lisv2_test_private_part',
                materialKind: 'listening-v2-part',
                snapshotVersionId: 'ver-private-1',
                titleSnapshot: 'Private Part 1',
              }
            : null,
        readPlacementsByModule: async () => null,
      },
    );
    expect(resolved).toMatchObject({
      status: 'resolved',
      placementId: 'pl-exact',
      materialKind: 'listening-v2-part',
      entry: { snapshotVersionId: 'ver-private-1' },
    });

    const ambiguous = await resolveCoursePlacementForPractice(
      { materialId: 'mat-1', courseId: 'course-1', moduleId: 'mod-1' },
      {
        readPlacementById: async () => null,
        readPlacementsByModule: async () => ({
          'pl-1': { courseId: 'course-1', moduleId: 'mod-1', materialId: 'mat-1', materialKind: 'listening-v2-part' },
          'pl-2': { courseId: 'course-1', moduleId: 'mod-1', materialId: 'mat-1', materialKind: 'listening-v2-part' },
        }),
      },
    );
    expect(ambiguous.status).toBe('ambiguous');

    // Deleted-duplicate regression: Module A's placement removed leaving Module B as sole placement.
    // Neither untagged pre-M4 draft (..._course-1) nor Module A's ..._pl_pl-A may hydrate into pl-B!
    const legacyKey = buildLegacyPreM4CourseDraftKey({
      studentId: 'student-1',
      testId: 'lisv2_test_1',
      versionId: 'v1',
      courseId: 'course-1',
    });
    const placementAKey = buildListeningV2CourseDraftKey({
      studentId: 'student-1',
      testId: 'lisv2_test_1',
      versionId: 'v1',
      courseId: 'course-1',
      placementId: 'pl-A',
    });
    const placementBKey = buildListeningV2CourseDraftKey({
      studentId: 'student-1',
      testId: 'lisv2_test_1',
      versionId: 'v1',
      courseId: 'course-1',
      placementId: 'pl-B',
    });
    await storage.set(legacyKey, { version: 1, answers: { i1: 'OLD_UNTAGGED' }, updatedAt: 100 });
    await storage.set(placementAKey, {
      version: 1,
      answers: { i1: 'FROM_PL_A' },
      placementId: 'pl-A',
      moduleId: 'mod-A',
      pinnedVersionId: 'v1',
      clientVersion: 'm4',
      draftSubmissionId: 'sub-A',
      updatedAt: 200,
    });

    const full = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(full, {
      testId: 'lisv2_test_1',
      versionId: 'v1',
      materialKind: 'listening-v2-full-test',
    });
    mockStartCourseAttempt.mockResolvedValueOnce({
      projection,
      courseAttemptId: 'att-pl-B-1',
      placementId: 'pl-B',
      versionId: 'v1',
      materialKind: 'listening-v2-full-test',
      m4DraftAttachAllowed: false,
      supersededDraftVersion: false,
    });

    render(
      <ListeningV2PracticeHost
        testId="lisv2_test_1"
        versionId="v1"
        studentId="student-1"
        materialKind="listening-v2-full-test"
        skipSoundCheck
        practiceContext={{
          mode: 'course_material',
          courseId: 'course-1',
          moduleId: 'mod-B',
          placementId: 'pl-B',
        }}
      />,
    );

    expect(await screen.findByTestId('lisv2-runtime-shell')).toBeInTheDocument();
    // Non-destructive notice shown for untagged pre-M4 legacy draft, and answers remain empty!
    expect(await screen.findByTestId('lisv2-legacy-draft-notice')).toBeInTheDocument();
    expect((screen.getByLabelText('Question 1') as HTMLInputElement).value).toBe('');
    // Legacy draft and pl-A draft remain untouched on disk!
    expect(await storage.get(legacyKey)).toMatchObject({ answers: { i1: 'OLD_UNTAGGED' } });
    expect(await storage.get(placementAKey)).toMatchObject({ answers: { i1: 'FROM_PL_A' } });

    // Edit Question 1 -> persists under placement-scoped pl-B key with stable draftSubmissionId
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'Harrison' } });
    await waitFor(async () => {
      const savedB = await storage.get<Record<string, unknown>>(placementBKey);
      expect(savedB).toMatchObject({
        placementId: 'pl-B',
        moduleId: 'mod-B',
        pinnedVersionId: 'v1',
        clientVersion: 'm5',
        courseAttemptId: 'att-pl-B-1',
      });
      expect(typeof savedB?.draftSubmissionId).toBe('string');
    });
    const firstSavedB = await storage.get<Record<string, unknown>>(placementBKey);
    const stableSubId = String(firstSavedB?.draftSubmissionId);

    mockSubmitAttempt.mockResolvedValueOnce({
      ok: true,
      resultId: 'lisv2_result_pl_b',
      totalScore: 1,
      maxScore: 40,
      percentage: 3,
      bandScore: 1,
      correct: 1,
      incorrect: 39,
      totalQuestions: 40,
      reviewPayload: { version: 1, testTitle: full.title, totalScore: 1, maxScore: 40, percentage: 3, bandScore: 1, parts: [] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Finish test' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Confirm submit' }));
    });
    await waitFor(() => {
      expect(mockSubmitAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'course_material',
          courseId: 'course-1',
          moduleId: 'mod-B',
          placementId: 'pl-B',
          courseAttemptId: 'att-pl-B-1',
          operationId: stableSubId,
        }),
      );
    });
  });

  it('renders ListeningV2SessionReloadDialog before shell mount on projection 409 and preserves draft on Part-boundary audio 409', async () => {
    mockStartCourseAttempt.mockRejectedValueOnce(
      new ListeningV2DeliveryClientError(
        'course_session_reload_required_please_reload_page_answers_saved',
        409,
        'Please reload the page to continue — your saved answers are preserved.',
      ),
    );

    render(
      <ListeningV2PracticeHost
        testId="lisv2_test_part_409"
        versionId="v1"
        studentId="student-1"
        materialKind="listening-v2-part"
        skipSoundCheck
        practiceContext={{
          mode: 'course_material',
          courseId: 'course-1',
          moduleId: 'mod-1',
          placementId: 'pl-1',
        }}
      />,
    );

    const preMountDialog = await screen.findByTestId('lisv2-session-reload-dialog');
    expect(preMountDialog).toHaveTextContent('Please reload the page to continue — your saved answers are preserved.');
    expect(screen.queryByTestId('lisv2-runtime-shell')).not.toBeInTheDocument();

    // Post-mount Part-boundary audio 409 inside ListeningV2RuntimeShell preserves saved answers
    const full = createCanonical40QuestionListeningV2Document();
    const projection = buildListeningV2StudentProjection(full, {
      testId: 'lisv2_test_audio_409',
      versionId: 'v1',
      materialKind: 'listening-v2-full-test',
    });
    const draftKey = buildListeningV2CourseDraftKey({
      studentId: 'student-1',
      testId: 'lisv2_test_audio_409',
      versionId: 'v1',
      courseId: 'course-1',
      placementId: 'pl-audio',
    });
    await storage.set(draftKey, {
      version: 1,
      answers: { i1: 'KeptAnswer' },
      highlights: [],
      notes: [],
      flaggedInteractionIds: [],
      contrast: 'black-on-white',
      textSize: 'regular',
      activePartNumber: 1,
      placementId: 'pl-audio',
      moduleId: 'mod-1',
      pinnedVersionId: 'v1',
      clientVersion: 'm4',
      draftSubmissionId: 'sub-audio',
      updatedAt: 500,
    });

    render(
      <ListeningV2RuntimeShell
        projection={projection}
        deliveryMode="course_material"
        audioPolicy={{ allowReplay: true, allowSpeedControl: true, allowSkipSection: true, allowPauseAudio: true }}
        draftStorageKey={draftKey}
        courseDraftMeta={{ placementId: 'pl-audio', moduleId: 'mod-1', pinnedVersionId: 'v1' }}
        skipSoundCheck
        resolvePartAudioUrl={async () => {
          throw new ListeningV2DeliveryClientError(
            'course_session_reload_required_please_reload_page_answers_saved',
            409,
            'Session upgraded — reload page, answers saved.',
          );
        }}
        onSubmit={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Session upgraded — reload page, answers saved.')).toBeInTheDocument();
    });
    expect(await storage.get(draftKey)).toMatchObject({
      answers: { i1: 'KeptAnswer' },
    });
  });

  it('serializes overlapping saveDocumentNow calls by revision and holds syncingAudioSlots until pin save completes', async () => {
    const doc1: ListeningV2Document = { ...createEmptyListeningV2Document(), title: 'Draft V1' };
    const doc2: ListeningV2Document = { ...createEmptyListeningV2Document(), title: 'Draft V2' };
    const latestDocRef = { current: doc1 };
    const seenCalls: Array<{ title: string; expectedRevision: number }> = [];
    let releaseFirst!: () => void;

    const onSaveDraft = vi.fn(
      (doc: ListeningV2Document, expectedRevision: number) =>
        new Promise<ListeningV2DraftRecord>((resolve) => {
          seenCalls.push({ title: doc.title, expectedRevision });
          if (seenCalls.length === 1) {
            releaseFirst = () =>
              resolve({
                testId: 'lisv2_queue_test',
                ownerId: 'teacher-1',
                revision: expectedRevision + 1,
                document: doc,
                updatedAt: 100,
              });
          } else {
            resolve({
              testId: 'lisv2_queue_test',
              ownerId: 'teacher-1',
              revision: expectedRevision + 1,
              document: doc,
              updatedAt: 200,
            });
          }
        }),
    );

    const { result } = renderHook(() =>
      useListeningV2DraftSaveQueue({
        initialRevision: 4,
        latestDocRef,
        onSaveDraft,
      }),
    );

    let firstPromise!: Promise<number | null>;
    let secondPromise!: Promise<number | null>;
    act(() => {
      firstPromise = result.current.saveDocumentNow(doc1, { silent: true, syncingAudioSlot: 2 });
      secondPromise = result.current.saveDocumentNow(doc2, { silent: true });
    });

    expect(result.current.syncingAudioSlots).toContain(2);
    await waitFor(() => expect(seenCalls).toHaveLength(1));
    expect(seenCalls[0]).toEqual({ title: 'Draft V1', expectedRevision: 4 });

    await act(async () => {
      releaseFirst();
      const [rev1, rev2] = await Promise.all([firstPromise, secondPromise]);
      expect(rev1).toBe(5);
      expect(rev2).toBe(6);
    });

    expect(seenCalls).toEqual([
      { title: 'Draft V1', expectedRevision: 4 },
      { title: 'Draft V2', expectedRevision: 5 },
    ]);
    expect(result.current.syncingAudioSlots).toEqual([]);
    expect(result.current.revision).toBe(6);
  });
});

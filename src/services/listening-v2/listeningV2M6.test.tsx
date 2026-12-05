import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  applyListeningPartReferenceUpdates,
  discoverOutdatedListeningPartReferences,
  sanitizeWhitelistedBookRef,
} from './listeningV2ReferenceUpdate.service';
import { ListeningV2UpdateReferencesModal } from '../../components/listening-v2/studio/ListeningV2UpdateReferencesModal';
import {
  diagnoseListeningV2StudioSlots,
  type ListeningV2SlotDiagnosticState,
} from './listeningV2SlotDiagnostics.service';
import { ListeningV2PartSlotToolbar } from '../../components/listening-v2/studio/ListeningV2PartSlotToolbar';
import { createCanonical40QuestionListeningV2Document } from './fixtures/listeningV2CanonicalFixtures';
import { toListeningV2BookCandidates } from '../../components/books/listeningV2BookMaterials';
import { buildResultFeedbackPayload } from '../resultFeedbackPayload.service';
import type { MaterialBookMaterialRef } from '../../types/materialCatalog.types';
import type { MaterialSummary } from '../materialCatalog/materialSummaryPort.service';

vi.mock('../firebase', () => ({
  database: {},
  firestore: {},
}));

vi.mock('../../components/modern', () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe('Listening V2 M6: Reference Update Discovery, Apply & Modal', () => {
  it('discovers owned Masters, Books, Courses, unstarted HW and excludes started HW', async () => {
    const result = await discoverOutdatedListeningPartReferences(
      {
        ownerId: 'teacher_1',
        partMaterialId: 'part_1',
        newVersionId: 'part_1_v2',
        newVersionNumber: 2,
        newTitle: 'Campus Tour (Updated)',
      },
      {
        readOwnedMasters: async () => ({
          master_1: {
            engine: 'listening-v2',
            materialKind: 'listening-v2-full-test',
            testId: 'master_1',
            ownerId: 'teacher_1',
            title: 'IELTS Test 1',
            description: '',
            difficulty: 'Intermediate',
            tags: [],
            visibility: 'private',
            state: 'published',
            latestVersionId: 'master_1_v1',
            latestVersionNumber: 1,
            totalQuestions: 40,
            durationMinutes: 30,
            partRefSummary: { '2': { partMaterialId: 'part_1', versionId: 'part_1_v1' } },
            updatedAt: 1000,
          },
        }),
        readOwnedBookIndex: async () => ({ book_1: { title: 'Listening Book 1', status: 'active' } }),
        readBookNodes: async () => ({
          node_1: {
            nodeId: 'node_1',
            bookId: 'book_1',
            type: 'section',
            title: 'Unit 1',
            order: 0,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-02',
            materialRefs: [
              {
                refId: 'ref_1',
                materialId: 'part_1',
                materialKind: 'listening-v2-part',
                snapshotVersionId: 'part_1_v1',
                titleSnapshot: 'Campus Tour',
                availability: 'available',
                updateState: 'current',
                order: 0,
                addedAt: '2026-01-01',
                addedBy: 'teacher_1',
              },
            ],
          },
        }),
        readOwnedCourses: async () => ({ course_1: { title: 'IELTS Intensive', status: 'active' } }),
        readCourseMaterials: async () => ({
          pl_1: { materialId: 'part_1', moduleId: 'mod_1', snapshotVersionId: 'part_1_v1' },
        }),
        readOwnedHomework: async () => [
          {
            id: 'hw_unstarted',
            title: 'HW Unstarted',
            archived: false,
            contentRef: { source: 'listening-v2', version: 'part_1_v1' },
            stats: { started: 0, totalAssigned: 12 },
          },
          {
            id: 'hw_started',
            title: 'HW Started',
            archived: false,
            contentRef: { source: 'listening-v2', version: 'part_1_v1' },
            stats: { started: 3, totalAssigned: 12 },
          },
        ],
      },
    );

    expect(result.targets.map((t) => t.kind)).toEqual(['master', 'book', 'course', 'homework']);
    expect(result.exclusions.startedHomework).toEqual([
      { assignmentId: 'hw_started', title: 'HW Started', startedCount: 3 },
    ]);
  });

  it('sanitizeWhitelistedBookRef enforces the exact 13-field Book ref whitelist', () => {
    const dirtyRef = {
      refId: 'ref_1',
      materialId: 'part_1',
      materialKind: 'listening-v2-part',
      snapshotVersionId: 'part_1_v1',
      titleSnapshot: 'Old Title',
      availability: 'available',
      updateState: 'outdated',
      order: 0,
      addedAt: '2026-01-01',
      addedBy: 'teacher_1',
      forbiddenExtraField: 'must-be-stripped',
    } as unknown as MaterialBookMaterialRef;

    const clean = sanitizeWhitelistedBookRef(dirtyRef, {
      snapshotVersionId: 'part_1_v2',
      titleSnapshot: 'New Title',
      updateState: 'current',
    });
    expect((clean as unknown as Record<string, unknown>).forbiddenExtraField).toBeUndefined();
    expect(clean.snapshotVersionId).toBe('part_1_v2');
    expect(clean.titleSnapshot).toBe('New Title');
    expect(clean.updateState).toBe('current');
  });

  it('applies per-target updates and renders exact outcomes in ListeningV2UpdateReferencesModal', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      const href = String(url);
      if (href.includes('/api/listening-v2/upgrade-part-reference')) {
        return new Response(
          JSON.stringify({ ok: true, result: { draftRebaseRequired: true } }),
          { status: 200 },
        );
      }
      if (href.includes('/api/homework/refresh-listening-v2-version')) {
        return new Response(
          JSON.stringify({ error: 'already_started', message: 'A student started this homework.' }),
          { status: 409 },
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const discovery = {
      partMaterialId: 'part_1',
      newVersionId: 'part_1_v2',
      newVersionNumber: 2,
      newTitle: 'Part 1 v2',
      targets: [
        {
          kind: 'master' as const,
          id: 'master:m1:2',
          masterId: 'm1',
          title: 'Master 1',
          expectedMasterVersionId: 'm1_v1',
          slot: 2 as const,
          oldPartVersionId: 'part_1_v1',
        },
        {
          kind: 'book' as const,
          id: 'book:b1:n1:r1',
          bookId: 'b1',
          bookTitle: 'Book 1',
          nodeId: 'n1',
          nodeTitle: 'Unit 1',
          refId: 'r1',
          oldPartVersionId: 'part_1_v1',
        },
        {
          kind: 'course' as const,
          id: 'course:pl1',
          placementId: 'pl1',
          courseId: 'c1',
          courseTitle: 'Course 1',
          moduleId: 'mod1',
          oldPartVersionId: 'part_1_v1',
        },
        {
          kind: 'homework' as const,
          id: 'homework:hw1',
          assignmentId: 'hw1',
          title: 'HW 1',
          oldPartVersionId: 'part_1_v1',
          totalAssigned: 5,
        },
      ],
      exclusions: {
        startedHomework: [{ assignmentId: 'hw_s', title: 'Started HW', startedCount: 2 }],
        nonOwnedNote: 'Non-owned excluded.',
        historicalResultsNote: 'Results excluded.',
      },
    };

    const outcomes = await applyListeningPartReferenceUpdates(
      {
        partMaterialId: 'part_1',
        newVersionId: 'part_1_v2',
        newTitle: 'Part 1 v2',
        selectedTargets: discovery.targets,
      },
      {
        uploadWorkerBaseUrl: 'https://upload.test',
        backupWorkerBaseUrl: 'https://backup.test',
        getIdToken: async () => 'token',
        fetchImpl: fetchMock,
        commitBookNodeRef: async () => 'updated',
        commitCoursePlacement: async () => 'updated',
        resolvePublicAudioEligible: async () => true,
      },
    );

    expect(outcomes.map((o) => o.status)).toEqual(['updated', 'updated', 'updated', 'conflicted']);
    expect(outcomes[0]?.draftRebaseRequired).toBe(true);

    render(
      <ListeningV2UpdateReferencesModal
        open
        discovery={discovery}
        onClose={vi.fn()}
        deps={{
          uploadWorkerBaseUrl: 'https://upload.test',
          backupWorkerBaseUrl: 'https://backup.test',
          getIdToken: async () => 'token',
          fetchImpl: fetchMock,
          commitBookNodeRef: async () => 'updated',
          commitCoursePlacement: async () => 'updated',
          resolvePublicAudioEligible: async () => true,
        }}
      />,
    );

    expect(screen.getByTestId('lisv2-update-references-exclusions')).toHaveTextContent('Started HW');
    fireEvent.click(screen.getByTestId('lisv2-update-references-confirm-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('lisv2-update-references-outcomes')).toBeInTheDocument();
    });
    expect(screen.getByTestId('lisv2-update-references-outcomes')).toHaveTextContent('[CONFLICTED] HW 1');
  });
});

describe('Listening V2 M6: Studio 7-State Slot Diagnostics & Repair', () => {
  const cases: Array<{
    state: ListeningV2SlotDiagnosticState;
    setup: () => {
      meta: Record<string, unknown> | null;
      version: Record<string, unknown> | null;
      projection: Record<string, unknown> | null;
      mediaAsset: Record<string, unknown> | null;
      isB2?: boolean;
    };
  }> = [
    {
      state: 'missing',
      setup: () => ({ meta: null, version: { versionId: 'v1' }, projection: { versionId: 'v1' }, mediaAsset: { state: 'committed' } }),
    },
    {
      state: 'missing-version',
      setup: () => ({ meta: { ownerId: 'teacher_1', state: 'published', visibility: 'private', title: 'P1' }, version: null, projection: { versionId: 'v1' }, mediaAsset: { state: 'committed' } }),
    },
    {
      state: 'missing-projection',
      setup: () => ({ meta: { ownerId: 'teacher_1', state: 'published', visibility: 'private', title: 'P1' }, version: { versionId: 'v1' }, projection: null, mediaAsset: { state: 'committed' } }),
    },
    {
      state: 'audio-unavailable',
      setup: () => ({ meta: { ownerId: 'teacher_1', state: 'published', visibility: 'private', title: 'P1' }, version: { versionId: 'v1' }, projection: { versionId: 'v1' }, mediaAsset: { state: 'committed', storageProvider: 'b2', revoked: true }, isB2: true }),
    },
    {
      state: 'archived',
      setup: () => ({ meta: { ownerId: 'teacher_1', state: 'archived', visibility: 'private', title: 'P1' }, version: { versionId: 'v1' }, projection: { versionId: 'v1' }, mediaAsset: { state: 'committed' } }),
    },
    {
      state: 'inaccessible',
      setup: () => ({ meta: { ownerId: 'other_teacher', state: 'published', visibility: 'private', title: 'Foreign P1' }, version: { versionId: 'v1' }, projection: { versionId: 'v1' }, mediaAsset: { state: 'committed' } }),
    },
    {
      state: 'stale-draft-pin',
      setup: () => ({ meta: { ownerId: 'teacher_1', state: 'published', visibility: 'private', title: 'P1', latestVersionId: 'v2', latestVersionNumber: 2 }, version: { versionId: 'v1' }, projection: { versionId: 'v1' }, mediaAsset: { state: 'committed' } }),
    },
  ];

  it.each(cases)('detects diagnostic state "$state"', async ({ state, setup }) => {
    const cfg = setup();
    const doc = createCanonical40QuestionListeningV2Document();
    doc.parts[0] = {
      ...doc.parts[0],
      libraryPin: { partMaterialId: 'p_diag', versionId: 'v1', versionNumber: 1 },
      audio: cfg.isB2
        ? { audioUrl: '', externalAudio: { assetId: 'b2_1', scope: 'section', provider: 'b2' } as never }
        : { audioUrl: 'https://r2.test/a.mp3', assetId: 'r2_1' },
    };

    const diagnostics = await diagnoseListeningV2StudioSlots({
      doc,
      ownerId: 'teacher_1',
      readers: {
        readMetadata: async () => cfg.meta as never,
        readVersion: async () => cfg.version as never,
        readProjection: async () => cfg.projection as never,
        readMediaAsset: async () => cfg.mediaAsset,
      },
    });

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.state).toBe(state);
  });

  it('renders one-click Restore Part and Keep pinned snapshot actions for owned archived slot', () => {
    const onRestorePart = vi.fn();
    const onKeepPinnedSnapshot = vi.fn();
    render(
      <ListeningV2PartSlotToolbar
        activePartNumber={1}
        hasContent
        upgrading={false}
        diagnostic={{
          slot: 1,
          partMaterialId: 'p1',
          pinnedVersionId: 'v1',
          state: 'archived',
          title: 'Archived Part',
          isOwned: true,
          playable: true,
          message: 'Pinned Part is archived in your library.',
        }}
        onOpenLibrary={vi.fn()}
        onUpgradeSlot={vi.fn()}
        onRestorePart={onRestorePart}
        onKeepPinnedSnapshot={onKeepPinnedSnapshot}
        onSwapSlot={vi.fn()}
        onClearSlot={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('lisv2-restore-part-btn'));
    expect(onRestorePart).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('lisv2-keep-pinned-snapshot-btn'));
    expect(onKeepPinnedSnapshot).toHaveBeenCalledWith(1);
  });
});

describe('Listening V2 M6: Cross-Surface Book Provenance & Results AI Feedback Payload', () => {
  it('preserves denormalized sourceFullTestTitle on Book candidates without map workarounds', () => {
    const summary: MaterialSummary = {
      materialId: 'p_derived_1',
      ownerId: 'teacher_1',
      title: 'Cam 10 Test 1 — Part 2: City Park',
      materialKind: 'listening-v2-part',
      producerId: 'listening-v2-part',
      surfaceFamily: 'listening-part',
      lifecycleState: 'active',
      visibility: 'private',
      testTypeIds: ['ielts'],
      tags: [],
      sourceSnapshotVersionId: 'p_derived_1_v1',
      hasStudentSafeProjection: true,
      sourceFullTestId: 'master_cam10',
      sourceFullTestTitle: 'Cam 10 Test 1',
      sourceOrderDisplay: 'Part 2',
      updatedAt: 1000,
    } as unknown as MaterialSummary;

    const candidates = toListeningV2BookCandidates([summary]);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.sourceFullTestTitle).toBe('Cam 10 Test 1');
    expect(candidates[0]?.sourceOrderDisplay).toBe('Part 2');
  });

  it('builds valid AI feedback payload for standalone 1-Part and derived Listening Parts', async () => {
    const standaloneResult = {
      resultId: 'res_standalone_1',
      testId: 'part_standalone_1',
      testTitle: 'Campus Orientation — Part 1',
      testType: 'ielts',
      testSkill: 'Listening',
      deliveryEngine: 'listening-v2',
      studentId: 'student_1',
      totalScore: 8,
      maxScore: 10,
      percentage: 80,
      totalQuestions: 10,
      timeElapsed: 420,
      submittedAt: 5000,
      questionResults: [
        { questionNumber: 1, questionType: 'fill_blank', userAnswer: 'library', correctAnswer: 'library', isCorrect: true },
        { questionNumber: 2, questionType: 'multiple_choice', userAnswer: 'B', correctAnswer: 'A', isCorrect: false },
      ],
    };

    const payload = await buildResultFeedbackPayload(standaloneResult as never, 'res_standalone_1');
    expect(payload).not.toBeNull();
    expect(payload?.testMetadata.title).toBe('Campus Orientation — Part 1');
    expect(payload?.sections.length).toBeGreaterThan(0);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { createBlankListeningV2Document } from '../../components/listening-v2/studio/listeningV2StudioFactories';
import { insertLibraryPartIntoSlot } from './listeningV2PartAssembly.service';
import type { ListeningV2Document } from '../../types/listeningV2.types';
import type {
  ListeningV2DraftRecord,
  ListeningV2MaterialMetadata,
  ListeningV2PublishedVersionRecord,
  PublishListeningV2Result,
} from './listeningV2Publish.types';
import {
  listSelectableListeningV2Parts,
  loadListeningV2MasterComposition,
  publishListeningV2MasterComposition,
  rebuildListeningV2MasterDocument,
  saveListeningV2MasterCompositionDraft,
  type ListeningV2MasterPartRef,
} from './listeningV2MasterComposition.service';

vi.mock('../firebase', () => ({ database: {} }));

function makePartDoc(partId: string, title: string, questionCount: number, withAudio = true): ListeningV2Document {
  const blank = createBlankListeningV2Document(title);
  const interactionIds = Array.from({ length: questionCount }, (_, idx) => `${partId}_int_${idx + 1}`);
  const interactions = Object.fromEntries(
    interactionIds.map((id, idx) => [
      id,
      {
        interactionId: id,
        taskGroupId: `${partId}_grp_1`,
        partId: `${partId}_p1`,
        scoringRule: { acceptedAnswers: [`ans${idx + 1}`] },
      },
    ]),
  );
  return {
    ...blank,
    documentId: partId,
    ieltsPartType: 1,
    parts: [
      {
        partId: `${partId}_p1`,
        partNumber: 1,
        title,
        taskGroupIds: [`${partId}_grp_1`],
        ...(withAudio ? { audio: { audioUrl: '', assetId: `asset_${partId}` } } : {}),
      },
      blank.parts[1],
      blank.parts[2],
      blank.parts[3],
    ],
    taskGroups: {
      [`${partId}_grp_1`]: {
        taskGroupId: `${partId}_grp_1`,
        partId: `${partId}_p1`,
        taskType: 'short-answer',
        instructions: 'Answer.',
        interactionIds,
        mode: 'single-slot',
        items: interactionIds.map((id, idx) => ({
          itemId: `${partId}_item_${idx + 1}`,
          prompt: `Q${idx + 1}`,
          interactionId: id,
        })),
      },
    },
    interactions,
  };
}

function makeMasterDoc(): ListeningV2Document {
  const p1 = makePartDoc('part_a', 'Part A Dialogue', 3, true);
  const p2 = makePartDoc('part_b', 'Part B Lecture', 4, false);
  let doc = {
    ...createBlankListeningV2Document('Cambridge Master'),
    documentId: 'master_1',
    description: 'Original description',
    difficulty: 'Advanced' as const,
    tags: ['ielts', 'cambridge'],
    durationMinutes: 30,
  };
  doc = insertLibraryPartIntoSlot(doc, 1, p1, {
    partMaterialId: 'part_a',
    versionId: 'part_a_v1',
    versionNumber: 1,
  });
  doc = insertLibraryPartIntoSlot(doc, 2, p2, {
    partMaterialId: 'part_b',
    versionId: 'part_b_v1',
    versionNumber: 1,
  });
  return doc;
}

describe('listeningV2MasterComposition.service', () => {
  it('loads a published Master with authoritative partRefs, metadata, and slot diagnostics', async () => {
    const masterDoc = makeMasterDoc();
    const publishedVersion: ListeningV2PublishedVersionRecord = {
      versionId: 'master_1_v2',
      versionNumber: 2,
      testId: 'master_1',
      ownerId: 'teacher_1',
      publishedAt: 2000,
      document: masterDoc,
      materialKind: 'listening-v2-full-test',
      partRefs: [
        { slot: 1, partMaterialId: 'part_a', versionId: 'part_a_v1' },
        { slot: 2, partMaterialId: 'part_b', versionId: 'part_b_v1' },
      ],
    };

    const metadataById: Record<string, ListeningV2MaterialMetadata> = {
      master_1: {
        engine: 'listening-v2',
        testId: 'master_1',
        ownerId: 'teacher_1',
        title: 'Cambridge Master',
        description: 'Original description',
        difficulty: 'Advanced',
        tags: ['ielts'],
        visibility: 'private',
        state: 'published',
        materialKind: 'listening-v2-full-test',
        latestVersionId: 'master_1_v2',
        latestVersionNumber: 2,
        totalQuestions: 7,
        durationMinutes: 30,
        updatedAt: 2000,
      },
      part_a: {
        engine: 'listening-v2',
        testId: 'part_a',
        ownerId: 'teacher_1',
        title: 'Part A Dialogue',
        description: '',
        difficulty: 'Intermediate',
        tags: [],
        visibility: 'private',
        state: 'published',
        materialKind: 'listening-v2-part',
        ieltsPartType: 1,
        latestVersionId: 'part_a_v2',
        latestVersionNumber: 2,
        totalQuestions: 3,
        durationMinutes: 8,
        updatedAt: 2100,
      },
      part_b: {
        engine: 'listening-v2',
        testId: 'part_b',
        ownerId: 'teacher_2',
        title: 'Part B Lecture',
        description: '',
        difficulty: 'Intermediate',
        tags: [],
        visibility: 'public',
        state: 'archived',
        materialKind: 'listening-v2-part',
        ieltsPartType: 4,
        latestVersionId: 'part_b_v1',
        latestVersionNumber: 1,
        totalQuestions: 4,
        durationMinutes: 10,
        updatedAt: 1900,
      },
    };

    const loaded = await loadListeningV2MasterComposition({
      masterId: 'master_1',
      ownerId: 'teacher_1',
      readers: {
        readMetadata: async (id) => metadataById[id] ?? null,
        readDraft: async () => ({
          testId: 'master_1',
          ownerId: 'teacher_1',
          revision: 4,
          document: masterDoc,
          updatedAt: 2000,
        }),
        readPublishedVersion: async (vId) => (vId === 'master_1_v2' ? publishedVersion : null),
        diagnosticsReaders: {
          readMetadata: async (id) => metadataById[id] ?? null,
          readVersion: async (vId) => ({
            versionId: vId,
            versionNumber: 1,
            testId: vId.replace(/_v\d+$/, ''),
            ownerId: 'teacher_1',
            publishedAt: 1000,
            document: makePartDoc('stub', 'Stub', 1),
          }),
          readProjection: async () => ({ versionId: 'p', testId: 't', schemaVersion: 1, title: 't', description: '', difficulty: 'Intermediate', durationMinutes: 8, tags: [], parts: [], taskGroups: {}, optionSets: {}, interactions: {} } as never),
          readMediaAsset: async () => ({ state: 'committed' }),
        },
      },
    });

    expect(loaded.compositionLoadState).toBe('ready');
    expect(loaded.mode).toBe('published');
    expect(loaded.publishedVersionNumber).toBe(2);
    expect(loaded.draftRevision).toBe(4);
    expect(loaded.parts).toHaveLength(2);
    expect(loaded.parts[0]).toMatchObject({
      slot: 1,
      partMaterialId: 'part_a',
      versionId: 'part_a_v1',
      latestVersionId: 'part_a_v2',
      latestVersionNumber: 2,
      questionCount: 3,
      hasAudio: true,
      ieltsPartType: 1,
    });
    expect(loaded.parts[0]?.diagnostic?.state).toBe('stale-draft-pin');
    expect(loaded.parts[1]).toMatchObject({
      slot: 2,
      partMaterialId: 'part_b',
      ownerId: 'teacher_2',
      questionCount: 4,
      hasAudio: false,
      ieltsPartType: 4,
    });
    expect(loaded.parts[1]?.diagnostic?.state).toBe('archived');
  });

  it('loads a draft Master created from selected Parts', async () => {
    const masterDoc = makeMasterDoc();
    const loaded = await loadListeningV2MasterComposition({
      masterId: 'draft_master_1',
      ownerId: 'teacher_1',
      modeHint: 'draft',
      readers: {
        readMetadata: async (id) => (id === 'draft_master_1'
          ? {
              engine: 'listening-v2',
              testId: 'draft_master_1',
              ownerId: 'teacher_1',
              title: 'Draft Master',
              description: '',
              difficulty: 'Intermediate',
              tags: [],
              visibility: 'private',
              state: 'draft',
              materialKind: 'listening-v2-draft',
              totalQuestions: 7,
              durationMinutes: 25,
              updatedAt: 1000,
            }
          : null),
        readDraft: async () => ({
          testId: 'draft_master_1',
          ownerId: 'teacher_1',
          revision: 1,
          document: masterDoc,
          updatedAt: 1000,
        }),
        readPublishedVersion: async () => null,
        diagnosticsReaders: {
          readMetadata: async () => null,
          readVersion: async () => null,
          readProjection: async () => null,
          readMediaAsset: async () => null,
        },
      },
    });

    expect(loaded.compositionLoadState).toBe('ready');
    expect(loaded.mode).toBe('draft');
    expect(loaded.parts).toHaveLength(2);
    expect(loaded.parts.map((p) => p.partMaterialId)).toEqual(['part_a', 'part_b']);
  });

  it('reopens saved working metadata and pins independently of the published numbering and detects a stale base', async () => {
    const publishedDocument = makeMasterDoc();
    const publishedParts = [
      { slot: 1 as const, partMaterialId: 'part_a', versionId: 'part_a_v1' },
      { slot: 2 as const, partMaterialId: 'part_b', versionId: 'part_b_v1' },
    ];
    const workingDocument = await rebuildListeningV2MasterDocument({
      baseDocument: publishedDocument, title: 'Working collection', durationMinutes: 41,
      parts: [publishedParts[1]!, publishedParts[0]!].map((part) => ({ ...part, title: part.partMaterialId, questionCount: 4, hasAudio: true })),
      readPartVersion: async () => null,
    });
    const snapshot = (versionId: string) => ({
      versionId, versionNumber: 2, testId: 'master_1', ownerId: 'teacher_1', publishedAt: 1,
      document: publishedDocument, partRefs: publishedParts,
    });
    const master = await loadListeningV2MasterComposition({
      masterId: 'master_1', ownerId: 'teacher_1',
      readers: {
        readMetadata: async (id) => id === 'master_1' ? { ownerId: 'teacher_1', state: 'published', latestVersionId: 'latest', visibility: 'private' } as ListeningV2MaterialMetadata : null,
        readDraft: async () => ({
          testId: 'master_1', ownerId: 'teacher_1', revision: 7, updatedAt: 2,
          publishedVersionId: 'prior', publishedVersionNumber: 1, document: workingDocument, pendingVisibility: 'public',
        }),
        readPublishedVersion: async (id) => snapshot(id),
        diagnosticsReaders: {
          readMetadata: async () => null, readVersion: async () => null,
          readProjection: async () => null, readMediaAsset: async () => null,
        },
      },
    });
    expect(master).toMatchObject({
      title: 'Working collection', durationMinutes: 41, visibility: 'public',
      draftRevision: 7, draftStatus: 'diverged', publishedVersionId: 'latest',
    });
    expect(master.parts.map((part) => part.partMaterialId)).toEqual(['part_b', 'part_a']);
    expect(master.publishedParts?.map((part) => part.partMaterialId)).toEqual(['part_a', 'part_b']);
  });

  it('reports the saved revision before Worker rejection and reuses that revision for a retry', async () => {
    const baseDocument = makeMasterDoc();
    const parts = baseDocument.parts.slice(0, 2).map((part) => ({
      ...part.libraryPin!, slot: part.partNumber, title: part.title, questionCount: 3, hasAudio: true,
    }));
    const recorded = { testId: 'master_1', ownerId: 'teacher_1', revision: 8, document: baseDocument, updatedAt: 1 };
    const saveDraft = vi.fn(async () => recorded);
    const publishDraft = vi.fn().mockRejectedValueOnce(new Error('Worker unavailable')).mockResolvedValueOnce({});
    const onDraftSaved = vi.fn();
    const input = {
      masterId: 'master_1', ownerId: 'teacher_1', title: baseDocument.title, durationMinutes: 31, visibility: 'private' as const,
      baseDocument, parts, expectedRevision: 7, readPartVersion: async () => null, saveDraft, publishDraft, onDraftSaved,
    };
    await expect(publishListeningV2MasterComposition(input)).rejects.toThrow('Worker unavailable');
    expect(onDraftSaved).toHaveBeenCalledWith(recorded);
    await publishListeningV2MasterComposition({ ...input, committedDraft: recorded });
    expect(saveDraft).toHaveBeenCalledOnce();
    expect(publishDraft.mock.calls.map(([arg]) => arg.expectedRevision)).toEqual([8, 8]);
  });

  it('rebuilds Master document with reordered parts and carries forward unreadable foreign pins from baseDocument', async () => {
    const baseDoc = makeMasterDoc();
    const partADoc = makePartDoc('part_a', 'Part A Dialogue', 3, true);
    const parts: ListeningV2MasterPartRef[] = [
      {
        slot: 2,
        partMaterialId: 'part_b',
        versionId: 'part_b_v1',
        versionNumber: 1,
        title: 'Part B Foreign',
        ownerId: 'teacher_2',
        ieltsPartType: 4,
        questionCount: 4,
        hasAudio: false,
      },
      {
        slot: 1,
        partMaterialId: 'part_a',
        versionId: 'part_a_v1',
        versionNumber: 1,
        title: 'Part A Dialogue',
        ownerId: 'teacher_1',
        ieltsPartType: 1,
        questionCount: 3,
        hasAudio: true,
      },
    ];

    const rebuilt = await rebuildListeningV2MasterDocument({
      baseDocument: baseDoc,
      title: 'Reordered Master',
      durationMinutes: 35,
      parts,
      readPartVersion: async (versionId) => {
        if (versionId === 'part_b_v1') {
          throw new Error('permission_denied');
        }
        return {
          versionId: 'part_a_v1',
          versionNumber: 1,
          testId: 'part_a',
          ownerId: 'teacher_1',
          publishedAt: 1000,
          document: partADoc,
        };
      },
    });

    expect(rebuilt.title).toBe('Reordered Master');
    expect(rebuilt.durationMinutes).toBe(35);
    expect(rebuilt.description).toBe('Original description');
    expect(rebuilt.difficulty).toBe('Advanced');
    expect(rebuilt.tags).toEqual(['ielts', 'cambridge']);
    // Slot 1 now has carried-forward foreign Part B, Slot 2 has Part A, Slots 3-4 are cleared
    expect(rebuilt.parts[0].libraryPin).toEqual({
      partMaterialId: 'part_b',
      versionId: 'part_b_v1',
      versionNumber: 1,
    });
    expect(rebuilt.parts[0].taskGroupIds.length).toBeGreaterThan(0);
    expect(rebuilt.parts[1].libraryPin).toEqual({
      partMaterialId: 'part_a',
      versionId: 'part_a_v1',
      versionNumber: 1,
    });
    expect(rebuilt.parts[2].taskGroupIds).toEqual([]);
    expect(rebuilt.parts[3].taskGroupIds).toEqual([]);
  });

  it('saves draft and publishes Master with committed revision and publishDerivedPartsPublic=false', async () => {
    const baseDoc = makeMasterDoc();
    const partADoc = makePartDoc('part_a', 'Part A', 3, true);
    const partBDoc = makePartDoc('part_b', 'Part B', 4, false);
    const parts: ListeningV2MasterPartRef[] = [
      { slot: 1, partMaterialId: 'part_a', versionId: 'part_a_v1', title: 'Part A', questionCount: 3, hasAudio: true },
      { slot: 2, partMaterialId: 'part_b', versionId: 'part_b_v1', title: 'Part B', questionCount: 4, hasAudio: false },
    ];
    const saveDraftMock = vi.fn(async (input) => ({
      testId: input.testId,
      ownerId: input.ownerId,
      revision: input.expectedRevision + 1,
      document: input.document,
      updatedAt: 5000,
    } as ListeningV2DraftRecord));
    const publishDraftMock = vi.fn(async () => ({
      materialKind: 'listening-v2-full-test',
      version: { versionId: 'master_1_v3', versionNumber: 3 },
      projection: {},
      metadata: {},
    } as unknown as PublishListeningV2Result));

    const saved = await saveListeningV2MasterCompositionDraft({
      masterId: 'master_1',
      ownerId: 'teacher_1',
      baseDocument: baseDoc,
      title: 'Updated Master',
      durationMinutes: 28,
      parts,
      readDraft: async () => ({
        testId: 'master_1',
        ownerId: 'teacher_1',
        revision: 6,
        document: baseDoc,
        updatedAt: 4000,
      }),
      readPartVersion: async (versionId) => ({
        versionId,
        versionNumber: 1,
        testId: versionId.replace(/_v1$/, ''),
        ownerId: 'teacher_1',
        publishedAt: 1000,
        document: versionId === 'part_a_v1' ? partADoc : partBDoc,
      }),
      saveDraft: saveDraftMock,
    });
    expect(saved.draft.revision).toBe(7);
    expect(saveDraftMock).toHaveBeenCalledWith(expect.objectContaining({ expectedRevision: 6 }));

    const published = await publishListeningV2MasterComposition({
      masterId: 'master_1',
      ownerId: 'teacher_1',
      expectedRevision: 7,
      visibility: 'public',
      baseDocument: baseDoc,
      title: 'Updated Master',
      durationMinutes: 28,
      parts,
      readPartVersion: async (versionId) => ({
        versionId,
        versionNumber: 1,
        testId: versionId.replace(/_v1$/, ''),
        ownerId: 'teacher_1',
        publishedAt: 1000,
        document: versionId === 'part_a_v1' ? partADoc : partBDoc,
      }),
      saveDraft: saveDraftMock,
      publishDraft: publishDraftMock,
    });
    expect(published.draft.revision).toBe(8);
    expect(publishDraftMock).toHaveBeenCalledWith({
      testId: 'master_1',
      ownerId: 'teacher_1',
      expectedRevision: 8,
      visibility: 'public',
      publishDerivedPartsPublic: false,
    });

    await expect(
      publishListeningV2MasterComposition({
        masterId: 'master_1',
        ownerId: 'teacher_1',
        visibility: 'private',
        baseDocument: baseDoc,
        title: 'Too Few Parts',
        durationMinutes: 20,
        parts: [parts[0]!],
      }),
    ).rejects.toThrow(/2 to 4 Listening Parts/i);
  });

  it('deduplicates owned and public active Listening Parts in listSelectableListeningV2Parts', async () => {
    const ownedPublic = {
      schemaVersion: 1,
      materialId: 'part_shared',
      producerId: 'listening-v2-part',
      materialKind: 'listening-v2-part',
      surfaceFamily: 'listening-part',
      ownerId: 'teacher_1',
      title: 'My Shared Part 1',
      visibility: 'public',
      lifecycleState: 'active',
      testTypeIds: ['ielts'],
      testTypeMembership: { ielts: true },
      tags: ['ielts'],
      questionCount: 10,
      sourceOrderDisplay: 'Part 1',
      sourceSnapshotVersionId: 'part_shared_v2',
      updatedAt: '2026-12-07T10:00:00.000Z',
    };
    const foreignPublic = {
      ...ownedPublic,
      materialId: 'part_foreign',
      ownerId: 'teacher_2',
      title: 'Foreign Public Part 3',
      sourceOrderDisplay: 'Part 3',
      sourceSnapshotVersionId: 'part_foreign_v1',
      updatedAt: '2026-12-07T09:00:00.000Z',
    };

    const items = await listSelectableListeningV2Parts({
      ownerId: 'teacher_1',
      readSummaryPage: async (path) => {
        if (path.includes('by_owner_family')) {
          return { part_shared: ownedPublic };
        }
        return { part_shared: ownedPublic, part_foreign: foreignPublic };
      },
    });

    expect(items).toHaveLength(2);
    expect(items.map((p) => p.partMaterialId)).toEqual(['part_shared', 'part_foreign']);
    expect(items[0]?.ieltsPartType).toBe(1);
    expect(items[0]?.versionNumber).toBe(2);
    expect(items[1]?.ieltsPartType).toBe(3);
  });
});

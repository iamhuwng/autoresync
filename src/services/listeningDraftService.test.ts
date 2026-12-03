import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGet = vi.fn();
const mockQuery = vi.fn((...args: unknown[]) => ({ kind: 'query', args }));
const mockRef = vi.fn((_db: unknown, path: string) => ({ kind: 'ref', path }));
const mockOrderByChild = vi.fn((field: string) => ({ kind: 'orderByChild', field }));
const mockEqualTo = vi.fn((value: unknown) => ({ kind: 'equalTo', value }));
const mockDiscardDraft = vi.fn();

vi.mock('firebase/database', () => ({
  get: (...args: unknown[]) => mockGet(...args),
  query: (...args: unknown[]) => mockQuery(...args),
  ref: (...args: unknown[]) => mockRef(...args),
  orderByChild: (...args: unknown[]) => mockOrderByChild(...args),
  equalTo: (...args: unknown[]) => mockEqualTo(...args),
}));

vi.mock('./firebase', () => ({
  database: { name: 'mock-rtdb' },
}));

vi.mock('../features/assessment/listening/authoring/listeningAuthoringWorkflow', () => ({
  createListeningAuthoringWorkflow: () => ({
    discardDraft: (...args: unknown[]) => mockDiscardDraft(...args),
  }),
}));

import {
  discardTeacherListeningDraft,
  listTeacherListeningDrafts,
} from './listeningDraftService';

describe('listeningDraftService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists only active unpublished drafts owned by the teacher with readiness metadata', async () => {
    mockGet.mockResolvedValue({
      exists: () => true,
      val: () => ({
        'draft-ready': {
          draftId: 'draft-ready',
          ownerId: 'teacher-1',
          state: 'active',
          conflictToken: 5,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_200_000,
          document: {
            title: 'IELTS Cambridge 14: Test 1 - Listening',
            type: 'IELTS',
            skill: 'Listening',
            duration: 40,
            isPublic: true,
            displayMode: 'image',
            audioSections: [
              { number: 1, externalAudio: { assetId: 'asset-1' } },
              { number: 2, externalAudio: { assetId: 'asset-2' } },
            ],
            questions: [
              { number: 1, answer: 'library' },
              { number: 2, acceptableAnswers: ['north', 'North'] },
            ],
          },
        },
        'draft-in-progress': {
          draftId: 'draft-in-progress',
          ownerId: 'teacher-1',
          state: 'active',
          conflictToken: 2,
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_100_000,
          document: {
            title: 'Draft Without Audio',
            type: 'IELTS',
            skill: 'Listening',
            duration: 30,
            isPublic: false,
            displayMode: 'text',
            audioSections: [
              { number: 1, audioUrl: 'https://cdn.example/part1.mp3' },
              { number: 2, audioUrl: '' },
            ],
            questions: [
              { number: 1, answer: 'yes' },
              { number: 2, answer: '' },
            ],
          },
        },
        'draft-discarded': {
          draftId: 'draft-discarded',
          ownerId: 'teacher-1',
          state: 'soft-deleted',
          conflictToken: 3,
          updatedAt: 1_700_000_300_000,
          document: { title: 'Discarded', audioSections: [], questions: [] },
        },
        'draft-published': {
          draftId: 'draft-published',
          ownerId: 'teacher-1',
          state: 'active',
          publishedVersionId: 'ver-1',
          conflictToken: 4,
          updatedAt: 1_700_000_400_000,
          document: { title: 'Already Published', audioSections: [], questions: [] },
        },
        'draft-foreign': {
          draftId: 'draft-foreign',
          ownerId: 'teacher-2',
          state: 'active',
          conflictToken: 1,
          updatedAt: 1_700_000_500_000,
          document: { title: 'Other Teacher Draft', audioSections: [], questions: [] },
        },
      }),
    });

    const result = await listTeacherListeningDrafts('teacher-1');

    expect(mockRef).toHaveBeenCalledWith({ name: 'mock-rtdb' }, 'listening_authoring/drafts');
    expect(mockOrderByChild).toHaveBeenCalledWith('ownerId');
    expect(mockEqualTo).toHaveBeenCalledWith('teacher-1');
    expect(result.success).toBe(true);
    expect(result.data).toHaveLength(2);
    expect(result.data?.[0]).toMatchObject({
      id: 'draft-ready',
      draftKind: 'listening',
      conflictToken: 5,
      questionCount: 2,
      answeredCount: 2,
      sectionCount: 2,
      audioReadyCount: 2,
      externalAudioCount: 2,
      isPublic: true,
      displayMode: 'image',
      metadata: { title: 'IELTS Cambridge 14: Test 1 - Listening', duration: 40 },
    });
    expect(result.data?.[1]).toMatchObject({
      id: 'draft-in-progress',
      draftKind: 'listening',
      conflictToken: 2,
      questionCount: 2,
      answeredCount: 1,
      sectionCount: 2,
      audioReadyCount: 1,
      externalAudioCount: 0,
      isPublic: false,
      displayMode: 'text',
    });
  });

  it('returns an error result when RTDB read fails', async () => {
    mockGet.mockRejectedValue(new Error('permission_denied'));

    const result = await listTeacherListeningDrafts('teacher-1');

    expect(result).toEqual({ success: false, error: 'permission_denied' });
  });

  it('discards a Listening draft through the trusted authoring workflow and surfaces conflicts', async () => {
    mockDiscardDraft.mockResolvedValueOnce({ status: 'discarded', draftId: 'draft-1' });
    const ok = await discardTeacherListeningDraft('draft-1', 5);
    expect(ok).toEqual({ success: true });
    expect(mockDiscardDraft).toHaveBeenCalledWith(expect.objectContaining({
      draftId: 'draft-1',
      expectedConflictToken: 5,
      reasonCode: 'teacher_lobby_discard_draft',
      idempotencyKey: expect.stringMatching(/^lobby-discard-draft-1-/),
    }));

    mockDiscardDraft.mockResolvedValueOnce({ status: 'conflict', recoverable: true, currentConflictToken: 6 });
    const conflict = await discardTeacherListeningDraft('draft-1', 5);
    expect(conflict.success).toBe(false);
    expect(conflict.error).toContain('updated elsewhere');
  });
});

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MaterialSummary } from '../materialCatalog/materialSummaryPort.service';

const mockGetIdToken = vi.fn().mockResolvedValue('mock-id-token');
const mockCurrentUser = { uid: 'teacher_me', getIdToken: mockGetIdToken };

vi.mock('firebase/auth', () => ({
  getAuth: () => ({ currentUser: mockCurrentUser }),
}));

vi.mock('firebase/database', () => ({
  endBefore: vi.fn(),
  get: vi.fn().mockResolvedValue({ val: () => null }),
  limitToLast: vi.fn(),
  orderByChild: vi.fn(),
  query: vi.fn(),
  ref: vi.fn(),
}));

vi.mock('../firebase', () => ({
  database: {},
}));

const mockListMaterialSummaryPage = vi.fn();
vi.mock('../materialCatalog/materialSummaryPort.service', () => ({
  listMaterialSummaryPage: (...args: unknown[]) => mockListMaterialSummaryPage(...args),
}));

const mockTrackAction = vi.fn();
vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: vi.fn() }),
}));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock('../../components/modern', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../components/modern')>();
  return {
    ...actual,
    toast: {
      ...actual.toast,
      success: (...args: unknown[]) => mockToastSuccess(...args),
      error: (...args: unknown[]) => mockToastError(...args),
    },
  };
});

vi.mock('../../components/homework/HomeworkAssignmentFlow', () => ({
  HomeworkAssignmentFlow: () => null,
}));

vi.mock('../../components/listening-v2/studio/ListeningV2PreviewOverlay', () => ({
  ListeningV2PreviewOverlay: () => null,
}));

vi.mock('../../components/listening-v2/materials/ListeningPartModals', () => ({
  ListeningPartArchiveModal: () => null,
  ListeningPartRestoreModal: () => null,
  ListeningPartsBulkToolbar: () => null,
}));

const mockCloneViaWorker = vi.fn();
vi.mock('./listeningV2CloneClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./listeningV2CloneClient')>();
  return {
    ...actual,
    clonePublicListeningV2PartViaWorker: (...args: unknown[]) => mockCloneViaWorker(...args),
  };
});

import ListeningPartsPanel from '../../components/listening-v2/materials/ListeningPartsPanel';

const publicForeignPart: MaterialSummary = {
  schemaVersion: 1,
  materialId: 'pub_foreign_part_1',
  producerId: 'listening-v2-part',
  materialKind: 'listening-v2-part',
  surfaceFamily: 'listening-part',
  ownerId: 'other_teacher',
  title: 'Cambridge 18 — Part 1: Tour',
  visibility: 'public',
  lifecycleState: 'active',
  testTypeIds: ['ielts'],
  primaryTestTypeId: 'ielts',
  testTypeMembership: { ielts: true },
  tags: ['listening-v2-part'],
  questionCount: 10,
  durationMinutes: 8,
  sourceSnapshotVersionId: 'pub_foreign_part_1_v1',
  sourceOrderDisplay: 'Part 1',
  hasStudentSafeProjection: true,
  updatedAt: '2026-06-01T00:00:00.000Z',
};

const publicOwnedPart: MaterialSummary = {
  ...publicForeignPart,
  materialId: 'pub_owned_part_2',
  ownerId: 'teacher_me',
  title: 'My Own Public Part 2',
  sourceSnapshotVersionId: 'pub_owned_part_2_v1',
  sourceOrderDisplay: 'Part 2',
};

describe('Listening V2 M7: ListeningPartsPanel Clone to My Library UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListMaterialSummaryPage.mockResolvedValue({
      rows: [publicForeignPart, publicOwnedPart],
      hasMore: false,
      cursor: null,
    });
  });

  it('shows Clone to My Library ONLY on Public non-owned rows, triggers Worker clone, tracks action, and announces via toast', async () => {
    mockCloneViaWorker.mockResolvedValueOnce({
      ok: true,
      replayed: false,
      partMaterialId: 'lisv2_clone_abc',
      versionId: 'lisv2_clone_abc_v1',
    });

    render(<ListeningPartsPanel ownerId="teacher_me" />);

    // Switch to Public scope
    const publicBtn = await screen.findByRole('button', { name: 'Public' });
    fireEvent.click(publicBtn);

    const cloneButtons = await screen.findAllByRole('button', { name: /Clone to My Library/i });
    expect(cloneButtons).toHaveLength(1);

    fireEvent.click(cloneButtons[0]);

    await waitFor(() => {
      expect(mockCloneViaWorker).toHaveBeenCalledWith(expect.objectContaining({
        sourcePartId: 'pub_foreign_part_1',
        sourceVersionId: 'pub_foreign_part_1_v1',
        operationId: expect.any(String),
      }));
    });

    expect(mockTrackAction).toHaveBeenCalledWith('teacher_materials_listening_part_cloned', {
      sourcePartId: 'pub_foreign_part_1',
      clonedPartId: 'lisv2_clone_abc',
      replayed: false,
    });
    expect(mockToastSuccess).toHaveBeenCalledWith(
      'Cloned "Cambridge 18 — Part 1: Tour" to My Parts as a private copy.',
    );
  });

  it('hides Clone to My Library in picker mode (when onSelect is provided)', async () => {
    render(<ListeningPartsPanel ownerId="teacher_me" onSelect={vi.fn()} />);

    await screen.findByText('Cambridge 18 — Part 1: Tour');
    expect(screen.queryByRole('button', { name: /Clone to My Library/i })).toBeNull();
  });

  it('announces clone failures via shared toast.error', async () => {
    mockCloneViaWorker.mockRejectedValueOnce(new Error('Source Part audio exceeds the 50 MB clone limit.'));

    render(<ListeningPartsPanel ownerId="teacher_me" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Public' }));
    fireEvent.click(await screen.findByRole('button', { name: /Clone to My Library/i }));

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith('Source Part audio exceeds the 50 MB clone limit.');
    });
  });

  it('reuses the exact same operationId on retry after an ambiguous failure and clears it after success', async () => {
    mockCloneViaWorker
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({
        ok: true,
        replayed: true,
        partMaterialId: 'lisv2_clone_retry',
        versionId: 'lisv2_clone_retry_v1',
      })
      .mockResolvedValueOnce({
        ok: true,
        replayed: false,
        partMaterialId: 'lisv2_clone_second',
        versionId: 'lisv2_clone_second_v1',
      });

    render(<ListeningPartsPanel ownerId="teacher_me" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Public' }));
    const cloneBtn = await screen.findByRole('button', { name: /Clone to My Library/i });

    // First click fails ambiguously
    fireEvent.click(cloneBtn);
    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1));

    // Second click retries with the EXACT same operationId
    fireEvent.click(cloneBtn);
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledTimes(1));

    const firstOpId = (mockCloneViaWorker.mock.calls[0][0] as { operationId: string }).operationId;
    const secondOpId = (mockCloneViaWorker.mock.calls[1][0] as { operationId: string }).operationId;
    expect(firstOpId).toBeTruthy();
    expect(secondOpId).toBe(firstOpId);

    // Third click after confirmed success uses a NEW operationId
    fireEvent.click(cloneBtn);
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledTimes(2));
    const thirdOpId = (mockCloneViaWorker.mock.calls[2][0] as { operationId: string }).operationId;
    expect(thirdOpId).not.toBe(firstOpId);
  });
});

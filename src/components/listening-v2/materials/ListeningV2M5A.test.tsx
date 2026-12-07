import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMaterialVisuals, resolveMaterialVisualKind } from '../../modern/materialVisualTaxonomy';
import { buildTestMaterialListRow } from '../../modern/materialListAdapter';
import { ListeningV2MasterArchiveModal } from './ListeningV2MasterArchiveModal';
import { ListeningV2PartLibraryModal } from '../studio/ListeningV2PartLibraryModal';
import { ListeningV2PreviewOverlay } from '../studio/ListeningV2PreviewOverlay';
import { createBlankListeningV2Document } from '../studio';

const mockInspectMasterParts = vi.fn();
const mockArchiveViaWorker = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockListSummaryPage = vi.fn();
const mockGetPublishedVersion = vi.fn();
const mockLoadPartProjection = vi.fn();
const mockResolvePartAudio = vi.fn();
const mockPreviewDraft = vi.fn();

vi.mock('../../../services/firebase', () => ({ database: {} }));
vi.mock('firebase/auth', () => ({
  getAuth: () => ({ currentUser: { getIdToken: async () => 'mock-token' } }),
}));

vi.mock('../../../services/listening-v2/listeningV2ArchiveClient', () => ({
  inspectListeningV2MasterParts: (...args: unknown[]) => mockInspectMasterParts(...args),
  archiveListeningV2MaterialViaWorker: (...args: unknown[]) => mockArchiveViaWorker(...args),
}));

vi.mock('../../modern', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../modern')>();
  return {
    ...actual,
    toast: {
      success: (...args: unknown[]) => mockToastSuccess(...args),
      error: (...args: unknown[]) => mockToastError(...args),
      info: vi.fn(),
      warning: vi.fn(),
    },
  };
});

vi.mock('../../../services/materialCatalog/materialSummaryPort.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/materialCatalog/materialSummaryPort.service')>();
  return {
    ...actual,
    listMaterialSummaryPage: (...args: unknown[]) => mockListSummaryPage(...args),
  };
});

vi.mock('../../../services/listening-v2/listeningV2Repository.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/listening-v2/listeningV2Repository.service')>();
  return {
    ...actual,
    getListeningV2PublishedVersion: (...args: unknown[]) => mockGetPublishedVersion(...args),
    getListeningV2StudentProjection: vi.fn().mockResolvedValue(null),
  };
});

vi.mock('../../../services/listening-v2/listeningV2DeliveryClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/listening-v2/listeningV2DeliveryClient')>();
  return {
    ...actual,
    loadListeningV2PartProjection: (...args: unknown[]) => mockLoadPartProjection(...args),
    resolveListeningV2PartAudio: (...args: unknown[]) => mockResolvePartAudio(...args),
  };
});

vi.mock('../../../services/externalAudioClient', () => ({
  resolveExternalAudioOrigin: () => 'https://worker.example.com',
  createExternalAudioClient: () => ({
    previewDraft: (...args: unknown[]) => mockPreviewDraft(...args),
  }),
}));

vi.mock('../runtime/ListeningV2RuntimeShell', () => ({
  ListeningV2RuntimeShell: ({
    projection,
    resolvePartAudioUrl,
  }: {
    projection: { title: string; versionId: string; parts: Array<{ partId: string; partNumber: number; taskGroupIds: string[] }> };
    resolvePartAudioUrl?: (part: { partId: string; partNumber: number; taskGroupIds: string[] }) => Promise<unknown>;
  }) => (
    <div data-testid="mock-runtime-shell">
      <span>{projection.title}</span>
      <span>{projection.versionId}</span>
      <button
        type="button"
        onClick={() => {
          void resolvePartAudioUrl?.(projection.parts[0]);
        }}
      >
        Resolve Audio
      </button>
    </div>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('M5A Visual Taxonomy & Public Library View routing', () => {
  it('maps Listening V2 Masters and Parts to mint + listening icon and adds Listening V2 badge', () => {
    expect(resolveMaterialVisualKind({ engine: 'listening-v2' })).toBe('listeningV2');
    expect(resolveMaterialVisualKind({ producerId: 'listening-v2' })).toBe('listeningV2');
    expect(resolveMaterialVisualKind({ materialKind: 'listening-v2-part' })).toBe('listeningV2');
    expect(getMaterialVisuals({ engine: 'listening-v2' })).toEqual({
      iconKind: 'listening',
      accentKind: 'mint',
    });

    const onPreview = vi.fn();
    const onEdit = vi.fn();
    const row = buildTestMaterialListRow(
      {
        id: 'lis-master-1',
        title: 'Cambridge 18 Listening 1',
        testType: 'IELTS',
        skill: 'Listening',
        engine: 'listening-v2',
        questionCount: 40,
        listeningV2VersionId: 'v1',
      },
      {
        isPublicLibrary: true,
        isOwner: false,
        canEdit: false,
        handlers: { onPreview, onEdit },
      },
    );

    expect(row.iconKind).toBe('listening');
    expect(row.accentKind).toBe('mint');
    expect(row.badges.some((b: { label: string }) => b.label === 'Listening V2')).toBe(true);

    const viewAction = row.actions.find((a: { key: string }) => a.key === 'view');
    expect(viewAction).toBeDefined();
    viewAction.onSelect();
    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(onEdit).not.toHaveBeenCalled();
  });
});

describe('M5A ListeningV2PartLibraryModal cursor & Part 1–4 filter chips', () => {
  it('uses page.cursor for pagination and filters by Part 1–4 chips', async () => {
    mockListSummaryPage
      .mockResolvedValueOnce({
        rows: [
          {
            materialId: 'p1',
            title: 'Museum Tour',
            lifecycleState: 'active',
            visibility: 'private',
            questionCount: 10,
            sourceSnapshotVersionId: 'p1_v1',
            sourceOrderDisplay: 'Part 1',
          },
          {
            materialId: 'p3',
            title: 'Academic Seminar',
            lifecycleState: 'active',
            visibility: 'private',
            questionCount: 10,
            sourceSnapshotVersionId: 'p3_v1',
            sourceOrderDisplay: 'Part 3',
          },
        ],
        hasMore: true,
        cursor: { updatedAt: '2026-01-01T00:00:00.000Z', materialId: 'p3' },
      })
      .mockResolvedValueOnce({
        rows: [
          {
            materialId: 'p4',
            title: 'Ocean Lecture',
            lifecycleState: 'active',
            visibility: 'private',
            questionCount: 10,
            sourceSnapshotVersionId: 'p4_v1',
            sourceOrderDisplay: 'Part 4',
          },
        ],
        hasMore: false,
        cursor: null,
      });

    render(
      <ListeningV2PartLibraryModal
        open
        ownerId="teacher-1"
        targetSlot={2}
        onClose={() => {}}
        onInsert={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Museum Tour')).toBeInTheDocument();
      expect(screen.getByText('Academic Seminar')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Part 3' }));
    expect(screen.queryByText('Museum Tour')).not.toBeInTheDocument();
    expect(screen.getByText('Academic Seminar')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All Parts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

    await waitFor(() => {
      expect(screen.getByText('Ocean Lecture')).toBeInTheDocument();
    });
    expect(mockListSummaryPage).toHaveBeenNthCalledWith(
      2,
      expect.any(Object),
      expect.any(Object),
      expect.objectContaining({
        cursor: { updatedAt: '2026-01-01T00:00:00.000Z', materialId: 'p3' },
      }),
    );
  });
});

describe('M5A ListeningV2PreviewOverlay dual audio resolvers', () => {
  it('uses mode: teacher_preview for published preview targets', async () => {
    mockLoadPartProjection.mockResolvedValueOnce({
      engine: 'listening-v2',
      projectionKind: 'student',
      testId: 'pub-part-1',
      versionId: 'pub-part-1_v2',
      title: 'Published Listening Part',
      parts: [{ partId: 'part-1', partNumber: 1, taskGroupIds: ['g1'], audio: { assetId: 'asset-1' } }],
    });
    mockResolvePartAudio.mockResolvedValueOnce({ url: 'https://audio.example.com/teacher-preview', expiresAt: 9999999 });

    render(
      <ListeningV2PreviewOverlay
        open
        publishedTarget={{ testId: 'pub-part-1', versionId: 'pub-part-1_v2', title: 'Published Listening Part' }}
        onClose={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-runtime-shell')).toBeInTheDocument();
    });
    expect(mockLoadPartProjection).toHaveBeenCalledWith({
      testId: 'pub-part-1',
      versionId: 'pub-part-1_v2',
      mode: 'teacher_preview',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Resolve Audio' }));
    await waitFor(() => {
      expect(mockResolvePartAudio).toHaveBeenCalledWith(
        { testId: 'pub-part-1', versionId: 'pub-part-1_v2', mode: 'teacher_preview' },
        expect.objectContaining({ partId: 'part-1' }),
      );
    });
  });

  it('uses draft-scoped previewDraft for unsaved Studio B2 audio', async () => {
    const doc = createBlankListeningV2Document('Unsaved Studio Draft');
    doc.parts[0] = {
      ...doc.parts[0],
      audio: {
        audioUrl: '',
        assetId: 'b2-draft-asset',
        externalAudio: {
          assetId: 'b2-draft-asset',
          connectionId: 'conn-1',
          providerVersionId: 'pv-1',
          objectKey: 'audio/part1.mp3',
          contentType: 'audio/mpeg',
          sizeBytes: 1234,
          fileName: 'part1.mp3',
        },
      },
    };
    mockPreviewDraft.mockResolvedValueOnce({ url: 'https://audio.example.com/draft-b2', expiresAt: 123456 });

    render(<ListeningV2PreviewOverlay open doc={doc} onClose={() => {}} />);

    expect(screen.getByTestId('mock-runtime-shell')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Resolve Audio' }));
    await waitFor(() => {
      expect(mockPreviewDraft).toHaveBeenCalledWith(
        { testType: 'ielts-listening', draftId: doc.documentId, sectionId: doc.parts[0].partId },
        'b2-draft-asset',
      );
    });
  });
});

describe('M5A ListeningV2MasterArchiveModal', () => {
  it('distinguishes owned derived Parts vs reused library Parts and submits chosen archive mode', async () => {
    mockInspectMasterParts.mockResolvedValueOnce({
      ownedDerivedParts: [
        { partMaterialId: 'm1_part_1', title: 'Test 1 — Part 1', slot: 1 },
        { partMaterialId: 'm1_part_2', title: 'Test 1 — Part 2', slot: 2 },
      ],
      reusedLibraryParts: [
        { partMaterialId: 'lib_part_9', title: 'Shared Library Part', slot: 3, ownerId: 'teacher-2' },
      ],
    });
    mockArchiveViaWorker.mockResolvedValueOnce({
      materialId: 'm1',
      materialKind: 'listening-v2-full-test',
      archivedAt: '2026-12-05T04:00:00.000Z',
      archivedDerivedPartIds: ['m1_part_1', 'm1_part_2'],
    });
    const onArchived = vi.fn();

    render(
      <ListeningV2MasterArchiveModal
        open
        masterId="m1"
        masterTitle="Test 1"
        ownerId="teacher-1"
        onArchived={onArchived}
        onClose={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Test 1 — Part 1')).toBeInTheDocument();
      expect(screen.getAllByText(/Kept \(reused library Part\)/i).length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(screen.getByLabelText(/Archive test and 2 linked derived Listening Parts/i));
    fireEvent.click(screen.getByRole('button', { name: /Archive test and 2 Parts/i }));

    await waitFor(() => {
      expect(mockArchiveViaWorker).toHaveBeenCalledWith({
        materialId: 'm1',
        includeDerivedParts: true,
      });
      expect(onArchived).toHaveBeenCalledWith({
        masterId: 'm1',
        archivedDerivedPartIds: ['m1_part_1', 'm1_part_2'],
      });
      expect(mockToastSuccess).toHaveBeenCalledWith(
        expect.stringContaining('2 linked derived Listening Parts were also archived'),
      );
    });
  });
});

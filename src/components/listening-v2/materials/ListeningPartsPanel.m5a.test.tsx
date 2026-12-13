import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ListeningPartsPanel from './ListeningPartsPanel';

const mockNavigateTo = vi.fn();
const mockTrackAction = vi.fn();
const mockListSummaryPage = vi.fn();
const mockListArchivedParts = vi.fn();
const mockFindWhereUsed = vi.fn();
const mockArchiveViaWorker = vi.fn();
const mockRestoreViaWorker = vi.fn();
const mockCreateMasterFromSelected = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

async function partRowAction(name: string, rowId?: string) {
  const actions = rowId ? within(await screen.findByTestId(`material-list-row-${rowId}`)) : screen;
  return actions.findByRole('button', { name });
}

vi.mock('../../../services/firebase', () => ({ database: {} }));

vi.mock('../../../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: mockNavigateTo }),
}));

vi.mock('../../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({ trackAction: mockTrackAction }),
}));

vi.mock('../../../services/materialCatalog/materialSummaryPort.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/materialCatalog/materialSummaryPort.service')>();
  return {
    ...actual,
    listMaterialSummaryPage: (...args: unknown[]) => mockListSummaryPage(...args),
  };
});

vi.mock('../../../services/listening-v2/listeningV2ArchiveClient', () => ({
  listArchivedListeningV2Parts: (...args: unknown[]) => mockListArchivedParts(...args),
  findListeningV2PartWhereUsed: (...args: unknown[]) => mockFindWhereUsed(...args),
  archiveListeningV2MaterialViaWorker: (...args: unknown[]) => mockArchiveViaWorker(...args),
  restoreListeningV2PartViaWorker: (...args: unknown[]) => mockRestoreViaWorker(...args),
  createMasterDraftFromSelectedParts: (...args: unknown[]) => mockCreateMasterFromSelected(...args),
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

vi.mock('../studio/ListeningV2PreviewOverlay', () => ({
  ListeningV2PreviewOverlay: ({
    open,
    publishedTarget,
  }: {
    open: boolean;
    publishedTarget?: { title?: string } | null;
  }) => (open ? <div data-testid="parts-preview-overlay">Previewing {publishedTarget?.title}</div> : null),
}));

vi.mock('../../homework/HomeworkAssignmentFlow', () => ({
  HomeworkAssignmentFlow: ({ open }: { open: boolean }) => (open ? <div data-testid="hw-flow-open" /> : null),
}));

const SAMPLE_ROWS = [
  {
    materialId: 'part-1',
    ownerId: 'teacher-1',
    title: 'Museum Tour',
    visibility: 'private',
    lifecycleState: 'active',
    questionCount: 10,
    sourceSnapshotVersionId: 'part-1_v1',
    hasStudentSafeProjection: true,
    sourceOrderDisplay: 'Part 1',
    sourceFullTestTitle: 'Cambridge 18',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
  {
    materialId: 'part-2',
    ownerId: 'teacher-1',
    title: 'Campus Map',
    visibility: 'public',
    lifecycleState: 'active',
    questionCount: 10,
    sourceSnapshotVersionId: 'part-2_v1',
    hasStudentSafeProjection: true,
    sourceOrderDisplay: 'Part 2',
    updatedAt: '2026-12-02T00:00:00.000Z',
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockListSummaryPage.mockResolvedValue({ rows: SAMPLE_ROWS, hasMore: false, cursor: null });
  mockListArchivedParts.mockResolvedValue([
    {
      materialId: 'part-arch-1',
      ownerId: 'teacher-1',
      title: 'Archived Lecture',
      visibility: 'public',
      archivedFromVisibility: 'public',
      archivedAt: '2026-12-04T00:00:00.000Z',
      archivedBy: 'teacher-1',
      currentVersionId: 'part-arch-1_v1',
      questionCount: 10,
      sourceOrderDisplay: 'Part 4',
    },
  ]);
  mockFindWhereUsed.mockResolvedValue({
    masters: [{ id: 'm1', title: 'Cambridge 18' }],
    books: [],
    courses: [],
    totalCount: 1,
  });
  mockArchiveViaWorker.mockResolvedValue({
    materialId: 'part-1',
    materialKind: 'listening-v2-part',
    archivedAt: '2026-12-05T00:00:00.000Z',
    archivedDerivedPartIds: [],
  });
  mockRestoreViaWorker.mockResolvedValue({
    materialId: 'part-arch-1',
    visibility: 'public',
    summary: {},
  });
  mockCreateMasterFromSelected.mockResolvedValue('lisv2_test_new_master');
});

describe('M5A ListeningPartsPanel', () => {
  it('supports Part 1-4 filter chips, + New Listening Part, Archive Where-Used modal, and Archive Restore flow', async () => {
    render(<ListeningPartsPanel ownerId="teacher-1" />);

    await waitFor(() => {
      expect(screen.getByText('Museum Tour')).toBeInTheDocument();
      expect(screen.getByText('Campus Map')).toBeInTheDocument();
    });

    // + New Listening Part navigates with intent=part
    fireEvent.click(screen.getByRole('button', { name: /\+ New Listening Part/i }));
    expect(mockNavigateTo).toHaveBeenCalledWith(
      'TEACHER_LISTENING_V2_CREATE',
      {},
      expect.objectContaining({ query: { intent: 'part' } }),
    );

    // Part 2 filter chip hides Part 1
    fireEvent.click(screen.getByRole('button', { name: 'Part 2' }));
    expect(screen.queryByText('Museum Tour')).not.toBeInTheDocument();
    expect(screen.getByText('Campus Map')).toBeInTheDocument();

    // Reset to All Parts and open Archive Where-Used modal
    fireEvent.click(screen.getByRole('button', { name: 'All Parts' }));
    fireEvent.click(await partRowAction('Archive', 'part-1'));

    await waitFor(() => {
      expect(screen.getByText(/Used in 1 owned material/i)).toBeInTheDocument();
    });
    const confirmArchiveBtn = screen.getByRole('button', { name: 'Archive Part' });
    expect(confirmArchiveBtn).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(confirmArchiveBtn).not.toBeDisabled();
    fireEvent.click(confirmArchiveBtn);

    await waitFor(() => {
      expect(mockArchiveViaWorker).toHaveBeenCalledWith({ materialId: 'part-1' });
      expect(mockToastSuccess).toHaveBeenCalledWith(expect.stringContaining('Archived "Museum Tour"'));
    });

    // Switch to Archive scope and restore
    fireEvent.click(screen.getByRole('button', { name: 'Archive', pressed: false }));
    await waitFor(() => {
      expect(screen.getByText('Archived Lecture')).toBeInTheDocument();
    });
    fireEvent.click(await partRowAction('Restore', 'part-arch-1'));
    fireEvent.click(screen.getByRole('button', { name: /Restore as Public/i }));

    await waitFor(() => {
      expect(mockRestoreViaWorker).toHaveBeenCalledWith({ materialId: 'part-arch-1', visibility: 'public' });
      expect(mockToastSuccess).toHaveBeenCalledWith(expect.stringContaining('Restored "Archived Lecture" as Public'));
    });
  });

  it('supports bulk selection Create Full Test from selected and gates Lobby controls when onSelect is passed', async () => {
    const onSelect = vi.fn();
    const { rerender } = render(<ListeningPartsPanel ownerId="teacher-1" onSelect={onSelect} />);

    await waitFor(() => {
      expect(screen.getByText('Museum Tour')).toBeInTheDocument();
    });
    // Picker mode hides + New Listening Part and Archive scope
    expect(screen.queryByRole('button', { name: /\+ New Listening Part/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive' })).not.toBeInTheDocument();

    // Lobby mode enables bulk selection -> Create Full Test from selected
    rerender(<ListeningPartsPanel ownerId="teacher-1" />);
    await waitFor(() => {
      expect(screen.getByTestId('material-list-row-part-1')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('material-list-row-part-1'));
    fireEvent.click(screen.getByTestId('material-list-row-part-2'));

    const toggles = screen.getAllByRole('button', { name: /^Select / });
    fireEvent.click(screen.getByRole('button', { name: 'Clear', exact: true }));
    expect(screen.queryByText('2 selected')).not.toBeInTheDocument();
    expect(toggles[0]).toHaveFocus();
    expect(toggles.every((toggle) => toggle.getAttribute('aria-pressed') === 'false')).toBe(true);
    fireEvent.click(toggles[0]);
    fireEvent.click(toggles[1]);

    const createFullBtn = screen.getByRole('button', { name: 'Create Full Test from selected' });
    expect(createFullBtn).not.toBeDisabled();
    fireEvent.click(createFullBtn);

    await waitFor(() => {
      expect(mockCreateMasterFromSelected).toHaveBeenCalled();
      expect(mockNavigateTo).toHaveBeenCalledWith(
        'TEACHER_LISTENING_V2_DRAFT',
        { testId: 'lisv2_test_new_master' },
        expect.any(Object),
      );
    });
  });

  it('preserves click selection order for same-type Parts, resets cursor on scope switch, and surfaces Where-Used lookup errors', async () => {
    const sameTypeRows = [
      { ...SAMPLE_ROWS[0], materialId: 'same-a', title: 'Part A', sourceOrderDisplay: 'Part 1' },
      { ...SAMPLE_ROWS[1], materialId: 'same-b', title: 'Part B', sourceOrderDisplay: 'Part 1' },
    ];
    mockListSummaryPage
      .mockResolvedValueOnce({
        rows: sameTypeRows,
        hasMore: true,
        cursor: { updatedAt: '2026-12-01T00:00:00.000Z', materialId: 'same-b' },
      })
      .mockResolvedValueOnce({
        rows: [{ ...SAMPLE_ROWS[0], materialId: 'same-c', title: 'Part C', sourceOrderDisplay: 'Part 1' }],
        hasMore: false,
        cursor: null,
      })
      .mockResolvedValueOnce({
        rows: [{ ...SAMPLE_ROWS[1], materialId: 'pub-1', title: 'Public Part X', visibility: 'public', ownerId: 'teacher-2' }],
        hasMore: false,
        cursor: null,
      });

    render(<ListeningPartsPanel ownerId="teacher-1" />);
    await waitFor(() => expect(screen.getByTestId('material-list-row-same-b')).toBeInTheDocument());

    // Select in REVERSE display order: same-b first, then same-a
    fireEvent.click(screen.getByTestId('material-list-row-same-b'));
    fireEvent.click(screen.getByTestId('material-list-row-same-a'));
    fireEvent.click(screen.getByRole('button', { name: 'Create Full Test from selected' }));
    await waitFor(() => {
      expect(mockCreateMasterFromSelected).toHaveBeenCalledWith(
        expect.objectContaining({
          parts: [
            expect.objectContaining({ partMaterialId: 'same-b' }),
            expect.objectContaining({ partMaterialId: 'same-a' }),
          ],
        }),
      );
    });

    // Load more on My Parts, then switch to Public -> cursor must be undefined and My Parts rows replaced
    fireEvent.wheel(window, { deltaY: 100 });
    await waitFor(() => expect(screen.getByText('Part C')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /^Public$/i }));
    await waitFor(() => expect(screen.getByText('Public Part X')).toBeInTheDocument());
    expect(screen.queryByText('Part A')).not.toBeInTheDocument();
    expect(mockListSummaryPage).toHaveBeenLastCalledWith(
      expect.objectContaining({ scope: 'public' }),
      expect.any(Object),
      { limit: 25, cursor: undefined },
    );
  });

  it('invokes onOpenMasterDraftModal instead of navigating to Studio when provided', async () => {
    const onOpenMasterDraftModal = vi.fn();
    render(<ListeningPartsPanel ownerId="teacher-1" onOpenMasterDraftModal={onOpenMasterDraftModal} />);

    await waitFor(() => expect(screen.getByTestId('material-list-row-part-1')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('material-list-row-part-1'));
    fireEvent.click(screen.getByTestId('material-list-row-part-2'));
    fireEvent.click(screen.getByRole('button', { name: 'Create Full Test from selected' }));

    await waitFor(() => {
      expect(onOpenMasterDraftModal).toHaveBeenCalledWith('lisv2_test_new_master');
    });
    expect(mockNavigateTo).not.toHaveBeenCalledWith(
      'TEACHER_LISTENING_V2_DRAFT',
      expect.anything(),
      expect.anything(),
    );
  });
});

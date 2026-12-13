import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import ListeningPartsPanel from './ListeningPartsPanel';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  track: vi.fn(),
  setVisibility: vi.fn(),
  archiveViaWorker: vi.fn(),
  findWhereUsed: vi.fn(),
  navigateTo: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

async function partRowAction(name: string, rowId?: string) {
  const actions = rowId ? within(await screen.findByTestId(`material-list-row-${rowId}`)) : screen;
  return actions.findByRole('button', { name });
}

vi.mock('../../../services/firebase', () => ({ database: {} }));
vi.mock('../../../services/materialCatalog/materialSummaryPort.service', () => ({
  listMaterialSummaryPage: mocks.list,
}));
vi.mock('../../../services/listening-v2/listeningV2Repository.service', () => ({
  setListeningV2PartVisibility: mocks.setVisibility,
}));
vi.mock('../../../services/listening-v2/listeningV2ArchiveClient', () => ({
  archiveListeningV2MaterialViaWorker: mocks.archiveViaWorker,
  findListeningV2PartWhereUsed: mocks.findWhereUsed,
  listArchivedListeningV2Parts: vi.fn().mockResolvedValue([]),
  restoreListeningV2PartViaWorker: vi.fn(),
  createMasterDraftFromSelectedParts: vi.fn(),
}));
vi.mock('../../../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: mocks.navigateTo }),
}));
vi.mock('../../modern', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../modern')>();
  return {
    ...actual,
    toast: {
      ...actual.toast,
      success: mocks.toastSuccess,
      error: mocks.toastError,
    },
  };
});
vi.mock('../../../hooks/useFeatureTracking', () => ({ useFeatureTracking: () => ({ trackAction: mocks.track }) }));
vi.mock('../../homework/HomeworkAssignmentFlow', () => ({
  HomeworkAssignmentFlow: ({ intent }: { intent?: { contentRef: unknown } }) =>
    intent ? <output aria-label="Assignment pin">{JSON.stringify(intent.contentRef)}</output> : null,
}));

beforeEach(() => {
  mocks.list.mockReset();
  mocks.track.mockReset();
  mocks.setVisibility.mockReset();
  mocks.archiveViaWorker.mockReset();
  mocks.findWhereUsed.mockReset();
  mocks.navigateTo.mockReset();
  mocks.toastSuccess.mockReset();
  mocks.toastError.mockReset();
  mocks.findWhereUsed.mockResolvedValue({ masters: [], books: [], courses: [], totalCount: 0 });
});

it('queries owned Listening Part summaries with denormalized provenance and passes pin to Homework', async () => {
  mocks.list.mockResolvedValue({
    rows: [{
      materialId: 'source_part_part-3', title: 'Coastal Survey', updatedAt: '2026-12-04', questionCount: 10,
      sourceFullTestId: 'source', sourceFullTestTitle: 'Master Listening Test', sourceOrderDisplay: 'Part 3',
      sourceSnapshotVersionId: 'source_part_part-3_v1', hasStudentSafeProjection: true,
    }],
    hasMore: false,
    cursor: null,
  });
  render(<ListeningPartsPanel ownerId="teacher-1" />);
  expect(await screen.findByText('Master Listening Test')).toBeInTheDocument();
  expect(screen.getByText('10 questions')).toBeInTheDocument();
  expect(mocks.list).toHaveBeenCalledWith({
    scope: 'owned', ownerId: 'teacher-1', surfaceFamily: 'listening-part', materialKind: 'listening-v2-part', testTypeId: undefined,
  }, expect.any(Object), { limit: 25, cursor: undefined });
  fireEvent.click(screen.getByRole('button', { name: 'Assign HW' }));
  expect(JSON.parse(screen.getByLabelText('Assignment pin').textContent ?? '')).toMatchObject({
    contentId: 'source_part_part-3', source: 'listening-v2', version: 'source_part_part-3_v1',
  });
  expect(mocks.track).toHaveBeenCalledWith('teacher_materials_listening_part_assign', { materialId: 'source_part_part-3' });
});

it('renders denormalized provenance, filters by search, and switches to public scope', async () => {
  mocks.list
    .mockResolvedValueOnce({
      rows: [{
        materialId: 'source_part_part-2', title: 'Museum Orientation', updatedAt: '2026-12-04', questionCount: 10,
        sourceFullTestId: 'source', sourceFullTestTitle: 'Master Listening Test', sourceOrderDisplay: undefined,
        sourceSnapshotVersionId: 'source_part_part-2_v1', hasStudentSafeProjection: true,
      }],
      hasMore: false,
      cursor: null,
    })
    .mockResolvedValueOnce({
      rows: [{
        materialId: 'pub_part_part-1', title: 'Public Reception Call', updatedAt: '2026-12-04', questionCount: 10,
        sourceFullTestId: undefined, sourceOrderDisplay: undefined,
        sourceSnapshotVersionId: 'pub_part_part-1_v1', hasStudentSafeProjection: true,
      }],
      hasMore: false,
      cursor: null,
    });

  render(<ListeningPartsPanel ownerId="teacher-1" />);
  expect(await screen.findByText('Museum Orientation')).toBeInTheDocument();
  expect(screen.getByText('Master Listening Test')).toBeInTheDocument();

  fireEvent.change(screen.getByPlaceholderText(/Search by title or keyword/i), { target: { value: 'nonexistent' } });
  expect(screen.getByText('No Listening Parts found in this view.')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /^Public$/i }));
  fireEvent.change(screen.getByPlaceholderText(/Search by title or keyword/i), { target: { value: '' } });
  expect(await screen.findByText('Public Reception Call')).toBeInTheDocument();
  expect(mocks.list).toHaveBeenLastCalledWith({
    scope: 'public', surfaceFamily: 'listening-part', materialKind: 'listening-v2-part', testTypeId: undefined,
  }, expect.any(Object), { limit: 25, cursor: undefined });
  expect(mocks.track).toHaveBeenCalledWith('teacher_materials_listening_part_scope_changed', { scope: 'public' });
});

it('toggles owned Part visibility with shared toast announcement and action tracking', async () => {
  const partRow = {
    materialId: 'source_part_part-1',
    ownerId: 'teacher-1',
    title: 'Hotel Booking',
    visibility: 'private' as const,
    updatedAt: '2026-12-04T00:00:00.000Z',
    questionCount: 10,
    sourceFullTestId: 'source',
    sourceOrderDisplay: 'Part 1',
    sourceSnapshotVersionId: 'source_part_part-1_v1',
    hasStudentSafeProjection: true,
  };
  mocks.list.mockResolvedValue({ rows: [partRow], hasMore: false, cursor: null });
  mocks.setVisibility.mockResolvedValue({
    metadata: { testId: partRow.materialId, visibility: 'public' },
    summary: { ...partRow, visibility: 'public' },
  });

  render(<ListeningPartsPanel ownerId="teacher-1" />);
  const toggleBtn = await partRowAction('Make Public');
  fireEvent.click(toggleBtn);

  await waitFor(() => {
    expect(mocks.setVisibility).toHaveBeenCalledWith({
      partMaterialId: 'source_part_part-1',
      ownerId: 'teacher-1',
      visibility: 'public',
    });
  });
  expect(mocks.track).toHaveBeenCalledWith('teacher_materials_listening_part_visibility_changed', {
    materialId: 'source_part_part-1',
    visibility: 'public',
  });
  expect(mocks.toastSuccess).toHaveBeenCalledWith('Updated "Hotel Booking" to Public.');
  expect(await partRowAction('Make Private')).toBeInTheDocument();
});

it('navigates to Part-only Studio on Edit and archives owned Part via modal + Worker', async () => {
  const partRow = {
    materialId: 'source_part_part-3',
    ownerId: 'teacher-1',
    title: 'Coastal Survey',
    visibility: 'private' as const,
    updatedAt: '2026-12-04T00:00:00.000Z',
    questionCount: 10,
    sourceFullTestId: 'source',
    sourceOrderDisplay: 'Part 3',
    sourceSnapshotVersionId: 'source_part_part-3_v1',
    hasStudentSafeProjection: true,
  };
  mocks.list.mockResolvedValue({ rows: [partRow], hasMore: false, cursor: null });
  mocks.archiveViaWorker.mockResolvedValue({
    materialId: partRow.materialId,
    materialKind: 'listening-v2-part',
    archivedAt: '2026-12-05T00:00:00.000Z',
    archivedDerivedPartIds: [],
  });

  render(<ListeningPartsPanel ownerId="teacher-1" />);
  fireEvent.click(await partRowAction('Edit'));
  expect(mocks.track).toHaveBeenCalledWith('teacher_materials_listening_part_edit', { materialId: 'source_part_part-3' });
  expect(mocks.navigateTo).toHaveBeenCalledWith('TEACHER_LISTENING_V2_DRAFT', { testId: 'source_part_part-3' }, { reason: 'listening_part_edit' });

  fireEvent.click(await partRowAction('Archive', 'source_part_part-3'));
  const confirmBtn = await screen.findByRole('button', { name: 'Archive Part' });
  await waitFor(() => expect(confirmBtn).not.toBeDisabled());
  fireEvent.click(confirmBtn);

  await waitFor(() => {
    expect(mocks.archiveViaWorker).toHaveBeenCalledWith({ materialId: 'source_part_part-3' });
  });
  expect(mocks.track).toHaveBeenCalledWith('teacher_materials_listening_part_archived', { materialId: 'source_part_part-3' });
  expect(mocks.toastSuccess).toHaveBeenCalledWith(
    'Archived "Coastal Survey". Existing pinned assignments and tests remain playable.',
  );
  expect(screen.queryByText('Coastal Survey')).not.toBeInTheDocument();
});

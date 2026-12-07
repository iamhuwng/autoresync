import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BookEditorWorkspace from './BookEditorWorkspace';
import { createMaterialBooksRepository } from '../../services/materialCatalog/materialBooks.service';
import {
  getMaterialSummaryPagePath,
  normalizeMaterialSummary,
} from '../../services/materialCatalog/materialSummaryPort.service';
import { createLegacyTestMaterialSummary } from '../../services/materialCatalog/legacyTestMaterialSummary.service';
import {
  materialCatalogIds,
  type MaterialBookMetadata,
  type MaterialBookNode,
} from '../../types/materialCatalog.types';

const mocks = vi.hoisted(() => ({
  trackAction: vi.fn(),
  homeworkProps: [] as any[],
  uploadFilePermanent: vi.fn(),
  uploadFileAtKey: vi.fn(),
  getKeyFromUrl: vi.fn(),
  readDatabase: vi.fn<(path: string) => unknown>(),
  assignViaWorker: vi.fn(),
}));

const NOW = '2026-06-01T00:00:00.000Z';

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'teacher-1', email: 'teacher@test.com' },
    profile: { role: 'teacher', displayName: 'Teacher', email: 'teacher@test.com' },
  }),
}));

vi.mock('../../hooks/useFeatureTracking', () => ({
  useFeatureTracking: () => ({
    trackAction: mocks.trackAction,
  }),
}));

vi.mock('firebase/database', () => ({
  get: vi.fn(async ({ path }: { path: string }) => ({ val: () => mocks.readDatabase(path) })),
  limitToLast: vi.fn((limit: number) => ({ limit })),
  orderByChild: vi.fn((field: string) => ({ field })),
  query: vi.fn((target: { path: string }) => target),
  ref: vi.fn((_database, path: string) => ({ path })),
  remove: vi.fn(),
  set: vi.fn(),
}));

vi.mock('../../services/firebase', () => ({
  database: {},
}));

vi.mock('../../services/homeworkAssignmentClient', () => ({
  createHomeworkAssignmentViaWorker: mocks.assignViaWorker,
}));

vi.mock('../../services/r2Storage', () => ({
  default: {
    uploadFilePermanent: (...args: any[]) => mocks.uploadFilePermanent(...args),
    uploadFileAtKey: (...args: any[]) => mocks.uploadFileAtKey(...args),
    getKeyFromUrl: (...args: any[]) => mocks.getKeyFromUrl(...args),
  },
  r2StorageService: {
    uploadFilePermanent: (...args: any[]) => mocks.uploadFilePermanent(...args),
    uploadFileAtKey: (...args: any[]) => mocks.uploadFileAtKey(...args),
    getKeyFromUrl: (...args: any[]) => mocks.getKeyFromUrl(...args),
  },
}));

vi.mock('../homework/HomeworkCreateModal', () => ({
  HomeworkCreateModal: (props: any) => {
    mocks.homeworkProps.push(props);

    return props.isOpen ? (
      <div role="dialog" aria-label="Create Homework Assignment">
        {props.preselectedReadingPassage?.title || props.preselectedMaterial?.title || props.preselectedMaterialId}
      </div>
    ) : null;
  },
}));

const makeBook = (overrides: Partial<MaterialBookMetadata> = {}): MaterialBookMetadata => ({
  bookId: materialCatalogIds.bookId('book-123'),
  ownerId: 'teacher-1',
  title: 'IELTS Book',
  subtitle: 'Practice',
  authors: ['Teacher One'],
  publisher: 'LT',
  edition: '1',
  series: 'Core',
  isbn: '9780000000000',
  coverUrl: 'https://example.test/cover.jpg',
  primaryTestTypeId: materialCatalogIds.testTypeId('ielts'),
  testTypeIds: [materialCatalogIds.testTypeId('ielts')],
  tags: ['reading'],
  description: 'Book description',
  visibility: 'private',
  status: 'draft-empty',
  createdAt: NOW,
  updatedAt: NOW,
  createdBy: 'teacher-1',
  updatedBy: 'teacher-1',
  ...overrides,
});

const makeNode = (overrides: Partial<MaterialBookNode> = {}): MaterialBookNode => ({
  nodeId: materialCatalogIds.nodeId('node-1'),
  bookId: materialCatalogIds.bookId('book-123'),
  parentNodeId: null,
  type: 'section',
  title: 'Section 1',
  order: 1,
  materialRefs: [],
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

const makeNodeWithMaterialRef = (): MaterialBookNode =>
  makeNode({
    materialRefs: [
      {
        refId: materialCatalogIds.refId('ref-1'),
        materialId: 'passage-1',
        materialKind: 'reading-passage',
        snapshotVersionId: 'snapshot-1',
        titleSnapshot: 'Passage One',
        testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
        visibilitySnapshot: 'private',
        availability: 'available',
        updateState: 'current',
        order: 1,
        addedAt: NOW,
        addedBy: 'teacher-1',
      },
    ],
  });

describe('BookEditorWorkspace', () => {
  beforeEach(() => {
    mocks.trackAction.mockClear();
    mocks.homeworkProps.length = 0;
    mocks.readDatabase.mockReset();
    mocks.assignViaWorker.mockReset();
    mocks.uploadFilePermanent.mockReset();
    mocks.uploadFileAtKey.mockReset();
    mocks.getKeyFromUrl.mockReset();
    mocks.getKeyFromUrl.mockReturnValue(null);
    mocks.uploadFilePermanent.mockResolvedValue({
      url: 'https://pub.example/book-cover.jpg',
      key: 'book-covers/book-123/cover.jpg',
      isTemp: false,
    });
    mocks.uploadFileAtKey.mockResolvedValue({
      url: 'https://pub.example/book-covers/book-123/cover',
      key: 'book-covers/book-123/cover',
      isTemp: false,
    });
  });

  it('loads by bookId prop, omits modal chrome, and responds to external active-tab control', async () => {
    const repository = {
      readBook: vi.fn(async () => makeBook()),
      listBookNodes: vi.fn(async () => []),
      listBooksByIndex: vi.fn(async () => []),
      write: vi.fn(),
      remove: vi.fn(),
      update: vi.fn(),
    };
    const onActiveTabChange = vi.fn();

    const { rerender } = render(
      <BookEditorWorkspace
        bookId="book-123"
        repository={repository}
        materialCandidates={[]}
        presentation="modal"
        activeTab={'content' as any}
        onActiveTabChange={onActiveTabChange}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Book outline' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Book content' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('teacher-header')).not.toBeInTheDocument();
    expect(screen.queryByRole('tablist', { name: 'Book editor tabs' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'IELTS Book' })).not.toBeInTheDocument();
    expect(repository.readBook).toHaveBeenCalledWith('book-123');
    expect(repository.listBookNodes).toHaveBeenCalledWith('book-123');

    rerender(
      <BookEditorWorkspace
        bookId="book-123"
        repository={repository}
        materialCandidates={[]}
        presentation="modal"
        activeTab="settings"
        onActiveTabChange={onActiveTabChange}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Book settings' })).toBeInTheDocument();
    expect(mocks.trackAction).toHaveBeenCalledWith('openBook', {
      bookId: 'book-123',
      source: 'book_editor_modal',
    });
  });

  it('keeps the page-compat title area and local tabs outside modal presentation', async () => {
    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={makeBook()}
        initialNodes={[]}
        materialCandidates={[]}
        presentation="page-compat"
      />,
    );

    expect(screen.getByRole('heading', { name: 'IELTS Book' })).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: 'Book editor tabs' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Content' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('tab', { name: 'Assign' })).not.toBeInTheDocument();
  });

  it('renders Overview as metadata, statistics, and readiness without structure controls', async () => {
    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={makeBook({ status: 'ready' })}
        initialNodes={[makeNodeWithMaterialRef()]}
        materialCandidates={[]}
        presentation="modal"
        activeTab="overview"
      />,
    );

    expect(screen.getByRole('heading', { name: 'Book overview' })).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveValue('IELTS Book');
    expect(screen.getByLabelText('Authors')).toHaveValue('Teacher One');
    expect(screen.getAllByText('Readiness').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Materials')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Book outline' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Assign/i })).not.toBeInTheDocument();
  });

  it('renders Content as structure tree plus selected item detail and assignment workflow', async () => {
    const user = userEvent.setup();
    const nodes = [makeNodeWithMaterialRef()];

    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={makeBook({ status: 'ready' })}
        initialNodes={nodes}
        materialCandidates={[]}
        presentation="modal"
        activeTab={'content' as any}
      />,
    );

    expect(screen.queryByRole('heading', { name: 'Book content' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Book outline' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Book structure tree' })).toBeInTheDocument();
    const detailPanel = screen.getByRole('complementary', { name: 'Selected item details' });
    expect(within(detailPanel).getByRole('heading', { name: 'Selected section' })).toBeInTheDocument();
    expect(within(detailPanel).getByRole('heading', { name: 'Selected material' })).toBeInTheDocument();
    expect(within(detailPanel).getByText('Root / Section 1 - Depth 1 - Order 1')).toBeInTheDocument();
    expect(within(detailPanel).getAllByText('Passage One').length).toBeGreaterThanOrEqual(1);
    expect(within(detailPanel).getByRole('heading', { name: 'Attach material' })).toBeInTheDocument();
    expect(within(detailPanel).getByPlaceholderText('Search published materials')).toBeInTheDocument();
    expect(within(detailPanel).getByRole('button', { name: 'Assign selected' })).toBeEnabled();
    expect(within(detailPanel).getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Assignable materials' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save item' })).not.toBeInTheDocument();

    await user.click(within(detailPanel).getByRole('button', { name: 'Assign selected' }));

    expect(screen.getByRole('dialog', { name: 'Create Homework Assignment' })).toHaveTextContent('Passage One');
  });

  it.each([
    ['listening-v2-full-test', 'listening-v2', 'Listening Full Test'],
    ['listening-v2-part', 'listening-v2-part', 'Listening Part'],
  ] as const)('discovers published %s, saves its snapshot in the Book, and assigns that snapshot', async (materialKind, producerId, label) => {
    const user = userEvent.setup();
    const ownerId = 'teacher-1';
    const source = {
      ownerId,
      skill: 'Listening',
      testType: 'IELTS',
      publishedSnapshotVersionId: 'listening-v1',
      listeningV2VersionId: 'listening-v1',
      updatedAt: NOW,
    };
    const listening = normalizeMaterialSummary({ ...createLegacyTestMaterialSummary('listening-test', {
      ...source,
      engine: 'listening-v2',
      materialKind: 'listening-v2-full-test',
      title: 'Listening V2 test',
    }), materialKind, producerId, surfaceFamily: materialKind === 'listening-v2-part' ? 'listening-part' : 'assessment' });
    const imageMode = normalizeMaterialSummary(createLegacyTestMaterialSummary('image-test', {
      ...source,
      title: 'Image Mode test',
    }));
    const assessmentSummaryPath = getMaterialSummaryPagePath({
      scope: 'owned',
      ownerId,
      surfaceFamily: 'assessment',
    });
    const partSummaryPath = getMaterialSummaryPagePath({
      scope: 'owned',
      ownerId,
      surfaceFamily: 'listening-part',
    });
    mocks.readDatabase.mockImplementation((path) => {
      if (path === assessmentSummaryPath) {
        return listening.surfaceFamily === 'assessment'
          ? { 'listening-test': listening, 'image-test': imageMode }
          : { 'image-test': imageMode };
      }
      if (path === partSummaryPath && listening.surfaceFamily === 'listening-part') {
        return { 'listening-test': listening };
      }
      if (path === `material_catalog/material_indexes/by_owner/${ownerId}`) {
        return { 'passage-1': { materialId: 'passage-1', materialKind: 'reading-passage', title: 'Existing passage' } };
      }
      return null;
    });
    const book = makeBook({ bookMode: 'materials' });
    const update = vi.fn();
    const repository = createMaterialBooksRepository({
      read: async (path) => path === 'material_catalog/books/book-123' ? book : null,
      write: vi.fn(),
      update,
    });
    render(
      <BookEditorWorkspace
        bookId={book.bookId}
        initialBook={book}
        initialNodes={[makeNode()]}
        repository={repository}
        presentation="page-compat"
      />,
    );

    expect(await screen.findByText(label)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Attach Listening V2 test' }));
    expect(screen.getByRole('button', { name: 'Attach Existing passage' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Attach Image Mode test' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({
      'material_catalog/book_nodes/book-123/node-1': expect.objectContaining({
        materialRefs: [expect.objectContaining({
          materialId: 'listening-test',
          materialKind,
          snapshotVersionId: 'listening-v1',
        })],
      }),
    })));
    await user.click(screen.getByRole('button', { name: 'Assign selected' }));
    expect(screen.getByRole('dialog', { name: 'Create Homework Assignment' })).toHaveTextContent('Listening V2 test');
    const assignment = mocks.homeworkProps.at(-1);
    expect(assignment).toMatchObject({
      preselectedMaterial: { id: 'listening-test', skill: 'listening', type: 'test' },
      preselectedContentRef: {
        contentKind: 'ielts_listening',
        contentId: 'listening-test',
        source: 'listening-v2',
        version: 'listening-v1',
      },
    });
    const target = { type: 'class', classId: 'class-1' };
    mocks.assignViaWorker.mockResolvedValue('homework-1');
    await expect(assignment.createHomeworkAssignment({ target })).resolves.toBe('homework-1');
    expect(mocks.assignViaWorker).toHaveBeenCalledWith({
      target,
      contentRef: assignment.preselectedContentRef,
    });
  });

  it('lists and repairs broken Reading Passage refs inside the existing Content tab', async () => {
    const user = userEvent.setup();
    const onDirtyChange = vi.fn();
    const nodes = [
      makeNode({
        materialRefs: [
          {
            refId: materialCatalogIds.refId('broken-ref'),
            materialId: 'archived-passage',
            materialKind: 'reading-passage',
            snapshotVersionId: 'old-snapshot',
            titleSnapshot: 'Archived Passage',
            testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
            visibilitySnapshot: 'private',
            availability: 'archived',
            updateState: 'unknown',
            order: 1,
            addedAt: NOW,
            addedBy: 'teacher-1',
            ownerIdSnapshot: 'teacher-1',
          } as any,
          {
            refId: materialCatalogIds.refId('valid-ref'),
            materialId: 'valid-passage',
            materialKind: 'reading-passage',
            snapshotVersionId: 'valid-snapshot',
            titleSnapshot: 'Valid Passage',
            testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
            visibilitySnapshot: 'private',
            availability: 'available',
            updateState: 'current',
            order: 2,
            addedAt: NOW,
            addedBy: 'teacher-1',
          },
        ],
      }),
    ];

    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={makeBook({ status: 'needs-repair' as any })}
        initialNodes={nodes}
        materialCandidates={[
          {
            materialId: 'replacement-passage',
            title: 'Replacement Passage',
            materialKind: 'reading-passage',
            publishedSnapshotVersionId: 'replacement-snapshot',
            testTypeIds: ['ielts'],
            visibility: 'private',
          },
        ]}
        presentation="modal"
        activeTab={'content' as any}
        onDirtyChange={onDirtyChange}
      />,
    );

    expect(screen.queryByRole('tablist', { name: 'Book editor tabs' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: /book broken refs/i })).toHaveTextContent('Archived Passage');
    expect(screen.getByRole('region', { name: /book broken refs/i })).toHaveTextContent('Removed');
    expect(screen.getByRole('button', { name: /restore source/i })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Replacement for Archived Passage'), 'replacement-passage');
    await user.click(screen.getByRole('button', { name: /replace broken ref/i }));

    expect(screen.getByRole('region', { name: /book broken refs/i })).toHaveTextContent('All Book refs are usable.');
    expect(screen.getByText('Replacement Passage')).toBeInTheDocument();
    expect(screen.getByText('Valid Passage')).toBeInTheDocument();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(mocks.trackAction).toHaveBeenCalledWith('teacher_materials_book_ref_repaired_existing', expect.objectContaining({
      materialId: 'archived-passage',
      replacementMaterialId: 'replacement-passage',
    }));
  });

  it('removes broken Book refs while preserving valid sibling order and hides restore for non-owned archived refs', async () => {
    const user = userEvent.setup();
    const nodes = [
      makeNode({
        materialRefs: [
          {
            refId: materialCatalogIds.refId('broken-ref'),
            materialId: 'archived-passage',
            materialKind: 'reading-passage',
            snapshotVersionId: 'old-snapshot',
            titleSnapshot: 'Archived Passage',
            testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
            visibilitySnapshot: 'private',
            availability: 'archived',
            updateState: 'unknown',
            order: 1,
            addedAt: NOW,
            addedBy: 'teacher-2',
            ownerIdSnapshot: 'teacher-2',
          } as any,
          {
            refId: materialCatalogIds.refId('valid-ref'),
            materialId: 'valid-passage',
            materialKind: 'reading-passage',
            snapshotVersionId: 'valid-snapshot',
            titleSnapshot: 'Valid Passage',
            testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
            visibilitySnapshot: 'private',
            availability: 'available',
            updateState: 'current',
            order: 2,
            addedAt: NOW,
            addedBy: 'teacher-1',
          },
        ],
      }),
    ];

    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={makeBook({ status: 'needs-repair' as any })}
        initialNodes={nodes}
        materialCandidates={[]}
        presentation="modal"
        activeTab={'content' as any}
      />,
    );

    expect(screen.queryByRole('button', { name: /restore source/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /remove broken ref/i }));

    expect(screen.queryByText('Archived Passage')).not.toBeInTheDocument();
    expect(screen.getByText('Valid Passage')).toBeInTheDocument();
    expect(mocks.trackAction).toHaveBeenCalledWith('teacher_materials_book_ref_removed', expect.objectContaining({
      materialId: 'archived-passage',
    }));
  });

  it('keeps node editing and structure actions in the Content right panel', async () => {
    const nodes = [makeNode({ materialRefs: [] })];

    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={makeBook({ status: 'ready' })}
        initialNodes={nodes}
        materialCandidates={[
          { materialId: 'passage-1', title: 'Published Passage', materialKind: 'reading-passage', publishedSnapshotVersionId: 'snapshot-1', testTypeIds: ['ielts'] },
        ]}
        presentation="modal"
        activeTab={'content' as any}
      />,
    );

    const tree = screen.getByRole('region', { name: 'Book structure tree' });
    const detailPanel = screen.getByRole('complementary', { name: 'Selected item details' });

    expect(within(detailPanel).getByRole('heading', { name: 'Selected section' })).toBeInTheDocument();
    expect(within(detailPanel).getByText('Root / Section 1 - Depth 1 - Order 1')).toBeInTheDocument();
    expect(within(detailPanel).getByLabelText('Title')).toHaveValue('Section 1');
    expect(within(detailPanel).getByLabelText('Type')).toHaveValue('section');
    expect(within(detailPanel).getByRole('button', { name: 'Move up' })).toBeInTheDocument();
    expect(within(detailPanel).getByRole('button', { name: 'Move down' })).toBeInTheDocument();
    expect(within(detailPanel).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(within(detailPanel).getByRole('button', { name: 'Move up' })).toHaveClass('book-editor-page__icon-button');
    expect(within(detailPanel).getByRole('button', { name: 'Move up' })).not.toHaveTextContent('Move up');
    expect(within(detailPanel).getByRole('button', { name: 'Add Chapter' })).not.toHaveTextContent('Add Chapter');
    expect(within(detailPanel).getByRole('heading', { name: 'Attach material' })).toBeInTheDocument();
    expect(within(detailPanel).getByRole('button', { name: 'Attach Published Passage' })).toBeInTheDocument();
    expect(within(detailPanel).queryByText('Whole-Book assignment is not available in V1.')).not.toBeInTheDocument();

    expect(within(tree).queryByLabelText('Title')).not.toBeInTheDocument();
    expect(within(tree).queryByLabelText('Type')).not.toBeInTheDocument();
    expect(within(tree).queryByText('Move to')).not.toBeInTheDocument();
    expect(within(tree).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('renders Settings as access and review controls without metadata catalog fields', async () => {
    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={makeBook()}
        initialNodes={[]}
        materialCandidates={[]}
        presentation="modal"
        activeTab="settings"
      />,
    );

    expect(screen.getByRole('heading', { name: 'Book settings' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Book settings' }).closest('.book-editor-workspace')).toHaveClass(
      'book-editor-workspace--tab-settings',
    );
    expect(screen.getByRole('group', { name: 'Book access' })).toBeInTheDocument();
    expect(screen.getByLabelText('Visibility')).toBeInTheDocument();
    expect(screen.getByText('Public review')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Book cover' })).toBeInTheDocument();
    expect(screen.getByLabelText('Upload cover image')).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp,image/gif');
    expect(screen.queryByLabelText('Cover URL')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Authors')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Publisher')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('ISBN')).not.toBeInTheDocument();
  });

  it('uploads Book cover to permanent Cloudflare R2 storage from Settings', async () => {
    const user = userEvent.setup();

    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={makeBook()}
        initialNodes={[]}
        materialCandidates={[]}
        presentation="modal"
        activeTab="settings"
      />,
    );

    const file = new File(['cover'], 'cover.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Upload cover image'), file);

    await waitFor(() => {
      expect(mocks.uploadFileAtKey).toHaveBeenCalledWith(file, 'book-covers/book-123/cover');
    });
    expect(screen.queryByLabelText('Cover URL')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Current Book cover' })).toHaveAttribute('src', 'https://pub.example/book-covers/book-123/cover');
    expect(screen.getByText('Cover uploaded. Save the Book to keep this cover.')).toBeInTheDocument();
    expect(mocks.trackAction).toHaveBeenCalledWith('teacher_materials_book_cover_uploaded', {
      bookId: 'book-123',
      key: 'book-covers/book-123/cover',
      source: 'book_editor_settings',
    });
  });

  it('overwrites the current R2 Book cover key when uploading a replacement', async () => {
    const user = userEvent.setup();
    mocks.getKeyFromUrl.mockReturnValue('book-covers/book-123/legacy-cover.png');

    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={makeBook({ coverUrl: 'https://pub.example/book-covers/book-123/legacy-cover.png' })}
        initialNodes={[]}
        materialCandidates={[]}
        presentation="modal"
        activeTab="settings"
      />,
    );

    const file = new File(['cover'], 'replacement.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Upload cover image'), file);

    await waitFor(() => {
      expect(mocks.uploadFileAtKey).toHaveBeenCalledWith(file, 'book-covers/book-123/legacy-cover.png');
    });
  });

  it('calls onSaved after metadata and structure saves and reports dirty changes', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const onDirtyChange = vi.fn();
    let currentBook = makeBook();
    const repository = {
      readBook: vi.fn(async () => currentBook),
      listBookNodes: vi.fn(async () => []),
      listBooksByIndex: vi.fn(async () => []),
      write: vi.fn(),
      remove: vi.fn(),
      update: vi.fn(async (payload: Record<string, unknown>) => {
        const nextBook = payload['material_catalog/books/book-123'];

        if (nextBook) {
          currentBook = nextBook as MaterialBookMetadata;
        }
      }),
    };

    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={currentBook}
        initialNodes={[]}
        repository={repository}
        materialCandidates={[]}
        presentation="page-compat"
        onSaved={onSaved}
        onDirtyChange={onDirtyChange}
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'Overview' }));
    await user.type(screen.getByLabelText('Title'), ' Updated');

    await waitFor(() => {
      expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    });

    await user.click(screen.getByRole('button', { name: 'Save metadata' }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith('book-123');
    });

    await user.click(screen.getByRole('tab', { name: 'Content' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(2);
    });

    await user.click(screen.getByRole('tab', { name: 'Settings' }));
    await user.click(screen.getByRole('button', { name: 'Request review' }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(3);
      expect(currentBook.visibility).toBe('public-library-pending-review');
    });
  });

  it('uses public projection fallback when raw Book reads are denied', async () => {
    const repository = {
      readBook: vi.fn(async () => {
        throw new Error('permission_denied');
      }),
      listBookNodes: vi.fn(async () => {
        throw new Error('raw nodes denied');
      }),
      listBooksByIndex: vi.fn(async () => []),
      readPublicBookProjection: vi.fn(async () => ({
        bookId: materialCatalogIds.bookId('book-123'),
        title: 'Public IELTS Book',
        authors: ['Cambridge'],
        testTypeIds: [materialCatalogIds.testTypeId('ielts')],
        tags: ['reading'],
        visibility: 'public-library-published',
        status: 'ready',
        updatedAt: NOW,
        approvedAt: NOW,
        approvedBy: 'admin-1',
        nodes: [
          {
            nodeId: materialCatalogIds.nodeId('node-public'),
            parentNodeId: null,
            type: 'section',
            title: 'Public Section',
            order: 1,
          },
        ],
      } as any)),
      write: vi.fn(),
      remove: vi.fn(),
    };

    render(
      <BookEditorWorkspace
        bookId="book-123"
        repository={repository}
        materialCandidates={[]}
        presentation="modal"
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Public Book outline' })).toBeInTheDocument();
    expect(screen.getByText('Public Section')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save Metadata' })).not.toBeInTheDocument();
    expect(repository.readPublicBookProjection).toHaveBeenCalledWith('book-123');
  });

  it('shows in-modal delete confirmation instead of calling window.confirm', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm');
    const nodes = [
      makeNode({
        materialRefs: [
          {
            refId: materialCatalogIds.refId('ref-1'),
            materialId: 'passage-1',
            materialKind: 'reading-passage',
            snapshotVersionId: 'snapshot-1',
            titleSnapshot: 'Passage One',
            testTypeIdsSnapshot: [materialCatalogIds.testTypeId('ielts')],
            visibilitySnapshot: 'private',
            availability: 'available',
            updateState: 'current',
            order: 1,
            addedAt: NOW,
            addedBy: 'teacher-1',
          },
        ],
      }),
    ];

    render(
      <BookEditorWorkspace
        bookId="book-123"
        initialBook={makeBook({ status: 'ready' })}
        initialNodes={nodes}
        materialCandidates={[]}
        presentation="modal"
      />,
    );

    await user.click(within(screen.getByRole('complementary', { name: 'Selected item details' })).getByRole('button', { name: 'Delete' }));

    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Delete Book node' })).toBeInTheDocument();
    expect(screen.getByText('Source materials are not deleted.')).toBeInTheDocument();
  });
});

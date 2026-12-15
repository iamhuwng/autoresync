import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TeacherLobbyPage from './TeacherLobbyPage';
import { ToastContainer, toast } from '../components/modern/ToastNotification';
import { createReadingV2CanonicalFixture } from '../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import { readingV2StoragePaths } from '../services/reading-v2/readingV2StoragePaths.service';

vi.mock('../features/assessment/listening/authoring/listeningTestEditing', () => ({
  loadListeningTestForEditing: vi.fn(async test => test),
}));

async function rowAction(user, row, name) {
  const actions = within(row);
  if (!actions.queryByRole('button', { name })) {
    await user.click(actions.getByRole('button', { name: /^More actions for / }));
  }
  return actions.getByRole('button', { name });
}

const mocks = vi.hoisted(() => ({
  tests: [],
  drafts: [],
  navigateTo: vi.fn(),
  logout: vi.fn(),
  trackAction: vi.fn(),
  refreshTests: vi.fn(),
  refreshDrafts: vi.fn(),
  deleteTest: vi.fn(),
  removeConfirmedTests: vi.fn(),
  deleteDraft: vi.fn(),
  openEditTest: vi.fn(),
  openEditThcsTest: vi.fn(),
  loadThcsTest: vi.fn(),
  createSession: vi.fn(),
  listReadingPassages: vi.fn(),
  listTeacherBooks: vi.fn(),
  readBook: vi.fn(),
  listBookNodes: vi.fn(),
  createBookDraft: vi.fn(),
  updateBookMetadata: vi.fn(),
  confirm: vi.fn(),
  homeworkModalProps: [],
  createHomework: vi.fn(),
  notifyCommitted: vi.fn(),
  logDiagnostic: vi.fn(),
  loadedScope: 'owned',
  locationState: null,
  dbReads: {},
  dbWrites: [],
  failedDatabaseUpdatePath: null,
  masterModalProps: [],
  capabilities: {
    canUseTestTypeBlocks: true,
    canManageAdminTestTypes: true,
    canUseReadingPassageLibrary: true,
    canAssignReadingPassageHomework: true,
    canUseMaterialBooks: true,
    canUseMaterialBookEditor: true,
  },
}));

function recordDatabaseWrite(path, value) {
  mocks.dbWrites.push({ path, value });
  mocks.dbReads[path] = structuredClone(value);
  for (const [parent, record] of Object.entries(mocks.dbReads)) {
    if (!path.startsWith(`${parent}/`) || !record || typeof record !== 'object') continue;
    const parts = path.slice(parent.length + 1).split('/');
    const key = parts.pop();
    let target = record;
    for (const part of parts) target = target[part] ??= {};
    if (value === null) delete target[key];
    else target[key] = structuredClone(value);
  }
}

function seedPublishedComposition(composition) {
  const record = { state: 'published', materialRevision: 1, ...composition };
  mocks.dbReads[readingV2StoragePaths.fullTestCompositions(record.compositionId)] = record;
  mocks.dbReads[readingV2StoragePaths.materialMetadata(record.testMaterialId)] = {
    materialId: record.testMaterialId, ownerId: record.ownerId,
    materialKind: 'full-test', compositionId: record.compositionId,
    state: record.state, materialRevision: record.materialRevision,
    publishedSnapshotVersionId: record.publishedVersionId,
  };
  return record;
}

function seedPublishedPassage(materialId, snapshotVersionId) {
  const common = { materialId, ownerId: 'teacher-1', state: 'published', materialRevision: 1,
    publishedSnapshotVersionId: snapshotVersionId };
  mocks.dbReads[readingV2StoragePaths.materialMetadata(materialId)] = { ...common, materialKind: 'reading-passage' };
  mocks.dbReads[readingV2StoragePaths.readingPassageMaterials(materialId)] = {
    ...common, passageMaterialId: materialId, currentSnapshotVersionId: snapshotVersionId,
  };
}

vi.mock('../config/readingV2FeatureFlags', async () => {
  const actual = await vi.importActual('../config/readingV2FeatureFlags');

  return {
    ...actual,
    getTeacherMaterialsCapabilities: () => mocks.capabilities,
  };
});

vi.mock('../config/bookActivityRolloutGates', async () => {
  const actual = await vi.importActual('../config/bookActivityRolloutGates');

  return {
    ...actual,
    BOOK_ACTIVITY_ROLLOUT_GATE_MODES_BY_SURFACE: {
      ...actual.BOOK_ACTIVITY_ROLLOUT_GATE_MODES_BY_SURFACE,
      create: 'enabled',
    },
    isBookActivityRolloutGateEnabled: (gate) => gate === actual.BOOK_ACTIVITY_ROLLOUT_GATES.create,
  };
});

vi.mock('firebase/database', () => ({
  ref: (_database, path = '') => path,
  query: (pathRef) => pathRef,
  orderByChild: () => ({}),
  limitToLast: () => ({}),
  endBefore: () => ({}),
  equalTo: () => ({}),
  get: vi.fn(async (path) => ({
    exists: () => mocks.dbReads[path] != null,
    val: () => mocks.dbReads[path] ?? null,
  })),
  set: vi.fn(async (path, value) => {
    recordDatabaseWrite(path, value);
  }),
  update: vi.fn(async (_path, updates) => {
    if (Object.hasOwn(updates, mocks.failedDatabaseUpdatePath)) {
      throw new Error('Linked passage write failed.');
    }
    Object.entries(updates).forEach(([path, value]) => {
      recordDatabaseWrite(path, value);
    });
  }),
  remove: vi.fn(async (path) => {
    recordDatabaseWrite(path, null);
  }),
}));

vi.mock('../services/firebase', () => ({
  database: {},
}));

vi.mock('../services/thcsTestStorage', () => ({
  getThcsTestFromFirebase: (...args) => mocks.loadThcsTest(...args),
}));

vi.mock('../services/homeworkAssignmentClient', () => ({
  createHomeworkAssignmentViaWorker: (...args) => mocks.createHomework(...args),
}));

vi.mock('../services/notificationProducerClient', () => ({
  notifyCommittedEvent: (...args) => mocks.notifyCommitted(...args),
}));

vi.mock('../services/book-assembly/assemblyClient.browser', async () => ({
  ...await vi.importActual('../services/book-assembly/assemblyClient.browser'),
  createBookAssemblyClient: () => ({ discoverDrafts: async () => [] }),
}));

vi.mock('../services/book-assembly/assemblyPublication.client', async () => ({
  ...await vi.importActual('../services/book-assembly/assemblyPublication.client'),
  createBookAssemblyPreviewClient: () => ({ readCurrentPublication: async () => null }),
}));

vi.mock('../services/reading-v2/readingV2PassageLibrary.service', async () => {
  const actual = await vi.importActual('../services/reading-v2/readingV2PassageLibrary.service');

  return {
    ...actual,
    listTeacherReadingPassagesPage: async (...args) => {
      const value = await mocks.listReadingPassages(...args);
      return Array.isArray(value) ? { rows: value, cursor: null, hasMore: false } : value;
    },
  };
});

vi.mock('../services/materialCatalog/materialBooks.service', () => ({
  createMaterialBooksRepository: vi.fn(() => ({
    repositoryKind: 'mock-books-repository',
    readBook: mocks.readBook,
    readPublicBookProjection: vi.fn(async () => null),
    listBookNodes: mocks.listBookNodes,
    listBookSummaries: vi.fn(async () => []),
    listBooksByIndex: vi.fn(async () => []),
    write: vi.fn(),
    remove: vi.fn(),
    update: vi.fn(),
  })),
  listTeacherBooksPage: async (...args) => {
    const value = await mocks.listTeacherBooks(...args);
    return Array.isArray(value) ? { rows: value, cursor: null, hasMore: false } : value;
  },
  createBookDraft: (...args) => mocks.createBookDraft(...args),
  updateBookMetadata: (...args) => mocks.updateBookMetadata(...args),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useParams: () => ({}),
    useLocation: () => ({ pathname: '/lobby', state: mocks.locationState }),
    useSearchParams: () => [new URLSearchParams(''), vi.fn()],
  };
});

vi.mock('../utils/lazyWithRetry.ts', () => ({
  lazyWithRetry: () => function MockLazyComponent({ test }) {
    if (test) {
      const recordEditor = test.testType === 'THCS-THPT' ? mocks.openEditThcsTest : mocks.openEditTest;
      recordEditor(test);
    }
    return <div data-testid="legacy-lazy-component">Legacy lazy component</div>;
  },
}));

vi.mock('../utils/teacherMaterialsDiagnostics', () => ({
  getTeacherMaterialsDiagnosticTime: () => 0,
  getTeacherMaterialsElapsedMs: () => 9,
  logTeacherMaterialsDiagnostic: (event, payload) => mocks.logDiagnostic(event, payload),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({ navigateTo: mocks.navigateTo }),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'teacher-1', email: 'teacher@test.com' },
    profile: { role: 'teacher', email: 'teacher@test.com', displayName: 'Teacher' },
    logout: mocks.logout,
  }),
}));

vi.mock('../hooks/useFeatureTracking', () => ({
  useFeatureTracking: (featureId) => ({
    trackAction: (action, metadata) => mocks.trackAction(featureId, action, metadata),
  }),
}));

vi.mock('../hooks/test/useTeacherTests', () => ({
  useTeacherTests: () => ({
    tests: mocks.tests,
    loading: false,
    loadedScope: mocks.loadedScope,
    deleteTest: mocks.deleteTest,
    removeConfirmed: mocks.removeConfirmedTests,
    togglePublic: vi.fn(),
    refresh: mocks.refreshTests,
  }),
}));

vi.mock('../hooks/thcs/useTeacherDrafts', () => ({
  useTeacherDrafts: () => ({
    drafts: mocks.drafts,
    loading: false,
    error: null,
    partialError: mocks.draftsPartialError ?? null,
    deleteDraft: mocks.deleteDraft,
    refreshDrafts: mocks.refreshDrafts,
  }),
}));

vi.mock('../services/sessionManager', () => ({
  createSession: (...args) => mocks.createSession(...args),
}));

vi.mock('../services/classManager', async (importOriginal) => ({
  ...await importOriginal(),
  getClasses: async () => [{ id: 'class-1', name: 'Demo Class', classCode: 'DEMO' }],
}));

vi.mock('../components/navigation', () => ({
  TeacherHeader: () => <header data-testid="teacher-header">Teacher Header</header>,
}));

vi.mock('../components/modern', async () => {
  const actual = await vi.importActual('../components/modern');
  return {
    ...actual,
    Card: ({ children, className = '' }) => <section className={className}>{children}</section>,
    CardBody: ({ children, className = '' }) => <div className={className}>{children}</div>,
  };
});

vi.mock('../components/modern/TestCard', () => ({
  default: ({ test, onEdit, onStartTest }) => (
    <article data-testid={`test-card-${test.id}`}>
      <h2>{test.title || test.metadata?.title || 'Untitled Test'}</h2>
      <button type="button" onClick={() => onEdit(test)}>Edit</button>
      <button type="button" onClick={() => onStartTest(test.id)}>Start</button>
    </article>
  ),
}));

vi.mock('../components/modern/ThcsTestCard', () => ({
  default: ({ test, onEdit }) => (
    <article data-testid={`thcs-card-${test.id}`}>
      <h2>{test.metadata?.title || test.title || 'THCS Test'}</h2>
      <button type="button" onClick={() => onEdit(test)}>Edit</button>
    </article>
  ),
}));

vi.mock('../components/modern/ContentTabs', async (importOriginal) => ({
  ...await importOriginal(),
  default: ({ activeTab, onTabChange }) => (
    <nav className="content-tabs" aria-label="Teacher lobby content tabs" data-active-tab={activeTab} role="tablist">
      <button type="button" role="tab" onClick={() => onTabChange('my')}>My Content</button>
      <button type="button" role="tab" onClick={() => onTabChange('public')}>Public Library</button>
      <button type="button" role="tab" onClick={() => onTabChange('drafts')}>Drafts</button>
      <button type="button" role="tab" onClick={() => onTabChange('reading-passage')}>Reading Passage</button>
      <button type="button" role="tab" onClick={() => onTabChange('book')}>Book</button>
    </nav>
  ),
}));

vi.mock('../components/modern/SearchFilterBar', () => ({
  default: ({
    searchTerm = '',
    onSearchChange,
    onCreateNew,
    createLabel = 'Create New Test',
    showCreateButton = true,
    visibilityScope,
    onVisibilityScopeChange,
    visibilityLabel = 'Visibility',
    visibilityScopeOptions,
    draftKindFilter = 'all',
    onDraftKindFilterChange,
  }) => (
    <div data-testid="search-filter-bar" className="search-filter-bar__search">
      <label htmlFor="materials-search">Search</label>
      <input
        id="materials-search"
        value={searchTerm}
        onChange={(event) => onSearchChange?.(event.target.value)}
      />
      {onDraftKindFilterChange && (
        <select
          aria-label="Draft Type"
          value={draftKindFilter}
          onChange={(event) => onDraftKindFilterChange(event.target.value)}
        >
          <option value="all">All Drafts</option>
          <option value="reading-v2-composition">IELTS Reading</option>
          <option value="listening">IELTS Listening</option>
          <option value="writing">IELTS Writing</option>
          <option value="thcs">THCS-THPT</option>
        </select>
      )}
      {visibilityScope && (
        <div role="group" aria-label={visibilityLabel}>
          {(visibilityScopeOptions || [
            { value: 'private', label: 'Private' },
            { value: 'public', label: 'Public' },
          ]).map((option) => (
            <button
              key={option.value}
              type="button"
              aria-label={option.label}
              aria-pressed={visibilityScope === option.value}
              onClick={() => onVisibilityScopeChange?.(option.value)}
            />
          ))}
        </div>
      )}
      {showCreateButton && (
        <button type="button" onClick={onCreateNew}>{createLabel}</button>
      )}
    </div>
  ),
}));

vi.mock('../components/modern/MaterialListView', () => ({
  default: ({ rows }) => (
    <section data-testid="material-list-view">
      {rows.map((row) => (
        <article
          key={row.id}
          data-testid={`material-list-row-${row.id}`}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              row.selection?.onChange?.();
            }
          }}
        >
          <h2>{row.title}</h2>
          {row.badges?.map((badge) => (
            <span key={badge.key}>{badge.label}</span>
          ))}
          {row.selection && (
            <button
              type="button"
              aria-label={row.selection.label}
              aria-pressed={row.selection.checked}
              onClick={row.selection.onChange}
            >
              {row.selection.checked ? 'Selected' : 'Select'}
            </button>
          )}
          {row.actions.map((action) => (
            <button
              key={action.key}
              type="button"
              disabled={action.disabled}
              title={action.disabled ? action.disabledReason : action.label}
              onClick={action.onSelect}
            >
              {action.label}
            </button>
          ))}
        </article>
      ))}
    </section>
  ),
}));

vi.mock('../hooks/test/useTestFilters', () => ({
  useTestFilters: (tests, filters) => ({
    filteredTests: tests.filter((test) => {
      const title = test.metadata?.title || test.title || '';
      return title.toLowerCase().includes((filters.searchTerm || '').toLowerCase());
    }),
  }),
}));

vi.mock('../components/SessionBanner', () => ({
  default: () => null,
}));

vi.mock('../components/ClassSelectionModal', () => ({
  default: ({ opened, onConfirm, classes, selectedClassId, onClassChange }) => opened && (
    <div role="dialog" aria-label="Start Session">
      <label>
        Select Class
        <select value={selectedClassId ?? ''} onChange={(event) => onClassChange(event.target.value)}>
          <option value="">Standalone</option>
          {classes.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <button type="button" onClick={onConfirm}>Start Session</button>
    </div>
  ),
}));

vi.mock('../components/UseAsIsModal', () => ({
  default: ({ test, opened, onAssignHomework, onStartLiveSession }) => (
    opened ? (
      <div role="dialog" aria-label="Use Test As-Is">
        <button type="button" onClick={() => onStartLiveSession(test)}>Start Live Session</button>
        <button type="button" onClick={() => onAssignHomework(test)}>Assign as Homework</button>
      </div>
    ) : null
  ),
}));

vi.mock('../components/homework/HomeworkCreateModal', () => ({
  HomeworkCreateModal: (props) => {
    mocks.homeworkModalProps.push(props);
    const title = props.preselectedReadingPassage?.title
      || props.preselectedReadingPassageSet?.title
      || 'No Reading Passage';

    return props.isOpen ? (
      <div role="dialog" aria-label="Create Homework Assignment">
        <h2>Create Homework Assignment</h2>
        <p>{title}</p>
        <button type="button" onClick={props.onClose}>Close HomeworkCreateModal</button>
        <button type="button" onClick={props.onSuccess}>Homework success</button>
      </div>
    ) : null;
  },
}));

vi.mock('../components/reading-v2/master/ReadingV2MasterEditModal', () => ({
  ReadingV2MasterEditModal: (props) => {
    mocks.masterModalProps.push(props);
    return props.open ? (
      <div role="dialog" aria-label="Edit Reading V2 master">
        <h2>{props.mode === 'draft' ? 'Unpublished draft' : 'Published master'}</h2>
        <p>{props.master?.title || props.master?.metadata?.title || 'Untitled master'}</p>
        <button type="button" onClick={props.onClose}>Close master modal</button>
        {props.mode === 'draft' && (
          <button
            type="button"
            onClick={() => props.onSaveDraft?.({
              master: props.master,
              mode: props.mode,
              passageRefs: props.master?.passageRefs ?? [],
              title: props.master?.title || props.master?.metadata?.title || 'Untitled master',
              visibility: props.master?.visibility || 'private',
            })}
          >
            Save Draft
          </button>
        )}
        <button
          type="button"
          onClick={() => props.onPublish({
            master: props.master,
            mode: props.mode,
            passageRefs: props.master?.passageRefs ?? [],
            title: props.master?.title || props.master?.metadata?.title || 'Untitled master',
            visibility: props.master?.visibility || 'private',
          })}
        >
          Publish Master
        </button>
      </div>
    ) : null;
  },
}));

const readingPassageSnapshotFor = (materialId, snapshotVersionId) => ({
  snapshotVersionId,
  materialId,
  ownerId: 'teacher-1',
  document: createReadingV2CanonicalFixture('sentence-completion'),
  publishedAt: '2026-06-01T00:00:00.000Z',
  publishedBy: 'teacher-1',
});

const renderTeacherLobbyWithToasts = () => render(
  <>
    <TeacherLobbyPage />
    <ToastContainer />
  </>,
);

describe('TeacherLobbyPage Reading V2 integration', () => {
  // jsdom has no modal methods. Real top-layer behavior is verified in the browser.
  const dialogInvokers = new WeakMap();
  beforeEach(() => {
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal() {
        dialogInvokers.set(this, this.ownerDocument.activeElement);
        this.setAttribute('open', '');
        this.querySelector('[autofocus]')?.focus();
      };
      HTMLDialogElement.prototype.close = function close() {
        this.removeAttribute('open');
        dialogInvokers.get(this)?.focus();
        dialogInvokers.delete(this);
      };
    }
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    toast.clear();
    mocks.tests = [];
    mocks.drafts = [];
    mocks.loadedScope = 'owned';
    mocks.locationState = null;
    mocks.dbReads = {};
    mocks.dbWrites = [];
    mocks.failedDatabaseUpdatePath = null;
    mocks.capabilities = {
      canUseTestTypeBlocks: true,
      canManageAdminTestTypes: true,
      canUseReadingPassageLibrary: true,
      canAssignReadingPassageHomework: true,
      canUseMaterialBooks: true,
      canUseMaterialBookEditor: true,
    };
    mocks.homeworkModalProps = [];
    mocks.navigateTo.mockReset().mockReturnValue({ success: true });
    mocks.createSession.mockReset().mockResolvedValue({ success: true, sessionCode: 'LIVE01' });
    mocks.createHomework.mockReset().mockResolvedValue('homework-worker-1');
    mocks.notifyCommitted.mockReset().mockResolvedValue({});
    mocks.masterModalProps = [];
    mocks.listReadingPassages.mockResolvedValue([]);
    mocks.listTeacherBooks.mockReset().mockResolvedValue([]);
    mocks.readBook.mockResolvedValue(null);
    mocks.listBookNodes.mockResolvedValue([]);
    mocks.createBookDraft.mockReset();
    mocks.updateBookMetadata.mockReset();
    mocks.loadThcsTest.mockReset();
    mocks.deleteTest.mockReset();
    mocks.removeConfirmedTests.mockReset();
    mocks.deleteDraft.mockReset().mockResolvedValue(true);
    mocks.refreshTests.mockReset();
    mocks.refreshDrafts.mockReset();
    mocks.confirm.mockReturnValue(true);
    vi.spyOn(window, 'confirm').mockImplementation(mocks.confirm);
  });

  it('loads complete Listening test data rather than passing its catalog summary into the editor', async () => {
    const user = userEvent.setup();
    const id = 'draft-150d4466b1609499fba6530ca7272506';
    const fullTest = {
      id,
      title: 'IELTS Cambridge 21: Test 1 - Listening',
      testType: 'IELTS',
      skill: 'Listening',
      ownerId: 'teacher-1',
      questions: [{ number: 1, question: 'Question 1', answer: 'A' }],
      audioSections: [],
    };
    mocks.tests = [{
      id,
      title: fullTest.title,
      testType: fullTest.testType,
      skill: fullTest.skill,
      questionCount: 1,
      ownerId: 'teacher-1',
      deliveryProjectionReady: true,
    }];
    mocks.dbReads[`tests/${id}`] = fullTest;

    renderTeacherLobbyWithToasts();
    await user.click(within(await screen.findByTestId(`material-list-row-${id}`)).getByRole('button', { name: 'Edit' }));

    await waitFor(() => expect(mocks.openEditTest).toHaveBeenCalledWith(fullTest));
  });

  it('does not open the Listening editor when only the catalog summary exists', async () => {
    const user = userEvent.setup();
    mocks.tests = [{
      id: 'missing-listening-record',
      title: 'Missing Listening test',
      testType: 'IELTS',
      skill: 'Listening',
      ownerId: 'teacher-1',
      questionCount: 40,
    }];

    renderTeacherLobbyWithToasts();
    await user.click(within(await screen.findByTestId('material-list-row-missing-listening-record')).getByRole('button', { name: 'Edit' }));

    expect(await screen.findByText(/stored test.*could not be loaded/i)).toBeInTheDocument();
    expect(mocks.openEditTest).not.toHaveBeenCalled();
  });

  it.each([undefined, [null]])('keeps the Listening editor closed for malformed stored questions %j', async (questions) => {
    const user = userEvent.setup();
    const id = 'malformed-listening-record';
    const test = { id, title: 'Malformed Listening test', testType: 'IELTS', skill: 'Listening', ownerId: 'teacher-1' };
    mocks.tests = [test];
    mocks.dbReads[`tests/${id}`] = { ...test, questions };

    renderTeacherLobbyWithToasts();
    await user.click(within(await screen.findByTestId(`material-list-row-${id}`)).getByRole('button', { name: 'Edit' }));

    expect(await screen.findByText(/stored test has no editable questions/i)).toBeInTheDocument();
    expect(mocks.openEditTest).not.toHaveBeenCalled();
  });

  it('consumes a Material Profile handoff by replacing Materials with the intended Studio route', async () => {
    const id = 'listening-v2-scratch';
    mocks.locationState = { editMaterialId: id };
    mocks.dbReads[`tests/${id}`] = { id, ownerId: 'teacher-1', engine: 'listening-v2', title: 'Listening draft' };

    renderTeacherLobbyWithToasts();

    await waitFor(() => expect(mocks.navigateTo).toHaveBeenCalledWith(
      'TEACHER_LISTENING_V2_REVISE', { testId: id }, { force: true, replace: true },
    ));
    expect(mocks.navigateTo).not.toHaveBeenCalledWith('LOBBY', expect.anything(), expect.anything());
  });

  it('uses the owned canonical IELTS record for a Material Profile edit and consumes the intent', async () => {
    const id = 'profile-listening';
    const test = { id, ownerId: 'teacher-1', type: 'IELTS', skill: 'Listening', questions: [{ id: 'q1' }] };
    mocks.locationState = { editMaterialId: id };
    mocks.dbReads[`tests/${id}`] = test;

    renderTeacherLobbyWithToasts();

    await waitFor(() => expect(mocks.openEditTest).toHaveBeenCalledWith({ ...test, testType: 'IELTS' }));
    expect(mocks.navigateTo).toHaveBeenCalledWith(
      'LOBBY', {}, expect.objectContaining({ reason: 'teacher_material_profile_edit_handoff_consumed' }),
    );
  });

  it.each([
    ['unsafe/key', 'teacher-1', /material could not be identified/i],
    ['foreign-test', 'teacher-2', /do not have permission to edit/i],
  ])('rejects a Material Profile edit for %s before the editor opens', async (id, ownerId, message) => {
    mocks.locationState = { editMaterialId: id };
    mocks.dbReads[`tests/${id}`] = { id, ownerId, type: 'IELTS', skill: 'Listening', questions: [{ id: 'q1' }] };

    renderTeacherLobbyWithToasts();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(mocks.openEditTest).not.toHaveBeenCalled();
  });

  it('loads the full THCS test before opening its editor from a material summary', async () => {
    const user = userEvent.setup();
    const fullTest = {
      id: 'thcs-summary-1',
      testType: 'THCS-THPT',
      metadata: { title: 'Existing THCS test', duration: 45 },
      sections: [{ id: 'section-1', name: 'Reading', questions: [{ id: 'question-1' }] }],
      questionCount: 1,
    };
    mocks.tests = [{
      id: fullTest.id,
      testType: fullTest.testType,
      metadata: fullTest.metadata,
      questionCount: 1,
      ownerId: 'teacher-1',
      status: 'published',
      isComplete: true,
    }];
    mocks.loadThcsTest.mockResolvedValue({ success: true, data: fullTest });

    renderTeacherLobbyWithToasts();
    await user.click(within(await screen.findByTestId('material-list-row-thcs-summary-1')).getByRole('button', { name: 'Edit' }));

    await waitFor(() => expect(mocks.openEditThcsTest).toHaveBeenCalledWith(fullTest));
    expect(mocks.loadThcsTest).toHaveBeenCalledWith('thcs-summary-1');
  });

  it('keeps the THCS editor closed when its stored sections cannot be loaded', async () => {
    const user = userEvent.setup();
    mocks.tests = [{
      id: 'thcs-missing-sections',
      testType: 'THCS-THPT',
      metadata: { title: 'Incomplete THCS test' },
      questionCount: 40,
      ownerId: 'teacher-1',
      status: 'published',
      isComplete: true,
    }];
    mocks.loadThcsTest.mockResolvedValue({ success: true, data: { ...mocks.tests[0], sections: [] } });

    renderTeacherLobbyWithToasts();
    await user.click(within(await screen.findByTestId('material-list-row-thcs-missing-sections')).getByRole('button', { name: 'Edit' }));

    await screen.findByText('This test has no editable sections in its stored record.');
    expect(mocks.openEditThcsTest).not.toHaveBeenCalled();
  });

  it('opens standard homework modal for assignable IELTS materials with normalized contentRef', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'ielts-listening-1',
        title: 'IELTS Listening Practice',
        testType: 'IELTS',
        skill: 'Listening',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        deliveryProjectionReady: true,
        questions: [{ id: 'q1' }],
      },
    ];

    renderTeacherLobbyWithToasts();

    const row = await screen.findByTestId('material-list-row-ielts-listening-1');
    await user.click(within(row).getByRole('button', { name: 'Assign HW' }));

    expect(screen.getByRole('dialog', { name: /Create Homework Assignment/i })).toBeInTheDocument();
    expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
      preselectedMaterialId: 'ielts-listening-1',
      preselectedMaterialFilter: 'test',
      preselectedContentRef: expect.objectContaining({
        contentKind: 'ielts_listening',
        contentId: 'ielts-listening-1',
      }),
      createHomeworkAssignment: expect.any(Function),
    }));
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'assignHomework',
      expect.objectContaining({
        contentKind: 'ielts_listening',
        materialId: 'ielts-listening-1',
      }),
    );
  });

  it('surfaces single material delete failures in a toast', async () => {
    const user = userEvent.setup();
    mocks.deleteTest.mockRejectedValueOnce(new Error('Summary write failed'));
    mocks.tests = [
      {
        id: 'delete-failure-test',
        title: 'Delete Failure Test',
        testType: 'IELTS',
        skill: 'Reading',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        hasStudentSafeProjection: true,
      },
    ];

    renderTeacherLobbyWithToasts();

    const row = await screen.findByTestId('material-list-row-delete-failure-test');
    await user.click(await rowAction(user, row, 'Delete'));

    const deleteDialog = await screen.findByRole('dialog', { name: 'Delete test' });
    expect(deleteDialog).toHaveTextContent('Are you sure you want to delete "Delete Failure Test"?');
    expect(mocks.confirm).not.toHaveBeenCalled();
    await user.click(within(deleteDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.getByText('Summary write failed').closest('.toast-card')).toBeInTheDocument();
    });
    expect(mocks.deleteTest).toHaveBeenCalledWith(expect.objectContaining({ id: 'delete-failure-test' }));
  });

  it('assigns one selected My Content test from the bulk toolbar', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'ielts-listening-bulk',
        title: 'Bulk IELTS Listening',
        testType: 'IELTS',
        skill: 'Listening',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        deliveryProjectionReady: true,
        questions: [{ id: 'q1' }],
      },
    ];

    renderTeacherLobbyWithToasts();

    const row = await screen.findByTestId('material-list-row-ielts-listening-bulk');
    await user.click(row);

    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Assign homework' }));

    expect(screen.getByRole('dialog', { name: /Create Homework Assignment/i })).toBeInTheDocument();
    expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
      preselectedMaterialId: 'ielts-listening-bulk',
      preselectedContentRef: expect.objectContaining({
        contentKind: 'ielts_listening',
        contentId: 'ielts-listening-bulk',
      }),
    }));
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'assignSelectedMaterials',
      expect.objectContaining({ count: 1, materialKind: 'test' }),
    );
  });

  it('assigns multiple selected My Content materials one homework at a time', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'bulk-listening',
        title: 'Bulk Listening',
        testType: 'IELTS',
        skill: 'Listening',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        deliveryProjectionReady: true,
        questions: [{ id: 'q1' }],
      },
      {
        id: 'bulk-writing',
        title: 'Bulk Writing',
        testType: 'IELTS',
        skill: 'Writing',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        questions: [{ id: 'q1' }],
      },
    ];

    renderTeacherLobbyWithToasts();

    await user.click(await screen.findByTestId('material-list-row-bulk-listening'));
    await user.click(await screen.findByTestId('material-list-row-bulk-writing'));

    const assignButton = screen.getByRole('button', { name: 'Assign homework' });
    expect(assignButton).toBeEnabled();
    await user.click(assignButton);

    const firstProps = mocks.homeworkModalProps.at(-1);
    expect(firstProps).toEqual(expect.objectContaining({
      preselectedMaterialId: 'bulk-listening',
      onTargetConfirmed: expect.any(Function),
    }));
    firstProps.onTargetConfirmed({
      type: 'class',
      classId: 'class-1',
      className: 'IELTS Class',
    });
    firstProps.onConfigureNext({ materialId: 'bulk-listening', materialTitle: 'Bulk Listening' });

    await waitFor(() => {
      expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
        preselectedMaterialId: 'bulk-writing',
        preselectedTarget: expect.objectContaining({ classId: 'class-1' }),
        skipTargetSelection: true,
      }));
    });

    await mocks.homeworkModalProps.at(-1).onSubmitHomework({
      materialId: 'bulk-writing',
      materialTitle: 'Bulk Writing',
    });
    await user.click(screen.getByRole('button', { name: 'Homework success' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Create Homework Assignment/i })).not.toBeInTheDocument();
    });
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'assignSelectedMaterials',
      expect.objectContaining({ count: 2, materialKind: 'test' }),
    );
  });

  it.each([
    ['definite rejection', Object.assign(new Error('Rejected'), { status: 400 }), true],
    ['server failure', Object.assign(new Error('Unavailable'), { status: 500 }), false],
    ['network failure', new Error('Network error'), false],
  ])('handles %s without duplicating committed assignments or notices', async (_label, failure, retryable) => {
    const user = userEvent.setup();
    mocks.tests = ['a', 'b'].map((suffix) => ({
      id: `retry-thcs-${suffix}`,
      testType: 'THCS-THPT',
      ownerId: 'teacher-1',
      status: 'published',
      isComplete: true,
      metadata: { title: `Retry THCS ${suffix}`, gradeLevel: 10 },
      questions: [{ id: 'q1' }],
    }));
    mocks.createHomework.mockResolvedValueOnce('homework-a').mockRejectedValueOnce(failure)
      .mockResolvedValueOnce('homework-b');
    renderTeacherLobbyWithToasts();
    for (const suffix of ['a', 'b']) {
      await user.click(await screen.findByTestId(`material-list-row-retry-thcs-${suffix}`));
    }
    await user.click(screen.getByRole('button', { name: 'Assign homework' }));
    const first = { materialId: 'retry-thcs-a', materialType: 'thcs-test' };
    const second = { materialId: 'retry-thcs-b', materialType: 'thcs-test' };
    act(() => mocks.homeworkModalProps.at(-1).onConfigureNext(first));
    await waitFor(() => expect(mocks.homeworkModalProps.at(-1).preselectedMaterialId).toBe('retry-thcs-b'));
    const submit = mocks.homeworkModalProps.at(-1).onSubmitHomework;

    await act(async () => {
      await expect(submit(second)).rejects.toThrow(retryable ? 'Rejected' : 'could not be confirmed');
    });
    if (retryable) {
      await act(async () => {
        await expect(submit(second)).resolves.toBeUndefined();
      });
      expect(mocks.createHomework.mock.calls).toEqual([[first], [second], [second]]);
      expect(mocks.notifyCommitted.mock.calls).toEqual([
        [{ eventKind: 'thcs-homework-assigned', homeworkId: 'homework-a' }],
        [{ eventKind: 'thcs-homework-assigned', homeworkId: 'homework-b' }],
      ]);
    } else {
      await expect(submit(second)).rejects.toThrow('Check Homework');
      expect(mocks.createHomework.mock.calls).toEqual([[first], [second]]);
      expect(mocks.notifyCommitted).toHaveBeenCalledOnce();
      expect(mocks.notifyCommitted).toHaveBeenCalledWith({ eventKind: 'thcs-homework-assigned', homeworkId: 'homework-a' });
    }
  });

  it('keeps batch assignment success independent while serializing THCS notices', async () => {
    const user = userEvent.setup();
    let releaseFirstNotice;
    const firstNotice = new Promise((resolve) => {
      releaseFirstNotice = resolve;
    });
    mocks.tests = ['a', 'b'].map((suffix) => ({
      id: `queued-thcs-${suffix}`,
      testType: 'THCS-THPT',
      ownerId: 'teacher-1',
      status: 'published',
      isComplete: true,
      metadata: { title: `Queued THCS ${suffix}`, gradeLevel: 10 },
      questions: [{ id: 'q1' }],
    }));
    mocks.createHomework.mockResolvedValueOnce('homework-a').mockResolvedValueOnce('homework-b');
    mocks.notifyCommitted.mockImplementationOnce(() => firstNotice)
      .mockResolvedValueOnce({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });
    renderTeacherLobbyWithToasts();
    for (const suffix of ['a', 'b']) {
      await user.click(await screen.findByTestId(`material-list-row-queued-thcs-${suffix}`));
    }
    await user.click(screen.getByRole('button', { name: 'Assign homework' }));
    const first = { materialId: 'queued-thcs-a', materialType: 'thcs-test' };
    const second = { materialId: 'queued-thcs-b', materialType: 'thcs-test' };
    act(() => mocks.homeworkModalProps.at(-1).onConfigureNext(first));
    await waitFor(() => expect(mocks.homeworkModalProps.at(-1).preselectedMaterialId).toBe('queued-thcs-b'));

    await act(async () => {
      await mocks.homeworkModalProps.at(-1).onSubmitHomework(second);
    });
    await waitFor(() => expect(mocks.createHomework).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mocks.notifyCommitted).toHaveBeenCalledTimes(1));
    await act(async () => {
      await mocks.homeworkModalProps.at(-1).onSuccess();
    });
    expect(screen.getByText('Created 2 homework assignments.')).toBeInTheDocument();

    releaseFirstNotice({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });
    await waitFor(() => expect(mocks.notifyCommitted).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Some student homework notices could not be delivered.')).not.toBeInTheDocument();
  });

  it('warns once when serialized THCS notice delivery reports incomplete results', async () => {
    const user = userEvent.setup();
    mocks.tests = ['a', 'b'].map((suffix) => ({
      id: `warning-thcs-${suffix}`,
      testType: 'THCS-THPT',
      ownerId: 'teacher-1',
      status: 'published',
      isComplete: true,
      metadata: { title: `Warning THCS ${suffix}`, gradeLevel: 10 },
      questions: [{ id: 'q1' }],
    }));
    mocks.createHomework.mockResolvedValueOnce('homework-a').mockResolvedValueOnce('homework-b');
    mocks.notifyCommitted.mockResolvedValue({
      status: 'failed', delivered: 0, failed: 0, unknown: 0, unattempted: 1, code: 'notification_delivery_busy',
    });
    renderTeacherLobbyWithToasts();
    for (const suffix of ['a', 'b']) {
      await user.click(await screen.findByTestId(`material-list-row-warning-thcs-${suffix}`));
    }
    await user.click(screen.getByRole('button', { name: 'Assign homework' }));
    act(() => mocks.homeworkModalProps.at(-1).onConfigureNext({
      materialId: 'warning-thcs-a', materialType: 'thcs-test',
    }));
    await waitFor(() => expect(mocks.homeworkModalProps.at(-1).preselectedMaterialId).toBe('warning-thcs-b'));
    await act(async () => {
      await mocks.homeworkModalProps.at(-1).onSubmitHomework({
        materialId: 'warning-thcs-b', materialType: 'thcs-test',
      });
    });
    await waitFor(() => expect(mocks.notifyCommitted).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText('Some student homework notices could not be delivered.')).toHaveLength(1);
  });

  it('restores Material 1 saved draft on bulk Previous material and guards duplicate advance', async () => {
    const user = userEvent.setup();
    const dueOne = new Date('2027-02-10T16:59:00.000Z');
    const dueTwo = new Date('2027-02-15T16:59:00.000Z');
    mocks.tests = [
      {
        id: 'bulk-prev-1',
        title: 'Bulk Prev Test 1',
        testType: 'IELTS',
        skill: 'Listening',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        deliveryProjectionReady: true,
        questions: [{ id: 'q1' }],
      },
      {
        id: 'bulk-prev-2',
        title: 'Bulk Prev Test 2',
        testType: 'THCS-THPT',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        metadata: { title: 'Bulk Prev Test 2', gradeLevel: 10 },
        questions: [{ id: 'q1' }],
      },
    ];
    mocks.createHomework.mockResolvedValueOnce('hw-1').mockResolvedValueOnce('hw-2');

    renderTeacherLobbyWithToasts();
    await user.click(await screen.findByTestId('material-list-row-bulk-prev-1'));
    await user.click(await screen.findByTestId('material-list-row-bulk-prev-2'));
    await user.click(screen.getByRole('button', { name: 'Assign homework' }));

    const mat1Input = {
      materialId: 'bulk-prev-1',
      materialTitle: 'Bulk Prev Test 1',
      dueDate: dueOne,
      instructions: 'Read carefully for Test 1',
      config: { timerMinutes: 50, maxAttempts: 2, feedbackTiming: 'after_completion', lateSubmissionAllowed: false },
    };

    // Rapid duplicate advance from slot 0 should only advance once
    const firstModalProps = mocks.homeworkModalProps.at(-1);
    act(() => {
      firstModalProps.onConfigureNext(mat1Input);
      firstModalProps.onConfigureNext(mat1Input);
    });

    await waitFor(() => {
      expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
        preselectedMaterialId: 'bulk-prev-2',
        batchCurrentIndex: 1,
        initialDraft: expect.objectContaining({
          dueDate: dueOne,
          instructions: 'Read carefully for Test 1',
        }),
      }));
    });

    // Step back to Material 1 â€” its exact saved draft must be restored (NOT wiped)
    act(() => {
      mocks.homeworkModalProps.at(-1).onPreviousMaterial();
    });

    await waitFor(() => {
      expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
        preselectedMaterialId: 'bulk-prev-1',
        batchCurrentIndex: 0,
        initialDraft: expect.objectContaining({
          dueDate: dueOne,
          instructions: 'Read carefully for Test 1',
          config: expect.objectContaining({ timerMinutes: 50, maxAttempts: 2 }),
        }),
      }));
    });

    // Advance again with updated instructions, then submit slot 1 -> submits both in order without duplicates
    const updatedMat1Input = { ...mat1Input, instructions: 'Updated Test 1 note' };
    act(() => {
      mocks.homeworkModalProps.at(-1).onConfigureNext(updatedMat1Input);
    });

    await waitFor(() => {
      expect(mocks.homeworkModalProps.at(-1).preselectedMaterialId).toBe('bulk-prev-2');
    });

    await act(async () => {
      await mocks.homeworkModalProps.at(-1).onSubmitHomework({
        materialId: 'bulk-prev-2',
        materialTitle: 'Bulk Prev Test 2',
        dueDate: dueTwo,
        instructions: 'Listening note',
        config: { timerMinutes: 30, maxAttempts: 1, feedbackTiming: 'after_completion', lateSubmissionAllowed: false },
      });
    });

    expect(mocks.createHomework).toHaveBeenCalledTimes(2);
    expect(mocks.createHomework.mock.calls[0][0]).toEqual(expect.objectContaining({
      materialId: 'bulk-prev-1',
      instructions: 'Updated Test 1 note',
    }));
    expect(mocks.createHomework.mock.calls[1][0]).toEqual(expect.objectContaining({
      materialId: 'bulk-prev-2',
      instructions: 'Listening note',
    }));
  });

  it('enables mixed Listening and THCS batch assignment and advances into THCS settings', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'bulk-listening',
        title: 'Bulk Listening',
        testType: 'IELTS',
        skill: 'Listening',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        deliveryProjectionReady: true,
        questions: [{ id: 'q1' }],
      },
      {
        id: 'bulk-thcs-a',
        title: 'Bulk THCS A',
        testType: 'THCS-THPT',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        metadata: { title: 'Bulk THCS A', gradeLevel: 10 },
        questions: [{ id: 'q1' }],
      },
      {
        id: 'bulk-thcs-b',
        title: 'Bulk THCS B',
        testType: 'THCS-THPT',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        metadata: { title: 'Bulk THCS B', gradeLevel: 11 },
        questions: [{ id: 'q1' }],
      },
    ];

    renderTeacherLobbyWithToasts();

    for (const id of ['bulk-listening', 'bulk-thcs-a', 'bulk-thcs-b']) {
      await user.click(await screen.findByTestId(`material-list-row-${id}`));
    }

    const assignButton = screen.getByRole('button', { name: 'Assign homework' });
    expect(assignButton).toBeEnabled();
    await user.click(assignButton);

    const firstProps = mocks.homeworkModalProps.at(-1);
    expect(firstProps).toEqual(expect.objectContaining({
      preselectedMaterialId: 'bulk-listening',
      onTargetConfirmed: expect.any(Function),
      onConfigureNext: expect.any(Function),
    }));

    firstProps.onTargetConfirmed({ type: 'class', classId: 'class-1', className: 'IELTS Class' });
    await firstProps.onConfigureNext({ materialId: 'bulk-listening', materialTitle: 'Bulk Listening' });

    await waitFor(() => {
      expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
        preselectedMaterialId: 'bulk-thcs-a',
        preselectedMaterialFilter: 'thcs-test',
        preselectedTarget: expect.objectContaining({ classId: 'class-1' }),
        skipTargetSelection: true,
      }));
    });

    // Advancing from THCS A to fresh THCS B carries forward THCS policy while stripping versionKey
    act(() => {
      mocks.homeworkModalProps.at(-1).onConfigureNext({
        materialId: 'bulk-thcs-a',
        materialTitle: 'Bulk THCS A',
        materialType: 'thcs-test',
        thcsConfig: {
          lateSubmissionPolicy: 'penalty',
          penaltyPercent: 20,
          maxAttempts: 3,
          feedbackTiming: 'manual',
          pinToVersion: true,
          versionKey: 'v-a-only',
        },
      });
    });

    await waitFor(() => {
      expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
        preselectedMaterialId: 'bulk-thcs-b',
        initialDraft: expect.objectContaining({
          thcsConfig: expect.objectContaining({
            lateSubmissionPolicy: 'penalty',
            penaltyPercent: 20,
            maxAttempts: 3,
            feedbackTiming: 'manual',
            versionKey: undefined,
          }),
        }),
      }));
    });

    // Jumping directly back to slot 0 via onEditBatchItem preserves slot 2's in-progress draft
    act(() => {
      mocks.homeworkModalProps.at(-1).onEditBatchItem(0, {
        materialId: 'bulk-thcs-b',
        materialTitle: 'Bulk THCS B',
        materialType: 'thcs-test',
        instructions: 'Saved slot 2 draft',
      });
    });

    await waitFor(() => {
      expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
        preselectedMaterialId: 'bulk-listening',
        batchCurrentIndex: 0,
      }));
    });

    // Jumping back to slot 2 restores slot 2's saved draft
    act(() => {
      mocks.homeworkModalProps.at(-1).onEditBatchItem(2);
    });

    await waitFor(() => {
      expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
        preselectedMaterialId: 'bulk-thcs-b',
        batchCurrentIndex: 2,
        initialDraft: expect.objectContaining({
          instructions: 'Saved slot 2 draft',
        }),
      }));
    });
  });

  it('shows selected-material assignment toolbar on Public Library rows', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'public-thcs-bulk',
        testType: 'THCS-THPT',
        title: 'Public THCS Bulk',
        metadata: {
          title: 'Public THCS Bulk',
          gradeLevel: 10,
        },
        ownerId: 'teacher-2',
        isPublic: true,
        status: 'published',
        published: true,
        isComplete: true,
        questionCount: 20,
        questions: [{ id: 'q1' }],
      },
    ];

    renderTeacherLobbyWithToasts();

    await user.click(screen.getByRole('tab', { name: 'Public Library' }));
    const row = await screen.findByTestId('material-list-row-public-thcs-bulk');
    await user.click(row);

    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign homework' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Delete selected' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Assign homework' }));

    expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
      preselectedMaterialId: 'public-thcs-bulk',
      preselectedMaterialFilter: 'thcs-test',
      preselectedContentRef: expect.objectContaining({
        contentKind: 'thcs_test',
        contentId: 'public-thcs-bulk',
        title: 'Public THCS Bulk',
      }),
    }));
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'assignSelectedMaterials',
      expect.objectContaining({ count: 1, materialKind: 'test' }),
    );
  });

  it('deletes selected My Content tests from the bulk toolbar', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'delete-test-a',
        title: 'Delete Test A',
        testType: 'IELTS',
        skill: 'Reading',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        hasStudentSafeProjection: true,
      },
      {
        id: 'delete-test-b',
        title: 'Delete Test B',
        testType: 'IELTS',
        skill: 'Listening',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        deliveryProjectionReady: true,
      },
    ];

    renderTeacherLobbyWithToasts();

    const rowA = await screen.findByTestId('material-list-row-delete-test-a');
    const rowB = await screen.findByTestId('material-list-row-delete-test-b');
    await user.click(rowA);
    await user.click(rowB);

    await user.click(screen.getByRole('button', { name: 'Delete selected' }));

    const bulkDeleteDialog = await screen.findByRole('dialog', { name: 'Delete selected tests' });
    expect(bulkDeleteDialog).toHaveTextContent('Delete 2 selected tests? This cannot be undone.');
    expect(mocks.confirm).not.toHaveBeenCalled();
    await user.click(within(bulkDeleteDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(mocks.deleteTest).toHaveBeenCalledTimes(2);
    });
    expect(mocks.deleteTest).toHaveBeenCalledWith(expect.objectContaining({ id: 'delete-test-a' }));
    expect(mocks.deleteTest).toHaveBeenCalledWith(expect.objectContaining({ id: 'delete-test-b' }));
    expect(mocks.removeConfirmedTests).toHaveBeenCalledExactlyOnceWith(['delete-test-a', 'delete-test-b']);
    expect(mocks.refreshTests).toHaveBeenCalled();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'deleteSelectedMaterials',
      expect.objectContaining({ count: 2, materialKind: 'test' }),
    );
  });

  it('offers archive review modal instead of delete for selected Listening V2 tests', async () => {
    const user = userEvent.setup();
    mocks.tests = [{
      id: 'listening-v2-archive',
      title: 'Listening V2 Archive',
      testType: 'IELTS',
      skill: 'Listening',
      engine: 'listening-v2',
      ownerId: 'teacher-1',
      status: 'published',
      isComplete: true,
    }];
    renderTeacherLobbyWithToasts();

    await user.click(await screen.findByTestId('material-list-row-listening-v2-archive'));
    expect(screen.queryByRole('button', { name: 'Delete selected' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Review Listening V2 archive' }));

    expect(await screen.findByTestId('listening-v2-master-archive-modal')).toBeInTheDocument();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.deleteTest).not.toHaveBeenCalled();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'listening_v2_master_archive_opened',
      expect.objectContaining({ materialId: 'listening-v2-archive' }),
    );
  });

  it('separates simple test delete from Reading V2 master removal review in mixed selection', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'simple-delete-test',
        title: 'Simple Delete Test',
        testType: 'IELTS',
        skill: 'Listening',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        deliveryProjectionReady: true,
      },
      {
        id: 'reading-master-delete',
        materialId: 'reading-master-delete',
        title: 'Reading Master Delete',
        deliveryEngine: 'reading-v2',
        materialKind: 'full-test',
        compositionId: 'composition-reading-master-delete',
        testType: 'IELTS',
        skill: 'Reading',
        ownerId: 'teacher-1',
        status: 'published',
        isComplete: true,
        publishedSnapshotVersionId: 'snapshot-reading-master-delete',
        hasStudentSafeProjection: true,
        passageRefs: [
          {
            passageMaterialId: 'passage-linked',
            ownerId: 'teacher-1',
            title: 'Linked Passage',
          },
        ],
      },
    ];

    renderTeacherLobbyWithToasts();

    await user.click(await screen.findByTestId('material-list-row-simple-delete-test'));
    await user.click(await screen.findByTestId('material-list-row-reading-master-delete'));

    expect(screen.getByRole('button', { name: 'Delete simple selected' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review Reading V2 removal' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete simple selected' }));
    const simpleDeleteDialog = await screen.findByRole('dialog', { name: 'Delete test' });
    expect(simpleDeleteDialog).toHaveTextContent('Are you sure you want to delete "Simple Delete Test"?');
    expect(mocks.confirm).not.toHaveBeenCalled();
    await user.click(within(simpleDeleteDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(mocks.deleteTest).toHaveBeenCalledWith(expect.objectContaining({ id: 'simple-delete-test' }));
    });
    expect(mocks.deleteTest).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'reading-master-delete' }));

    await user.click(screen.getByRole('button', { name: 'Review Reading V2 removal' }));

    expect(await screen.findByRole('dialog', { name: 'Remove Reading V2 master?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove master only' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove master and linked passages' })).toBeInTheDocument();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'master_delete_requested',
      expect.objectContaining({ source: 'teacher_materials_selection_toolbar' }),
    );
  });

  it('blocks Assign HW for retired owned My Content IELTS Reading enriched with student-safe projection metadata', async () => {
    mocks.tests = [
      {
        id: 'ielts-reading-owned',
        title: 'Owned IELTS Reading',
        testType: 'IELTS',
        skill: 'Reading',
        ownerId: 'teacher-1',
        isPublic: false,
        status: 'published',
        isComplete: true,
        questionCount: 40,
        // Shape produced by getTeacherOwnedTests after student_safe_tests enrichment.
        hasStudentSafeProjection: true,
        metadata: { hasStudentSafeProjection: true },
      },
    ];

    render(<TeacherLobbyPage />);

    const row = await screen.findByTestId('material-list-row-ielts-reading-owned');
    expect(within(row).queryByRole('button', { name: 'Assign HW' })).not.toBeInTheDocument();
  });

  it('shows Assign HW for owned My Content IELTS Listening enriched with student-safe projection metadata', async () => {
    mocks.tests = [
      {
        id: 'ielts-listening-owned',
        title: 'Owned IELTS Listening',
        testType: 'IELTS',
        skill: 'Listening',
        ownerId: 'teacher-1',
        isPublic: false,
        status: 'published',
        isComplete: true,
        questionCount: 10,
        deliveryProjectionReady: true,
        metadata: { deliveryProjectionReady: true },
      },
    ];

    render(<TeacherLobbyPage />);

    const row = await screen.findByTestId('material-list-row-ielts-listening-owned');
    expect(within(row).getByRole('button', { name: 'Assign HW' })).toBeInTheDocument();
  });

  it('keeps retired thin Reading blocked while retained Listening remains assignable', async () => {
    mocks.tests = [
      {
        id: 'reading-thin-owned',
        title: 'Thin Owned Reading',
        skill: 'Reading',
        ownerId: 'teacher-1',
        isPublic: false,
        status: 'published',
        isComplete: true,
        questionCount: 40,
        hasStudentSafeProjection: true,
      },
      {
        id: 'listening-thin-owned',
        title: 'Thin Owned Listening',
        skill: 'Listening',
        ownerId: 'teacher-1',
        isPublic: false,
        status: 'published',
        isComplete: true,
        questionCount: 10,
        deliveryProjectionReady: true,
      },
    ];

    render(<TeacherLobbyPage />);

    const readingRow = await screen.findByTestId('material-list-row-reading-thin-owned');
    expect(within(readingRow).queryByRole('button', { name: 'Assign HW' })).not.toBeInTheDocument();

    const listeningRow = await screen.findByTestId('material-list-row-listening-thin-owned');
    expect(within(listeningRow).getByRole('button', { name: 'Assign HW' })).toBeInTheDocument();
  });

  it('shows Assign HW for owned My Content Reading V2 IELTS Reading enriched from its namespaced projection', async () => {
    mocks.tests = [
      {
        id: 'reading-v2-owned',
        materialId: 'reading-v2-owned',
        title: 'Owned Reading V2',
        testType: 'IELTS',
        skill: 'Reading',
        deliveryEngine: 'reading-v2',
        materialKind: 'full-test',
        ownerId: 'teacher-1',
        isPublic: false,
        status: 'published',
        questionCount: 40,
        publishedSnapshotVersionId: 'snapshot-owned',
        hasStudentSafeProjection: true,
        deliveryProjectionReady: true,
        studentSafeProjectionReady: true,
        passageRefCount: 3,
        metadata: {
          materialKind: 'full-test',
          publishedSnapshotVersionId: 'snapshot-owned',
          hasStudentSafeProjection: true,
          deliveryProjectionReady: true,
          studentSafeProjectionReady: true,
          passageRefCount: 3,
        },
      },
    ];

    render(<TeacherLobbyPage />);

    const row = await screen.findByTestId('material-list-row-reading-v2-owned');
    expect(within(row).getByRole('button', { name: 'Assign HW' })).toBeInTheDocument();
  });

  it('hides Assign HW for owned My Content IELTS Reading/Listening without a student-safe projection', async () => {
    mocks.tests = [
      {
        id: 'ielts-reading-unsafe',
        title: 'Unsafe Owned Reading',
        testType: 'IELTS',
        skill: 'Reading',
        ownerId: 'teacher-1',
        isPublic: false,
        status: 'published',
        isComplete: true,
        questionCount: 40,
        metadata: {},
      },
      {
        id: 'ielts-listening-unsafe',
        title: 'Unsafe Owned Listening',
        testType: 'IELTS',
        skill: 'Listening',
        ownerId: 'teacher-1',
        isPublic: false,
        status: 'published',
        isComplete: true,
        questionCount: 10,
        metadata: {},
      },
    ];

    render(<TeacherLobbyPage />);

    await screen.findByTestId('material-list-row-ielts-reading-unsafe');

    const readingRow = screen.getByTestId('material-list-row-ielts-reading-unsafe');
    expect(within(readingRow).queryByRole('button', { name: 'Assign HW' })).not.toBeInTheDocument();

    const listeningRow = screen.getByTestId('material-list-row-ielts-listening-unsafe');
    expect(within(listeningRow).queryByRole('button', { name: 'Assign HW' })).not.toBeInTheDocument();
  });

  it('starts THCS live sessions and opens Homework from the public Use as-is dialog', async () => {
    const user = userEvent.setup();
    mocks.tests = [{
      id: 'public-thcs-1',
      testType: 'THCS-THPT',
      title: 'Public THCS Practice',
      metadata: {
        title: 'Public THCS Practice',
        gradeLevel: 10,
      },
      ownerId: 'teacher-2',
      isPublic: true,
      status: 'published',
      published: true,
      isComplete: true,
      questionCount: 20,
      questions: [{ id: 'q1' }],
    }];

    renderTeacherLobbyWithToasts();
    await user.click(screen.getByRole('tab', { name: 'Public Library' }));
    const row = await screen.findByTestId('material-list-row-public-thcs-1');
    await user.click(await rowAction(user, row, 'Use as-is'));

    const useAsIs = screen.getByRole('dialog', { name: 'Use Test As-Is' });
    await user.click(within(useAsIs).getByRole('button', { name: 'Start Live Session' }));
    expect(useAsIs).not.toBeInTheDocument();
    const chooser = screen.getByRole('dialog', { name: 'Start Session' });
    await user.selectOptions(within(chooser).getByLabelText('Select Class'), 'class-1');
    await user.click(within(chooser).getByRole('button', { name: 'Start Session' }));
    expect(mocks.createSession).toHaveBeenCalledWith({
      testId: 'public-thcs-1', mode: 'test', classId: 'class-1', createdBy: 'teacher-1',
    });

    await user.click(await rowAction(user, row, 'Use as-is'));
    await user.click(within(screen.getByRole('dialog', { name: 'Use Test As-Is' })).getByRole('button', { name: 'Assign as Homework' }));
    expect(screen.queryByRole('dialog', { name: 'Use Test As-Is' })).not.toBeInTheDocument();
    expect(mocks.homeworkModalProps.at(-1)).toEqual(expect.objectContaining({
      preselectedMaterialId: 'public-thcs-1',
      preselectedMaterialFilter: 'thcs-test',
      preselectedContentRef: expect.objectContaining({
        contentKind: 'thcs_test',
        contentId: 'public-thcs-1',
        title: 'Public THCS Practice',
      }),
    }));
  });

  it('keeps the unified TeacherHeader attached to the workspace shell', () => {
    const { container } = render(<TeacherLobbyPage />);
    const workspace = container.querySelector('.teacher-materials-layout');
    const teacherHeader = screen.getByTestId('teacher-header');

    expect(workspace.firstElementChild).toBe(teacherHeader);
    expect(teacherHeader.nextElementSibling?.tagName).toBe('MAIN');
  });

  it('renders the Test Type shelf above the attached tabs and catalog search', () => {
    const { container } = render(<TeacherLobbyPage />);
    const stage = container.querySelector('.teacher-materials-stage');
    const shelf = stage.querySelector('.book-shelf-section');
    const catalog = within(stage).getByRole('region', { name: 'Materials catalog' });
    const tabs = within(catalog).getByRole('tablist', { name: 'Teacher lobby content tabs' });
    const search = catalog.querySelector('.teacher-materials-controls');

    expect(stage).toHaveAttribute('data-browse', 'false');
    expect(shelf.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tabs.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('surfaces a route notice when disabled Book editor navigation redirects back to Materials', () => {
    mocks.locationState = { teacherMaterialsNotice: 'book-editor-disabled' };

    renderTeacherLobbyWithToasts();

    expect(screen.getByText('Book editing is disabled for this rollout.')).toHaveAttribute('role', 'status');
  });

  it('opens published Reading V2 master rows in the master edit modal, not full-test Studio', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'material-v2',
        materialId: 'material-v2',
        deliveryEngine: 'reading-v2',
        ownerId: 'teacher-1',
        title: 'Published Reading V2',
        materialKind: 'reading-v2-full-test-composition',
        state: 'published',
        compositionId: 'composition-v2',
        publishedVersionId: 'composition-version-v2',
      },
    ];

    renderTeacherLobbyWithToasts();

    expect(screen.getByTestId('material-list-row-material-v2')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create Reading V2' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import Reading V2' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Reading V2 Studio modal adapter' })).not.toBeInTheDocument();

    await user.click(within(screen.getByTestId('material-list-row-material-v2')).getByRole('button', { name: 'Edit' }));

    expect(mocks.openEditTest).not.toHaveBeenCalled();
    expect(mocks.navigateTo).not.toHaveBeenCalledWith(
      'TEACHER_READING_V2_REVISE',
      expect.anything(),
      expect.anything()
    );
    expect(screen.getByRole('dialog', { name: /edit reading v2 master/i })).toBeInTheDocument();
    expect(mocks.masterModalProps.at(-1)).toEqual(expect.objectContaining({
      open: true,
      mode: 'published',
      master: expect.objectContaining({
        materialId: 'material-v2',
        compositionId: 'composition-v2',
        publishedVersionId: 'composition-version-v2',
      }),
    }));
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'reading_v2_master_edit_opened',
      expect.objectContaining({
        source: 'teacher_lobby_test_card',
        testId: 'material-v2',
      })
    );

    await user.click(await rowAction(user, screen.getByTestId('material-list-row-material-v2'), 'Start Test'));

    expect(screen.getByRole('dialog', { name: 'Start Session' })).toBeInTheDocument();
  });

  it('hydrates published Reading V2 master references from canonical composition before opening the edit modal', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'material-v2',
        materialId: 'material-v2',
        deliveryEngine: 'reading-v2',
        ownerId: 'teacher-1',
        title: 'Published Reading V2',
        materialKind: 'reading-v2-full-test-composition',
        state: 'published',
        compositionId: 'composition-v2',
        publishedVersionId: 'composition-version-v2',
        questionCount: 27,
      },
    ];
    mocks.dbReads[readingV2StoragePaths.fullTestCompositions('composition-v2')] = {
      compositionId: 'composition-v2',
      testMaterialId: 'material-v2',
      title: 'Published Reading V2',
      ownerId: 'teacher-1',
      visibility: 'private',
      publishedVersionId: 'composition-version-v2',
      passageRefs: [
        {
          refId: 'ref-a',
          passageMaterialId: 'passage-a',
          snapshotVersionId: 'snapshot-a',
          titleSnapshot: 'Passage A',
          questionCountSnapshot: 13,
          order: 1,
        },
        {
          refId: 'ref-b',
          passageMaterialId: 'passage-b',
          snapshotVersionId: 'snapshot-b',
          titleSnapshot: 'Passage B',
          questionCountSnapshot: 14,
          order: 2,
        },
      ],
    };

    renderTeacherLobbyWithToasts();

    await user.click(within(screen.getByTestId('material-list-row-material-v2')).getByRole('button', { name: 'Edit' }));

    await waitFor(() => {
      expect(mocks.masterModalProps.at(-1)?.master?.passageRefs).toHaveLength(2);
    });
    expect(mocks.masterModalProps.at(-1).master).toEqual(expect.objectContaining({
      compositionId: 'composition-v2',
      testMaterialId: 'material-v2',
      passageRefs: [
        expect.objectContaining({ passageMaterialId: 'passage-a', titleSnapshot: 'Passage A' }),
        expect.objectContaining({ passageMaterialId: 'passage-b', titleSnapshot: 'Passage B' }),
      ],
    }));

    const onRestored = vi.fn();
    act(() => {
      mocks.masterModalProps.at(-1).onRestoreBrokenSource({
        passageMaterialId: 'passage-a',
        snapshotVersionId: 'snapshot-a',
        titleSnapshot: 'Passage A',
        ownerId: 'teacher-1',
      }, onRestored);
    });

    const restoreReview = screen.getByRole('dialog', { name: 'Restore Reading Passage' });
    expect(restoreReview).toHaveTextContent('Passage A');
    await user.click(within(restoreReview).getByRole('button', { name: 'Cancel' }));
    expect(restoreReview).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Edit Reading V2 master' })).toBeInTheDocument();
    expect(onRestored).not.toHaveBeenCalled();

    const sourcePath = readingV2StoragePaths.readingPassageMaterials('passage-a');
    const metadataPath = readingV2StoragePaths.materialMetadata('passage-a');
    mocks.dbReads[sourcePath] = {
      ownerId: 'teacher-1', passageMaterialId: 'passage-a', state: 'archived',
      currentSnapshotVersionId: 'snapshot-a-v2', materialRevision: 3, title: 'Passage A republished',
    };
    mocks.dbReads[metadataPath] = {
      ownerId: 'teacher-1', materialId: 'passage-a', materialKind: 'reading-passage', state: 'archived',
      publishedSnapshotVersionId: 'snapshot-a-v2', materialRevision: 3, title: 'Passage A republished',
    };
    mocks.dbReads[readingV2StoragePaths.readingPassageMaterialVersions('passage-a', 'snapshot-a-v2')] = {
      ...mocks.dbReads[sourcePath], state: 'published',
    };
    mocks.dbReads[readingV2StoragePaths.studentSafeTests('passage-a', 'snapshot-a-v2')] = {
      ownerId: 'teacher-1', materialId: 'passage-a', projectionKind: 'student-safe',
      sourceSnapshotVersionId: 'snapshot-a-v2',
    };

    act(() => {
      mocks.masterModalProps.at(-1).onRestoreBrokenSource({
        passageMaterialId: 'passage-a', snapshotVersionId: 'snapshot-a',
        titleSnapshot: 'Passage A', ownerId: 'teacher-1', reason: 'archived',
      }, onRestored);
    });
    const confirmRestore = within(screen.getByRole('dialog', { name: 'Restore Reading Passage' }))
      .getByRole('button', { name: 'Restore as Private' });
    mocks.failedDatabaseUpdatePath = `${sourcePath}/state`;
    await user.click(confirmRestore);
    expect(await screen.findAllByText('Failed to restore Reading Passage.')).not.toHaveLength(0);
    expect(onRestored).not.toHaveBeenCalled();
    expect(mocks.dbReads[sourcePath].state).toBe('archived');

    mocks.failedDatabaseUpdatePath = null;
    await user.click(confirmRestore);
    await waitFor(() => {
      expect(mocks.dbWrites).toContainEqual({ path: `${sourcePath}/state`, value: 'published' });
      expect(onRestored).toHaveBeenCalledTimes(1);
    });
    expect(mocks.dbWrites).toContainEqual(expect.objectContaining({
      path: expect.stringMatching(/^reading_v2\/audit_events\/.*:reading_passage_restored:/),
      value: expect.objectContaining({ snapshotVersionId: 'snapshot-a-v2' }),
    }));
    expect(mocks.dbWrites.some(({ path }) => path.startsWith('reading_v2/full_test_compositions/'))).toBe(false);
    expect(mocks.masterModalProps.at(-1).master.passageRefs[0].snapshotVersionId).toBe('snapshot-a');
  });

  it('hydrates master refs from canonical metadata when the list row has no compositionId', async () => {
    const user = userEvent.setup();
    mocks.tests = [{
      id: 'material-v2',
      materialId: 'material-v2',
      deliveryEngine: 'reading-v2',
      ownerId: 'teacher-1',
      title: 'Published Reading V2',
      materialKind: 'full-test',
      publishedSnapshotVersionId: 'snapshot-version-v2',
      questionCount: 27,
      passageRefCount: 2,
    }];
    mocks.dbReads[readingV2StoragePaths.materialMetadata('material-v2')] = {
      materialId: 'material-v2',
      ownerId: 'teacher-1',
      deliveryEngine: 'reading-v2',
      materialKind: 'full-test',
      title: 'Published Reading V2',
      compositionId: 'canonical-composition-v2',
      publishedSnapshotVersionId: 'snapshot-version-v2',
    };
    mocks.dbReads[readingV2StoragePaths.fullTestCompositions('canonical-composition-v2')] = {
      compositionId: 'canonical-composition-v2',
      testMaterialId: 'material-v2',
      title: 'Published Reading V2',
      ownerId: 'teacher-1',
      visibility: 'public',
      publishedVersionId: 'snapshot-version-v2',
      passageRefs: [
        { refId: 'ref-a', passageMaterialId: 'passage-a', snapshotVersionId: 'snapshot-a', titleSnapshot: 'Passage A', questionCountSnapshot: 13, order: 1 },
        { refId: 'ref-b', passageMaterialId: 'passage-b', snapshotVersionId: 'snapshot-b', titleSnapshot: 'Passage B', questionCountSnapshot: 14, order: 2 },
      ],
    };

    renderTeacherLobbyWithToasts();
    await user.click(within(screen.getByTestId('material-list-row-material-v2')).getByRole('button', { name: 'Edit' }));

    await waitFor(() => {
      expect(mocks.masterModalProps.at(-1)?.master?.passageRefs).toHaveLength(2);
    });
    expect(mocks.masterModalProps.at(-1).master).toEqual(expect.objectContaining({
      compositionId: 'canonical-composition-v2',
      compositionLoadState: 'ready',
    }));
  });

  it('shows a shared toast after republishing a published Reading V2 master', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'material-v2',
        materialId: 'material-v2',
        deliveryEngine: 'reading-v2',
        ownerId: 'teacher-1',
        title: 'Published Reading V2',
        materialKind: 'reading-v2-full-test-composition',
        state: 'published',
        compositionId: 'composition-v2',
        publishedVersionId: 'composition-version-v2',
        questionCount: 13,
      },
    ];
    mocks.dbReads[readingV2StoragePaths.fullTestCompositions('composition-v2')] = {
      compositionId: 'composition-v2',
      testMaterialId: 'material-v2',
      title: 'Published Reading V2',
      ownerId: 'teacher-1',
      visibility: 'private',
      publishedVersionId: 'composition-version-v2',
      passageRefs: [
        {
          refId: 'ref-a',
          passageMaterialId: 'passage-a',
          materialId: 'passage-a',
          ownerId: 'teacher-1',
          snapshotVersionId: 'snapshot-a',
          currentVersionId: 'snapshot-a',
          titleSnapshot: 'Passage A',
          questionCountSnapshot: 13,
          visibility: 'private',
          testTypeIdsSnapshot: ['ielts'],
        },
      ],
    };
    mocks.dbReads[readingV2StoragePaths.publishedSnapshots('passage-a', 'snapshot-a')] =
      readingPassageSnapshotFor('passage-a', 'snapshot-a');

    seedPublishedComposition(mocks.dbReads[readingV2StoragePaths.fullTestCompositions('composition-v2')]);

    renderTeacherLobbyWithToasts();

    await user.click(within(screen.getByTestId('material-list-row-material-v2')).getByRole('button', { name: 'Edit' }));
    await waitFor(() => {
      expect(mocks.masterModalProps.at(-1)?.master?.passageRefs).toHaveLength(1);
    });

    await user.click(screen.getByRole('button', { name: 'Publish Master' }));

    await waitFor(() => {
      expect(screen.getByText('Published changes to "Published Reading V2". Visibility is now Private.').closest('.toast-card'))
        .toBeInTheDocument();
    });
  });

  it('derives stable extracted composition identity before hydrating published master references', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'material-v2',
        materialId: 'material-v2',
        deliveryEngine: 'reading-v2',
        ownerId: 'teacher-1',
        title: 'Published Reading V2',
        materialKind: 'full-test',
        publishedSnapshotVersionId: 'snapshot-v2',
        questionCount: 27,
      },
    ];
    mocks.dbReads[readingV2StoragePaths.fullTestCompositions('composition-material-v2')] = {
      compositionId: 'composition-material-v2',
      testMaterialId: 'material-v2',
      title: 'Published Reading V2',
      ownerId: 'teacher-1',
      visibility: 'private',
      publishedVersionId: 'snapshot-v2',
      passageRefs: [
        {
          refId: 'ref-a',
          passageMaterialId: 'passage-a',
          snapshotVersionId: 'snapshot-a',
          titleSnapshot: 'Passage A',
          questionCountSnapshot: 27,
          order: 1,
        },
      ],
    };

    renderTeacherLobbyWithToasts();

    await user.click(within(screen.getByTestId('material-list-row-material-v2')).getByRole('button', { name: 'Edit' }));

    await waitFor(() => {
      expect(mocks.masterModalProps.at(-1)?.master?.passageRefs).toHaveLength(1);
    });
    expect(mocks.masterModalProps.at(-1).master).toEqual(expect.objectContaining({
      compositionId: 'composition-material-v2',
      compositionLoadState: 'ready',
    }));
  });

  it('derives selected-passage composition identity from composition-backed material ids before edit and remove', async () => {
    const user = userEvent.setup();
    const compositionId = 'teacher-selected-teacher-1-public-passage-1-snapshot-1-2026-06-16t09-47-56-275z';
    const materialId = `composition-${compositionId}`;
    mocks.tests = [
      {
        id: materialId,
        materialId,
        deliveryEngine: 'reading-v2',
        ownerId: 'teacher-1',
        title: 'Selected Public Reading Passages',
        materialKind: 'full-test',
        state: 'published',
        visibility: 'public',
        testTypeIds: ['ielts'],
        publishedSnapshotVersionId: 'edit-teacher-selected-2026-06-16t09-48-08-141z',
        questionCount: 40,
      },
    ];
    mocks.dbReads[readingV2StoragePaths.fullTestCompositions(compositionId)] = {
      compositionId,
      testMaterialId: materialId,
      title: 'Selected Public Reading Passages',
      ownerId: 'teacher-1',
      visibility: 'public',
      testTypeIds: ['ielts'],
      updatedAt: '2026-06-16T09:48:08.141Z',
      publishedVersionId: 'edit-teacher-selected-2026-06-16t09-48-08-141z',
      passageRefs: [
        {
          refId: 'selected-passage-1',
          passageMaterialId: 'public-passage-1',
          materialId: 'public-passage-1',
          ownerId: 'other-teacher',
          titleSnapshot: 'Public Passage 1',
          snapshotVersionId: 'snapshot-1',
          currentVersionId: 'snapshot-1',
        },
        {
          refId: 'selected-passage-2',
          passageMaterialId: 'public-passage-2',
          materialId: 'public-passage-2',
          ownerId: 'other-teacher',
          titleSnapshot: 'Public Passage 2',
          snapshotVersionId: 'snapshot-2',
          currentVersionId: 'snapshot-2',
        },
        {
          refId: 'selected-passage-3',
          passageMaterialId: 'public-passage-3',
          materialId: 'public-passage-3',
          ownerId: 'other-teacher',
          titleSnapshot: 'Public Passage 3',
          snapshotVersionId: 'snapshot-3',
          currentVersionId: 'snapshot-3',
        },
      ],
    };

    seedPublishedComposition(mocks.dbReads[readingV2StoragePaths.fullTestCompositions(compositionId)]);

    renderTeacherLobbyWithToasts();

    await user.click(within(screen.getByTestId(`material-list-row-${materialId}`)).getByRole('button', { name: 'Edit' }));

    await waitFor(() => {
      expect(mocks.masterModalProps.at(-1)?.master?.passageRefs).toHaveLength(3);
    });
    expect(mocks.masterModalProps.at(-1).master).toEqual(expect.objectContaining({
      compositionId,
      testMaterialId: materialId,
      compositionLoadState: 'ready',
    }));

    await user.click(await rowAction(user, screen.getByTestId(`material-list-row-${materialId}`), 'Delete'));
    expect(screen.getByRole('dialog', { name: 'Remove Reading V2 master?' })).toHaveTextContent('3 linked Reading Passages');
    expect(within(screen.getByRole('dialog', { name: 'Remove Reading V2 master?' })).getByRole('button', { name: 'Remove master and linked passages' })).toBeDisabled();
    await user.click(within(screen.getByRole('dialog', { name: 'Remove Reading V2 master?' })).getByRole('button', { name: 'Remove master only' }));

    await waitFor(() => {
      expect(mocks.dbWrites).toEqual(expect.arrayContaining([
        {
          path: `${readingV2StoragePaths.fullTestCompositions(compositionId)}/state`,
          value: 'removed',
        },
        {
          path: `${readingV2StoragePaths.materialMetadata(materialId)}/state`,
          value: 'removed',
        },
        {
          path: `tests/${materialId}`,
          value: null,
        },
      ]));
    });
    expect(mocks.dbWrites.some((write) =>
      String(write.path).includes('composition-composition-') ||
      String(write.path).includes('public-passage-1/state')
    )).toBe(false);
    await waitFor(() => {
      expect(screen.getByText('Removed "Selected Public Reading Passages". Linked Reading Passages were kept.').closest('.toast-card'))
        .toBeInTheDocument();
    });
    expect(mocks.refreshTests).toHaveBeenCalled();
  });

  it('blocks retired Reading cards instead of opening the legacy editor', async () => {
    const user = userEvent.setup();
    const legacyReadingTest = {
      id: 'legacy-reading-1',
      testType: 'IELTS',
      skill: 'Reading',
      ownerId: 'teacher-1',
      title: 'Legacy Reading',
      questions: [{ number: 1, question: 'Question 1' }],
    };
    mocks.tests = [{ id: legacyReadingTest.id, testType: 'IELTS', skill: 'Reading', title: 'Legacy Reading' }];
    mocks.dbReads[`tests/${legacyReadingTest.id}`] = legacyReadingTest;

    renderTeacherLobbyWithToasts();

    await user.click(within(screen.getByTestId('material-list-row-legacy-reading-1')).getByRole('button', { name: 'Edit' }));

    await waitFor(() => expect(screen.getByText('This Reading material uses the retired editor. Open it from Reading V2.').closest('.toast-card')).toBeInTheDocument());
    expect(mocks.openEditTest).not.toHaveBeenCalled();
  });

  it('opens the PRD0054 master removal modal instead of the legacy delete confirmation for Reading V2 masters', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'master-1',
        materialId: 'master-1',
        compositionId: 'composition-master-1-snapshot-1',
        deliveryEngine: 'reading-v2',
        materialKind: 'full-test',
        title: 'IELTS Cambridge 10 - Test 02: Reading',
        ownerId: 'teacher-1',
        testType: 'IELTS',
        skill: 'Reading',
        publishedSnapshotVersionId: 'snapshot-1',
        publishedVersionId: 'snapshot-1',
        passageRefs: [
          {
            refId: 'ref-1',
            passageMaterialId: 'passage-1',
            materialId: 'passage-1',
            ownerId: 'teacher-1',
            titleSnapshot: 'Passage 1',
            snapshotVersionId: 'snapshot-1',
            currentVersionId: 'snapshot-1',
          },
        ],
      },
    ];

    renderTeacherLobbyWithToasts();
    const row = screen.getByTestId('material-list-row-master-1');
    await user.click(await rowAction(user, row, 'Delete'));

    expect(window.confirm).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: 'Remove Reading V2 master?' });
    expect(dialog).toHaveTextContent('IELTS Cambridge 10 - Test 02: Reading');
    expect(dialog).toHaveTextContent('1 linked Reading Passage');
    expect(within(dialog).getByRole('button', { name: 'Remove master only' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Remove master and linked passages' })).toBeInTheDocument();
  });

  it('soft-removes a Reading V2 master and writes audit without archiving linked passages when master-only is selected', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'master-1',
        materialId: 'master-1',
        compositionId: 'composition-master-1-snapshot-1',
        deliveryEngine: 'reading-v2',
        materialKind: 'full-test',
        title: 'IELTS Cambridge 10 - Test 02: Reading',
        ownerId: 'teacher-1',
        testType: 'IELTS',
        skill: 'Reading',
        testTypeIds: ['ielts'],
        visibility: 'private',
        updatedAt: '2026-06-14T12:29:04.355Z',
        publishedSnapshotVersionId: 'snapshot-1',
        publishedVersionId: 'snapshot-1',
        passageRefs: [
          {
            refId: 'ref-1',
            passageMaterialId: 'passage-1',
            materialId: 'passage-1',
            ownerId: 'teacher-1',
            titleSnapshot: 'Passage 1',
            snapshotVersionId: 'snapshot-1',
            currentVersionId: 'snapshot-1',
          },
        ],
      },
    ];

    seedPublishedComposition({ ...mocks.tests[0], testMaterialId: 'master-1', state: 'published' });

    renderTeacherLobbyWithToasts();
    await user.click(await rowAction(user, screen.getByTestId('material-list-row-master-1'), 'Delete'));
    await user.click(within(screen.getByRole('dialog', { name: 'Remove Reading V2 master?' })).getByRole('button', { name: 'Remove master only' }));

    await waitFor(() => {
      expect(mocks.dbWrites).toEqual(expect.arrayContaining([
        {
          path: 'reading_v2/full_test_compositions/composition-master-1-snapshot-1/state',
          value: 'removed',
        },
        {
          path: 'reading_v2/material_metadata/master-1/state',
          value: 'removed',
        },
        {
          path: 'tests/master-1',
          value: null,
        },
      ]));
    });
    expect(mocks.dbWrites.some((write) => write.path === 'reading_v2/material_metadata/passage-1/state')).toBe(false);
    expect(mocks.dbWrites.some((write) => String(write.path).startsWith('reading_v2/audit_events/'))).toBe(true);
    await waitFor(() => {
      expect(screen.getByText('Removed "IELTS Cambridge 10 - Test 02: Reading". Linked Reading Passages were kept.').closest('.toast-card'))
        .toBeInTheDocument();
    });
    expect(mocks.refreshTests).toHaveBeenCalled();
  });

  it.each([
    ['archives owned linked Reading Passages with the master', 'success'],
    ['blocks linked Passage archive if the canonical master owner changed', 'wrong-owner'],
    ['retries a partial linked Reading Passage archive without repeating the first transition', 'retry'],
  ])('%s', async (_name, outcome) => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'master-1',
        materialId: 'master-1',
        compositionId: 'composition-master-1-snapshot-1',
        deliveryEngine: 'reading-v2',
        materialKind: 'full-test',
        title: 'IELTS Cambridge 10 - Test 02: Reading',
        ownerId: 'teacher-1',
        testType: 'IELTS',
        skill: 'Reading',
        testTypeIds: ['ielts'],
        visibility: 'private',
        updatedAt: '2026-06-14T12:29:04.355Z',
        publishedSnapshotVersionId: 'snapshot-1',
        publishedVersionId: 'snapshot-1',
        passageRefs: [
          {
            refId: 'ref-1',
            passageMaterialId: 'passage-1',
            materialId: 'passage-1',
            ownerId: 'teacher-1',
            titleSnapshot: 'Passage 1',
            title: 'Passage 1',
            snapshotVersionId: 'snapshot-1',
            currentVersionId: 'snapshot-1',
            questionCountSnapshot: 13,
            visibility: 'private',
            testTypeIdsSnapshot: ['ielts'],
          },
          {
            refId: 'ref-2',
            passageMaterialId: 'passage-2',
            materialId: 'passage-2',
            ownerId: 'teacher-1',
            titleSnapshot: 'Passage 2',
            title: 'Passage 2',
            snapshotVersionId: 'snapshot-1',
            currentVersionId: 'snapshot-1',
            questionCountSnapshot: 14,
            visibility: 'private',
            testTypeIdsSnapshot: ['ielts'],
          },
        ],
      },
    ];
    ['passage-1', 'passage-2'].forEach((passageId) => {
      seedPublishedPassage(passageId, 'snapshot-1');
    });

    seedPublishedComposition({ ...mocks.tests[0], testMaterialId: 'master-1', state: 'published' });

    if (outcome === 'wrong-owner') {
      mocks.dbReads[readingV2StoragePaths.materialMetadata('master-1')].ownerId = 'other-teacher';
    } else if (outcome === 'retry') {
      mocks.failedDatabaseUpdatePath = 'reading_v2/material_metadata/passage-2/state';
    }
    renderTeacherLobbyWithToasts();
    await user.click(await rowAction(user, screen.getByTestId('material-list-row-master-1'), 'Delete'));
    const dialog = screen.getByRole('dialog', { name: 'Remove Reading V2 master?' });
    await user.click(within(dialog).getByRole('checkbox', { name: /I understand/i }));
    await user.click(within(dialog).getByRole('button', { name: 'Remove master and linked passages' }));

    if (outcome === 'wrong-owner') {
      const notice = await within(dialog).findByText('Could not verify ownership of this Reading V2 master.');
      expect(notice).toBeInTheDocument();
      expect(mocks.dbWrites).toEqual([]);
      return;
    }

    if (outcome === 'retry') {
      await within(dialog).findByText(/1 linked Reading Passage\(s\) archived before master removal failed/);
      expect(mocks.dbReads[readingV2StoragePaths.materialMetadata('master-1')].state).toBe('published');
      expect(mocks.dbReads[readingV2StoragePaths.materialMetadata('passage-2')].state).toBe('published');
      mocks.failedDatabaseUpdatePath = null;
      await user.click(within(dialog).getByRole('button', { name: 'Remove master and linked passages' }));
    }

    await waitFor(() => {
      expect(mocks.dbWrites).toEqual(expect.arrayContaining([
        {
          path: 'reading_v2/material_metadata/passage-1/state',
          value: 'archived',
        },
        {
          path: 'reading_v2/material_metadata/passage-2/state',
          value: 'archived',
        },
        {
          path: 'material_catalog/material_indexes/by_owner/teacher-1/passage-1',
          value: null,
        },
      ]));
    });
    expect(mocks.dbWrites.some((write) => write.path === 'reading_v2/material_metadata/master-1/state' && write.value === 'removed')).toBe(true);
    expect(mocks.dbWrites.filter(({ value }) => (
      value?.action === 'reading_passage_archived' && value?.entityId === 'passage-1'
    ))).toHaveLength(1);
    expect(mocks.dbReads[readingV2StoragePaths.materialMetadata('passage-1')].materialRevision).toBe(2);
    const notice = outcome === 'retry'
      ? 'Removed "IELTS Cambridge 10 - Test 02: Reading". 1 linked Reading Passage was archived.'
      : 'Removed "IELTS Cambridge 10 - Test 02: Reading". 2 linked Reading Passages were archived.';
    expect((await screen.findByText(notice)).closest('.toast-card')).toBeInTheDocument();
  });

  it('blocks linked-passage master removal when any linked Reading Passage is not owner-owned', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'master-1',
        materialId: 'master-1',
        compositionId: 'composition-master-1-snapshot-1',
        deliveryEngine: 'reading-v2',
        materialKind: 'full-test',
        title: 'IELTS Cambridge 10 - Test 02: Reading',
        ownerId: 'teacher-1',
        testType: 'IELTS',
        skill: 'Reading',
        publishedSnapshotVersionId: 'snapshot-1',
        publishedVersionId: 'snapshot-1',
        passageRefs: [
          {
            refId: 'ref-1',
            passageMaterialId: 'passage-1',
            materialId: 'passage-1',
            ownerId: 'other-teacher',
            titleSnapshot: 'Public passage',
            snapshotVersionId: 'snapshot-1',
            currentVersionId: 'snapshot-1',
          },
        ],
      },
    ];

    renderTeacherLobbyWithToasts();
    await user.click(await rowAction(user, screen.getByTestId('material-list-row-master-1'), 'Delete'));

    const dialog = screen.getByRole('dialog', { name: 'Remove Reading V2 master?' });
    expect(dialog).toHaveTextContent('Linked passage removal is blocked because 1 passage is not owned by you.');
    expect(within(dialog).getByRole('button', { name: 'Remove master and linked passages' })).toBeDisabled();
  });

  it('keeps normal material browsing list-only and existing actions wired', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'legacy-reading-1',
        testType: 'IELTS',
        skill: 'Reading',
        ownerId: 'teacher-1',
        title: 'Legacy Reading',
        questionCount: 40,
      },
    ];

    render(<TeacherLobbyPage />);

    expect(screen.queryByRole('button', { name: 'List view' })).not.toBeInTheDocument();
    expect(screen.getByTestId('material-list-view')).toBeInTheDocument();
    expect(screen.getByTestId('material-list-row-legacy-reading-1')).toBeInTheDocument();

    await user.click(await rowAction(user, screen.getByTestId('material-list-row-legacy-reading-1'), 'Start Test'));
    const chooser = screen.getByRole('dialog', { name: 'Start Session' });
    await user.click(within(chooser).getByRole('button', { name: 'Start Session' }));
    expect(mocks.createSession).toHaveBeenCalledWith({
      testId: 'legacy-reading-1', mode: 'test', classId: null, createdBy: 'teacher-1',
    });
    expect(mocks.navigateTo).toHaveBeenCalledWith(
      'TEACHER_TEST_MONITOR', { sessionCode: 'LIVE01' }, expect.objectContaining({ reason: 'teacher_new_test_session' }),
    );
  });

  it('logs list-only Teacher Materials render diagnostics', async () => {
    mocks.tests = [
      {
        id: 'legacy-reading-1',
        testType: 'IELTS',
        skill: 'Reading',
        ownerId: 'teacher-1',
        title: 'Legacy Reading',
      },
    ];

    render(<TeacherLobbyPage />);

    await waitFor(() => {
      expect(mocks.logDiagnostic).toHaveBeenCalledWith(
          'grid_rendered',
        expect.objectContaining({ viewMode: 'list', visibleCount: 1 })
      );
    });
  });

  it('does not emit grid_rendered diagnostics for Reading Passage or Book tabs', async () => {
    const user = userEvent.setup();

    render(<TeacherLobbyPage />);

    await waitFor(() => {
      expect(mocks.logDiagnostic).toHaveBeenCalledWith(
        'grid_rendered',
        expect.objectContaining({ tab: 'my' }),
      );
    });

    mocks.logDiagnostic.mockClear();

    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));

    await waitFor(() => {
      expect(mocks.logDiagnostic).toHaveBeenCalledWith(
        'reading_passage_list_succeeded',
        expect.objectContaining({ scope: 'private', count: 0 }),
      );
    });

    expect(mocks.logDiagnostic.mock.calls.some(([event]) => event === 'grid_rendered')).toBe(false);

    mocks.logDiagnostic.mockClear();

    await user.click(screen.getByRole('tab', { name: 'Book' }));

    await waitFor(() => {
      expect(mocks.logDiagnostic).toHaveBeenCalledWith(
        'book_list_succeeded',
        expect.objectContaining({ scope: 'private', count: 0 }),
      );
    });

    expect(mocks.logDiagnostic.mock.calls.some(([event]) => event === 'grid_rendered')).toBe(false);
  });

  it('tracks Section 17 tab and Test Type filter actions with exact snake_case names', async () => {
    const user = userEvent.setup();

    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Public Library' }));
    await user.click(screen.getByRole('button', { name: 'Filter materials by IELTS' }));
    await user.click(screen.getByRole('button', { name: 'Filter materials by IELTS' }));

    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_tab_changed',
      { from: 'my', to: 'public' },
    );
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_test_type_filter_selected',
      expect.objectContaining({ source: 'teacher_materials_test_type_block', testTypeId: 'ielts' }),
    );
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_test_type_filter_cleared',
      expect.objectContaining({ source: 'teacher_materials_test_type_block', testTypeId: null }),
    );
  });

  it('switches Book tab CTA to Create New Book and hides create CTA for Reading Passage tab', async () => {
    const user = userEvent.setup();

    render(<TeacherLobbyPage />);

    expect(screen.getByRole('button', { name: 'Create New Test' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Book' }));
    expect(screen.getByRole('button', { name: 'Create New Book' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));
    expect(screen.queryByRole('button', { name: /Create New/ })).not.toBeInTheDocument();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_tab_changed',
      expect.objectContaining({ to: 'book' }),
    );
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_tab_changed',
      expect.objectContaining({ to: 'reading-passage' }),
    );
  });

  it('keeps Reading Passage and Book visibility controls inside the search bar', async () => {
    const user = userEvent.setup();

    renderTeacherLobbyWithToasts();

    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));
    const readingSearchBar = screen.getByTestId('search-filter-bar');
    const readingVisibility = within(readingSearchBar).getByRole('group', { name: 'Reading Passage visibility' });

    expect(within(readingVisibility).getByRole('button', { name: 'Private' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(readingVisibility).getByRole('button', { name: 'Public' }));

    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'changeReadingPassageScope',
      expect.objectContaining({ scope: 'public', source: 'teacher_materials_reading_passage_tab' }),
    );

    await user.click(screen.getByRole('tab', { name: 'Book' }));
    const bookSearchBar = screen.getByTestId('search-filter-bar');
    const bookVisibility = within(bookSearchBar).getByRole('group', { name: 'Book visibility' });

    expect(within(bookVisibility).getByRole('button', { name: 'Private' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(bookVisibility).getByRole('button', { name: 'Public' }));

    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'changeBookScope',
      expect.objectContaining({ scope: 'public', source: 'teacher_materials_book_tab' }),
    );
  });

  it('opens the dedicated Book modal and keeps a pending-review creation in the owner catalog', async () => {
    const user = userEvent.setup();
    const createdBook = {
      id: 'book-ielts',
      bookId: 'book-ielts',
      bookMode: 'materials',
      ownerId: 'teacher-1',
      title: 'IELTS Reading Pack',
      authors: [],
      visibility: 'public-library-pending-review',
      status: 'draft-empty',
      testTypeIds: ['ielts'],
      testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
      tags: [],
      updatedAt: '2026-06-01T00:00:00.000Z',
      isOwner: true,
    };
    mocks.listTeacherBooks
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([createdBook]);
    mocks.createBookDraft.mockResolvedValue({
      ...createdBook,
      createdAt: '2026-06-01T00:00:00.000Z',
      createdBy: 'teacher-1',
      updatedBy: 'teacher-1',
    });
    mocks.readBook.mockResolvedValue({
      ...createdBook,
      createdAt: '2026-06-01T00:00:00.000Z',
      createdBy: 'teacher-1',
      updatedBy: 'teacher-1',
    });

    renderTeacherLobbyWithToasts();

    await user.click(screen.getByRole('tab', { name: 'Book' }));
    await user.click(screen.getByRole('button', { name: 'Public' }));
    await user.click(await screen.findByRole('button', { name: 'Create New Book' }));

    expect(screen.getByRole('dialog', { name: 'Create Book' })).toBeInTheDocument();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_book_create_opened',
      expect.objectContaining({ source: 'teacher_lobby_book_tab' }),
    );

    await user.click(screen.getByLabelText('Materials'));
    await user.type(screen.getByLabelText('Title'), 'IELTS Reading Pack');
    await user.click(screen.getByLabelText('IELTS'));
    await user.click(within(screen.getByRole('dialog', { name: 'Create Book' })).getByLabelText('Public'));
    await user.click(screen.getByRole('button', { name: 'Save Book' }));

    await waitFor(() => {
      expect(mocks.createBookDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          ownerId: 'teacher-1',
          title: 'IELTS Reading Pack',
          testTypeIds: ['ielts'],
          visibility: 'public-library-pending-review',
        }),
        expect.anything(),
        expect.objectContaining({
          actorId: 'teacher-1',
          actorRole: 'teacher',
        }),
      );
    });

    expect(await screen.findByTestId('material-list-row-book-ielts')).toBeInTheDocument();
    expect(mocks.listTeacherBooks).toHaveBeenLastCalledWith(expect.objectContaining({ scope: 'private' }), undefined);
    expect(await screen.findByRole('dialog', { name: 'IELTS Reading Pack' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Content' })).toBeInTheDocument();
    expect(screen.getByText('Created "IELTS Reading Pack".').closest('.toast-card')).toHaveAttribute('role', 'status');
    expect(screen.queryByTestId('legacy-lazy-component')).not.toBeInTheDocument();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_book_created',
      expect.objectContaining({ bookId: 'book-ielts' }),
    );
  });

  it('creates a PDF Book and continues into the guided PDF setup', async () => {
    const user = userEvent.setup();
    vi.stubEnv('VITE_BOOK_ASSEMBLY_WORKER_URL', 'https://assembly.example');
    const createdBook = {
      id: 'book-pdf',
      bookId: 'book-pdf',
      bookMode: 'pdf',
      ownerId: 'teacher-1',
      title: 'PDF Assembly Book',
      authors: [],
      visibility: 'private',
      status: 'draft-empty',
      testTypeIds: ['ielts'],
      testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
      tags: [],
      updatedAt: '2026-06-01T00:00:00.000Z',
      isOwner: true,
      bookRevision: 0,
      sourceSetRevision: 0,
    };
    mocks.listTeacherBooks
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([createdBook]);
    mocks.createBookDraft.mockResolvedValue({
      ...createdBook,
      createdAt: '2026-06-01T00:00:00.000Z',
      createdBy: 'teacher-1',
      updatedBy: 'teacher-1',
    });
    mocks.readBook.mockResolvedValue({
      ...createdBook,
      createdAt: '2026-06-01T00:00:00.000Z',
      createdBy: 'teacher-1',
      updatedBy: 'teacher-1',
    });

    renderTeacherLobbyWithToasts();

    await user.click(screen.getByRole('tab', { name: 'Book' }));
    await user.click(await screen.findByRole('button', { name: 'Create New Book' }));
    await user.click(screen.getByLabelText('PDF source'));
    expect(screen.getByText('Complete the required Book details below, then choose Save Book to open PDF Assembly.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Title'), 'PDF Assembly Book');
    await user.click(screen.getByLabelText('IELTS'));
    await user.click(screen.getByRole('button', { name: 'Save Book' }));

    await waitFor(() => {
      expect(mocks.createBookDraft).toHaveBeenCalledWith(
        expect.objectContaining({
          bookMode: 'pdf',
          ownerId: 'teacher-1',
          title: 'PDF Assembly Book',
          testTypeIds: ['ielts'],
        }),
        expect.anything(),
        expect.objectContaining({ actorId: 'teacher-1', actorRole: 'teacher' }),
      );
    });

    const dialog = await screen.findByRole('dialog', { name: 'PDF Assembly Book' });
    expect(dialog).toHaveAttribute('data-editor-intent', 'create');
    expect(within(dialog).getByRole('tablist', { name: 'PDF Book edit sections' })).toBeInTheDocument();
    expect(within(dialog).getByRole('tab', { name: 'PDF files' })).toHaveAttribute('aria-selected', 'true');
    expect(await within(dialog).findByRole('heading', { name: 'How will this Book use PDFs?' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /One complete PDF/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /Several component PDFs/ })).toBeInTheDocument();
  });

  it('keeps Book private/public scope inside the Book tab', async () => {
    const user = userEvent.setup();
    mocks.listTeacherBooks.mockResolvedValue([]);

    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Book' }));

    await waitFor(() => {
      expect(mocks.listTeacherBooks).toHaveBeenCalledWith(expect.objectContaining({
        teacherId: 'teacher-1',
        scope: 'private',
      }), undefined);
    });

    await user.click(screen.getByRole('button', { name: 'Public' }));

    await waitFor(() => {
      expect(mocks.listTeacherBooks).toHaveBeenCalledWith(expect.objectContaining({
        teacherId: 'teacher-1',
        scope: 'public',
      }), undefined);
    });

    expect(screen.getByRole('tablist', { name: 'Teacher lobby content tabs' })).toHaveAttribute('data-active-tab', 'book');
    expect(mocks.logDiagnostic).toHaveBeenCalledWith(
      'book_list_succeeded',
      expect.objectContaining({ scope: 'public', count: 0 }),
    );
  });

  it('appends the next Book page using its cursor', async () => {
    const user = userEvent.setup();
    const book = (id) => ({
      id, bookId: id, bookMode: 'materials', ownerId: 'teacher-1', title: id,
      visibility: 'private', status: 'draft-empty', testTypeIds: ['ielts'],
      tags: [], updatedAt: '2026-06-01T00:00:00.000Z', isOwner: true,
    });
    const cursor = { updatedAt: '2026-06-01T00:00:00.000Z', materialId: 'book-a' };
    mocks.listTeacherBooks
      .mockResolvedValueOnce({ rows: [book('book-a')], cursor, hasMore: true })
      .mockResolvedValueOnce({ rows: [book('book-b')], cursor: null, hasMore: false })
      .mockResolvedValueOnce({ rows: [book('book-b')], cursor: null, hasMore: false });

    render(<TeacherLobbyPage />);
    await user.click(screen.getByRole('tab', { name: 'Book' }));
    expect(await screen.findByTestId('material-list-row-book-a')).toBeInTheDocument();
    expect(screen.queryByText(/loaded - Recent first/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Search and filters cover loaded results/)).not.toBeInTheDocument();
    const results = screen.getByRole('region', { name: 'Materials results' });
    fireEvent.wheel(results, { deltaY: 100 });
    expect(await screen.findByTestId('material-list-row-book-b')).toBeInTheDocument();
    expect(screen.getByTestId('material-list-row-book-a')).toBeInTheDocument();
    const stage = document.querySelector('.teacher-materials-stage');
    expect(stage).toHaveAttribute('data-browse', 'true');
    const input = screen.getByLabelText('Search');
    await user.click(input);
    // Clicking an internal catalog control after focusing an empty search must NOT collapse 2-column browsing
    await user.click(screen.getByTestId('material-list-row-book-a'));
    expect(stage).toHaveAttribute('data-browse', 'true');
    expect(screen.getByTestId('material-list-row-book-b')).toBeInTheDocument();
    // Clicking outside both catalog and shelf with empty search resets to 1-column + first page
    await user.click(document.body);
    expect(stage).toHaveAttribute('data-browse', 'false');
    expect(screen.getByTestId('material-list-row-book-a')).toBeInTheDocument();
    expect(screen.queryByTestId('material-list-row-book-b')).not.toBeInTheDocument();

    // Scrolling down again after resetting re-loads page 2 and re-enters 2-column layout
    fireEvent.wheel(results, { deltaY: 100 });
    expect(await screen.findByTestId('material-list-row-book-b')).toBeInTheDocument();
    expect(stage).toHaveAttribute('data-browse', 'true');
    expect(mocks.listTeacherBooks).toHaveBeenLastCalledWith(expect.objectContaining({
      teacherId: 'teacher-1', scope: 'private',
    }), cursor);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('keeps selected Books and retries the same cursor after an append failure', async () => {
    const user = userEvent.setup();
    const book = {
      id: 'book-selected', bookId: 'book-selected', bookMode: 'materials', ownerId: 'teacher-1',
      title: 'Selected Book', visibility: 'private', status: 'draft-empty', testTypeIds: ['ielts'],
      tags: [], updatedAt: '2026-06-01T00:00:00.000Z', isOwner: true,
    };
    const cursor = { updatedAt: book.updatedAt, materialId: book.bookId };
    mocks.listTeacherBooks
      .mockResolvedValueOnce({ rows: [book], cursor, hasMore: true })
      .mockRejectedValueOnce(new Error('Continuation failed'))
      .mockResolvedValueOnce({ rows: [{ ...book, id: 'next-book', bookId: 'next-book' }], cursor: null, hasMore: false });

    renderTeacherLobbyWithToasts();
    const tab = screen.getByRole('tab', { name: 'Book' });
    await user.click(tab);
    const selected = await screen.findByRole('button', { name: 'Select Selected Book' });
    await user.click(selected);
    const results = screen.getByRole('region', { name: 'Materials results' });
    fireEvent.wheel(results, { deltaY: 100 });
    expect(await screen.findByText('Could not load more Books. Scroll down to retry.')).toBeInTheDocument();
    expect(selected).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(screen.queryByText(/Loading more/)).not.toBeInTheDocument());

    fireEvent.wheel(results, { deltaY: 100 });
    expect(await screen.findByTestId('material-list-row-next-book')).toBeInTheDocument();
    expect(selected).toHaveAttribute('aria-pressed', 'true');
    await user.click(tab);
    expect(screen.getByTestId('material-list-row-next-book')).toBeInTheDocument();
    expect(selected).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.listTeacherBooks.mock.calls.map(([, requested]) => requested)).toEqual([undefined, cursor, cursor]);
  });

  it('ignores a stale Book page after switching visibility scope', async () => {
    const user = userEvent.setup();
    let finishPrivate;
    mocks.listTeacherBooks
      .mockImplementationOnce(() => new Promise((resolve) => { finishPrivate = resolve; }))
      .mockResolvedValueOnce({
        rows: [{
          id: 'book-public', bookId: 'book-public', bookMode: 'materials', ownerId: 'teacher-2',
          title: 'Public Book', visibility: 'public', status: 'published', testTypeIds: ['ielts'],
          tags: [], updatedAt: '2026-06-02T00:00:00.000Z', isOwner: false,
        }],
        cursor: null, hasMore: false,
      });

    render(<TeacherLobbyPage />);
    await user.click(screen.getByRole('tab', { name: 'Book' }));
    await user.click(screen.getByRole('button', { name: 'Public' }));
    expect(await screen.findByTestId('material-list-row-book-public')).toBeInTheDocument();
    await act(async () => finishPrivate({ rows: [{ id: 'book-private', bookId: 'book-private', title: 'Private Book' }], cursor: null, hasMore: false }));
    expect(screen.queryByTestId('material-list-row-book-private')).not.toBeInTheDocument();
    expect(screen.getByTestId('material-list-row-book-public')).toBeInTheDocument();
  });

  it('opens Book cards in the Teacher Materials modal and omits whole-Book student actions', async () => {
    const user = userEvent.setup();
    mocks.readBook.mockResolvedValue({
      bookId: 'book-action',
      bookMode: 'materials',
      ownerId: 'teacher-1',
      title: 'Book Actions',
      authors: ['A. Nguyen'],
      publisher: 'Practice Press',
      visibility: 'private',
      status: 'draft-empty',
      testTypeIds: ['ielts'],
      tags: [],
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
      createdBy: 'teacher-1',
      updatedBy: 'teacher-1',
    });
    mocks.listTeacherBooks.mockResolvedValue([
      {
        id: 'book-action',
        bookId: 'book-action',
        ownerId: 'teacher-1',
        title: 'Book Actions',
        authors: ['A. Nguyen'],
        publisher: 'Practice Press',
        visibility: 'private',
        status: 'draft-empty',
        testTypeIds: ['ielts'],
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        tags: [],
        updatedAt: '2026-06-01T00:00:00.000Z',
        isOwner: true,
      },
    ]);
    mocks.dbReads['material_catalog/material_indexes/by_owner/teacher-1'] = {
      candidate: {
        materialId: 'passage-candidate',
        title: 'Candidate Reading Passage',
        materialKind: 'reading-passage',
        testTypeIds: ['ielts'],
        visibility: 'private',
        publishedSnapshotVersionId: 'snapshot-candidate',
      },
    };

    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Book' }));
    const card = await screen.findByTestId('material-list-row-book-action');

    expect(within(card).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Edit metadata' })).not.toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Archive' })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Start Test/i })).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Assign Homework/i })).not.toBeInTheDocument();
    expect(mocks.listBookNodes).not.toHaveBeenCalled();

    await user.click(within(card).getByRole('button', { name: 'Edit' }));

    expect(mocks.navigateTo).not.toHaveBeenCalledWith(
      'TEACHER_MATERIAL_BOOK',
      expect.anything(),
      expect.anything(),
    );
    const dialog = await screen.findByRole('dialog', { name: /Book Actions/i });
    expect(dialog).toBeInTheDocument();
    const modalTabRail = dialog.querySelector('.book-editor-modal__tabs');
    expect(modalTabRail).toHaveAttribute('role', 'tablist');
    expect(modalTabRail).toHaveAccessibleName('Book editor tabs');
    expect(within(modalTabRail).getAllByRole('tab').map((tab) => tab.textContent.trim())).toEqual([
      'Overview',
      'Content',
      'Settings',
    ]);
    expect(within(modalTabRail).getByRole('tab', { name: 'Content' })).toHaveAttribute('aria-selected', 'true');
    expect(within(modalTabRail).queryByRole('tab', { name: 'Assign' })).not.toBeInTheDocument();
    expect(dialog.querySelector('.book-editor-page__hero')).toBeNull();
    expect(dialog.querySelector('.book-editor-modal__status')).toBeNull();
    expect(dialog.querySelector('.book-editor-page__status-strip')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Add Section' }));
    await user.click(await within(dialog).findByRole('button', { name: 'Attach Candidate Reading Passage' }));

    expect(within(dialog).getByRole('button', { name: 'Assign selected' })).toBeInTheDocument();
    expect(screen.getAllByText('Whole-Book assignment is not available in V1.').length).toBe(1);

    await user.click(within(modalTabRail).getByRole('tab', { name: 'Settings' }));

    expect(screen.getByRole('tablist', { name: 'Teacher lobby content tabs' })).toHaveAttribute('data-active-tab', 'book');
    expect(within(modalTabRail).getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
    await user.click(within(modalTabRail).getByRole('tab', { name: 'Content' }));
    expect(screen.getByRole('tablist', { name: 'Teacher lobby content tabs' })).toHaveAttribute('data-active-tab', 'book');
    expect(within(modalTabRail).getByRole('tab', { name: 'Content' })).toHaveAttribute('aria-selected', 'true');

    await waitFor(() => {
      expect(mocks.listBookNodes).toHaveBeenCalledWith('book-action');
    });
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_book_editor_opened',
      expect.objectContaining({
        bookId: 'book-action',
        source: 'teacher_materials_book_card',
      }),
    );
  });

  it('opens a stored PDF Book card in the direct PDF editing workspace', async () => {
    const user = userEvent.setup();
    const pdfBook = {
      id: 'book-pdf',
      bookId: 'book-pdf',
      bookMode: 'pdf',
      ownerId: 'teacher-1',
      title: 'PDF Assembly Book',
      authors: ['A. Nguyen'],
      visibility: 'private',
      status: 'draft-empty',
      testTypeIds: ['ielts'],
      testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
      tags: [],
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
      createdBy: 'teacher-1',
      updatedBy: 'teacher-1',
      isOwner: true,
      sourceSet: {
        sourceStrategy: 'full_pdf',
        sources: [{ sourceKey: 'full', sourceVersionId: 'source-full', sourceOrder: 1 }],
      },
    };
    mocks.listTeacherBooks.mockResolvedValue([pdfBook]);
    mocks.readBook.mockResolvedValue(pdfBook);

    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Book' }));
    const card = await screen.findByTestId('material-list-row-book-pdf');
    await user.click(within(card).getByRole('button', { name: 'Edit' }));

    const dialog = await screen.findByRole('dialog', { name: 'PDF Assembly Book' });
    expect(dialog).toHaveAttribute('data-editor-intent', 'edit');
    expect(within(dialog).getByRole('tablist', { name: 'PDF Book edit sections' })).toBeInTheDocument();
    expect(within(dialog).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'PDF files',
      'Book outline',
      'Unit activities',
      'Page mapping',
      'Preview & publish',
      'Metadata',
      'Settings',
    ]);
    expect(within(dialog).getByRole('tab', { name: 'Book outline' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => {
      expect(mocks.listBookNodes).toHaveBeenCalledWith('book-pdf');
    });
    await user.click(within(dialog).getByRole('tab', { name: 'Metadata' }));
    expect(within(dialog).getByRole('tab', { name: 'Metadata' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).getByRole('button', { name: 'Save metadata' })).toBeInTheDocument();
  });

  it('archives selected Books from the bulk toolbar', async () => {
    const user = userEvent.setup();
    mocks.listTeacherBooks.mockResolvedValue([
      {
        id: 'book-bulk-archive',
        bookId: 'book-bulk-archive',
        ownerId: 'teacher-1',
        title: 'Bulk Archive Book',
        authors: [],
        visibility: 'private',
        status: 'draft-empty',
        testTypeIds: ['ielts'],
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        tags: [],
        updatedAt: '2026-06-01T00:00:00.000Z',
        isOwner: true,
      },
    ]);

    renderTeacherLobbyWithToasts();

    await user.click(screen.getByRole('tab', { name: 'Book' }));
    await user.click(await screen.findByRole('button', { name: 'Select Bulk Archive Book' }));
    await user.click(screen.getByRole('button', { name: 'Archive selected' }));

    const archiveDialog = await screen.findByRole('dialog', { name: 'Archive selected Books' });
    expect(archiveDialog).toHaveTextContent('Archive 1 selected Books?');
    expect(mocks.confirm).not.toHaveBeenCalled();
    await user.click(within(archiveDialog).getByRole('button', { name: 'Archive' }));

    await waitFor(() => {
      expect(mocks.updateBookMetadata).toHaveBeenCalledWith(
        'book-bulk-archive',
        { status: 'archived' },
        expect.any(Object),
        expect.any(Object),
      );
    });
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'archiveSelectedMaterials',
      expect.objectContaining({ count: 1, materialKind: 'book' }),
    );
  });

  it('disables Book editor opening when the Teacher Materials capability is off', async () => {
    const user = userEvent.setup();
    mocks.capabilities = {
      ...mocks.capabilities,
      canUseMaterialBookEditor: false,
    };
    mocks.listTeacherBooks.mockResolvedValue([
      {
        id: 'book-disabled',
        bookId: 'book-disabled',
        ownerId: 'teacher-1',
        title: 'Disabled Book',
        authors: ['A. Nguyen'],
        publisher: 'Practice Press',
        visibility: 'private',
        status: 'draft-empty',
        testTypeIds: ['ielts'],
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        tags: [],
        updatedAt: '2026-06-01T00:00:00.000Z',
        isOwner: true,
      },
    ]);

    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Book' }));
    const card = await screen.findByTestId('material-list-row-book-disabled');
    expect(screen.queryByRole('button', { name: 'Create New Book' })).not.toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Change mode' })).toBeDisabled();
    const openButton = within(card).getByRole('button', { name: 'Edit' });

    expect(openButton).toBeDisabled();
    expect(openButton).toHaveAttribute('title', 'Book editor is not available');

    await user.click(openButton);

    expect(screen.queryByRole('dialog', { name: /Disabled Book/i })).not.toBeInTheDocument();
    expect(mocks.listBookNodes).not.toHaveBeenCalled();
    expect(mocks.navigateTo).not.toHaveBeenCalledWith(
      'TEACHER_MATERIAL_BOOK',
      expect.anything(),
      expect.anything(),
    );
  });

  it('ignores legacy route state because stored mode dispatch owns direct Book routes', async () => {
    mocks.locationState = {
      teacherMaterialsOpenBookId: 'book-route',
      teacherMaterialsOpenBookSource: 'legacy-book-route',
    };
    mocks.listTeacherBooks.mockResolvedValue([
      {
        id: 'book-route',
        bookId: 'book-route',
        ownerId: 'teacher-1',
        title: 'Route Book',
        authors: ['A. Nguyen'],
        publisher: 'Practice Press',
        visibility: 'private',
        status: 'draft-empty',
        testTypeIds: ['ielts'],
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        tags: [],
        updatedAt: '2026-06-01T00:00:00.000Z',
        isOwner: true,
      },
    ]);

    render(<TeacherLobbyPage />);

    expect(await screen.findByRole('tab', { name: 'Book' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /Route Book/i })).not.toBeInTheDocument();
    expect(mocks.trackAction).not.toHaveBeenCalledWith(
      'openBook',
      expect.objectContaining({ source: 'legacy-book-route' }),
    );
    expect(mocks.navigateTo).not.toHaveBeenCalledWith(
      'LOBBY',
      {},
      expect.objectContaining({ reason: 'teacher_materials_book_route_state_consumed' }),
    );
  });

  it('uses live admin Test Type config for Teacher Materials blocks before falling back to defaults', async () => {
    mocks.dbReads['material_catalog/test_types'] = {
      det: {
        testTypeId: 'det',
        canonicalKey: 'DET',
        label: 'DET',
        shortLabel: 'DET',
        aliases: [],
        active: true,
        teacherSelectable: true,
        displayOrder: 1,
        defaultPinnedRank: 1,
        readingSourceOrderLabel: 'Passage',
        readingSourceOrderLabelPlural: 'Passages',
        logoAlt: 'DET logo',
        allowedMaterialKinds: ['full-test', 'reading-passage', 'book'],
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
        updatedBy: 'admin',
      },
      cambridge: {
        testTypeId: 'cambridge',
        canonicalKey: 'CAMBRIDGE',
        label: 'Cambridge',
        shortLabel: 'CAM',
        aliases: [],
        active: true,
        teacherSelectable: true,
        displayOrder: 2,
        defaultPinnedRank: 2,
        readingSourceOrderLabel: 'Test',
        readingSourceOrderLabelPlural: 'Tests',
        logoAlt: 'Cambridge logo',
        allowedMaterialKinds: ['full-test', 'reading-passage', 'book'],
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
        updatedBy: 'admin',
      },
    };

    render(<TeacherLobbyPage />);

    expect(await screen.findByRole('button', { name: /filter materials by DET/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /filter materials by Cambridge/i })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /filter materials by IELTS/i })).not.toBeInTheDocument();
    });
    expect(mocks.logDiagnostic).toHaveBeenCalledWith(
      'test_type_config_resolved',
      expect.objectContaining({
        source: 'live-admin-config',
        count: 2,
        fallbackUsed: false,
      }),
    );
  });

  it('filters materials from Test Type block body and clears when clicking the active block again', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'ielts-reading',
        ownerId: 'teacher-1',
        title: 'IELTS Reading',
        testTypeIds: ['ielts'],
      },
      {
        id: 'toeic-listening',
        ownerId: 'teacher-1',
        title: 'TOEIC Listening',
        testTypeIds: ['toeic'],
      },
    ];

    render(<TeacherLobbyPage />);

    expect(screen.getByTestId('material-list-row-ielts-reading')).toBeInTheDocument();
    expect(screen.getByTestId('material-list-row-toeic-listening')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /filter materials by IELTS/i }));

    expect(screen.getByTestId('material-list-row-ielts-reading')).toBeInTheDocument();
    expect(screen.queryByTestId('material-list-row-toeic-listening')).not.toBeInTheDocument();
    expect(screen.queryByText(/active test type/i)).not.toBeInTheDocument();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_test_type_filter_selected',
      expect.objectContaining({ source: 'teacher_materials_test_type_block', testTypeId: 'ielts' }),
    );

    await user.click(screen.getByRole('button', { name: /filter materials by IELTS/i }));

    expect(screen.getByTestId('material-list-row-ielts-reading')).toBeInTheDocument();
    expect(screen.getByTestId('material-list-row-toeic-listening')).toBeInTheDocument();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_test_type_filter_cleared',
      expect.objectContaining({ source: 'teacher_materials_test_type_block', testTypeId: null }),
    );
  });

  it('preserves search and active Test Type filter across tab changes with AND semantics', async () => {
    const user = userEvent.setup();
    mocks.tests = [
      {
        id: 'ielts-alpha',
        ownerId: 'teacher-1',
        title: 'Alpha IELTS',
        testTypeIds: ['ielts'],
      },
      {
        id: 'ielts-beta',
        ownerId: 'teacher-1',
        title: 'Beta IELTS',
        testTypeIds: ['ielts'],
      },
      {
        id: 'toeic-alpha',
        ownerId: 'teacher-1',
        title: 'Alpha TOEIC',
        testTypeIds: ['toeic'],
      },
    ];

    render(<TeacherLobbyPage />);

    await user.type(screen.getByLabelText('Search'), 'Alpha');
    await user.click(screen.getByRole('button', { name: /filter materials by IELTS/i }));

    expect(screen.getByTestId('material-list-row-ielts-alpha')).toBeInTheDocument();
    expect(screen.queryByTestId('material-list-row-ielts-beta')).not.toBeInTheDocument();
    expect(screen.queryByTestId('material-list-row-toeic-alpha')).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Public Library' }));

    expect(screen.getByLabelText('Search')).toHaveValue('Alpha');
    expect(screen.getByRole('button', { name: /filter materials by IELTS/i })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('material-list-row-ielts-alpha')).toBeInTheDocument();
    expect(screen.queryByTestId('material-list-row-toeic-alpha')).not.toBeInTheDocument();
  });

  it('leaves pin settings and the duplicate clear control out of Materials', async () => {
    const user = userEvent.setup();
    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('button', { name: 'Filter materials by IELTS' }));
    expect(screen.queryByRole('button', { name: 'Clear IELTS Test Type filter' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit pinned Test Types' })).not.toBeInTheDocument();
  });

  it('keeps Test Type logo controls mounted when opening Drafts', async () => {
    const user = userEvent.setup();
    mocks.drafts = [
      {
        id: 'draft-v2',
        draftId: 'draft-v2',
        deliveryEngine: 'reading-v2',
        metadata: { title: 'Reading V2 Draft' },
      },
    ];

    render(<TeacherLobbyPage />);

    const testTypeDock = screen.getByRole('region', { name: 'Test Type filters' });
    const tabDock = screen.getByRole('region', { name: 'Materials catalog' });

    await user.click(screen.getByRole('tab', { name: 'Drafts' }));

    expect(screen.getByRole('button', { name: /filter materials by IELTS/i })).toBeInTheDocument();
    expect(testTypeDock).not.toBeNull();
    expect(tabDock).not.toBeNull();
    expect(testTypeDock.compareDocumentPosition(tabDock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('material-list-row-draft-v2')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Reading V2 Studio modal adapter' })).not.toBeInTheDocument();
    expect(mocks.navigateTo).not.toHaveBeenCalled();
  });

  it('deletes selected Drafts from the bulk toolbar', async () => {
    const user = userEvent.setup();
    mocks.drafts = [
      {
        id: 'draft-bulk-delete',
        draftId: 'draft-bulk-delete',
        metadata: { title: 'Bulk Draft Delete' },
      },
    ];

    renderTeacherLobbyWithToasts();

    await user.click(screen.getByRole('tab', { name: 'Drafts' }));
    await user.click(await screen.findByRole('button', { name: 'Select Bulk Draft Delete' }));
    await user.click(screen.getByRole('button', { name: 'Delete selected' }));

    const bulkDraftDialog = await screen.findByRole('dialog', { name: 'Delete selected drafts' });
    expect(bulkDraftDialog).toHaveTextContent('Delete 1 selected draft? This cannot be undone.');
    expect(mocks.confirm).not.toHaveBeenCalled();
    await user.click(within(bulkDraftDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(mocks.deleteDraft).toHaveBeenCalledWith(expect.objectContaining({ id: 'draft-bulk-delete' }));
    });
    expect(mocks.refreshDrafts).toHaveBeenCalled();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'deleteSelectedMaterials',
      expect.objectContaining({ count: 1, materialKind: 'draft' }),
    );
    expect(await screen.findByText('Deleted 1 draft.')).toBeInTheDocument();
  });

  it('reports failed draft deletion without claiming success', async () => {
    const user = userEvent.setup();
    mocks.drafts = [{ id: 'draft-failed', metadata: { title: 'Unpublished draft' } }];
    mocks.deleteDraft.mockResolvedValue(false);
    renderTeacherLobbyWithToasts();

    await user.click(screen.getByRole('tab', { name: 'Drafts' }));
    await user.click(screen.getByRole('button', { name: 'Select Unpublished draft' }));
    await user.click(screen.getByRole('button', { name: 'Delete selected' }));

    const failedDraftDialog = await screen.findByRole('dialog', { name: 'Delete selected drafts' });
    await user.click(within(failedDraftDialog).getByRole('button', { name: 'Delete' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not delete selected drafts.');
    expect(screen.queryByText(/Deleted 1 draft\./)).not.toBeInTheDocument();
  });

  it('loads Reading Passage private scope by default and keeps scope separate from top-level public tab', async () => {
    const user = userEvent.setup();
    mocks.listReadingPassages.mockResolvedValueOnce([
      {
        id: 'passage-private',
        materialId: 'passage-private',
        ownerId: 'teacher-1',
        title: 'Private Passage',
        materialKind: 'reading-passage',
        questionCount: 10,
        durationMinutes: 18,
        updatedAt: '2026-05-12T00:00:00Z',
        visibility: 'private',
        isOwner: true,
        selectable: true,
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        sourceOrderDisplay: 'Passage 1',
        sourceFullTestTitle: 'Source Full Test',
        actions: [
          { key: 'edit', label: 'Edit' },
          { key: 'assign-homework', label: 'Assign homework' },
          { key: 'archive', label: 'Archive', ownerOnly: true },
        ],
      },
    ]).mockResolvedValueOnce([
      {
        id: 'passage-public',
        materialId: 'passage-public',
        ownerId: 'teacher-2',
        title: 'Public Passage',
        materialKind: 'reading-passage',
        questionCount: 8,
        durationMinutes: 14,
        updatedAt: '2026-05-13T00:00:00Z',
        visibility: 'public',
        isOwner: false,
        selectable: true,
        testTypes: [{ testTypeId: 'toeic', label: 'TOEIC', shortLabel: 'TOEIC', active: true }],
        sourceOrderDisplay: 'Part 2',
        actions: [
          { key: 'clone-reading-passage', label: 'Clone to my library' },
          { key: 'assign-homework', label: 'Assign homework' },
        ],
      },
    ]);

    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));

    expect(screen.getByRole('group', { name: 'Reading Passage visibility' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Private' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: /Create New/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Create New Reading Passage/i })).not.toBeInTheDocument();

    expect(await screen.findByTestId('material-list-row-passage-private')).toBeInTheDocument();
    expect(screen.getByText('Passage 1')).toBeInTheDocument();
    expect(screen.getByText('Source Full Test')).toBeInTheDocument();
    expect(within(screen.getByTestId('material-list-row-passage-private')).getByText('Private')).toBeInTheDocument();
    expect(mocks.listReadingPassages).toHaveBeenLastCalledWith(expect.objectContaining({
      teacherId: 'teacher-1',
      scope: 'private',
    }), undefined);

    await user.click(screen.getByRole('button', { name: 'Public' }));

    const publicRow = await screen.findByTestId('material-list-row-passage-public');
    expect(publicRow).toBeInTheDocument();
    expect(await rowAction(user, publicRow, 'Clone to my library')).toBeInTheDocument();
    expect(within(publicRow).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(within(publicRow).queryByRole('button', { name: 'Revise' })).not.toBeInTheDocument();
    expect(within(publicRow).queryByRole('button', { name: 'View' })).not.toBeInTheDocument();
    expect(within(publicRow).getByRole('button', { name: 'Assign homework' })).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: 'Teacher lobby content tabs' })).toHaveAttribute('data-active-tab', 'reading-passage');
    expect(mocks.listReadingPassages).toHaveBeenLastCalledWith(expect.objectContaining({
      teacherId: 'teacher-1',
      scope: 'public',
    }), undefined);
    expect(mocks.logDiagnostic).toHaveBeenCalledWith(
      'reading_passage_list_succeeded',
      expect.objectContaining({ scope: 'public', count: 1 }),
    );
  }, 30000);

  it('wires Reading Passage edit, remove-from-library confirmation, restore, and single assign actions', async () => {
    const user = userEvent.setup();
    mocks.listReadingPassages.mockImplementation(async ({ scope }) => (scope === 'private' ? [
      {
        id: 'passage-owner',
        materialId: 'passage-owner',
        ownerId: 'teacher-1',
        title: 'Owner Passage',
        materialKind: 'reading-passage',
        questionCount: 12,
        updatedAt: '2026-05-12T00:00:00Z',
        visibility: 'private',
        publishedSnapshotVersionId: 'snapshot-owner',
        sourceFullTestId: 'full-test-owner',
        testTypeIds: ['ielts'],
        masterRefCount: 1,
        bookRefCount: 1,
        activeHomeworkCount: 2,
        hasStudentSafeProjection: true,
        isOwner: true,
        selectable: true,
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        actions: [
          { key: 'edit', label: 'Edit' },
          { key: 'assign-homework', label: 'Assign homework' },
          { key: 'archive', label: 'Remove from library', ownerOnly: true },
        ],
      },
    ] : scope === 'archived' ? [
      {
        id: 'passage-owner',
        materialId: 'passage-owner',
        ownerId: 'teacher-1',
        title: 'Owner Passage',
        materialKind: 'reading-passage',
        questionCount: 12,
        updatedAt: '2026-05-12T00:00:00Z',
        visibility: 'private',
        scope: 'archived',
        archived: true,
        currentVersionId: 'snapshot-owner',
        publishedSnapshotVersionId: 'snapshot-owner',
        sourceFullTestId: 'full-test-owner',
        testTypeIds: ['ielts'],
        isOwner: true,
        selectable: false,
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        actions: [
          { key: 'view', label: 'View read-only' },
          { key: 'restore', label: 'Restore', ownerOnly: true },
        ],
      },
    ] : []));
    mocks.dbReads[readingV2StoragePaths.readingPassageMaterialVersions('passage-owner', 'snapshot-owner')] = {
      passageMaterialId: 'passage-owner', ownerId: 'teacher-1', currentSnapshotVersionId: 'snapshot-owner',
    };
    mocks.dbReads[readingV2StoragePaths.studentSafeTests('passage-owner', 'snapshot-owner')] = {
      materialId: 'passage-owner', ownerId: 'teacher-1', sourceSnapshotVersionId: 'snapshot-owner',
      projectionKind: 'student-safe',
    };
    mocks.dbReads[readingV2StoragePaths.materialMetadata('passage-owner')] = {
      materialId: 'passage-owner',
      ownerId: 'teacher-1',
      state: 'published',
    };
    mocks.dbReads[readingV2StoragePaths.readingPassageMaterials('passage-owner')] = {
      passageMaterialId: 'passage-owner',
      ownerId: 'teacher-1',
      state: 'published',
    };
    seedPublishedPassage('passage-owner', 'snapshot-owner');
    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));
    const row = await screen.findByTestId('material-list-row-passage-owner');

    expect(within(row).queryByRole('button', { name: 'Revise' })).not.toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    expect(mocks.navigateTo).toHaveBeenCalledWith(
      'TEACHER_READING_V2_REVISE',
      { materialId: 'passage-owner' },
      { reason: 'teacher_materials_edit_reading_passage' },
    );

    await user.click(within(row).getByRole('button', { name: 'Assign homework' }));
    const homeworkDialog = screen.getByRole('dialog', { name: /Create Homework Assignment/i });
    expect(homeworkDialog).toBeInTheDocument();
    expect(within(homeworkDialog).getAllByText('Owner Passage').length).toBeGreaterThan(0);
    expect(mocks.homeworkModalProps.at(-1).preselectedReadingPassage).toEqual(expect.objectContaining({
      materialId: 'passage-owner',
      title: 'Owner Passage',
    }));
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_reading_passage_assigned',
      expect.objectContaining({ materialId: 'passage-owner' }),
    );

    await user.click(await rowAction(user, row, 'Remove from library'));
    const archiveTrigger = within(row).getByRole('button', { name: 'Remove from library' });
    let archiveDialog = screen.getByRole('dialog', { name: 'Archive Reading Passage?' });
    expect(within(archiveDialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(within(archiveDialog).getByRole('button', { name: 'Cancel' }));
    expect(archiveDialog).not.toBeInTheDocument();
    expect(archiveTrigger).toHaveFocus();
    await user.click(await rowAction(user, row, 'Remove from library'));
    archiveDialog = screen.getByRole('dialog', { name: 'Archive Reading Passage?' });
    expect(archiveDialog).toHaveTextContent('1 affected master');
    expect(archiveDialog).toHaveTextContent('1 affected Book');
    expect(archiveDialog).toHaveTextContent('2 active assignment blockers');
    expect(archiveDialog).toHaveTextContent('Existing assigned work and saved results stay available from frozen snapshots.');
    expect(within(archiveDialog).getByRole('button', { name: 'Remove from library' })).toBeDisabled();

    await user.click(within(archiveDialog).getByRole('checkbox', { name: /I understand/i }));
    await user.click(await rowAction(user, archiveDialog, 'Remove from library'));

    await waitFor(() => {
      expect(mocks.dbWrites).toEqual(expect.arrayContaining([
        {
          path: 'reading_v2/material_metadata/passage-owner/state',
          value: 'archived',
        },
        {
          path: 'reading_v2/reading_passage_materials/passage-owner/state',
          value: 'archived',
        },
        {
          path: 'material_catalog/material_indexes/by_owner/teacher-1/passage-owner',
          value: null,
        },
      ]));
    });
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'reading_passage_removed_from_library',
      expect.objectContaining({ materialId: 'passage-owner' }),
    );
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_reading_passage_archived',
      expect.objectContaining({ materialId: 'passage-owner' }),
    );
    mocks.dbReads['material_catalog/material_archive_indexes/by_owner/teacher-1/reading-passage/passage-owner'] = {
      materialId: 'passage-owner',
      ownerId: 'teacher-1',
    };

    await user.click(screen.getByRole('button', { name: 'Archive' }));

    const archivedRow = await screen.findByTestId('material-list-row-passage-owner');
    await user.click(await rowAction(user, archivedRow, 'View read-only'));
    expect(mocks.navigateTo).toHaveBeenCalledWith(
      'TEACHER_READING_V2_REVISE',
      { materialId: 'passage-owner' },
      { reason: 'teacher_materials_open_reading_passage' },
    );
    await user.click(await rowAction(user, archivedRow, 'Restore'));
    let restoreDialog = screen.getByRole('dialog', { name: 'Restore Reading Passage' });
    expect(within(restoreDialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(within(restoreDialog).getByRole('button', { name: 'Cancel' }));
    expect(restoreDialog).not.toBeInTheDocument();
    expect(within(archivedRow).getByRole('button', { name: 'Restore' })).toHaveFocus();
    await user.click(await rowAction(user, archivedRow, 'Restore'));
    restoreDialog = screen.getByRole('dialog', { name: 'Restore Reading Passage' });
    await user.click(within(restoreDialog).getByRole('button', { name: 'Restore as Private' }));

    await waitFor(() => {
      expect(mocks.dbWrites).toEqual(expect.arrayContaining([
        {
          path: 'reading_v2/material_metadata/passage-owner/state',
          value: 'published',
        },
        {
          path: 'material_catalog/material_archive_indexes/by_owner/teacher-1/reading-passage/passage-owner',
          value: null,
        },
      ]));
    });
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'reading_passage_restored',
      expect.objectContaining({ materialId: 'passage-owner', restoreVisibility: 'private' }),
    );
  }, 30000);

  it('keeps the unarchived Reading Passage selected after a partial bulk archive', async () => {
    const user = userEvent.setup();
    const passages = ['a', 'b'].map((key) => ({
      materialId: `archive-${key}`,
      ownerId: 'teacher-1',
      title: `Archive ${key}`,
      materialKind: 'reading-passage',
      updatedAt: '2026-05-12T00:00:00Z',
      visibility: 'private',
      publishedSnapshotVersionId: `snapshot-${key}`,
      isOwner: true,
      selectable: true,
      testTypeIds: ['ielts'],
      actions: [{ key: 'open', label: 'Open' }],
    }));
    mocks.listReadingPassages.mockResolvedValue(passages);
    seedPublishedPassage('archive-a', 'snapshot-a');

    renderTeacherLobbyWithToasts();
    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));
    await user.click(await screen.findByRole('button', { name: 'Select Archive a' }));
    await user.click(screen.getByRole('button', { name: 'Select Archive b' }));
    await user.click(screen.getByRole('button', { name: 'Archive selected' }));

    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove from library' }));
    expect(await screen.findByText('Removed 1 of 2 Reading Passages. Retry the remaining selection.')).toBeInTheDocument();
    expect(screen.queryByTestId('material-list-row-archive-a')).not.toBeInTheDocument();
    expect(screen.getByTestId('material-list-row-archive-b')).toBeInTheDocument();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('supports Reading Passage bulk selection actions', async () => {
    const user = userEvent.setup();
    mocks.listReadingPassages.mockResolvedValue([
      {
        id: 'passage-a',
        materialId: 'passage-a',
        ownerId: 'teacher-1',
        title: 'Passage A',
        materialKind: 'reading-passage',
        questionCount: 10,
        updatedAt: '2026-05-12T00:00:00Z',
        visibility: 'private',
        publishedSnapshotVersionId: 'snapshot-a',
        sourceOrderDisplay: 'Passage 1',
        sourceQuestionRange: '1-10',
        isOwner: true,
        selectable: true,
        testTypeIds: ['ielts'],
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        actions: [{ key: 'open', label: 'Open' }, { key: 'assign-homework', label: 'Assign homework' }],
      },
      {
        id: 'passage-b',
        materialId: 'passage-b',
        ownerId: 'teacher-1',
        title: 'Passage B',
        materialKind: 'reading-passage',
        questionCount: 11,
        updatedAt: '2026-05-13T00:00:00Z',
        visibility: 'private',
        publishedSnapshotVersionId: 'snapshot-b',
        sourceOrderDisplay: 'Passage 2',
        sourceQuestionRange: '11-21',
        isOwner: true,
        selectable: true,
        testTypeIds: ['ielts'],
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        actions: [{ key: 'open', label: 'Open' }, { key: 'assign-homework', label: 'Assign homework' }],
      },
    ]);
    mocks.dbReads[readingV2StoragePaths.publishedSnapshots('passage-a', 'snapshot-a')] =
      readingPassageSnapshotFor('passage-a', 'snapshot-a');
    mocks.dbReads[readingV2StoragePaths.publishedSnapshots('passage-b', 'snapshot-b')] =
      readingPassageSnapshotFor('passage-b', 'snapshot-b');

    renderTeacherLobbyWithToasts();

    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));
    await screen.findByTestId('material-list-row-passage-a');

    await user.click(screen.getByRole('button', { name: 'Select Passage A' }));
    await user.click(screen.getByRole('button', { name: 'Select Passage B' }));

    expect(screen.getByText('2 selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Assign selected' }));
    expect(screen.getByRole('dialog', { name: /Create Homework Assignment/i })).toBeInTheDocument();
    expect(mocks.homeworkModalProps.at(-1).preselectedReadingPassage).toEqual(expect.objectContaining({
      materialId: 'passage-a',
      title: 'Passage A',
    }));
    expect(mocks.homeworkModalProps.at(-1).preselectedReadingPassageSet).toBeUndefined();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_reading_passage_set_assigned',
      expect.objectContaining({ passageCount: 2 }),
    );

    mocks.homeworkModalProps.at(-1).onConfigureNext({
      materialId: 'passage-a',
      materialTitle: 'Passage A',
    });
    await waitFor(() => {
      expect(mocks.homeworkModalProps.at(-1).preselectedReadingPassage).toEqual(expect.objectContaining({
        materialId: 'passage-b',
        title: 'Passage B',
      }));
    });
    await mocks.homeworkModalProps.at(-1).onSubmitHomework({
      materialId: 'passage-b',
      materialTitle: 'Passage B',
    });
    await user.click(screen.getByRole('button', { name: 'Homework success' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Create Homework Assignment/i })).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Select Passage A' }));
    await user.click(screen.getByRole('button', { name: 'Select Passage B' }));
    await user.click(screen.getByRole('button', { name: 'Create full test from selected' }));

    await waitFor(() => {
      expect(mocks.dbWrites.some((write) => write.path.startsWith('reading_v2/full_test_compositions/'))).toBe(true);
    });

    const compositionWrite = mocks.dbWrites.find((write) =>
      write.path.startsWith('reading_v2/full_test_compositions/'));
    const studentSafeWrite = mocks.dbWrites.find((write) =>
      write.path.startsWith('reading_v2/projections/student_safe_tests/'));

    expect(compositionWrite?.value).toMatchObject({
      title: 'Selected Reading Passages',
      ownerId: 'teacher-1',
      mode: 'draft',
      questionCount: 21,
      testTypeIds: ['ielts'],
      passageRefs: [
        expect.objectContaining({
          passageMaterialId: 'passage-a',
          snapshotVersionId: 'snapshot-a',
          sourceOrderDisplaySnapshot: 'Passage 1',
          questionRangeSnapshot: '1-10',
          questionCountSnapshot: 10,
        }),
        expect.objectContaining({
          passageMaterialId: 'passage-b',
          snapshotVersionId: 'snapshot-b',
          sourceOrderDisplaySnapshot: 'Passage 2',
          questionRangeSnapshot: '11-21',
          questionCountSnapshot: 11,
        }),
      ],
    });
    expect(mocks.dbWrites.some((write) => write.path.startsWith('tests/'))).toBe(false);
    expect(studentSafeWrite).toBeUndefined();
    expect(mocks.navigateTo).not.toHaveBeenCalledWith(
      'TEACHER_READING_V2_REVISE',
      expect.anything(),
      expect.anything(),
    );
    expect(screen.getByRole('dialog', { name: /edit reading v2 master/i })).toBeInTheDocument();
    expect(mocks.masterModalProps.at(-1)).toEqual(expect.objectContaining({
      open: true,
      mode: 'draft',
      master: expect.objectContaining({
        title: 'Selected Reading Passages',
        mode: 'draft',
        testMaterialId: compositionWrite.value.testMaterialId,
      }),
    }));
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'createReadingFullTestFromSelectedPassages',
      expect.objectContaining({ passageIds: ['passage-a', 'passage-b'] }),
    );
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'teacher_materials_reading_full_test_composition_created',
      expect.objectContaining({ passageCount: 2 }),
    );
  }, 30000);

  it('closes the master modal and shows the new test after selected passages publish', async () => {
    const user = userEvent.setup();
    mocks.listReadingPassages.mockResolvedValue([
      {
        id: 'passage-a',
        materialId: 'passage-a',
        ownerId: 'teacher-1',
        title: 'Passage A',
        materialKind: 'reading-passage',
        questionCount: 10,
        durationMinutes: 12,
        updatedAt: '2026-05-12T00:00:00Z',
        visibility: 'private',
        publishedSnapshotVersionId: 'snapshot-a',
        sourceOrderDisplay: 'Passage 1',
        sourceQuestionRange: '1-10',
        isOwner: true,
        selectable: true,
        testTypeIds: ['ielts'],
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        actions: [{ key: 'open', label: 'Open' }],
      },
      {
        id: 'passage-b',
        materialId: 'passage-b',
        ownerId: 'teacher-1',
        title: 'Passage B',
        materialKind: 'reading-passage',
        questionCount: 11,
        durationMinutes: 13,
        updatedAt: '2026-05-12T00:00:00Z',
        visibility: 'private',
        publishedSnapshotVersionId: 'snapshot-b',
        sourceOrderDisplay: 'Passage 2',
        sourceQuestionRange: '11-21',
        isOwner: true,
        selectable: true,
        testTypeIds: ['ielts'],
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        actions: [{ key: 'open', label: 'Open' }],
      },
    ]);
    mocks.dbReads[readingV2StoragePaths.publishedSnapshots('passage-a', 'snapshot-a')] =
      readingPassageSnapshotFor('passage-a', 'snapshot-a');
    mocks.dbReads[readingV2StoragePaths.publishedSnapshots('passage-b', 'snapshot-b')] =
      readingPassageSnapshotFor('passage-b', 'snapshot-b');

    renderTeacherLobbyWithToasts();

    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));
    await screen.findByTestId('material-list-row-passage-a');
    await user.click(screen.getByRole('button', { name: 'Select Passage A' }));
    await user.click(screen.getByRole('button', { name: 'Select Passage B' }));
    await user.click(screen.getByRole('button', { name: 'Create full test from selected' }));
    await screen.findByRole('dialog', { name: /edit reading v2 master/i });

    await user.click(screen.getByRole('button', { name: 'Publish Master' }));

    await waitFor(() => {
      expect(mocks.masterModalProps.at(-1)).toEqual(expect.objectContaining({
        mode: 'published',
        master: expect.objectContaining({
          mode: 'published',
          publishedVersionId: expect.any(String),
        }),
      }));
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /edit reading v2 master/i })).not.toBeInTheDocument();
    });
    expect(screen.getByRole('tablist', { name: /teacher lobby content tabs/i }))
      .toHaveAttribute('data-active-tab', 'my');
    expect(screen.getByText('Published "Selected Reading Passages". It is now visible in My Content.').closest('.toast-card'))
      .toBeInTheDocument();
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'reading_v2_master_publish_completed',
      expect.objectContaining({
        source: 'teacher_lobby_master_modal',
        publishedVersionId: expect.any(String),
      }),
    );
  }, 30000);

  it('keeps Reading Passage selection visible after create-full-test failure', async () => {
    const user = userEvent.setup();
    mocks.listReadingPassages.mockResolvedValue([
      {
        id: 'passage-a',
        materialId: 'passage-a',
        ownerId: 'teacher-1',
        title: 'Passage A',
        materialKind: 'reading-passage',
        questionCount: 10,
        updatedAt: '2026-05-12T00:00:00Z',
        visibility: 'private',
        publishedSnapshotVersionId: null,
        sourceOrderDisplay: 'Passage 1',
        sourceQuestionRange: '1-10',
        isOwner: true,
        selectable: true,
        testTypeIds: ['ielts'],
        testTypes: [{ testTypeId: 'ielts', label: 'IELTS', shortLabel: 'IELTS', active: true }],
        actions: [{ key: 'open', label: 'Open' }, { key: 'assign-homework', label: 'Assign homework' }],
      },
    ]);

    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));
    await screen.findByTestId('material-list-row-passage-a');

    await user.click(screen.getByRole('button', { name: 'Select Passage A' }));
    await user.click(screen.getByRole('button', { name: 'Create full test from selected' }));

    expect(await screen.findByText('Selected Reading Passage is missing a published snapshot version.'))
      .toBeInTheDocument();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry create full test' })).toBeEnabled();
    expect(mocks.dbWrites).toHaveLength(0);
    expect(mocks.navigateTo).not.toHaveBeenCalledWith(
      'TEACHER_READING_V2_REVISE',
      expect.anything(),
      expect.anything(),
    );
  });

  it('shows concise empty state when Reading Passage tab has no rows', async () => {
    const user = userEvent.setup();

    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));

    expect(await screen.findByText('No Reading Passages found')).toBeInTheDocument();
    expect(screen.getByText('Passages will appear after Reading V2 full tests are published or imported.')).toBeInTheDocument();
  });

  it('shows retryable load-error states for Reading Passage and Book list surfaces', async () => {
    const user = userEvent.setup();
    mocks.listReadingPassages.mockRejectedValueOnce(new Error('permission_denied'));
    mocks.listTeacherBooks.mockRejectedValueOnce(new Error('index unavailable'));

    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Reading Passage' }));
    expect(await screen.findByText('Reading Passages unavailable')).toBeInTheDocument();
    expect(screen.getByText('Failed to load Reading Passages.')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Book' }));
    expect(await screen.findByText('Books unavailable')).toBeInTheDocument();
    expect(screen.getByText('Failed to load Books.')).toBeInTheDocument();

    expect(mocks.logDiagnostic).toHaveBeenCalledWith(
      'reading_passage_list_failed',
      expect.objectContaining({ scope: 'private', message: 'permission_denied' }),
    );
    expect(mocks.logDiagnostic).toHaveBeenCalledWith(
      'book_list_failed',
      expect.objectContaining({ scope: 'private', message: 'index unavailable' }),
    );
  });

  it('filters drafts by type, resumes IELTS Listening drafts via CREATE_TEST query, and discards them with accurate announcements', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.deleteDraft.mockResolvedValue(true);
    mocks.drafts = [
      {
        id: 'draft-ed850cad2ea2b1654693ba73cd56cd28',
        draftKind: 'listening',
        conflictToken: 5,
        metadata: { title: 'IELTS Cambridge 14: Test 1 - Listening' },
        status: 'editing',
        updatedAt: new Date('2026-12-02T17:55:37.632Z'),
      },
      {
        id: 'thcs-draft-1',
        draftKind: 'thcs',
        metadata: { title: 'Grade 10 Midterm' },
        status: 'editing',
        updatedAt: new Date('2026-12-01T10:00:00.000Z'),
      },
    ];

    render(<TeacherLobbyPage />);

    await user.click(screen.getByRole('tab', { name: 'Drafts' }));
    expect(screen.getByTestId('material-list-row-draft-ed850cad2ea2b1654693ba73cd56cd28')).toBeInTheDocument();
    expect(screen.getByTestId('material-list-row-thcs-draft-1')).toBeInTheDocument();

    // Filter to IELTS Listening only
    await user.selectOptions(screen.getByLabelText('Draft Type'), 'listening');
    expect(screen.getByTestId('material-list-row-draft-ed850cad2ea2b1654693ba73cd56cd28')).toBeInTheDocument();
    expect(screen.queryByTestId('material-list-row-thcs-draft-1')).not.toBeInTheDocument();
    expect(screen.queryByText(/loaded drafts?/i)).not.toBeInTheDocument();

    // Resume Listening draft navigates cleanly through centralized CREATE_TEST route + query
    const listeningCard = screen.getByTestId('material-list-row-draft-ed850cad2ea2b1654693ba73cd56cd28');
    await user.click(within(listeningCard).getByRole('button', { name: 'Resume Editing' }));
    expect(mocks.navigateTo).toHaveBeenCalledWith(
      'CREATE_TEST',
      {},
      expect.objectContaining({
        search: 'skill=Listening&draft=draft-ed850cad2ea2b1654693ba73cd56cd28',
        reason: 'teacher_lobby_resume_listening_draft',
      }),
    );

    // Discard Listening draft passes full draft object and uses discard confirmation + announcement
    await user.click(within(listeningCard).getByRole('button', { name: 'Delete Draft' }));
    const discardDialog = await screen.findByRole('dialog', { name: 'Discard Listening draft' });
    expect(discardDialog).toHaveTextContent('Discard Listening draft "IELTS Cambridge 14: Test 1 - Listening"?');
    expect(confirmSpy).not.toHaveBeenCalled();
    await user.click(within(discardDialog).getByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(mocks.deleteDraft).toHaveBeenCalledWith(expect.objectContaining({
        id: 'draft-ed850cad2ea2b1654693ba73cd56cd28',
        draftKind: 'listening',
        conflictToken: 5,
      }));
    });

    // Clear filters restores both drafts
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByTestId('material-list-row-thcs-draft-1')).toBeInTheDocument();
    confirmSpy.mockRestore();
  });

  it('persists Reading V2 draft edits, surfaces errors without losing modal state, recovers after reload from Drafts tab, publishes, and deletes unpublished drafts', async () => {
    const user = userEvent.setup();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mocks.deleteDraft.mockResolvedValue(true);
    mocks.refreshTests.mockResolvedValue(undefined);
    mocks.refreshDrafts.mockResolvedValue(undefined);

    const fixtureA = createReadingV2CanonicalFixture('sentence-completion');
    const fixtureB = createReadingV2CanonicalFixture('multiple-choice');
    seedPublishedPassage('passage-a', 'snapshot-a');
    seedPublishedPassage('passage-b', 'snapshot-b');
    mocks.dbReads[readingV2StoragePaths.publishedSnapshots('passage-a', 'snapshot-a')] = {
      snapshotVersionId: 'snapshot-a',
      materialId: 'passage-a',
      ownerId: 'teacher-1',
      publishedAt: '2026-06-01T00:00:00.000Z',
      publishedBy: 'teacher-1',
      document: fixtureA,
    };
    mocks.dbReads[readingV2StoragePaths.publishedSnapshots('passage-b', 'snapshot-b')] = {
      snapshotVersionId: 'snapshot-b',
      materialId: 'passage-b',
      ownerId: 'teacher-1',
      publishedAt: '2026-06-01T00:00:00.000Z',
      publishedBy: 'teacher-1',
      document: fixtureB,
    };

    const compositionId = 'teacher-selected-draft-recovery-1';
    const testMaterialId = `composition-${compositionId}`;
    const compositionPath = readingV2StoragePaths.fullTestCompositions(compositionId);
    const initialDraftRecord = {
      compositionId,
      testMaterialId,
      ownerId: 'teacher-1',
      title: 'Initial Reading Draft',
      visibility: 'private',
      state: 'draft',
      mode: 'draft',
      skill: 'reading',
      deliveryEngine: 'reading-v2',
      plane: 'packaging',
      schemaVersion: 1,
      publishedVersionId: 'selected-initial',
      primaryTestTypeId: 'ielts',
      testTypeIds: ['ielts'],
      questionCount: 2,
      durationMinutes: 40,
      materialRevision: 1,
      draftRevision: 1,
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
      passageRefs: [
        {
          refId: 'selected-passage-1',
          passageMaterialId: 'passage-a',
          materialId: 'passage-a',
          snapshotVersionId: 'snapshot-a',
          currentVersionId: 'snapshot-a',
          title: 'Passage A',
          titleSnapshot: 'Passage A',
          ownerId: 'teacher-1',
          visibility: 'private',
          order: 1,
          questionCount: 1,
          questionCountSnapshot: 1,
          durationSnapshot: 20,
          testTypeIdsSnapshot: ['ielts'],
        },
        {
          refId: 'selected-passage-2',
          passageMaterialId: 'passage-b',
          materialId: 'passage-b',
          snapshotVersionId: 'snapshot-b',
          currentVersionId: 'snapshot-b',
          title: 'Passage B',
          titleSnapshot: 'Passage B',
          ownerId: 'teacher-1',
          visibility: 'private',
          order: 2,
          questionCount: 1,
          questionCountSnapshot: 1,
          durationSnapshot: 20,
          testTypeIdsSnapshot: ['ielts'],
        },
      ],
    };
    mocks.dbReads[compositionPath] = structuredClone(initialDraftRecord);
    mocks.drafts = [
      {
        id: compositionId,
        compositionId,
        testMaterialId,
        draftKind: 'reading-v2-composition',
        title: initialDraftRecord.title,
        visibility: 'private',
        passageCount: 2,
        questionCount: 2,
        metadata: { title: initialDraftRecord.title, duration: 40 },
        status: 'editing',
        updatedAt: new Date(initialDraftRecord.updatedAt),
        composition: structuredClone(initialDraftRecord),
      },
    ];

    const { unmount } = render(
      <>
        <ToastContainer />
        <TeacherLobbyPage />
      </>,
    );

    // 1. Open Drafts tab and Resume the Reading V2 composition draft
    await user.click(screen.getByRole('tab', { name: 'Drafts' }));
    const draftCard = screen.getByTestId(`material-list-row-${compositionId}`);
    await user.click(within(draftCard).getByRole('button', { name: 'Resume Editing' }));

    const dialog = await screen.findByRole('dialog', { name: /edit reading v2 master/i });
    expect(within(dialog).getByRole('button', { name: /save draft/i })).toBeInTheDocument();

    // Trigger onSaveDraft with edited title, visibility, and reordered passages
    const openModalProps = mocks.masterModalProps.at(-1);
    const reorderedRefs = [
      { ...initialDraftRecord.passageRefs[1], order: 1 },
      { ...initialDraftRecord.passageRefs[0], order: 2 },
    ];
    await act(async () => {
      await openModalProps.onSaveDraft({
        mode: 'draft',
        title: 'Saved Draft After Reorder',
        visibility: 'public',
        passageRefs: reorderedRefs,
        master: openModalProps.master,
      });
    });

    await waitFor(() => {
      expect(mocks.dbReads[compositionPath]).toMatchObject({
        compositionId,
        ownerId: 'teacher-1',
        title: 'Saved Draft After Reorder',
        visibility: 'public',
        state: 'draft',
        draftRevision: 2,
      });
    });
    expect(mocks.dbReads[compositionPath].updatedAt).not.toBe(initialDraftRecord.updatedAt);
    expect(mocks.dbReads[compositionPath].passageRefs.map((ref) => ref.passageMaterialId))
      .toEqual(['passage-b', 'passage-a']);
    expect((await screen.findByText('Saved draft "Saved Draft After Reorder".')).closest('.toast-card')).toHaveAttribute('role', 'status');
    expect(mocks.trackAction).toHaveBeenCalledWith(
      'testCreation',
      'reading_v2_master_metadata_saved',
      expect.objectContaining({ mode: 'draft', compositionId, passageCount: 2 }),
    );

    // Simulate a revision conflict on next save -> error toast (role="alert") & preserve modal state
    const afterSaveProps = mocks.masterModalProps.at(-1);
    mocks.dbReads[compositionPath] = {
      ...mocks.dbReads[compositionPath],
      draftRevision: 99,
    };
    await act(async () => {
      await afterSaveProps.onSaveDraft({
        mode: 'draft',
        title: 'Unsaved Conflict Title',
        visibility: 'public',
        passageRefs: reorderedRefs,
        master: afterSaveProps.master,
      });
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(/updated elsewhere/i);
    expect(screen.getByRole('dialog', { name: /edit reading v2 master/i })).toBeInTheDocument();

    // 2. Simulate full reload (unmount + remount), restore saved draft in Drafts tab, Resume, and Publish
    const persistedAfterSave = {
      ...mocks.dbReads[compositionPath],
      title: 'Saved Draft After Reorder',
      draftRevision: 2,
    };
    mocks.dbReads[compositionPath] = structuredClone(persistedAfterSave);
    mocks.drafts = [
      {
        id: compositionId,
        compositionId,
        testMaterialId,
        draftKind: 'reading-v2-composition',
        title: persistedAfterSave.title,
        visibility: persistedAfterSave.visibility,
        passageCount: 2,
        questionCount: 2,
        metadata: { title: persistedAfterSave.title, duration: 40 },
        status: 'editing',
        updatedAt: new Date(persistedAfterSave.updatedAt),
        composition: structuredClone(persistedAfterSave),
      },
    ];
    unmount();

    render(
      <>
        <ToastContainer />
        <TeacherLobbyPage />
      </>,
    );

    await user.click(screen.getByRole('tab', { name: 'Drafts' }));
    const reloadedCard = screen.getByTestId(`material-list-row-${compositionId}`);
    await user.click(within(reloadedCard).getByRole('button', { name: 'Resume Editing' }));

    const reloadedDialog = await screen.findByRole('dialog', { name: /edit reading v2 master/i });
    expect(within(reloadedDialog).getByText('Saved Draft After Reorder')).toBeInTheDocument();
    const reloadedProps = mocks.masterModalProps.at(-1);
    expect(reloadedProps.mode).toBe('draft');
    expect(reloadedProps.master.visibility).toBe('public');
    expect(reloadedProps.master.passageRefs.map((ref) => ref.passageMaterialId))
      .toEqual(['passage-b', 'passage-a']);

    await user.click(within(reloadedDialog).getByRole('button', { name: /publish master/i }));
    await waitFor(() => {
      expect(mocks.dbReads[compositionPath]).toMatchObject({
        state: 'published',
        title: 'Saved Draft After Reorder',
        visibility: 'public',
      });
    });

    // 3. Delete unpublished draft from Drafts tab, and ensure stale Resume does not reopen deleted draft
    await user.click(screen.getByRole('tab', { name: 'Drafts' }));
    const cardToDelete = screen.getByTestId(`material-list-row-${compositionId}`);
    await user.click(within(cardToDelete).getByRole('button', { name: 'Delete Draft' }));
    const draftDeleteDialog = await screen.findByRole('dialog', { name: 'Delete draft' });
    expect(draftDeleteDialog).toHaveTextContent('Delete draft "Saved Draft After Reorder"? This cannot be undone.');
    expect(confirmSpy).not.toHaveBeenCalled();
    await user.click(within(draftDeleteDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(mocks.deleteDraft).toHaveBeenCalledWith(expect.objectContaining({
        id: compositionId,
        draftKind: 'reading-v2-composition',
      }));
    });

    toast.clear();
    mocks.dbReads[compositionPath] = null;
    await user.click(within(cardToDelete).getByRole('button', { name: 'Resume Editing' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no longer available as a draft/i);
    expect(screen.queryByRole('dialog', { name: /edit reading v2 master/i })).not.toBeInTheDocument();

    confirmSpy.mockRestore();
  });
});

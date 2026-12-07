import React, { StrictMode, useEffect } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROUTES } from '../constants/routes';
import ListeningV2StudioPage from './ListeningV2StudioPage';
import { createBlankListeningV2Document } from '../components/listening-v2/studio/listeningV2StudioFactories';
import type { ListeningV2StudioShellProps } from '../components/listening-v2/studio/listeningV2Studio.types';

const {
  createDraft,
  getDraft,
  getMaterialMetadata,
  getPublishedVersion,
  openOrCreatePartDraft,
  publishDraft,
  discoverOutdatedRefs,
  navigateTo,
  shellMountSpy,
  capturedShellProps,
} = vi.hoisted(() => ({
  createDraft: vi.fn(async () => ({
    testId: 'listening-draft',
    ownerId: 'teacher',
    revision: 1,
    document: {
      schemaVersion: 1,
      title: 'Untitled Listening Test',
      description: '',
      difficulty: 'Intermediate',
      durationMinutes: 30,
      tags: [],
      parts: [],
      taskGroups: {},
      optionSets: {},
      interactions: {},
    },
    updatedAt: 1,
  })),
  getDraft: vi.fn(),
  getMaterialMetadata: vi.fn(),
  getPublishedVersion: vi.fn(),
  openOrCreatePartDraft: vi.fn(),
  publishDraft: vi.fn(),
  discoverOutdatedRefs: vi.fn(),
  navigateTo: vi.fn(),
  shellMountSpy: vi.fn(),
  capturedShellProps: { current: null as ListeningV2StudioShellProps | null },
}));

vi.mock('../services/firebase', () => ({ database: {} }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'teacher' } }) }));
vi.mock('../hooks/useNavigation', () => ({ useNavigation: () => ({ navigateTo }) }));
vi.mock('../hooks/useFeatureTracking', () => ({ useFeatureTracking: () => ({ trackAction: vi.fn() }) }));
vi.mock('../components/external-audio/DraftAudioChooser', () => ({ DraftAudioChooser: () => null }));
vi.mock('../services/listening-v2/listeningV2ReferenceUpdate.service', () => ({
  discoverOutdatedListeningPartReferences: discoverOutdatedRefs,
  applyListeningPartReferenceUpdates: vi.fn(),
}));
vi.mock('../components/listening-v2/studio', async () => {
  const factories = await import('../components/listening-v2/studio/listeningV2StudioFactories');
  const MockShell: React.FC<ListeningV2StudioShellProps> = (props) => {
    capturedShellProps.current = props;
    useEffect(() => {
      shellMountSpy(props.testId);
    }, [props.testId]);
    return (
      <div>
        <h1>Listening Studio</h1>
        <span data-testid="mock-dirty-since-publish">{String(Boolean(props.initialDirtySincePublish))}</span>
        <span data-testid="mock-material-kind">{props.materialKind ?? 'none'}</span>
        <button
          type="button"
          onClick={() => {
            void props.onPublishDraft('private', props.initialDraft.revision).then((published) => {
              props.onPublishSuccess?.(published);
            });
          }}
        >
          Trigger Mock Publish
        </button>
      </div>
    );
  };
  return {
    ...factories,
    ListeningV2StudioShell: MockShell,
  };
});
vi.mock('../services/listening-v2/listeningV2Repository.service', () => ({
  createListeningV2Draft: createDraft,
  getListeningV2Draft: getDraft,
  getListeningV2MaterialMetadata: getMaterialMetadata,
  getListeningV2PublishedVersion: getPublishedVersion,
  openOrCreateListeningV2PartDraft: openOrCreatePartDraft,
  publishListeningV2Draft: publishDraft,
  saveListeningV2Draft: vi.fn(),
  duplicateListeningV2Draft: vi.fn(),
  listListeningV2Versions: vi.fn(),
  resyncListeningV2MasterDraft: vi.fn(),
  resyncListeningV2PartDraft: vi.fn(),
}));

describe('ListeningV2StudioPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getDraft.mockReset();
    getMaterialMetadata.mockReset();
    getPublishedVersion.mockReset();
    discoverOutdatedRefs.mockResolvedValue({
      partMaterialId: 'part_1',
      newVersionId: 'part_1_v2',
      newVersionNumber: 2,
      newTitle: 'Part',
      targets: [],
      exclusions: {
        startedHomework: [],
        nonOwnedNote: 'Only materials you own are listed.',
        historicalResultsNote: 'Completed attempts remain pinned.',
      },
    });
    capturedShellProps.current = null;
  });

  it('creates one draft when StrictMode replays the Studio creation effect', async () => {
    render(
      <StrictMode>
        <MemoryRouter initialEntries={[ROUTES.TEACHER_LISTENING_V2_CREATE]}>
          <Routes>
            <Route path={ROUTES.TEACHER_LISTENING_V2_CREATE} element={<ListeningV2StudioPage />} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    );

    await screen.findByRole('heading', { name: 'Listening Studio' });
    expect(createDraft).toHaveBeenCalledTimes(1);
    expect(navigateTo).toHaveBeenCalledTimes(1);
    expect(navigateTo).toHaveBeenCalledWith(
      'TEACHER_LISTENING_V2_DRAFT',
      { testId: 'listening-draft' },
      { replace: true, reason: 'listening_v2_draft_created' },
    );
  });

  it('keeps ListeningV2StudioShell mounted without remounting when Publish updates materialKind and publishedVersionId', async () => {
    const doc = createBlankListeningV2Document('Publish Continuity Test');
    getMaterialMetadata.mockResolvedValueOnce(null);
    getDraft.mockResolvedValueOnce({
      testId: 'lisv2_master_1',
      ownerId: 'teacher',
      revision: 1,
      document: doc,
      updatedAt: 1000,
    });
    publishDraft.mockResolvedValueOnce({
      materialKind: 'listening-v2-full-test',
      version: {
        versionId: 'lisv2_master_1_v1',
        versionNumber: 1,
        testId: 'lisv2_master_1',
        ownerId: 'teacher',
        publishedAt: 2000,
        document: doc,
      },
      projection: {},
      metadata: {},
    });

    render(
      <MemoryRouter initialEntries={['/teacher/listening-v2/drafts/lisv2_master_1']}>
        <Routes>
          <Route path="/teacher/listening-v2/drafts/:testId" element={<ListeningV2StudioPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole('heading', { name: 'Listening Studio' });
    expect(shellMountSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('mock-material-kind')).toHaveTextContent('listening-v2-draft');

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Mock Publish' }));

    await waitFor(() => {
      expect(screen.getByTestId('mock-material-kind')).toHaveTextContent('listening-v2-full-test');
      expect(navigateTo).toHaveBeenCalledWith('LOBBY', {}, {
        replace: true,
        reason: 'listening_v2_studio_publish_success',
      });
    });
    // Shell MUST NOT have remounted despite materialKind and publishedVersionId changing
    expect(shellMountSpy).toHaveBeenCalledTimes(1);
  });

  it('defers returning to Teacher Lobby until Update References modal closes on Part v2+ publish with outdated refs', async () => {
    const partDoc = {
      ...createBlankListeningV2Document('Standalone Part v2'),
      ieltsPartType: 2 as const,
    };
    getMaterialMetadata.mockResolvedValueOnce({
      materialKind: 'listening-v2-part',
      state: 'published',
      latestVersionId: 'part_v2_ref_v1',
      visibility: 'private',
    });
    openOrCreatePartDraft.mockResolvedValueOnce({
      draft: {
        testId: 'part_v2_ref',
        ownerId: 'teacher',
        revision: 2,
        document: partDoc,
        publishedVersionId: 'part_v2_ref_v1',
        publishedVersionNumber: 1,
        updatedAt: 1000,
      },
      metadata: {
        materialKind: 'listening-v2-part',
        state: 'published',
        latestVersionId: 'part_v2_ref_v1',
        visibility: 'private',
      },
    });
    getPublishedVersion.mockResolvedValueOnce({
      versionId: 'part_v2_ref_v1',
      versionNumber: 1,
      document: partDoc,
    });
    publishDraft.mockResolvedValueOnce({
      materialKind: 'listening-v2-part',
      version: {
        versionId: 'part_v2_ref_v2',
        versionNumber: 2,
        testId: 'part_v2_ref',
        ownerId: 'teacher',
        publishedAt: 2000,
        document: partDoc,
      },
      projection: {},
      metadata: {},
    });
    discoverOutdatedRefs.mockResolvedValueOnce({
      partMaterialId: 'part_v2_ref',
      newVersionId: 'part_v2_ref_v2',
      newVersionNumber: 2,
      newTitle: 'Standalone Part v2',
      targets: [
        {
          id: 'master:master_1:2',
          kind: 'master',
          masterTestId: 'master_1',
          title: 'Cambridge Test 1',
          slot: 2,
          currentVersionId: 'part_v2_ref_v1',
        },
      ],
      exclusions: {
        startedHomework: [],
        nonOwnedNote: 'Only materials you own are listed.',
        historicalResultsNote: 'Completed attempts remain pinned.',
      },
    });

    render(
      <MemoryRouter initialEntries={['/teacher/listening-v2/drafts/part_v2_ref']}>
        <Routes>
          <Route path="/teacher/listening-v2/drafts/:testId" element={<ListeningV2StudioPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole('heading', { name: 'Listening Studio' });
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Mock Publish' }));

    const refModal = await screen.findByTestId('lisv2-update-references-modal');
    expect(refModal).toBeInTheDocument();
    expect(navigateTo).not.toHaveBeenCalledWith('LOBBY', expect.anything(), expect.anything());

    fireEvent.click(screen.getByRole('button', { name: /Skip for now/i }));

    await waitFor(() => {
      expect(navigateTo).toHaveBeenCalledWith('LOBBY', {}, {
        replace: true,
        reason: 'listening_v2_studio_publish_success',
      });
    });
  });

  it('still returns to Teacher Lobby after Part v2+ publish when outdated reference discovery fails', async () => {
    const partDoc = {
      ...createBlankListeningV2Document('Standalone Part Fallback'),
      ieltsPartType: 1 as const,
    };
    getMaterialMetadata.mockResolvedValueOnce({
      materialKind: 'listening-v2-part',
      state: 'published',
      latestVersionId: 'part_err_v1',
      visibility: 'private',
    });
    openOrCreatePartDraft.mockResolvedValueOnce({
      draft: {
        testId: 'part_err',
        ownerId: 'teacher',
        revision: 2,
        document: partDoc,
        publishedVersionId: 'part_err_v1',
        publishedVersionNumber: 1,
        updatedAt: 1000,
      },
      metadata: {
        materialKind: 'listening-v2-part',
        state: 'published',
        latestVersionId: 'part_err_v1',
        visibility: 'private',
      },
    });
    getPublishedVersion.mockResolvedValueOnce({
      versionId: 'part_err_v1',
      versionNumber: 1,
      document: partDoc,
    });
    publishDraft.mockResolvedValueOnce({
      materialKind: 'listening-v2-part',
      version: {
        versionId: 'part_err_v2',
        versionNumber: 2,
        testId: 'part_err',
        ownerId: 'teacher',
        publishedAt: 2000,
        document: partDoc,
      },
      projection: {},
      metadata: {},
    });
    discoverOutdatedRefs.mockRejectedValueOnce(new Error('network glitch'));

    render(
      <MemoryRouter initialEntries={['/teacher/listening-v2/drafts/part_err']}>
        <Routes>
          <Route path="/teacher/listening-v2/drafts/:testId" element={<ListeningV2StudioPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole('heading', { name: 'Listening Studio' });
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Mock Publish' }));

    await waitFor(() => {
      expect(navigateTo).toHaveBeenCalledWith('LOBBY', {}, {
        replace: true,
        reason: 'listening_v2_studio_publish_success',
      });
    });
  });

  it.each(['drafts/:testId', 'materials/:testId/revise'])('redirects a published Master from %s before reading its draft', async (route) => {
    getMaterialMetadata.mockResolvedValueOnce({
      materialKind: 'listening-v2-full-test',
      state: 'published',
      latestVersionId: 'master_pub_v1',
      visibility: 'private',
    });
    const path = '/teacher/listening-v2/' + route;

    render(
      <MemoryRouter initialEntries={[path.replace(':testId', 'master_pub_1')]}>
        <Routes>
          <Route path={path} element={<ListeningV2StudioPage />} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(navigateTo).toHaveBeenCalledWith('LOBBY', {}, {
        replace: true,
        state: { editListeningV2MasterId: 'master_pub_1' },
        reason: 'listening_v2_published_master_redirects_to_master_editor',
      });
    });
    expect(shellMountSpy).not.toHaveBeenCalled();
    expect(getDraft).not.toHaveBeenCalled();
  });

  it('retries metadata errors and redirects collection drafts without opening raw Studio', async () => {
    getMaterialMetadata.mockRejectedValueOnce(new Error('Metadata unavailable'));
    getMaterialMetadata.mockResolvedValueOnce({ materialKind: 'listening-v2-full-test', state: 'draft' });
    render(
      <MemoryRouter initialEntries={['/teacher/listening-v2/drafts/collection']}>
        <Routes><Route path={ROUTES.TEACHER_LISTENING_V2_DRAFT} element={<ListeningV2StudioPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Metadata unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading' }));
    await waitFor(() => expect(navigateTo).toHaveBeenCalledWith('LOBBY', {}, expect.objectContaining({
      state: { editListeningV2MasterId: 'collection', editListeningV2MasterMode: 'draft' },
    })));
    expect(getDraft).not.toHaveBeenCalled();
    expect(shellMountSpy).not.toHaveBeenCalled();
  });

  it('shows an archived Master state without reading its draft', async () => {
    getMaterialMetadata.mockResolvedValueOnce({ materialKind: 'listening-v2-full-test', state: 'archived' });
    render(
      <MemoryRouter initialEntries={['/teacher/listening-v2/materials/archived/revise']}>
        <Routes><Route path={ROUTES.TEACHER_LISTENING_V2_REVISE} element={<ListeningV2StudioPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'This Listening V2 Master is archived' })).toBeInTheDocument();
    expect(getDraft).not.toHaveBeenCalled();
    expect(shellMountSpy).not.toHaveBeenCalled();
  });

  it('derives initialDirtySincePublish accurately on reload for non-published Master drafts (clean vs modified)', async () => {
    const publishedDoc = createBlankListeningV2Document('Published Master');
    const modifiedDoc = { ...publishedDoc, title: 'Modified Master Draft' };

    // Case 1: Master draft matches base version -> false
    getMaterialMetadata.mockResolvedValueOnce({
      materialKind: 'listening-v2-draft',
      state: 'draft',
      latestVersionId: 'master_v1',
      visibility: 'private',
    });
    getDraft.mockResolvedValueOnce({
      testId: 'master_clean',
      ownerId: 'teacher',
      revision: 2,
      document: publishedDoc,
      publishedVersionId: 'master_v1',
      publishedVersionNumber: 1,
      updatedAt: 1000,
    });
    getPublishedVersion.mockResolvedValueOnce({
      versionId: 'master_v1',
      versionNumber: 1,
      document: publishedDoc,
    });

    const first = render(
      <MemoryRouter initialEntries={['/teacher/listening-v2/drafts/master_clean']}>
        <Routes>
          <Route path="/teacher/listening-v2/drafts/:testId" element={<ListeningV2StudioPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Listening Studio' });
    expect(screen.getByTestId('mock-dirty-since-publish')).toHaveTextContent('false');
    first.unmount();

    // Case 2: Master draft has unpublished edits -> true
    getMaterialMetadata.mockResolvedValueOnce({
      materialKind: 'listening-v2-draft',
      state: 'draft',
      latestVersionId: 'master_v1',
      visibility: 'private',
    });
    getDraft.mockResolvedValueOnce({
      testId: 'master_dirty',
      ownerId: 'teacher',
      revision: 3,
      document: modifiedDoc,
      publishedVersionId: 'master_v1',
      publishedVersionNumber: 1,
      updatedAt: 2000,
    });
    getPublishedVersion.mockResolvedValueOnce({
      versionId: 'master_v1',
      versionNumber: 1,
      document: publishedDoc,
    });

    render(
      <MemoryRouter initialEntries={['/teacher/listening-v2/drafts/master_dirty']}>
        <Routes>
          <Route path="/teacher/listening-v2/drafts/:testId" element={<ListeningV2StudioPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Listening Studio' });
    await waitFor(() => {
      expect(screen.getByTestId('mock-dirty-since-publish')).toHaveTextContent('true');
    });
  });

  it('derives initialDirtySincePublish accurately on reload for Standalone Parts (clean vs modified)', async () => {
    const publishedPartDoc = {
      ...createBlankListeningV2Document('Published Part'),
      ieltsPartType: 2 as const,
    };
    const modifiedPartDoc = {
      ...publishedPartDoc,
      title: 'Edited Standalone Part',
    };

    // Case 1: Standalone Part matches published version -> false
    getMaterialMetadata.mockResolvedValueOnce({
      materialKind: 'listening-v2-part',
      state: 'published',
      latestVersionId: 'part_v1',
      visibility: 'private',
    });
    openOrCreatePartDraft.mockResolvedValueOnce({
      draft: {
        testId: 'part_clean',
        ownerId: 'teacher',
        revision: 2,
        document: publishedPartDoc,
        publishedVersionId: 'part_v1',
        publishedVersionNumber: 1,
        updatedAt: 1000,
      },
      metadata: {
        materialKind: 'listening-v2-part',
        state: 'published',
        latestVersionId: 'part_v1',
        visibility: 'private',
      },
    });
    getPublishedVersion.mockResolvedValueOnce({
      versionId: 'part_v1',
      versionNumber: 1,
      document: publishedPartDoc,
    });

    const first = render(
      <MemoryRouter initialEntries={['/teacher/listening-v2/drafts/part_clean']}>
        <Routes>
          <Route path="/teacher/listening-v2/drafts/:testId" element={<ListeningV2StudioPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Listening Studio' });
    expect(screen.getByTestId('mock-dirty-since-publish')).toHaveTextContent('false');
    first.unmount();

    // Case 2: Standalone Part has unpublished edits -> true
    getMaterialMetadata.mockResolvedValueOnce({
      materialKind: 'listening-v2-part',
      state: 'published',
      latestVersionId: 'part_v1',
      visibility: 'private',
    });
    openOrCreatePartDraft.mockResolvedValueOnce({
      draft: {
        testId: 'part_dirty',
        ownerId: 'teacher',
        revision: 3,
        document: modifiedPartDoc,
        publishedVersionId: 'part_v1',
        publishedVersionNumber: 1,
        updatedAt: 2000,
      },
      metadata: {
        materialKind: 'listening-v2-part',
        state: 'published',
        latestVersionId: 'part_v1',
        visibility: 'private',
      },
    });
    getPublishedVersion.mockResolvedValueOnce({
      versionId: 'part_v1',
      versionNumber: 1,
      document: publishedPartDoc,
    });

    render(
      <MemoryRouter initialEntries={['/teacher/listening-v2/drafts/part_dirty']}>
        <Routes>
          <Route path="/teacher/listening-v2/drafts/:testId" element={<ListeningV2StudioPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Listening Studio' });
    await waitFor(() => {
      expect(screen.getByTestId('mock-dirty-since-publish')).toHaveTextContent('true');
    });
  });

  it('treats a clean Master draft with libraryPin matching published partRefs as not dirty on reload', async () => {
    const baseDoc = createBlankListeningV2Document('Pinned Master');
    const publishedDoc = {
      ...baseDoc,
      parts: baseDoc.parts.map((part, idx) =>
        idx === 0 ? { ...part, taskGroupIds: ['grp_1'] } : part,
      ) as typeof baseDoc.parts,
      taskGroups: {
        grp_1: {
          taskGroupId: 'grp_1',
          taskType: 'short-answer' as const,
          instructions: 'Answer the question.',
          interactionIds: ['int_1'],
          mode: 'single-slot' as const,
          items: [{ itemId: 'item_1', prompt: 'Where?', interactionId: 'int_1' }],
        },
      },
      interactions: {
        int_1: {
          interactionId: 'int_1',
          scoringRule: { acceptedAnswers: ['library'] },
        },
      },
    };
    const draftWithPin = {
      ...publishedDoc,
      parts: publishedDoc.parts.map((part, idx) =>
        idx === 0
          ? {
              ...part,
              libraryPin: {
                partMaterialId: 'lib_part_external_1',
                versionId: 'lib_part_external_1_v2',
                versionNumber: 2,
              },
            }
          : part,
      ) as typeof publishedDoc.parts,
    };

    getMaterialMetadata.mockResolvedValueOnce({
      materialKind: 'listening-v2-draft',
      state: 'draft',
      latestVersionId: 'master_pinned_v1',
      visibility: 'private',
    });
    getDraft.mockResolvedValueOnce({
      testId: 'master_pinned_clean',
      ownerId: 'teacher',
      revision: 2,
      document: draftWithPin,
      publishedVersionId: 'master_pinned_v1',
      publishedVersionNumber: 1,
      updatedAt: 1000,
    });
    getPublishedVersion.mockResolvedValueOnce({
      versionId: 'master_pinned_v1',
      versionNumber: 1,
      document: publishedDoc,
      partRefs: [
        {
          slot: 1,
          partMaterialId: 'lib_part_external_1',
          versionId: 'lib_part_external_1_v2',
        },
      ],
    });

    render(
      <MemoryRouter initialEntries={['/teacher/listening-v2/drafts/master_pinned_clean']}>
        <Routes>
          <Route path="/teacher/listening-v2/drafts/:testId" element={<ListeningV2StudioPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { name: 'Listening Studio' });
    expect(screen.getByTestId('mock-dirty-since-publish')).toHaveTextContent('false');
  });

  it('fetches metadata and draft in parallel, mounts Studio before published version resolves, and renders a minimal macOS spinner while loading', async () => {
    const publishedDoc = createBlankListeningV2Document('Published Fast');
    const modifiedDoc = { ...publishedDoc, title: 'Edited Fast Draft' };

    let resolveMeta!: (v: unknown) => void;
    let resolveDraft!: (v: unknown) => void;
    let resolvePublished!: (v: unknown) => void;

    getMaterialMetadata.mockImplementationOnce(() => new Promise((r) => { resolveMeta = r; }));
    getDraft.mockImplementationOnce(() => new Promise((r) => { resolveDraft = r; }));
    getPublishedVersion.mockImplementationOnce(() => new Promise((r) => { resolvePublished = r; }));

    render(
      <MemoryRouter initialEntries={[{ pathname: '/teacher/listening-v2/drafts/master_fast', state: { listeningV2StudioKind: 'scratch' } }]}>
        <Routes>
          <Route path="/teacher/listening-v2/drafts/:testId" element={<ListeningV2StudioPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const loadingShell = screen.getByTestId('lisv2-studio-loading');
    expect(loadingShell).toHaveAttribute('role', 'status');
    expect(loadingShell.querySelector('.lisv2-macos-spinner')).not.toBeNull();
    expect(loadingShell.querySelectorAll('.lisv2-macos-spinner-spoke')).toHaveLength(12);
    expect(screen.queryByText(/Opening Listening V2 Studio/i)).toBeNull();

    // Both metadata and draft requests must start in parallel before either resolves.
    expect(getMaterialMetadata).toHaveBeenCalledWith('master_fast');
    expect(getDraft).toHaveBeenCalledWith('master_fast');

    resolveMeta({
      materialKind: 'listening-v2-draft',
      state: 'draft',
      latestVersionId: 'master_fast_v1',
      visibility: 'private',
    });
    resolveDraft({
      testId: 'master_fast',
      ownerId: 'teacher',
      revision: 3,
      document: modifiedDoc,
      publishedVersionId: 'master_fast_v1',
      publishedVersionNumber: 1,
      updatedAt: 3000,
    });

    // Studio must mount immediately even while getPublishedVersion is still pending!
    await screen.findByRole('heading', { name: 'Listening Studio' });
    expect(screen.getByTestId('mock-dirty-since-publish')).toHaveTextContent('false');
    expect(getPublishedVersion).toHaveBeenCalledWith('master_fast_v1');

    // Background hydration updates dirty-since-publish once resolved.
    resolvePublished({
      versionId: 'master_fast_v1',
      versionNumber: 1,
      document: publishedDoc,
    });
    await waitFor(() => {
      expect(screen.getByTestId('mock-dirty-since-publish')).toHaveTextContent('true');
    });
  });
});

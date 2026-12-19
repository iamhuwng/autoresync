import React from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../components/modern', () => ({
  toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn(), info: vi.fn() },
}));
vi.mock('../../services/testStorage', () => ({
  getTestFromFirebase: vi.fn(),
  saveTestToFirebase: vi.fn(),
}));
vi.mock('../../services/thcsTestStorage', () => ({
  getThcsTestFromFirebase: vi.fn(),
}));
vi.mock('./MaterialsAuthoringOverlays', () => ({
  useMaterialsWritingDraftEditor: () => ({ openWritingDraftEditor: vi.fn(), overlay: null }),
  MaterialsAssessmentEditors: ({
    creationOpen,
    onCloseCreation,
    readingV2AutoPipelineLane,
  }: {
    creationOpen: boolean;
    onCloseCreation: () => void;
    readingV2AutoPipelineLane?: string;
  }) => (
    <div data-testid="creation-modal-state" data-open={String(creationOpen)} data-lane={readingV2AutoPipelineLane || ''}>
      {creationOpen ? (
        <button type="button" onClick={onCloseCreation}>
          Close creation modal
        </button>
      ) : null}
    </div>
  ),
}));
vi.mock('./useMaterialsListeningV2', () => ({
  useMaterialsListeningV2: () => ({
    editTest: vi.fn(() => false),
    openMaster: vi.fn(),
    openMasterDraft: vi.fn(),
    previewTest: vi.fn(),
    resumeDraft: vi.fn(),
    masterOverlay: null,
    previewOverlay: null,
  }),
}));

import { useMaterialsAssessmentAuthoring } from './useMaterialsAssessmentAuthoring';

const navigateToSpy = vi.fn();

function Harness({ tick = 0 }: { tick?: number }) {
  const routerNavigate = useNavigate();
  const location = useLocation();
  const navigateTo = React.useCallback((route: string, _params: unknown, options: any) => {
    navigateToSpy(route, _params, options);
    if (route === 'TEACHER_MATERIALS') {
      const search = options?.search
        ? (options.search.startsWith('?') ? options.search : `?${options.search}`)
        : '';
      routerNavigate(`/teacher/materials${search}`, { replace: Boolean(options?.replace), state: options?.state });
    }
    return { success: true };
  }, [routerNavigate]);

  const authoring = useMaterialsAssessmentAuthoring({
    teacherId: 'teacher-1',
    role: 'teacher',
    isPublicLibrary: false,
    navigateTo,
    trackAction: vi.fn(),
    refreshDrafts: vi.fn(),
    refreshTests: vi.fn(),
    showMyContent: vi.fn(),
    openPublishedReadingMaster: vi.fn(),
    resumeReadingDraft: vi.fn(),
    startFromPassageLibrary: vi.fn(),
  });

  return (
    <div data-tick={tick}>
      {authoring.editorOverlay}
      <div data-testid="loc-search">{location.search}</div>
      <div data-testid="loc-state">{JSON.stringify(location.state ?? null)}</div>
      <button
        type="button"
        onClick={() => routerNavigate('/teacher/materials?readingV2AutoPipeline=v4-full-doc', { state: { openCreateModal: true } })}
      >
        Trigger second handoff
      </button>
    </div>
  );
}

describe('useMaterialsAssessmentAuthoring openCreateModal handoff', () => {
  beforeEach(() => {
    navigateToSpy.mockClear();
  });

  it('opens creation modal on cold mount, strips only openCreateModal, preserves search & sibling state, and supports repeat navigations', async () => {
    const view = render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/teacher/materials',
            search: '?readingV2AutoPipeline=v4-full-doc',
            state: {
              openCreateModal: true,
              teacherMaterialsNotice: 'saved',
              preselectedClassId: 'class-9',
            },
          },
        ]}
      >
        <Harness />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('creation-modal-state')).toHaveAttribute('data-open', 'true');
    });
    expect(screen.getByTestId('creation-modal-state')).toHaveAttribute('data-lane', 'v4-full-doc');
    expect(navigateToSpy).toHaveBeenCalledTimes(1);
    expect(navigateToSpy).toHaveBeenCalledWith(
      'TEACHER_MATERIALS',
      {},
      expect.objectContaining({
        force: true,
        replace: true,
        search: '?readingV2AutoPipeline=v4-full-doc',
        state: {
          teacherMaterialsNotice: 'saved',
          preselectedClassId: 'class-9',
        },
        reason: 'teacher_create_test_modal_handoff_consumed',
      }),
    );

    expect(screen.getByTestId('loc-search')).toHaveTextContent('?readingV2AutoPipeline=v4-full-doc');
    expect(JSON.parse(screen.getByTestId('loc-state').textContent || 'null')).toEqual({
      teacherMaterialsNotice: 'saved',
      preselectedClassId: 'class-9',
    });

    // Closing modal & re-rendering with the same location.key must NOT re-open it
    fireEvent.click(screen.getByRole('button', { name: 'Close creation modal' }));
    expect(screen.getByTestId('creation-modal-state')).toHaveAttribute('data-open', 'false');

    view.rerender(
      <MemoryRouter>
        <Harness tick={1} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('creation-modal-state')).toHaveAttribute('data-open', 'false');

    // A second explicit navigation with a new location.key and openCreateModal: true opens it again
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Trigger second handoff' }));
    });
    await waitFor(() => {
      expect(screen.getByTestId('creation-modal-state')).toHaveAttribute('data-open', 'true');
    });
    expect(navigateToSpy).toHaveBeenCalledTimes(2);
    expect(JSON.parse(screen.getByTestId('loc-state').textContent || 'null')).toBeNull();
  });
});

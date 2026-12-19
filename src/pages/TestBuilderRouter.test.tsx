import { createElement } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const navigate = vi.fn();
const mockGet = vi.fn();
const mockListeningBuilder = vi.fn(() => createElement('div', { 'data-testid': 'listening-builder' }, 'Listening Builder'));

vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => navigate,
}));
vi.mock('firebase/database', () => ({
  get: (...args: unknown[]) => mockGet(...args),
  ref: (_db: unknown, path: string) => ({ path }),
}));
vi.mock('../services/firebase', () => ({ database: {} }));
vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({ user: { uid: 'teacher-1' } }),
}));
vi.mock('../services/externalAudioClient', () => ({
  externalAudioAuthoringOptedIn: () => false,
}));
vi.mock('../skills/listening/builders/ListeningTestBuilder', () => ({
  default: (props: Record<string, unknown>) => mockListeningBuilder(props),
}));
vi.mock('./WritingTestBuilder', () => ({ default: () => null }));
vi.mock('./RetiredMaterialNoticePage', () => ({ default: () => null }));

import TestBuilderRouter from './TestBuilderRouter';

describe('TestBuilderRouter', () => {
  it('hands existing material edits to the canonical Teacher Lobby editor dispatcher', async () => {
    render(createElement(MemoryRouter, { initialEntries: ['/create-test?edit=material-123'] }, createElement(TestBuilderRouter)));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/teacher/materials', {
      replace: true,
      state: { editMaterialId: 'material-123', editSource: 'material-profile' },
    }));
  });

  it('loads an owned active Listening draft from RTDB when resuming via query param outside external-audio opt-in', async () => {
    const draftId = 'draft-ed850cad2ea2b1654693ba73cd56cd28';
    const savedDraft = {
      draftId,
      ownerId: 'teacher-1',
      state: 'active',
      conflictToken: 5,
      document: { title: 'Cambridge 14', audioSections: [] },
    };
    mockGet.mockResolvedValueOnce({ val: () => savedDraft });

    render(createElement(
      MemoryRouter,
      { initialEntries: [`/create-test?skill=Listening&draft=${draftId}`] },
      createElement(TestBuilderRouter),
    ));

    expect(await screen.findByTestId('listening-builder')).toBeInTheDocument();
    expect(mockListeningBuilder).toHaveBeenCalledWith(expect.objectContaining({ reloadedDraft: savedDraft }));
  });
});

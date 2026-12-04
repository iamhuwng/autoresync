import { StrictMode } from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { ROUTES } from '../constants/routes';
import ListeningV2StudioPage from './ListeningV2StudioPage';

const { createDraft, navigateTo } = vi.hoisted(() => ({
  createDraft: vi.fn(async () => ({ testId: 'listening-draft' })),
  navigateTo: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'teacher' } }) }));
vi.mock('../hooks/useNavigation', () => ({ useNavigation: () => ({ navigateTo }) }));
vi.mock('../hooks/useFeatureTracking', () => ({ useFeatureTracking: () => ({ trackAction: vi.fn() }) }));
vi.mock('../components/external-audio/DraftAudioChooser', () => ({ DraftAudioChooser: () => null }));
vi.mock('../components/listening-v2/studio', async () => ({
  ...await import('../components/listening-v2/studio/listeningV2StudioFactories'),
  ListeningV2StudioShell: () => <h1>Listening Studio</h1>,
}));
vi.mock('../services/listening-v2/listeningV2Repository.service', () => ({
  createListeningV2Draft: createDraft,
}));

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

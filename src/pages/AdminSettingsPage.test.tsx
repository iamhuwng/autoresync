import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import AdminSettingsPage from './AdminSettingsPage';
import { ToastContainer, toast } from '../components/modern';
import type { AiGatewayHealth, ModelSwitchesMap } from '../services/ai-port';

const {
  authState,
  getAPIKeysMock,
  logoutMock,
  navigateToMock,
  reportingTrackActionMock,
  getAiModelSwitchesMock,
  setAiModelSwitchMock,
  getAiGatewayHealthMock,
  reconcileAiKeysMock,
} = vi.hoisted(() => ({
  authState: {
    user: { uid: 'super-admin-1' },
    profile: { role: 'super_admin' as string },
  },
  getAPIKeysMock: vi.fn(),
  logoutMock: vi.fn(),
  navigateToMock: vi.fn(),
  reportingTrackActionMock: vi.fn(),
  getAiModelSwitchesMock: vi.fn(),
  setAiModelSwitchMock: vi.fn(),
  getAiGatewayHealthMock: vi.fn(),
  reconcileAiKeysMock: vi.fn(),
}));

const defaultSwitches: ModelSwitchesMap = {
  'groq/qwen3.8-27b': { disabled: false },
  'cf/gemma-4-26b-a4b-it': { disabled: false },
  'gemini/gemini-3.5-flash-lite': { disabled: false },
};

const defaultHealth: AiGatewayHealth = {
  timestamp: 1_700_000_000_000,
  keys: {
    gemini: { active: 2, total: 3 },
    groq: { active: 1, total: 1 },
  },
  switches: defaultSwitches,
  pools: [],
};

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: authState.user,
    profile: authState.profile,
    logout: logoutMock,
  }),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({
    navigateTo: navigateToMock,
  }),
}));

vi.mock('../components/navigation', () => ({
  AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('../components/admin/AdminTagManager', () => ({
  AdminTagManager: () => <div>Tags panel</div>,
}));

vi.mock('../components/admin/TestTypeAdminPanel', () => ({
  TestTypeAdminPanel: ({ context, repository }: { context?: unknown; repository?: unknown }) => (
    <section>
      <h2>Test Type Management</h2>
      <button type="button">Create Test Type</button>
      <div data-testid="test-type-admin-context">{context ? 'has-context' : 'missing-context'}</div>
      <div data-testid="test-type-admin-repository">{repository ? 'has-repository' : 'missing-repository'}</div>
    </section>
  ),
}));

vi.mock('../components/admin/PublicBookReviewPanel', () => ({
  PublicBookReviewPanel: ({
    context,
    repository,
    onTrackAction,
  }: {
    context?: unknown;
    repository?: unknown;
    onTrackAction: (actionName: string, metadata?: Record<string, unknown>) => void;
  }) => (
    <section>
      <h2>Public Book Reviews</h2>
      <button
        type="button"
        onClick={() => onTrackAction('approvePublicBookReview', { bookId: 'book-1' })}
      >
        Approve mock Book
      </button>
      <div data-testid="public-book-review-context">{context ? 'has-context' : 'missing-context'}</div>
      <div data-testid="public-book-review-repository">{repository ? 'has-repository' : 'missing-repository'}</div>
    </section>
  ),
}));

vi.mock('../components/ai/AIMaintenanceBanner', () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock('../config/env.config', () => ({
  getEnv: () => ({}),
}));

vi.mock('../services/firebase', () => ({
  database: {},
}));

vi.mock('firebase/database', () => ({
  get: vi.fn(async () => ({ val: () => ({}) })),
  onValue: vi.fn(() => vi.fn()),
  ref: vi.fn((_database: unknown, path: string) => ({ path })),
  remove: vi.fn(),
  set: vi.fn(),
}));

vi.mock('../services/api-keys.service', () => ({
  getAPIKeys: getAPIKeysMock,
  addAPIKey: vi.fn(),
  updateAPIKey: vi.fn(),
  deleteAPIKey: vi.fn(),
  subscribeToAPIKeys: vi.fn((callback: (config: unknown) => void) => {
    callback({ gemini: {}, groq: {} });
    return vi.fn();
  }),
}));

vi.mock('../services/ai-port', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/ai-port')>();
  return {
    ...actual,
    aiPort: {
      ...actual.aiPort,
      getAiModelSwitches: getAiModelSwitchesMock,
      setAiModelSwitch: setAiModelSwitchMock,
      getAiGatewayHealth: getAiGatewayHealthMock,
      reconcileAiKeys: reconcileAiKeysMock,
    },
  };
});

vi.mock('../services/reportingService', () => ({
  reportingService: {
    trackAction: reportingTrackActionMock,
  },
}));

describe('AdminSettingsPage Test Type settings', () => {
  beforeEach(() => {
    authState.user = { uid: 'super-admin-1' };
    authState.profile = { role: 'super_admin' };
    getAPIKeysMock.mockReset();
    getAPIKeysMock.mockResolvedValue({ gemini: {}, groq: {} });
    logoutMock.mockReset();
    navigateToMock.mockReset();
    reportingTrackActionMock.mockReset();
    getAiModelSwitchesMock.mockReset();
    getAiModelSwitchesMock.mockResolvedValue(defaultSwitches);
    setAiModelSwitchMock.mockReset();
    getAiGatewayHealthMock.mockReset();
    getAiGatewayHealthMock.mockResolvedValue(defaultHealth);
    reconcileAiKeysMock.mockReset();
    toast.clear();
  });

  it('mounts Test Type management only for super admins', async () => {
    render(<AdminSettingsPage />);

    const testTypesButton = await screen.findByRole('button', {
      name: /Show Test Types settings section/i,
    });
    fireEvent.click(testTypesButton);

    expect(await screen.findByText('Test Type Management')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create Test Type/i })).toBeInTheDocument();
    expect(screen.getByTestId('test-type-admin-context')).toHaveTextContent('has-context');
    expect(screen.getByTestId('test-type-admin-repository')).toHaveTextContent('has-repository');

    await waitFor(() => {
      expect(reportingTrackActionMock).toHaveBeenCalledWith(
        'adminPanel',
        'switchTestTypeSettingsSection',
        { section: 'test_types' },
      );
    });
  });

  it('routes public Book reviews through Admin Settings with action tracking', async () => {
    render(<AdminSettingsPage />);

    const bookReviewsButton = await screen.findByRole('button', {
      name: /Show public Book reviews settings section/i,
    });
    fireEvent.click(bookReviewsButton);

    expect(await screen.findByText('Public Book Reviews')).toBeInTheDocument();
    expect(screen.getByTestId('public-book-review-context')).toHaveTextContent('has-context');
    expect(screen.getByTestId('public-book-review-repository')).toHaveTextContent('has-repository');

    fireEvent.click(screen.getByRole('button', { name: /Approve mock Book/i }));

    await waitFor(() => {
      expect(reportingTrackActionMock).toHaveBeenCalledWith(
        'adminPanel',
        'switchPublicBookReviewsSettingsSection',
        { section: 'public_book_reviews' },
      );
      expect(reportingTrackActionMock).toHaveBeenCalledWith(
        'adminPanel',
        'approvePublicBookReview',
        { bookId: 'book-1' },
      );
    });
  });

  it('does not expose Test Type management to non-super-admin users', () => {
    authState.profile = { role: 'teacher' };

    render(<AdminSettingsPage />);

    expect(screen.getByText('Access Denied')).toBeInTheDocument();
    expect(screen.queryByText('Test Type Management')).not.toBeInTheDocument();
  });
});

describe('AdminSettingsPage AI Gateway Switches, Health, and Key Reconcile UI', () => {
  beforeEach(() => {
    authState.user = { uid: 'super-admin-1' };
    authState.profile = { role: 'super_admin' };
    getAPIKeysMock.mockReset();
    getAPIKeysMock.mockResolvedValue({ gemini: {}, groq: {} });
    reportingTrackActionMock.mockReset();
    getAiModelSwitchesMock.mockReset();
    getAiModelSwitchesMock.mockResolvedValue(defaultSwitches);
    setAiModelSwitchMock.mockReset();
    getAiGatewayHealthMock.mockReset();
    getAiGatewayHealthMock.mockResolvedValue(defaultHealth);
    reconcileAiKeysMock.mockReset();
    toast.clear();
  });

  it('loads model switches and health (including empty pool state), then refreshes pool metrics', async () => {
    render(
      <>
        <ToastContainer />
        <AdminSettingsPage />
      </>,
    );

    expect(await screen.findByText('AI Gateway Model Switches')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /groq\/qwen3\.8-27b/i })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: /cf\/gemma-4-26b-a4b-it/i })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: /gemini\/gemini-3\.5-flash-lite/i })).toHaveAttribute('aria-checked', 'true');

    expect(screen.getByText('2 / 3 active')).toBeInTheDocument();
    expect(screen.getByText('1 / 1 active')).toBeInTheDocument();
    expect(screen.getByText('No model pools have recorded activity yet.')).toBeInTheDocument();

    // Refresh with active pool activity including cooldown + healthy rows
    getAiGatewayHealthMock.mockResolvedValueOnce({
      ...defaultHealth,
      pools: [
        {
          provider: 'groq',
          keyId: 'key-groq-1',
          model: 'qwen/qwen3.8-27b',
          requestsThisMinute: 4,
          requestsToday: 29,
          cooldownUntil: Date.now() + 45_000,
          cooldownRemainingSeconds: 45,
          cooldownReason: 'rate_limited',
        },
        {
          provider: 'gemini',
          keyId: 'key-gem-1',
          model: 'gemini-3.5-flash-lite',
          requestsThisMinute: 1,
          requestsToday: 12,
          cooldownUntil: null,
          cooldownRemainingSeconds: 0,
          cooldownReason: null,
        },
      ],
    });

    fireEvent.click(screen.getByRole('button', { name: /Refresh Health/i }));

    expect(await screen.findByText('Cooldown: 45s (rate_limited)')).toBeInTheDocument();
    expect(screen.getByText('Healthy')).toBeInTheDocument();
    expect(screen.getByText('key-groq-1')).toBeInTheDocument();
    expect(screen.getByText('29')).toBeInTheDocument();
    expect(reportingTrackActionMock).toHaveBeenCalledWith('adminPanel', 'refreshAiGatewayHealth', undefined);
    expect(screen.getByRole('status')).toHaveTextContent(/AI gateway health refreshed/i);
  });

  it('toggles a model switch from server response and announces success or error', async () => {
    setAiModelSwitchMock.mockResolvedValueOnce({
      ...defaultSwitches,
      'groq/qwen3.8-27b': { disabled: true },
    });

    render(
      <>
        <ToastContainer />
        <AdminSettingsPage />
      </>,
    );

    const groqSwitch = await screen.findByRole('switch', { name: /groq\/qwen3\.8-27b/i });
    fireEvent.click(groqSwitch);

    await waitFor(() => {
      expect(setAiModelSwitchMock).toHaveBeenCalledWith('groq/qwen3.8-27b', true);
      expect(groqSwitch).toHaveAttribute('aria-checked', 'false');
    });
    expect(reportingTrackActionMock).toHaveBeenCalledWith('adminPanel', 'toggleAiModelSwitch', {
      modelId: 'groq/qwen3.8-27b',
      disabled: true,
    });
    expect(screen.getByRole('status')).toHaveTextContent(/Disabled model Qwen 3\.8 27B/i);

    // Error handling when toggle fails
    setAiModelSwitchMock.mockRejectedValueOnce(new Error('503 ai_unavailable'));
    fireEvent.click(groqSwitch);

    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not update switch/i);
    expect(groqSwitch).toHaveAttribute('aria-checked', 'false');
  });

  it('retains a confirmed off switch when an earlier refresh completes afterward', async () => {
    setAiModelSwitchMock.mockResolvedValueOnce({
      ...defaultSwitches,
      'groq/qwen3.8-27b': { disabled: true },
    });
    render(<AdminSettingsPage />);
    const groqSwitch = await screen.findByRole('switch', { name: /groq\/qwen3\.8-27b/i });
    let completeRefresh!: (health: AiGatewayHealth) => void;
    getAiGatewayHealthMock.mockReturnValueOnce(new Promise<AiGatewayHealth>((resolve) => {
      completeRefresh = resolve;
    }));

    fireEvent.click(screen.getByRole('button', { name: /Refresh Health/i }));
    expect(screen.getByRole('button', { name: 'Reconcile Keys' })).toBeDisabled();
    fireEvent.click(groqSwitch);
    await waitFor(() => expect(groqSwitch).toHaveAttribute('aria-checked', 'false'));

    await act(async () => completeRefresh(defaultHealth));
    expect(screen.getByRole('button', { name: /Refresh Health/i })).toBeEnabled();
    expect(groqSwitch).toHaveAttribute('aria-checked', 'false');
  });

  it('keeps an open reconciliation confirmation disabled during a model switch write', async () => {
    render(<AdminSettingsPage />);
    const groqSwitch = await screen.findByRole('switch', { name: /groq\/qwen3\.8-27b/i });
    fireEvent.click(screen.getByRole('button', { name: 'Reconcile Keys' }));
    let completeToggle!: (switches: ModelSwitchesMap) => void;
    setAiModelSwitchMock.mockReturnValueOnce(new Promise<ModelSwitchesMap>((resolve) => {
      completeToggle = resolve;
    }));
    fireEvent.click(groqSwitch);

    const confirm = screen.getByRole('button', { name: 'Confirm Reconciliation' });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(reconcileAiKeysMock).not.toHaveBeenCalled();
    await act(async () => completeToggle({
      ...defaultSwitches,
      'groq/qwen3.8-27b': { disabled: true },
    }));
    expect(confirm).toBeEnabled();
  });

  it('reconciles AI keys, refreshes key list + health, announces summary, and handles reconcile failure', async () => {
    reconcileAiKeysMock.mockResolvedValueOnce({
      reconciled: true,
      added: 2,
      updated: 1,
      removed: 1,
      total: 4,
    });

    render(
      <>
        <ToastContainer />
        <AdminSettingsPage />
      </>,
    );

    await screen.findByRole('switch', { name: /groq\/qwen3\.8-27b/i });
    const reconcileBtn = screen.getByRole('button', { name: 'Reconcile Keys' });
    expect(reconcileBtn).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(reconcileBtn);
    expect(reconcileBtn).toHaveAttribute('aria-expanded', 'true');
    expect(reconcileAiKeysMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Confirm Reconciliation' })).toHaveAccessibleDescription(
      /post-rollback recovery.*60 seconds.*no key edits/i,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel', exact: true }));
    expect(reconcileAiKeysMock).not.toHaveBeenCalled();
    expect(reconcileBtn).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Confirm Reconciliation' })).not.toBeInTheDocument();
    expect(reportingTrackActionMock).toHaveBeenCalledWith('adminPanel', 'cancelAiKeyReconcile', undefined);

    fireEvent.click(reconcileBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reconciliation' }));

    await waitFor(() => {
      expect(reconcileAiKeysMock).toHaveBeenCalledTimes(1);
      expect(getAPIKeysMock).toHaveBeenCalledWith(true);
      expect(getAiGatewayHealthMock).toHaveBeenCalledTimes(2);
    });

    expect(reportingTrackActionMock).toHaveBeenCalledWith('adminPanel', 'reconcileAiKeys', {
      added: 2,
      updated: 1,
      removed: 1,
      total: 4,
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      /Reconciled AI keys: 2 added, 1 updated, 1 removed \(4 total\)\./i,
    );

    // Error handling when reconcile fails
    reconcileAiKeysMock.mockRejectedValueOnce(new Error('500 failed'));
    await waitFor(() => expect(reconcileBtn).toBeEnabled());
    fireEvent.click(reconcileBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reconciliation' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not reconcile AI keys/i);
  });

  it('reports reconciliation as committed even when the key-list refresh fails', async () => {
    const summary = { reconciled: true, added: 0, updated: 1, removed: 0, total: 2 };
    reconcileAiKeysMock.mockResolvedValueOnce(summary);
    getAPIKeysMock.mockImplementation(async (force?: boolean) => {
      if (force) throw new Error('Key-list refresh failed');
      return { gemini: {}, groq: {} };
    });
    getAiGatewayHealthMock
      .mockResolvedValueOnce(defaultHealth)
      .mockResolvedValueOnce({ ...defaultHealth, keys: { ...defaultHealth.keys, groq: { active: 0, total: 1 } } });

    render(
      <>
        <ToastContainer />
        <AdminSettingsPage />
      </>,
    );
    await screen.findByRole('switch', { name: /groq\/qwen3\.8-27b/i });
    fireEvent.click(screen.getByRole('button', { name: 'Reconcile Keys' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reconciliation' }));

    expect(await screen.findByText(/Reconciled AI keys: 0 added, 1 updated, 0 removed/i)).toBeVisible();
    expect(await screen.findByText(/keys were reconciled, but the panel could not refresh/i)).toBeVisible();
    expect(screen.queryByText(/Could not reconcile AI keys/i)).not.toBeInTheDocument();
    expect(screen.getByText('0 / 1 active')).toBeVisible();
    expect(reportingTrackActionMock).toHaveBeenCalledWith('adminPanel', 'reconcileAiKeys', {
      added: 0, updated: 1, removed: 0, total: 2,
    });
  });
});

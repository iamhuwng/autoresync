import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminSettingsPage from './AdminSettingsPage';

const mockNavigateTo = vi.fn();
const mockLogout = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockToastInfo = vi.fn();
const mockToastWarning = vi.fn();
const mockLogAuditEvent = vi.fn();

const mockGetAPIKeys = vi.fn();
const mockSubscribeToAPIKeys = vi.fn();
const mockAddAPIKey = vi.fn();
const mockUpdateAPIKey = vi.fn();
const mockDeleteAPIKey = vi.fn();

const mockGetAiModelSwitches = vi.fn();
const mockGetAiGatewayHealth = vi.fn();
const mockSetAiModelSwitch = vi.fn();
const mockReconcileAiKeys = vi.fn();

const mockGetAllUsersSecure = vi.fn();
const mockDryRunOwnershipMigration = vi.fn();
const mockRunOwnershipMigrationGuarded = vi.fn();

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'super_admin_uid_001' },
    profile: { role: 'super_admin', displayName: 'Primary Owner' },
    logout: mockLogout,
  }),
}));

vi.mock('../hooks/useAppNavigate', () => ({
  useAppNavigate: () => ({
    navigateTo: mockNavigateTo,
    goBack: vi.fn(),
  }),
}));

vi.mock('../components/navigation', () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="admin-layout">{children}</div>
  ),
}));

vi.mock('../components/ai/AIMaintenanceBanner', () => ({
  default: () => null,
}));

vi.mock('../components/notifications/external', () => ({
  ExternalConnectionManagePanel: ({ mode }: { mode: string }) => (
    <div data-testid="external-connection-panel">External Notifications Panel ({mode})</div>
  ),
}));

vi.mock('../services/externalNotifications', () => ({
  externalNotificationClient: {
    isEnabled: () => true,
  },
}));

vi.mock('../services/api-keys.service', () => ({
  getAPIKeys: (...args: unknown[]) => mockGetAPIKeys(...args),
  subscribeToAPIKeys: (...args: unknown[]) => mockSubscribeToAPIKeys(...args),
  addAPIKey: (...args: unknown[]) => mockAddAPIKey(...args),
  updateAPIKey: (...args: unknown[]) => mockUpdateAPIKey(...args),
  deleteAPIKey: (...args: unknown[]) => mockDeleteAPIKey(...args),
}));

vi.mock('../services/ai-port', () => ({
  aiPort: {
    getAiModelSwitches: (...args: unknown[]) => mockGetAiModelSwitches(...args),
    getAiGatewayHealth: (...args: unknown[]) => mockGetAiGatewayHealth(...args),
    setAiModelSwitch: (...args: unknown[]) => mockSetAiModelSwitch(...args),
    reconcileAiKeys: (...args: unknown[]) => mockReconcileAiKeys(...args),
  },
}));

vi.mock('../services/userService', () => ({
  getAllUsersSecure: (...args: unknown[]) => mockGetAllUsersSecure(...args),
}));

vi.mock('../services/migrations/addOwnershipFields', () => ({
  dryRunOwnershipMigration: (...args: unknown[]) => mockDryRunOwnershipMigration(...args),
  runOwnershipMigrationGuarded: (...args: unknown[]) => mockRunOwnershipMigrationGuarded(...args),
}));

vi.mock('../services/auditService', () => ({
  logAuditEvent: (...args: unknown[]) => mockLogAuditEvent(...args),
}));

vi.mock('../services/reportingService', () => ({
  reportingService: {
    trackAction: vi.fn(),
  },
}));

vi.mock('../components/modern', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '../components/modern',
  );
  return {
    ...actual,
    toast: {
      success: (...args: unknown[]) => mockToastSuccess(...args),
      error: (...args: unknown[]) => mockToastError(...args),
      info: (...args: unknown[]) => mockToastInfo(...args),
      warning: (...args: unknown[]) => mockToastWarning(...args),
    },
  };
});

const SAMPLE_KEYS = {
  gemini: {
    gem_1: {
      id: 'gem_1',
      provider: 'gemini',
      label: 'Gemini Prod 1',
      keyPreview: 'AIza...9999',
      isActive: true,
      createdAt: Date.UTC(2026, 10, 1),
    },
  },
  groq: {},
};

const SAMPLE_USERS = [
  { uid: 'super_admin_uid_001', email: 'owner@test.com', displayName: 'Owner Admin', role: 'super_admin' },
  { uid: 'teacher_uid_002', email: 'teacher@test.com', displayName: 'Lead Teacher', role: 'teacher' },
  { uid: 'student_uid_003', email: 'student@test.com', displayName: 'Regular Student', role: 'student' },
];

describe('AdminSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
    if (typeof HTMLDialogElement !== 'undefined') {
      if (!HTMLDialogElement.prototype.showModal) {
        HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
          this.setAttribute('open', '');
        };
      }
      if (!HTMLDialogElement.prototype.close) {
        HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
          this.removeAttribute('open');
        };
      }
    }

    mockGetAPIKeys.mockResolvedValue(SAMPLE_KEYS);
    mockSubscribeToAPIKeys.mockImplementation((cb: (data: typeof SAMPLE_KEYS) => void) => {
      cb(SAMPLE_KEYS);
      return vi.fn();
    });
    mockGetAiModelSwitches.mockResolvedValue({
      'groq/qwen3.8-27b': { disabled: false },
      'cf/gemma-4-26b-a4b-it': { disabled: false },
      'gemini/gemini-3.5-flash-lite': { disabled: false },
    });
    mockGetAiGatewayHealth.mockResolvedValue({
      keys: { gemini: { active: 1, total: 1 }, groq: { active: 0, total: 0 } },
      switches: {},
      pools: [],
    });
    mockGetAllUsersSecure.mockResolvedValue(SAMPLE_USERS);
    mockDryRunOwnershipMigration.mockResolvedValue({
      testsToMigrate: 4,
      classesToMigrate: 2,
    });
    mockRunOwnershipMigrationGuarded.mockResolvedValue({
      success: true,
      testsUpdated: 4,
      classesUpdated: 2,
      errors: [],
    });
    mockDeleteAPIKey.mockResolvedValue(undefined);
  });

  it('renders only the 3 scoped Platform Config tabs and removes relocated junk-drawer tabs', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/settings']}>
        <AdminSettingsPage />
      </MemoryRouter>,
    );

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    expect(screen.getByRole('tab', { name: /AI Gateway & Keys/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /External Notifications/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Maintenance/i })).toBeInTheDocument();

    expect(screen.queryByRole('tab', { name: /Tags/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Test Types/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Book Reviews/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /External Audio/i })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Gemini Prod 1')).toBeInTheDocument();
    });
  });

  it('opens NativeDialog for Add Key and provides accessible labels + Tier-1 delete confirmation for key actions', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/settings']}>
        <AdminSettingsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Gemini Prod 1')).toBeInTheDocument();
    });

    // Accessible icon button aria-labels
    expect(screen.getByRole('button', { name: 'Deactivate Gemini Prod 1' })).toBeInTheDocument();
    const deleteBtn = screen.getByRole('button', { name: 'Delete Gemini Prod 1' });
    expect(deleteBtn).toBeInTheDocument();

    // Open Add Key NativeDialog
    fireEvent.click(screen.getByRole('button', { name: /Add Gemini Key/i }));
    expect(screen.getByText('Add Google Gemini API Key')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Delete key opens Tier-1 confirmation before calling deleteAPIKey
    fireEvent.click(deleteBtn);
    expect(mockDeleteAPIKey).not.toHaveBeenCalled();
    expect(screen.getByText('Delete API key')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete key' }));
    await waitFor(() => {
      expect(mockDeleteAPIKey).toHaveBeenCalledWith('gem_1');
      expect(mockLogAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'DELETE',
          target: 'ai_api_key',
          targetId: 'gem_1',
        }),
        expect.anything(),
      );
    });
  });

  it('supports ?tab=maintenance deep link, verified owner selector, and Tier-2 phrase gate before migration', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/settings?tab=maintenance']}>
        <AdminSettingsPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('tab', { name: /Maintenance/i })).toHaveAttribute('aria-selected', 'true');

    await waitFor(() => {
      expect(screen.getByTestId('migration-tests-count')).toHaveTextContent('4');
      expect(screen.getByTestId('migration-classes-count')).toHaveTextContent('2');
    });

    const ownerSelect = screen.getByLabelText('Verified Target Owner Account') as HTMLSelectElement;
    expect(ownerSelect.options.length).toBe(2);
    expect(screen.getByRole('option', { name: /Owner Admin/i })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Lead Teacher/i })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Regular Student/i })).not.toBeInTheDocument();

    fireEvent.change(ownerSelect, { target: { value: 'teacher_uid_002' } });
    fireEvent.click(screen.getByRole('button', { name: 'Execute Ownership Migration' }));

    const runBtn = screen.getByRole('button', { name: 'Run migration' });
    expect(runBtn).toBeDisabled();
    expect(mockRunOwnershipMigrationGuarded).not.toHaveBeenCalled();

    const phraseInput = screen.getByPlaceholderText('MIGRATE LEGACY OWNERSHIP');
    fireEvent.change(phraseInput, { target: { value: 'MIGRATE LEGACY OWNERSHIP' } });
    expect(runBtn).not.toBeDisabled();

    fireEvent.click(runBtn);

    await waitFor(() => {
      expect(mockRunOwnershipMigrationGuarded).toHaveBeenCalledWith('teacher_uid_002');
      expect(mockLogAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          target: 'legacy_ownership_migration',
          targetId: 'teacher_uid_002',
        }),
        expect.anything(),
      );
      expect(mockToastSuccess).toHaveBeenCalledWith(
        'Ownership migration completed: 4 tests, 2 classes updated.',
      );
    });
  });

  it('renders External Notifications governance panel on the External Notifications tab', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/settings?tab=notifications']}>
        <AdminSettingsPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('tab', { name: /External Notifications/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Pilot Allowlist Active')).toBeInTheDocument();
    expect(screen.getByTestId('external-connection-panel')).toHaveTextContent('super_admin');
    await waitFor(() => {
      expect(mockGetAPIKeys).toHaveBeenCalled();
    });
  });

  it('shows an error state with Retry instead of false empty pools when getAPIKeys fails', async () => {
    mockSubscribeToAPIKeys.mockImplementation(() => vi.fn());
    mockGetAPIKeys.mockRejectedValueOnce(new Error('503 ai_unavailable'));

    render(
      <MemoryRouter initialEntries={['/admin/settings']}>
        <AdminSettingsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Could not load API keys.')).toBeInTheDocument();
      expect(screen.getByText('503 ai_unavailable')).toBeInTheDocument();
    });
    expect(screen.queryByText(/No Gemini keys configured/i)).not.toBeInTheDocument();

    mockGetAPIKeys.mockResolvedValueOnce(SAMPLE_KEYS);
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    await waitFor(() => {
      expect(screen.getByText('Gemini Prod 1')).toBeInTheDocument();
    });
  });

  it('announces duplicate keys honestly with toast.info without logging a misleading CREATE audit event', async () => {
    mockAddAPIKey.mockResolvedValueOnce({
      id: 'gem_1',
      provider: 'gemini',
      label: 'Gemini Prod 1',
      keyPreview: 'AIza...9999',
      isActive: true,
      createdAt: Date.UTC(2026, 10, 1),
      createdBy: 'super_admin_uid_001',
      created: false,
    });

    render(
      <MemoryRouter initialEntries={['/admin/settings']}>
        <AdminSettingsPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Gemini Prod 1')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Add Gemini Key/i }));
    fireEvent.change(screen.getByLabelText('Key Label'), { target: { value: 'Duplicate Label' } });
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'AIzaSyDuplicateKeyValue123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));

    await waitFor(() => {
      expect(mockToastInfo).toHaveBeenCalledWith(
        'This gemini key is already in the pool as "Gemini Prod 1".',
      );
    });
    expect(mockToastSuccess).not.toHaveBeenCalled();
    expect(mockLogAuditEvent).not.toHaveBeenCalled();
  });

  it('syncs tab query param via useRouteQuery, omits ?tab for default ai, and falls back on invalid tab', async () => {
    const LocationProbe = () => {
      const location = useLocation();
      return <div data-testid="location-search">{location.search}</div>;
    };

    render(
      <MemoryRouter initialEntries={['/admin/settings?tab=bogus']}>
        <AdminSettingsPage />
        <LocationProbe />
      </MemoryRouter>,
    );

    expect(screen.getByRole('tab', { name: /AI Gateway & Keys/i })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('tab', { name: /External Notifications/i }));
    expect(screen.getByTestId('location-search')).toHaveTextContent('?tab=notifications');
    expect(screen.getByRole('tab', { name: /External Notifications/i })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('tab', { name: /AI Gateway & Keys/i }));
    expect(screen.getByTestId('location-search')).toHaveTextContent('');
    expect(screen.getByRole('tab', { name: /AI Gateway & Keys/i })).toHaveAttribute('aria-selected', 'true');

    await waitFor(() => {
      expect(mockGetAPIKeys).toHaveBeenCalled();
    });
  });
});

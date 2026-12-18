import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminBackupPage from './AdminBackupPage';

const mockLogout = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockToastInfo = vi.fn();
const mockLogAuditEvent = vi.fn();

const mockGetBackupHistory = vi.fn();
const mockGetHealthStatus = vi.fn();
const mockTriggerBackup = vi.fn();
const mockGetBackupStatus = vi.fn();
const mockDownloadBackup = vi.fn();
const mockGetMediaDelta = vi.fn();
const mockDownloadMediaFile = vi.fn();
const mockGetRestorePreview = vi.fn();
const mockExecuteRestore = vi.fn();
const mockGetRestoreStatus = vi.fn();

vi.mock('../services/backupService', () => ({
  getBackupHistory: (...args: unknown[]) => mockGetBackupHistory(...args),
  getHealthStatus: (...args: unknown[]) => mockGetHealthStatus(...args),
  triggerBackup: (...args: unknown[]) => mockTriggerBackup(...args),
  getBackupStatus: (...args: unknown[]) => mockGetBackupStatus(...args),
  downloadBackup: (...args: unknown[]) => mockDownloadBackup(...args),
  getMediaDelta: (...args: unknown[]) => mockGetMediaDelta(...args),
  downloadMediaFile: (...args: unknown[]) => mockDownloadMediaFile(...args),
  getRestorePreview: (...args: unknown[]) => mockGetRestorePreview(...args),
  executeRestore: (...args: unknown[]) => mockExecuteRestore(...args),
  getRestoreStatus: (...args: unknown[]) => mockGetRestoreStatus(...args),
}));

vi.mock('../services/auditService', () => ({
  logAuditEvent: (...args: unknown[]) => mockLogAuditEvent(...args),
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'owner_admin_uid_123456' },
    profile: { role: 'super_admin' },
    logout: mockLogout,
  }),
}));

vi.mock('../components/navigation', () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="admin-layout">{children}</div>
  ),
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
      warning: vi.fn(),
    },
  };
});

const SAMPLE_HISTORY = [
  {
    backupId: 'bkp_2026_12_16',
    type: 'full',
    trigger: 'auto',
    createdAt: '2026-12-16T03:00:00.000Z',
    status: 'complete',
    includesFirestore: true,
    totalSizeBytes: 2_621_440,
    entityCounts: { rtdb: { users: 42 }, firestore: { courses: 5 } },
    firestoreSkipReason: null,
  },
];

const SAMPLE_HEALTH = {
  status: 'ok',
  primaryR2: true,
  backupR2: true,
  firebase: true,
  quotaStatus: {
    firestoreReadsToday: 1200,
    rtdbBytesThisMonth: 500_000,
  },
  mediaChain: {
    lastBackupId: 'media_1',
    sequenceNumber: 2,
    lastBackupDate: '2026-12-15T03:00:00.000Z',
    chainLength: 2,
    checkpointInterval: 6,
  },
};

const SAMPLE_PREVIEW = {
  backupId: 'bkp_2026_12_16',
  backupDate: '2026-12-16T03:00:00.000Z',
  categories: [
    { name: 'users', backupCount: 42, currentCount: 40, difference: 2, status: 'extra' },
    { name: 'notifications', backupCount: 15, currentCount: 15, difference: 0, status: 'match' },
  ],
  includesFirestore: true,
  firestoreMergeAvailable: { available: false },
  gdprExcludedCount: 3,
  warnings: ['Verify active live sessions before restoring.'],
};

function renderAdminBackupPage() {
  return render(
    <MemoryRouter initialEntries={['/admin/backup']}>
      <AdminBackupPage />
    </MemoryRouter>,
  );
}

describe('AdminBackupPage', () => {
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
    mockGetBackupHistory.mockResolvedValue(SAMPLE_HISTORY);
    mockGetHealthStatus.mockResolvedValue(SAMPLE_HEALTH);
    mockGetRestorePreview.mockResolvedValue(SAMPLE_PREVIEW);
    mockExecuteRestore.mockResolvedValue({ restoreId: 'rst_99' });
    mockGetRestoreStatus.mockResolvedValue({ completedAt: '2026-12-16T03:05:00.000Z' });
  });

  it('renders the snapshot ledger and honest 3-column Coverage Matrix', async () => {
    renderAdminBackupPage();

    await waitFor(() => {
      expect(screen.getByText('bkp_2026_12_16')).toBeInTheDocument();
    });

    const ledger = screen.getByRole('region', { name: 'Backup snapshot history' });
    expect(within(ledger).getByText('2.5 MB')).toBeInTheDocument();

    const matrix = screen.getByTestId('backup-coverage-matrix');
    expect(within(matrix).getByText('R2 Snapshot ZIP')).toBeInTheDocument();
    expect(within(matrix).getByText('Media Delta Export')).toBeInTheDocument();
    expect(within(matrix).getByText('Outside Archive')).toBeInTheDocument();
    expect(within(matrix).getByText(/parsingCache/i)).toBeInTheDocument();
    expect(within(matrix).getByText(/thcs-gemma/i)).toBeInTheDocument();
  });

  it('displays the Single-Owner Break-Glass alert when backupService returns HTTP 403', async () => {
    mockGetBackupHistory.mockRejectedValue(new Error('HTTP 403 Forbidden: ADMIN_UID mismatch'));
    mockGetHealthStatus.mockRejectedValue(new Error('HTTP 403 Forbidden'));

    renderAdminBackupPage();

    const alert = await screen.findByTestId('backup-single-owner-alert');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent(/r2-backup-worker/i);
    expect(alert).toHaveTextContent(/ADMIN_UID/);
  });

  it('opens NativeDialog restore preview and enforces Tier-2 typed phrase before executeRestore and audit logging', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    renderAdminBackupPage();

    await waitFor(() => {
      expect(screen.getByText('bkp_2026_12_16')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Preview Restore/i }));

    await waitFor(() => {
      expect(screen.getByText('Restore Preview: bkp_2026_12_16')).toBeInTheDocument();
    });

    expect(screen.getByText(/3 GDPR-deleted entities will remain excluded/i)).toBeInTheDocument();
    expect(screen.getByText(/automatic pre-restore safety snapshot/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Continue to Restore/i }));

    const executeBtn = screen.getByRole('button', { name: 'Execute restore' });
    expect(executeBtn).toBeDisabled();
    expect(mockExecuteRestore).not.toHaveBeenCalled();

    const phraseInput = screen.getByPlaceholderText('RESTORE bkp_2026_12_16');
    fireEvent.change(phraseInput, { target: { value: 'RESTORE bkp_2026_12_16' } });
    expect(executeBtn).not.toBeDisabled();

    fireEvent.click(executeBtn);

    await waitFor(() => {
      expect(mockExecuteRestore).toHaveBeenCalledWith(
        expect.objectContaining({
          backupId: 'bkp_2026_12_16',
          mode: 'smart_auto',
          scope: ['users'],
        }),
      );
      expect(mockLogAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          target: 'backup_restore',
          targetId: 'rst_99',
        }),
        expect.anything(),
      );
      expect(mockToastInfo).toHaveBeenCalledWith('Restore started.');
    });

    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('uses NativeDialog confirmation instead of window.confirm for Media Delta Export', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    mockGetMediaDelta.mockResolvedValue({
      type: 'delta',
      sequenceNumber: 3,
      files: [{ key: 'audio/track1.mp3', sizeBytes: 1024 }],
      totalSizeBytes: 1024,
      chainInfo: 'Full #1 -> Delta #3',
    });

    renderAdminBackupPage();

    await waitFor(() => {
      expect(screen.getByText('bkp_2026_12_16')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Media Delta Export/i }));

    await waitFor(() => {
      expect(screen.getByText('Download local media delta')).toBeInTheDocument();
    });

    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});

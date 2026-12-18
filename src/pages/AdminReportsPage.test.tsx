import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminReportsPage, {
  CHECK2_FRESHNESS_MS,
  CHECK3_FRESHNESS_MS,
  derivePipelineStatus,
  formatVietnamTimestamp,
} from './AdminReportsPage';

const mockLogout = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockToastInfo = vi.fn();
const mockSet = vi.fn();
const mockGet = vi.fn();
const mockGetRecentAuditLogs = vi.fn();
const mockLogAuditEvent = vi.fn();
const mockApplyReindexPlan = vi.fn();
const mockGetAiGatewayHealth = vi.fn();
const mockIsSentryEnabled = vi.fn(() => false);
let sentryUnavailableListener: (() => void) | null = null;

type SnapshotCallback = (snapshot: { val: () => unknown }) => void;
type ErrorCallback = (error: Error) => void;

const rtdbValues = new Map<string, unknown>();
const rtdbErrors = new Map<string, Error>();

function resolveRefPath(refOrQuery: unknown): string {
  if (typeof refOrQuery === 'string') {
    return refOrQuery;
  }
  if (refOrQuery && typeof refOrQuery === 'object' && 'path' in refOrQuery) {
    return String((refOrQuery as { path: string }).path);
  }
  return '';
}

vi.mock('firebase/database', () => ({
  ref: (_db: unknown, path?: string) => ({ path: path ?? '' }),
  query: (targetRef: { path: string }) => ({ path: targetRef.path }),
  limitToLast: (count: number) => ({ limitToLast: count }),
  onValue: (
    targetRef: { path: string },
    onData: SnapshotCallback,
    onError?: ErrorCallback,
  ) => {
    const path = resolveRefPath(targetRef);
    const error = rtdbErrors.get(path);
    if (error && onError) {
      onError(error);
    } else {
      const value = rtdbValues.has(path) ? rtdbValues.get(path) : null;
      onData({ val: () => value });
    }
    return vi.fn();
  },
  get: (targetRef: { path: string }) => mockGet(resolveRefPath(targetRef)),
  set: (targetRef: { path: string }, value: unknown) =>
    mockSet(resolveRefPath(targetRef), value),
  update: vi.fn(),
}));

vi.mock('../services/firebase', () => ({
  database: {},
}));

vi.mock('../services/auditService', () => ({
  getRecentAuditLogs: (...args: unknown[]) => mockGetRecentAuditLogs(...args),
  logAuditEvent: (...args: unknown[]) => mockLogAuditEvent(...args),
}));

vi.mock('../services/resultVisibilityReindex.service', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '../services/resultVisibilityReindex.service',
  );
  return {
    ...actual,
    applyTeacherResultReindexPlan: (...args: unknown[]) => mockApplyReindexPlan(...args),
  };
});

vi.mock('../services/ai-port', () => ({
  aiPort: {
    getAiGatewayHealth: (...args: unknown[]) => mockGetAiGatewayHealth(...args),
  },
}));

vi.mock('../services/sentryClient', () => ({
  isSentryEnabled: () => mockIsSentryEnabled(),
  onSentryUnavailable: (listener: () => void) => {
    sentryUnavailableListener = listener;
    return () => {
      if (sentryUnavailableListener === listener) {
        sentryUnavailableListener = null;
      }
    };
  },
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { uid: 'admin_uid_123456', getIdToken: vi.fn().mockResolvedValue('token') },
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

function getUtcDateKey(daysAgo = 0): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString().split('T')[0];
}

describe('derivePipelineStatus', () => {
  const fixedNow = Date.UTC(2026, 11, 16, 1, 25, 0);

  it('returns Reporting unavailable when mode is off', () => {
    const result = derivePipelineStatus({
      mode: 'off',
      hasReadError: false,
      syntheticStatus: {
        check2: { checkedAt: fixedNow - 60_000, status: 'passing' },
        check3: { checkedAt: fixedNow - 60_000, status: 'passing' },
      },
      interimErrorCount24h: 0,
      now: fixedNow,
    });

    expect(result.state).toBe('reporting_unavailable');
    expect(result.label).toBe('Reporting unavailable');
  });

  it('returns Reporting unavailable when an RTDB read error occurred', () => {
    const result = derivePipelineStatus({
      mode: 'errors-only',
      hasReadError: true,
      syntheticStatus: {
        check2: { checkedAt: fixedNow - 60_000, status: 'passing' },
        check3: { checkedAt: fixedNow - 60_000, status: 'passing' },
      },
      interimErrorCount24h: 0,
      now: fixedNow,
    });

    expect(result.state).toBe('reporting_unavailable');
    expect(result.label).toBe('Reporting unavailable');
  });

  it('returns Degraded when check3 fails even if check2 passes', () => {
    const result = derivePipelineStatus({
      mode: 'errors-only',
      hasReadError: false,
      syntheticStatus: {
        check2: { checkedAt: fixedNow - 60_000, status: 'passing' },
        check3: { checkedAt: fixedNow - 60_000, status: 'failing' },
      },
      interimErrorCount24h: 0,
      now: fixedNow,
    });

    expect(result.state).toBe('degraded');
    expect(result.label).toBe('Degraded');
    expect(result.reason).toContain('check3 failing');
  });

  it('returns Degraded when rolling 24h UTC interim error count is at least 1', () => {
    const result = derivePipelineStatus({
      mode: 'full',
      hasReadError: false,
      syntheticStatus: {
        check2: { checkedAt: fixedNow - 60_000, status: 'passing' },
        check3: { checkedAt: fixedNow - 60_000, status: 'passing' },
      },
      interimErrorCount24h: 2,
      now: fixedNow,
    });

    expect(result.state).toBe('degraded');
    expect(result.label).toBe('Degraded');
    expect(result.reason).toContain('2 interim errors');
  });

  it('returns No telemetry when check2 or check3 is missing or stale past thresholds', () => {
    const missingChecks = derivePipelineStatus({
      mode: 'errors-only',
      hasReadError: false,
      syntheticStatus: null,
      interimErrorCount24h: 0,
      now: fixedNow,
    });
    expect(missingChecks.state).toBe('no_telemetry');
    expect(missingChecks.label).toBe('No telemetry');

    const staleCheck2 = derivePipelineStatus({
      mode: 'errors-only',
      hasReadError: false,
      syntheticStatus: {
        check2: { checkedAt: fixedNow - CHECK2_FRESHNESS_MS - 1, status: 'passing' },
        check3: { checkedAt: fixedNow - 60_000, status: 'passing' },
      },
      interimErrorCount24h: 0,
      now: fixedNow,
    });
    expect(staleCheck2.state).toBe('no_telemetry');
    expect(staleCheck2.reason).toContain('check2 stale');

    const staleCheck3 = derivePipelineStatus({
      mode: 'errors-only',
      hasReadError: false,
      syntheticStatus: {
        check2: { checkedAt: fixedNow - 60_000, status: 'passing' },
        check3: { checkedAt: fixedNow - CHECK3_FRESHNESS_MS - 1, status: 'passing' },
      },
      interimErrorCount24h: 0,
      now: fixedNow,
    });
    expect(staleCheck3.state).toBe('no_telemetry');
    expect(staleCheck3.reason).toContain('check3 stale');
  });

  it('returns Healthy only when mode is active, both checks are fresh and passing, and 0 interim errors', () => {
    const result = derivePipelineStatus({
      mode: 'errors-only',
      hasReadError: false,
      syntheticStatus: {
        check2: { checkedAt: fixedNow - CHECK2_FRESHNESS_MS, status: 'passing' },
        check3: { checkedAt: fixedNow - CHECK3_FRESHNESS_MS, status: 'passing' },
      },
      interimErrorCount24h: 0,
      now: fixedNow,
    });

    expect(result.state).toBe('healthy');
    expect(result.label).toBe('Healthy');
  });
});

describe('formatVietnamTimestamp', () => {
  it('formats UTC timestamps explicitly in Asia/Ho_Chi_Minh (+07:00)', () => {
    const utcTimestamp = Date.UTC(2026, 11, 16, 1, 25, 3);
    expect(formatVietnamTimestamp(utcTimestamp)).toBe('2026-12-16 08:25:03 ICT');
    expect(formatVietnamTimestamp(null)).toBe('Not recorded');
  });
});

function renderAdminReportsPage(initialEntry = '/admin/health') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AdminReportsPage />
    </MemoryRouter>,
  );
}

describe('AdminReportsPage', () => {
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
    rtdbValues.clear();
    rtdbErrors.clear();
    mockSet.mockResolvedValue(undefined);
    mockGet.mockResolvedValue({ exists: () => false, val: () => null });
    mockGetRecentAuditLogs.mockResolvedValue([]);
    mockIsSentryEnabled.mockReturnValue(false);
    sentryUnavailableListener = null;
    mockApplyReindexPlan.mockImplementation(async (plan) => plan);
    mockGetAiGatewayHealth.mockResolvedValue({
      keys: { gemini: { active: 2, total: 2 }, groq: { active: 1, total: 1 } },
      switches: {},
      pools: [],
    });
  });

  it('defaults unset /reports/config/mode to errors-only and shows neutral No telemetry when synthetic checks are missing', () => {
    renderAdminReportsPage();

    expect(screen.getByTestId('active-reporting-mode')).toHaveTextContent('errors-only');

    const badge = screen.getByTestId('pipeline-status-badge');
    expect(badge).toHaveTextContent('No telemetry');
    expect(badge).toHaveAttribute('data-state', 'no_telemetry');
    expect(badge).not.toHaveClass('state-healthy');
  });

  it('renders Reporting unavailable when mode is off and when RTDB read fails', () => {
    rtdbValues.set('/reports/config/mode', 'off');
    const { unmount } = renderAdminReportsPage();

    expect(screen.getByTestId('pipeline-status-badge')).toHaveTextContent(
      'Reporting unavailable',
    );
    expect(screen.getByTestId('pipeline-status-badge')).toHaveAttribute(
      'data-state',
      'reporting_unavailable',
    );
    unmount();

    rtdbValues.clear();
    rtdbValues.set('/reports/config/mode', 'errors-only');
    rtdbErrors.set('/reports/synthetic_status', new Error('permission_denied'));

    renderAdminReportsPage();
    expect(screen.getByTestId('pipeline-status-badge')).toHaveTextContent(
      'Reporting unavailable',
    );
    expect(screen.getByTestId('pipeline-read-error')).toHaveTextContent(
      'permission_denied',
    );
  });

  it('renders Degraded when check3 fails even while check2 passes', () => {
    const now = Date.now();
    rtdbValues.set('/reports/config/mode', 'errors-only');
    rtdbValues.set('/reports/synthetic_status', {
      check2: { checkedAt: now - 60_000, status: 'passing' },
      check3: { checkedAt: now - 60_000, status: 'failing' },
    });

    renderAdminReportsPage();

    const badge = screen.getByTestId('pipeline-status-badge');
    expect(badge).toHaveTextContent('Degraded');
    expect(badge).toHaveAttribute('data-state', 'degraded');
    expect(screen.getByTestId('synthetic-check2-status')).toHaveTextContent(
      'check2: Passing',
    );
    expect(screen.getByTestId('synthetic-check3-status')).toHaveTextContent(
      'check3: failing',
    );
  });

  it('renders Degraded on rolling 24h UTC interim errors and scrubs userName/diagnosticUrl', () => {
    const now = Date.now();
    const todayKey = getUtcDateKey(0);
    rtdbValues.set('/reports/config/mode', 'errors-only');
    rtdbValues.set('/reports/synthetic_status', {
      check2: { checkedAt: now - 60_000, status: 'passing' },
      check3: { checkedAt: now - 60_000, status: 'passing' },
    });
    rtdbValues.set(`/reports/errors/${todayKey}`, {
      err1: {
        feature: 'live-session',
        severity: 'crash',
        timestamp: now - 5 * 60_000,
        message: 'Session bridge crashed',
        page: '/teacher-test/ABC123',
        userRole: 'teacher',
        userName: 'Sensitive PII Name',
        diagnosticUrl: 'https://r2.example.com/secret-bundle.json',
      },
    });

    renderAdminReportsPage();

    expect(screen.getByTestId('pipeline-status-badge')).toHaveTextContent('Degraded');
    expect(screen.getByTestId('interim-error-count')).toHaveTextContent('1');
    expect(screen.getByText('Session bridge crashed')).toBeInTheDocument();
    expect(screen.queryByText('Sensitive PII Name')).not.toBeInTheDocument();
    expect(
      screen.queryByText('https://r2.example.com/secret-bundle.json'),
    ).not.toBeInTheDocument();
  });

  it('gates kill-switch Off behind Tier-2 DISABLE REPORTING confirmation before writing to RTDB', async () => {
    const now = Date.now();
    rtdbValues.set('/reports/config/mode', 'errors-only');
    rtdbValues.set('/reports/synthetic_status', {
      check2: { checkedAt: now - 2 * 60_000, status: 'passing' },
      check3: { checkedAt: now - 5 * 60_000, status: 'passing' },
    });

    renderAdminReportsPage();

    const badge = screen.getByTestId('pipeline-status-badge');
    expect(badge).toHaveTextContent('Healthy');
    expect(badge).toHaveAttribute('data-state', 'healthy');

    fireEvent.click(screen.getByRole('radio', { name: 'Off' }));

    // Must not write before confirmation phrase is entered
    expect(mockSet).not.toHaveBeenCalled();

    const confirmBtn = screen.getByRole('button', { name: 'Disable reporting' });
    expect(confirmBtn).toBeDisabled();

    const phraseInput = screen.getByPlaceholderText('DISABLE REPORTING');
    fireEvent.change(phraseInput, { target: { value: 'DISABLE REPORTING' } });
    expect(confirmBtn).not.toBeDisabled();

    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mockSet).toHaveBeenCalledWith('/reports/config/mode', 'off');
      expect(mockLogAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          target: 'reporting_mode',
          targetId: '/reports/config/mode',
        }),
        expect.anything(),
      );
      expect(mockToastSuccess).toHaveBeenCalledWith('Reporting mode set to Off.');
    });
    expect(screen.getByTestId('pipeline-status-badge')).toHaveTextContent(
      'Reporting unavailable',
    );
  });

  it('preserves unresolved result visibility queue, Reading V2 audit monitor, and external console links with ICT timestamps', () => {
    const createdUtc = Date.UTC(2026, 11, 16, 2, 0, 0); // 09:00:00 ICT
    const updatedUtc = Date.UTC(2026, 11, 16, 3, 15, 0); // 10:15:00 ICT

    rtdbValues.set('/reports/result_visibility/unresolved', {
      res_42: {
        resultId: 'res_42',
        studentId: 'stu_99',
        contextType: 'homework',
        unresolvedReason: 'missing_teacher_owner',
        sourceLookupAttempted: true,
        strongestKnownSourceClue: 'class_7a',
        reportVersion: 2,
        createdAt: createdUtc,
        updatedAt: updatedUtc,
      },
    });

    rtdbValues.set('reading_v2/audit_events', {
      audit_1: {
        action: 'publish_passage',
        entityType: 'passage',
        entityId: 'p_12',
        actorRole: 'teacher',
        actorId: 'tch_1',
        sourceRoute: '/teacher/reading-v2',
        createdAt: createdUtc,
      },
    });

    renderAdminReportsPage();

    // External console links live on Observability tab
    for (const label of ['Sentry Issues', 'Cloudflare Workers Logs', 'GCP Cloud Monitoring']) {
      const link = screen.getByRole('link', { name: label });
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }

    // Switch to Data Integrity tab for unresolved diagnostics and Reading V2 monitor
    fireEvent.click(screen.getByRole('tab', { name: /Data Integrity/i }));

    const unresolvedSection = screen.getByTestId('unresolved-result-diagnostics');
    expect(within(unresolvedSection).getByText('res_42')).toBeInTheDocument();
    expect(within(unresolvedSection).getByText('missing_teacher_owner')).toBeInTheDocument();
    expect(
      within(unresolvedSection).getByText('2026-12-16 09:00:00 ICT'),
    ).toBeInTheDocument();
    expect(
      within(unresolvedSection).getByText('2026-12-16 10:15:00 ICT'),
    ).toBeInTheDocument();

    const auditSection = screen.getByTestId('reading-v2-audit-monitor');
    expect(within(auditSection).getByText('publish_passage')).toBeInTheDocument();
    expect(within(auditSection).getByText('passage:p_12')).toBeInTheDocument();
    expect(
      within(auditSection).getByText('2026-12-16 09:00:00 ICT'),
    ).toBeInTheDocument();
  });

  it('previews and applies ownership reindex from the Data Integrity tab with confirmation and audit logging', async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path === 'test_results') {
        return {
          exists: () => true,
          val: () => ({
            res_100: {
              resultId: 'res_100',
              sessionCode: 'S1',
              studentId: 'stu_1',
              studentName: 'Student One',
              percentage: 90,
              bandScore: 7.5,
              submittedAt: Date.now(),
              isGuest: false,
              teacherId: 'tch_1',
              testTitle: 'Unit 1',
              testSkill: 'reading',
              visibility: {
                ownershipResolved: true,
                visibilityOwnerTeacherId: 'tch_1',
                contextType: 'homework',
              },
            },
          }),
        };
      }
      return { exists: () => false, val: () => null };
    });

    renderAdminReportsPage();
    fireEvent.click(screen.getByRole('tab', { name: /Data Integrity/i }));

    fireEvent.click(screen.getByRole('button', { name: /Preview & Reindex Ownership/i }));

    await waitFor(() => {
      expect(screen.getByText('Apply ownership reindex plan')).toBeInTheDocument();
    });

    expect(mockApplyReindexPlan).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Apply 1 updates/i }));

    await waitFor(() => {
      expect(mockApplyReindexPlan).toHaveBeenCalledTimes(1);
      expect(mockLogAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'UPDATE',
          target: 'result_visibility_reindex',
          targetId: 'teacher_result_keys',
        }),
        expect.anything(),
      );
      expect(mockToastSuccess).toHaveBeenCalledWith(
        expect.stringContaining('Ownership reindex applied: 1 rebuilt'),
      );
    });
  });

  it('loads and filters Audit Trail entries and opens the contextual inspector on row click', async () => {
    mockGetRecentAuditLogs.mockResolvedValue([
      {
        id: 'audit_evt_1',
        action: 'ROLE_CHANGE',
        userId: 'admin_1',
        userRole: 'super_admin',
        target: 'user',
        targetId: 'usr_9',
        timestamp: '2026-12-16T02:00:00.000Z',
        details: { oldRole: 'student', newRole: 'teacher' },
      },
      {
        id: 'audit_evt_2',
        action: 'UPDATE',
        userId: 'admin_1',
        userRole: 'super_admin',
        target: 'reporting_mode',
        targetId: '/reports/config/mode',
        timestamp: '2026-12-16T03:00:00.000Z',
        details: { nextMode: 'full' },
      },
    ]);

    renderAdminReportsPage();
    fireEvent.click(screen.getByRole('tab', { name: /Audit Trail/i }));

    await waitFor(() => {
      expect(screen.getByText('user:usr_9')).toBeInTheDocument();
      expect(screen.getByText('reporting_mode:/reports/config/mode')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Search target, actor, or action/i), {
      target: { value: 'usr_9' },
    });
    expect(screen.getByText('user:usr_9')).toBeInTheDocument();
    expect(screen.queryByText('reporting_mode:/reports/config/mode')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('user:usr_9'));
    expect(screen.getByText('Audit Event: ROLE_CHANGE')).toBeInTheDocument();
    expect(screen.getByText(/"newRole": "teacher"/)).toBeInTheDocument();
  });

  it('re-evaluates synthetic freshness on the 60s clock tick so Healthy transitions to No telemetry when heartbeats stop', () => {
    vi.useFakeTimers();
    try {
      const t0 = Date.UTC(2026, 11, 16, 4, 0, 0);
      vi.setSystemTime(t0);

      rtdbValues.set('/reports/config/mode', 'errors-only');
      rtdbValues.set('/reports/synthetic_status', {
        check2: { checkedAt: t0 - 2 * 60_000, status: 'passing', checkId: 'chk-2' },
        check3: { checkedAt: t0 - 5 * 60_000, status: 'passing', checkId: 'chk-3' },
      });

      renderAdminReportsPage();
      expect(screen.getByTestId('pipeline-status-badge')).toHaveAttribute('data-state', 'healthy');

      // Advance 14 minutes (check2 is now 16m old > 15m freshness limit)
      act(() => {
        vi.advanceTimersByTime(14 * 60_000);
      });

      const badge = screen.getByTestId('pipeline-status-badge');
      expect(badge).toHaveAttribute('data-state', 'no_telemetry');
      expect(badge).toHaveTextContent('No telemetry');
    } finally {
      vi.useRealTimers();
    }
  });

  it('displays synthetic check latency (including 0 ms), 0-orphan cleanup status, and live Sentry fallback updates', () => {
    const now = Date.now();
    mockIsSentryEnabled.mockReturnValue(true);
    rtdbValues.set('/reports/config/mode', 'errors-only');
    rtdbValues.set('/reports/synthetic_status', {
      check2: { checkedAt: now - 60_000, status: 'passing', durationMs: 0 },
      check3: { checkedAt: now - 60_000, status: 'passing', durationMs: 4629, cleanupVerified: true },
    });

    renderAdminReportsPage();

    expect(screen.getByTestId('synthetic-check2-status')).toHaveTextContent('0 ms');
    expect(screen.getByTestId('synthetic-check3-status')).toHaveTextContent('4,629 ms');
    expect(screen.getByTestId('synthetic-check3-status')).toHaveTextContent('0-orphan cleanup verified');
    expect(screen.getByTestId('sentry-capture-status')).toHaveTextContent('Error capture: Sentry SDK active');

    // Async Sentry SDK init failure invokes onSentryUnavailable and updates UI live
    act(() => {
      mockIsSentryEnabled.mockReturnValue(false);
      sentryUnavailableListener?.();
    });
    expect(screen.getByTestId('sentry-capture-status')).toHaveTextContent(
      'Error capture: Interim RTDB fallback (VITE_SENTRY_DSN unset)',
    );
  });
});

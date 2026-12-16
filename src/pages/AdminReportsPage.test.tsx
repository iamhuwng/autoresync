import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminReportsPage, {
  CHECK2_FRESHNESS_MS,
  CHECK3_FRESHNESS_MS,
  derivePipelineStatus,
  formatVietnamTimestamp,
} from './AdminReportsPage';

const mockNavigateTo = vi.fn();
const mockLogout = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
const mockSet = vi.fn();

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
  ref: (_db: unknown, path: string) => ({ path }),
  query: (targetRef: { path: string }) => ({ path: targetRef.path }),
  limitToLast: (count: number) => ({ limitToLast: count }),
  onValue: (
    targetRef: { path: string },
    onData: SnapshotCallback,
    onError?: ErrorCallback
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
  set: (targetRef: { path: string }, value: unknown) =>
    mockSet(resolveRefPath(targetRef), value),
}));

vi.mock('../services/firebase', () => ({
  database: {},
}));

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => ({
    profile: { role: 'super_admin' },
    logout: mockLogout,
  }),
}));

vi.mock('../hooks/useNavigation', () => ({
  useNavigation: () => ({
    navigateTo: mockNavigateTo,
  }),
}));

vi.mock('../components/navigation', () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="admin-layout">{children}</div>
  ),
}));

vi.mock('../components/modern', async () => {
  const actual = await vi.importActual<Record<string, unknown>>(
    '../components/modern'
  );
  return {
    ...actual,
    toast: {
      success: (...args: unknown[]) => mockToastSuccess(...args),
      error: (...args: unknown[]) => mockToastError(...args),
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

describe('AdminReportsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rtdbValues.clear();
    rtdbErrors.clear();
    mockSet.mockResolvedValue(undefined);
  });

  it('defaults unset /reports/config/mode to errors-only and shows neutral No telemetry when synthetic checks are missing', () => {
    render(<AdminReportsPage />);

    expect(screen.getByTestId('active-reporting-mode')).toHaveTextContent('errors-only');

    const badge = screen.getByTestId('pipeline-status-badge');
    expect(badge).toHaveTextContent('No telemetry');
    expect(badge).toHaveAttribute('data-state', 'no_telemetry');
    expect(badge).not.toHaveClass('state-healthy');
  });

  it('renders Reporting unavailable when mode is off and when RTDB read fails', () => {
    rtdbValues.set('/reports/config/mode', 'off');
    const { unmount } = render(<AdminReportsPage />);

    expect(screen.getByTestId('pipeline-status-badge')).toHaveTextContent(
      'Reporting unavailable'
    );
    expect(screen.getByTestId('pipeline-status-badge')).toHaveAttribute(
      'data-state',
      'reporting_unavailable'
    );
    unmount();

    rtdbValues.clear();
    rtdbValues.set('/reports/config/mode', 'errors-only');
    rtdbErrors.set('/reports/synthetic_status', new Error('permission_denied'));

    render(<AdminReportsPage />);
    expect(screen.getByTestId('pipeline-status-badge')).toHaveTextContent(
      'Reporting unavailable'
    );
    expect(screen.getByTestId('pipeline-read-error')).toHaveTextContent(
      'permission_denied'
    );
  });

  it('renders Degraded when check3 fails even while check2 passes', () => {
    const now = Date.now();
    rtdbValues.set('/reports/config/mode', 'errors-only');
    rtdbValues.set('/reports/synthetic_status', {
      check2: { checkedAt: now - 60_000, status: 'passing' },
      check3: { checkedAt: now - 60_000, status: 'failing' },
    });

    render(<AdminReportsPage />);

    const badge = screen.getByTestId('pipeline-status-badge');
    expect(badge).toHaveTextContent('Degraded');
    expect(badge).toHaveAttribute('data-state', 'degraded');
    expect(screen.getByTestId('synthetic-check2-status')).toHaveTextContent(
      'check2: Passing'
    );
    expect(screen.getByTestId('synthetic-check3-status')).toHaveTextContent(
      'check3: failing'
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

    render(<AdminReportsPage />);

    expect(screen.getByTestId('pipeline-status-badge')).toHaveTextContent('Degraded');
    expect(screen.getByTestId('interim-error-count')).toHaveTextContent('1');
    expect(screen.getByText('Session bridge crashed')).toBeInTheDocument();
    expect(screen.queryByText('Sensitive PII Name')).not.toBeInTheDocument();
    expect(
      screen.queryByText('https://r2.example.com/secret-bundle.json')
    ).not.toBeInTheDocument();
  });

  it('renders Healthy when mode is active, checks are fresh and passing, and 0 interim errors, and updates kill-switch mode', async () => {
    const now = Date.now();
    rtdbValues.set('/reports/config/mode', 'errors-only');
    rtdbValues.set('/reports/synthetic_status', {
      check2: { checkedAt: now - 2 * 60_000, status: 'passing' },
      check3: { checkedAt: now - 5 * 60_000, status: 'passing' },
    });

    render(<AdminReportsPage />);

    const badge = screen.getByTestId('pipeline-status-badge');
    expect(badge).toHaveTextContent('Healthy');
    expect(badge).toHaveAttribute('data-state', 'healthy');

    fireEvent.click(screen.getByRole('radio', { name: 'Off' }));

    await waitFor(() => {
      expect(mockSet).toHaveBeenCalledWith('/reports/config/mode', 'off');
      expect(mockToastSuccess).toHaveBeenCalledWith('Reporting mode set to Off.');
    });
    expect(screen.getByTestId('pipeline-status-badge')).toHaveTextContent(
      'Reporting unavailable'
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

    render(<AdminReportsPage />);

    const unresolvedSection = screen.getByTestId('unresolved-result-diagnostics');
    expect(within(unresolvedSection).getByText('res_42')).toBeInTheDocument();
    expect(within(unresolvedSection).getByText('missing_teacher_owner')).toBeInTheDocument();
    expect(
      within(unresolvedSection).getByText('2026-12-16 09:00:00 ICT')
    ).toBeInTheDocument();
    expect(
      within(unresolvedSection).getByText('2026-12-16 10:15:00 ICT')
    ).toBeInTheDocument();

    const auditSection = screen.getByTestId('reading-v2-audit-monitor');
    expect(within(auditSection).getByText('publish_passage')).toBeInTheDocument();
    expect(within(auditSection).getByText('passage:p_12')).toBeInTheDocument();
    expect(
      within(auditSection).getByText('2026-12-16 09:00:00 ICT')
    ).toBeInTheDocument();

    for (const label of ['Sentry Issues', 'Cloudflare Workers Logs', 'GCP Cloud Monitoring']) {
      const link = screen.getByRole('link', { name: label });
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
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

      render(<AdminReportsPage />);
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
});

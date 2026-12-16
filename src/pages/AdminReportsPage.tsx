/**
 * AdminReportsPage
 *
 * Super admin operational status, runtime kill-switch, interim scrubbed error log,
 * and preserved domain monitors (/reports/result_visibility/unresolved, reading_v2/audit_events).
 *
 * Route: /admin/reports
 * Allowed Roles: super_admin only
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconCircleCheck,
  IconClockPause,
  IconCloudOff,
  IconCopy,
  IconExternalLink,
  IconSettings,
} from '@tabler/icons-react';
import { limitToLast, onValue, query, ref, set } from 'firebase/database';
import { FEATURE_REGISTRY } from '../config/featureRegistry';
import { Button, NativeSelect, toast } from '../components/modern';
import { AdminLayout } from '../components/navigation';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { database } from '../services/firebase';
import type { UnresolvedResultVisibilityReportEntry } from '../types/results.types';
import './AdminReportsPage.css';

export type ReportingMode = 'full' | 'errors-only' | 'off';
export type PipelineStatusState =
  | 'reporting_unavailable'
  | 'degraded'
  | 'no_telemetry'
  | 'healthy';

type ErrorSeverity = 'crash' | 'error' | 'warning';
type ErrorSortOption = 'newest' | 'frequency';

export interface SyntheticCheckEntry {
  checkedAt?: number;
  status?: 'passing' | 'failing' | string;
  checkId?: string;
}

export interface SyntheticStatusSnapshot {
  check2?: SyntheticCheckEntry | null;
  check3?: SyntheticCheckEntry | null;
}

export interface DerivePipelineStatusInput {
  mode: ReportingMode;
  hasReadError: boolean;
  syntheticStatus: SyntheticStatusSnapshot | null;
  interimErrorCount24h: number;
  now?: number;
}

export interface DerivedPipelineStatus {
  state: PipelineStatusState;
  label: 'Reporting unavailable' | 'Degraded' | 'No telemetry' | 'Healthy';
  reason: string;
  check2Fresh: boolean;
  check3Fresh: boolean;
  check2Passing: boolean;
  check3Passing: boolean;
}

interface ReportErrorRecord {
  id?: string;
  feature?: string;
  timestamp?: number;
  severity?: ErrorSeverity;
  message?: string;
  page?: string;
  userId?: string;
  userRole?: string;
  duplicateCount?: number;
  stack?: string;
  componentStack?: string | null;
  browser?: string;
  screenSize?: string;
  breadcrumbs?: unknown[];
  contextData?: Record<string, unknown>;
}

interface UnresolvedDiagnosticsRow extends UnresolvedResultVisibilityReportEntry {
  id?: string;
}

interface ReadingV2AuditMonitorRow {
  id?: string;
  action?: string;
  actorRole?: string;
  actorId?: string;
  entityType?: string;
  entityId?: string;
  sourceRoute?: string;
  createdAt?: number;
  timestamp?: number;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
export const CHECK2_FRESHNESS_MS = 15 * 60 * 1000;
export const CHECK3_FRESHNESS_MS = 30 * 60 * 1000;
export const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';

const VIETNAM_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: VIETNAM_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const MODE_OPTIONS: ReadonlyArray<{ value: ReportingMode; label: string }> = [
  { value: 'full', label: 'Full' },
  { value: 'errors-only', label: 'Errors Only' },
  { value: 'off', label: 'Off' },
];

const EXTERNAL_OBSERVABILITY_LINKS: ReadonlyArray<{
  id: string;
  label: string;
  href: string;
}> = [
  {
    id: 'sentry',
    label: 'Sentry Issues',
    href:
      (import.meta.env.VITE_SENTRY_CONSOLE_URL as string | undefined) ||
      'https://sentry.io/',
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers Logs',
    href:
      (import.meta.env.VITE_CLOUDFLARE_LOGS_URL as string | undefined) ||
      'https://dash.cloudflare.com/',
  },
  {
    id: 'gcp',
    label: 'GCP Cloud Monitoring',
    href:
      (import.meta.env.VITE_GCP_MONITORING_URL as string | undefined) ||
      'https://console.cloud.google.com/monitoring?project=temp-a1437',
  },
];

export function formatVietnamTimestamp(timestamp?: number | null): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
    return 'Not recorded';
  }

  const parts = VIETNAM_DATE_TIME_FORMATTER.formatToParts(new Date(timestamp));
  const lookup = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value || '00';

  return `${lookup('year')}-${lookup('month')}-${lookup('day')} ${lookup('hour')}:${lookup('minute')}:${lookup('second')} ICT`;
}

export function derivePipelineStatus({
  mode,
  hasReadError,
  syntheticStatus,
  interimErrorCount24h,
  now = Date.now(),
}: DerivePipelineStatusInput): DerivedPipelineStatus {
  const check2 = syntheticStatus?.check2 ?? null;
  const check3 = syntheticStatus?.check3 ?? null;

  const check2Fresh = Boolean(
    check2 &&
      typeof check2.checkedAt === 'number' &&
      Number.isFinite(check2.checkedAt) &&
      now - check2.checkedAt <= CHECK2_FRESHNESS_MS
  );
  const check3Fresh = Boolean(
    check3 &&
      typeof check3.checkedAt === 'number' &&
      Number.isFinite(check3.checkedAt) &&
      now - check3.checkedAt <= CHECK3_FRESHNESS_MS
  );
  const check2Passing = Boolean(check2 && check2.status === 'passing');
  const check3Passing = Boolean(check3 && check3.status === 'passing');

  if (hasReadError) {
    return {
      state: 'reporting_unavailable',
      label: 'Reporting unavailable',
      reason: 'RTDB reporting status could not be read.',
      check2Fresh,
      check3Fresh,
      check2Passing,
      check3Passing,
    };
  }

  if (mode === 'off') {
    return {
      state: 'reporting_unavailable',
      label: 'Reporting unavailable',
      reason: 'Runtime kill-switch is set to Off.',
      check2Fresh,
      check3Fresh,
      check2Passing,
      check3Passing,
    };
  }

  const check2Failing = check2 !== null && check2.status !== 'passing';
  const check3Failing = check3 !== null && check3.status !== 'passing';

  if (check2Failing || check3Failing || interimErrorCount24h >= 1) {
    const reasons: string[] = [];
    if (check2Failing) reasons.push(`check2 ${check2?.status || 'failing'}`);
    if (check3Failing) reasons.push(`check3 ${check3?.status || 'failing'}`);
    if (interimErrorCount24h >= 1) {
      reasons.push(
        `${interimErrorCount24h} interim ${interimErrorCount24h === 1 ? 'error' : 'errors'} (24h UTC)`
      );
    }

    return {
      state: 'degraded',
      label: 'Degraded',
      reason: reasons.join(' · '),
      check2Fresh,
      check3Fresh,
      check2Passing,
      check3Passing,
    };
  }

  if (!check2 || !check2Fresh || !check3 || !check3Fresh) {
    const missing: string[] = [];
    if (!check2) missing.push('check2 missing');
    else if (!check2Fresh) missing.push('check2 stale (>15m)');
    if (!check3) missing.push('check3 missing');
    else if (!check3Fresh) missing.push('check3 stale (>30m)');

    return {
      state: 'no_telemetry',
      label: 'No telemetry',
      reason: missing.join(' · '),
      check2Fresh,
      check3Fresh,
      check2Passing,
      check3Passing,
    };
  }

  return {
    state: 'healthy',
    label: 'Healthy',
    reason: 'check2 (<=15m) & check3 (<=30m) passing · 0 interim errors (24h UTC)',
    check2Fresh,
    check3Fresh,
    check2Passing,
    check3Passing,
  };
}

function getUtcDateKey(daysAgo = 0, now = Date.now()): string {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() - daysAgo);
  return date.toISOString().split('T')[0];
}

function snapshotToRecords<T extends { id?: string }>(value: unknown): T[] {
  if (!value || typeof value !== 'object') {
    return [];
  }

  return Object.entries(value as Record<string, unknown>)
    .map(([id, record]) => {
      if (record && typeof record === 'object') {
        return {
          id,
          ...(record as Record<string, unknown>),
        } as T;
      }

      return { id } as T;
    })
    .filter(Boolean);
}

function parseSyntheticCheck(value: unknown): SyntheticCheckEntry | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  return {
    checkedAt: typeof record.checkedAt === 'number' ? record.checkedAt : undefined,
    status: typeof record.status === 'string' ? record.status : undefined,
    checkId: typeof record.checkId === 'string' ? record.checkId : undefined,
  };
}

function parseSyntheticStatusSnapshot(value: unknown): SyntheticStatusSnapshot | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const record = value as Record<string, unknown>;
  return {
    check2: parseSyntheticCheck(record.check2),
    check3: parseSyntheticCheck(record.check3),
  };
}

function getReadingV2AuditTimestamp(row: ReadingV2AuditMonitorRow): number {
  return typeof row.createdAt === 'number'
    ? row.createdAt
    : typeof row.timestamp === 'number'
      ? row.timestamp
      : 0;
}

function getFeatureName(featureId?: string): string {
  if (!featureId) {
    return 'Unregistered';
  }

  return (
    FEATURE_REGISTRY.find((feature) => feature.id === featureId)?.name || featureId
  );
}

function getRecordKey(record: ReportErrorRecord): string {
  return record.id || `${record.timestamp || 0}-${record.message || 'unknown-error'}`;
}

function truncateText(value: string | undefined, maxLength = 120): string {
  if (!value) {
    return 'No message captured';
  }

  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength - 1)}…`;
}

function formatJsonBlock(value: unknown): string {
  try {
    return JSON.stringify(value ?? {}, null, 2);
  } catch {
    return '{}';
  }
}

function normalizeBreadcrumbs(
  breadcrumbs: unknown
): Array<{ type?: string; target?: string; timestamp?: number }> {
  if (!Array.isArray(breadcrumbs)) {
    return [];
  }

  return breadcrumbs
    .map((entry) => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }

      const record = entry as Record<string, unknown>;
      return {
        type: typeof record.type === 'string' ? record.type : undefined,
        target: typeof record.target === 'string' ? record.target : undefined,
        timestamp: typeof record.timestamp === 'number' ? record.timestamp : undefined,
      };
    })
    .filter(Boolean) as Array<{ type?: string; target?: string; timestamp?: number }>;
}

async function copyTextWithFallback(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall back to execCommand below.
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

function renderStatusIcon(state: PipelineStatusState): React.ReactNode {
  switch (state) {
    case 'healthy':
      return <IconCircleCheck size={18} aria-hidden="true" />;
    case 'degraded':
      return <IconAlertTriangle size={18} aria-hidden="true" />;
    case 'no_telemetry':
      return <IconClockPause size={18} aria-hidden="true" />;
    case 'reporting_unavailable':
      return <IconCloudOff size={18} aria-hidden="true" />;
  }
}

function renderSyntheticCheckSummary(
  label: string,
  entry: SyntheticCheckEntry | null | undefined,
  isFresh: boolean,
  thresholdLabel: string
): { badgeClass: string; badgeText: string; timeText: string } {
  if (!entry) {
    return {
      badgeClass: 'pill-neutral',
      badgeText: `${label}: Missing`,
      timeText: `Expected ${thresholdLabel}`,
    };
  }

  const timeText = formatVietnamTimestamp(entry.checkedAt);
  if (entry.status !== 'passing') {
    return {
      badgeClass: 'pill-crash',
      badgeText: `${label}: ${entry.status || 'Failing'}`,
      timeText,
    };
  }

  if (!isFresh) {
    return {
      badgeClass: 'pill-neutral',
      badgeText: `${label}: Stale (${thresholdLabel})`,
      timeText,
    };
  }

  return {
    badgeClass: 'state-healthy',
    badgeText: `${label}: Passing`,
    timeText,
  };
}

const AdminReportsPage: React.FC = () => {
  const { profile, logout } = useAuth();
  const { navigateTo } = useNavigation('admin');

  const [reportingMode, setReportingMode] = useState<ReportingMode>('errors-only');
  const [savingMode, setSavingMode] = useState(false);
  const [syntheticStatus, setSyntheticStatus] =
    useState<SyntheticStatusSnapshot | null>(null);
  const [todayErrors, setTodayErrors] = useState<ReportErrorRecord[]>([]);
  const [yesterdayErrors, setYesterdayErrors] = useState<ReportErrorRecord[]>([]);
  const [readErrors, setReadErrors] = useState<{
    mode: string | null;
    synthetic: string | null;
    todayErrors: string | null;
    yesterdayErrors: string | null;
  }>({
    mode: null,
    synthetic: null,
    todayErrors: null,
    yesterdayErrors: null,
  });

  const [unresolvedDiagnosticsRows, setUnresolvedDiagnosticsRows] = useState<
    UnresolvedDiagnosticsRow[]
  >([]);
  const [unresolvedDiagnosticsLoaded, setUnresolvedDiagnosticsLoaded] = useState(false);
  const [unresolvedDiagnosticsError, setUnresolvedDiagnosticsError] = useState<
    string | null
  >(null);

  const [readingV2AuditRows, setReadingV2AuditRows] = useState<
    ReadingV2AuditMonitorRow[]
  >([]);
  const [readingV2AuditLoaded, setReadingV2AuditLoaded] = useState(false);
  const [readingV2AuditError, setReadingV2AuditError] = useState<string | null>(null);

  const [selectedFeatureFilter, setSelectedFeatureFilter] = useState<string>('all');
  const [sortMode, setSortMode] = useState<ErrorSortOption>('newest');
  const [severityFilters, setSeverityFilters] = useState<Record<ErrorSeverity, boolean>>({
    crash: true,
    error: true,
    warning: true,
  });
  const [expandedErrorId, setExpandedErrorId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const isSuperAdmin = profile?.role === 'super_admin';

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  const todayUtcDate = getUtcDateKey(0, nowMs);
  const yesterdayUtcDate = getUtcDateKey(1, nowMs);

  useEffect(() => {
    const modeRef = ref(database, '/reports/config/mode');
    const unsubscribe = onValue(
      modeRef,
      (snapshot) => {
        const value = snapshot.val();
        setReadErrors((prev) => (prev.mode ? { ...prev, mode: null } : prev));
        if (value === 'full' || value === 'errors-only' || value === 'off') {
          setReportingMode(value);
          return;
        }

        setReportingMode('errors-only');
      },
      (error) => {
        setReadErrors((prev) => ({
          ...prev,
          mode:
            error instanceof Error
              ? error.message
              : 'Failed to read /reports/config/mode.',
        }));
      }
    );

    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, []);

  useEffect(() => {
    const syntheticRef = ref(database, '/reports/synthetic_status');
    const unsubscribe = onValue(
      syntheticRef,
      (snapshot) => {
        setReadErrors((prev) => (prev.synthetic ? { ...prev, synthetic: null } : prev));
        setSyntheticStatus(parseSyntheticStatusSnapshot(snapshot.val()));
      },
      (error) => {
        setSyntheticStatus(null);
        setReadErrors((prev) => ({
          ...prev,
          synthetic:
            error instanceof Error
              ? error.message
              : 'Failed to read /reports/synthetic_status.',
        }));
      }
    );

    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, []);

  useEffect(() => {
    const unsubscribeToday = onValue(
      ref(database, `/reports/errors/${todayUtcDate}`),
      (snapshot) => {
        setReadErrors((prev) =>
          prev.todayErrors ? { ...prev, todayErrors: null } : prev
        );
        setTodayErrors(snapshotToRecords<ReportErrorRecord>(snapshot.val()));
      },
      (error) => {
        setTodayErrors([]);
        setReadErrors((prev) => ({
          ...prev,
          todayErrors:
            error instanceof Error
              ? error.message
              : `Failed to read /reports/errors/${todayUtcDate}.`,
        }));
      }
    );

    const unsubscribeYesterday = onValue(
      ref(database, `/reports/errors/${yesterdayUtcDate}`),
      (snapshot) => {
        setReadErrors((prev) =>
          prev.yesterdayErrors ? { ...prev, yesterdayErrors: null } : prev
        );
        setYesterdayErrors(snapshotToRecords<ReportErrorRecord>(snapshot.val()));
      },
      (error) => {
        setYesterdayErrors([]);
        setReadErrors((prev) => ({
          ...prev,
          yesterdayErrors:
            error instanceof Error
              ? error.message
              : `Failed to read /reports/errors/${yesterdayUtcDate}.`,
        }));
      }
    );

    return () => {
      if (typeof unsubscribeToday === 'function') unsubscribeToday();
      if (typeof unsubscribeYesterday === 'function') unsubscribeYesterday();
    };
  }, [todayUtcDate, yesterdayUtcDate]);

  useEffect(() => {
    const unresolvedRef = ref(database, '/reports/result_visibility/unresolved');
    const unsubscribe = onValue(
      unresolvedRef,
      (snapshot) => {
        const rows = snapshotToRecords<UnresolvedDiagnosticsRow>(snapshot.val())
          .map((row) => ({
            ...row,
            resultId: row.resultId || row.id || 'unknown-result',
          }))
          .sort((left, right) => {
            return (
              (right.updatedAt || 0) - (left.updatedAt || 0) ||
              (right.createdAt || 0) - (left.createdAt || 0) ||
              left.resultId.localeCompare(right.resultId)
            );
          });

        setUnresolvedDiagnosticsRows(rows);
        setUnresolvedDiagnosticsError(null);
        setUnresolvedDiagnosticsLoaded(true);
      },
      (error) => {
        setUnresolvedDiagnosticsRows([]);
        setUnresolvedDiagnosticsError(
          error instanceof Error
            ? error.message
            : 'Failed to load unresolved result diagnostics.'
        );
        setUnresolvedDiagnosticsLoaded(true);
      }
    );

    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, []);

  useEffect(() => {
    const auditQuery = query(
      ref(database, 'reading_v2/audit_events'),
      limitToLast(25)
    );
    const unsubscribe = onValue(
      auditQuery,
      (snapshot) => {
        const rows = snapshotToRecords<ReadingV2AuditMonitorRow>(snapshot.val()).sort(
          (left, right) =>
            getReadingV2AuditTimestamp(right) - getReadingV2AuditTimestamp(left)
        );

        setReadingV2AuditRows(rows);
        setReadingV2AuditError(null);
        setReadingV2AuditLoaded(true);
      },
      (error) => {
        setReadingV2AuditRows([]);
        setReadingV2AuditError(
          error instanceof Error
            ? error.message
            : 'Failed to load Reading V2 audit events.'
        );
        setReadingV2AuditLoaded(true);
      }
    );

    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, []);

  const rolling24hErrors = useMemo(() => {
    const cutoff = nowMs - DAY_MS;
    return [...todayErrors, ...yesterdayErrors].filter(
      (record) => typeof record.timestamp === 'number' && record.timestamp >= cutoff
    );
  }, [todayErrors, yesterdayErrors, nowMs]);

  const activeReadErrors = useMemo(
    () => Object.values(readErrors).filter((message): message is string => Boolean(message)),
    [readErrors]
  );

  const pipelineStatus = useMemo(
    () =>
      derivePipelineStatus({
        mode: reportingMode,
        hasReadError: activeReadErrors.length > 0,
        syntheticStatus,
        interimErrorCount24h: rolling24hErrors.length,
        now: nowMs,
      }),
    [reportingMode, activeReadErrors.length, syntheticStatus, rolling24hErrors.length, nowMs]
  );

  const filteredErrors = useMemo(() => {
    return rolling24hErrors
      .filter((record) => {
        const severity: ErrorSeverity = record.severity || 'error';
        if (!severityFilters[severity]) {
          return false;
        }

        if (selectedFeatureFilter !== 'all' && record.feature !== selectedFeatureFilter) {
          return false;
        }

        return true;
      })
      .sort((left, right) => {
        if (sortMode === 'frequency') {
          return (
            (right.duplicateCount || 1) - (left.duplicateCount || 1) ||
            (right.timestamp || 0) - (left.timestamp || 0)
          );
        }

        return (right.timestamp || 0) - (left.timestamp || 0);
      });
  }, [rolling24hErrors, severityFilters, selectedFeatureFilter, sortMode]);

  const handleLogout = async () => {
    await logout();
    navigateTo('LOGIN', {}, { reason: 'admin_logout', replace: true });
  };

  const handleSidebarNavigate = (page: string) => {
    const pageRoutes: Record<string, string> = {
      dashboard: 'ADMIN_DASHBOARD',
      materials: 'ADMIN_MATERIALS',
      users: 'ADMIN_USERS',
      courses: 'ADMIN_COURSES',
      classes: 'ADMIN_CLASSES',
      sessions: 'ADMIN_SESSIONS',
      settings: 'ADMIN_SETTINGS',
      backup: 'ADMIN_BACKUP',
      reports: 'ADMIN_REPORTS',
    };

    const route = pageRoutes[page];
    if (route) {
      navigateTo(route as never, {}, { reason: `admin_nav_${page}` });
    }
  };

  const handleModeChange = async (nextMode: ReportingMode) => {
    if (savingMode || nextMode === reportingMode) {
      return;
    }

    setSavingMode(true);
    try {
      await set(ref(database, '/reports/config/mode'), nextMode);
      setReportingMode(nextMode);
      setReadErrors((prev) => (prev.mode ? { ...prev, mode: null } : prev));
      const label =
        MODE_OPTIONS.find((option) => option.value === nextMode)?.label || nextMode;
      toast.success(`Reporting mode set to ${label}.`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Failed to update reporting mode.'
      );
    } finally {
      setSavingMode(false);
    }
  };

  const handleCopyScrubbedError = async (record: ReportErrorRecord) => {
    const breadcrumbs = normalizeBreadcrumbs(record.breadcrumbs);
    const summary = [
      `## Interim Error [ERR-${record.id || 'unknown'}]`,
      `- Feature: ${getFeatureName(record.feature)}`,
      `- Severity: ${record.severity || 'error'}`,
      `- Role: ${(record.userRole || 'unknown').replace(/_/g, ' ')}`,
      `- Page: ${record.page || 'Unknown'}`,
      `- Time (ICT): ${formatVietnamTimestamp(record.timestamp)}`,
      '',
      '### Message',
      record.message || 'No message captured',
      '',
      '### Stack',
      record.stack || 'No stack trace available',
      record.componentStack ? `\n### Component Stack\n${record.componentStack}` : '',
      breadcrumbs.length
        ? `\n### Breadcrumbs\n${breadcrumbs
            .map(
              (entry, index) =>
                `${index + 1}. ${formatVietnamTimestamp(entry.timestamp)} | ${entry.type || 'event'} | ${entry.target || 'unknown'}`
            )
            .join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const copied = await copyTextWithFallback(summary);
    if (copied) {
      toast.success('Copied scrubbed error summary.');
    } else {
      toast.error('Failed to copy error summary.');
    }
  };

  if (!isSuperAdmin) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center' }}>
        <h2>Access Denied</h2>
        <p>This page is only accessible to super administrators.</p>
      </div>
    );
  }

  const check2Summary = renderSyntheticCheckSummary(
    'check2',
    syntheticStatus?.check2,
    pipelineStatus.check2Fresh,
    '<=15m'
  );
  const check3Summary = renderSyntheticCheckSummary(
    'check3',
    syntheticStatus?.check3,
    pipelineStatus.check3Fresh,
    '<=30m'
  );

  const featureFilterOptions = [
    { value: 'all', label: 'All features' },
    ...FEATURE_REGISTRY.map((feature) => ({
      value: feature.id,
      label: feature.name,
    })),
  ];

  const sortOptions = [
    { value: 'newest', label: 'Newest first' },
    { value: 'frequency', label: 'By frequency' },
  ];

  const unresolvedLookupAttempted = unresolvedDiagnosticsRows.filter(
    (row) => row.sourceLookupAttempted
  ).length;

  return (
    <AdminLayout
      pageTitle="Production Reports"
      currentPage="reports"
      onNavigate={handleSidebarNavigate}
      onLogout={handleLogout}
      userRole={profile?.role}
    >
      <div className="admin-reports-page">
        {/* 4-State Pipeline Status & Runtime Kill-Switch */}
        <section
          className="admin-reports-sheet"
          aria-labelledby="pipeline-status-heading"
          data-testid="pipeline-status-card"
        >
          <div className="admin-reports-header-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
              <h1 id="pipeline-status-heading" className="admin-reports-title">
                Production Reports
              </h1>
              <span
                className={`admin-reports-pipeline-badge state-${pipelineStatus.state}`}
                data-testid="pipeline-status-badge"
                data-state={pipelineStatus.state}
              >
                {renderStatusIcon(pipelineStatus.state)}
                <span>{pipelineStatus.label}</span>
              </span>
            </div>

            <div className="admin-reports-actions">
              <Button
                variant="outline"
                className="admin-reports-btn-touch"
                icon={<IconArrowLeft size={18} aria-hidden="true" />}
                onClick={() =>
                  navigateTo('ADMIN_DASHBOARD', {}, { reason: 'reports_back' })
                }
              >
                Dashboard
              </Button>
              <Button
                variant="outline"
                className="admin-reports-btn-touch"
                icon={<IconSettings size={18} aria-hidden="true" />}
                onClick={() =>
                  navigateTo('ADMIN_SETTINGS', {}, { reason: 'reports_settings' })
                }
              >
                Settings
              </Button>
            </div>
          </div>

          {activeReadErrors.length > 0 && (
            <div className="admin-reports-alert" role="alert" data-testid="pipeline-read-error">
              <IconCloudOff size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{activeReadErrors.join(' · ')}</span>
            </div>
          )}

          <div className="admin-reports-ledger-grid">
            <div className="admin-reports-ledger-item">
              <span className="admin-reports-ledger-label">Pipeline State</span>
              <span className="admin-reports-ledger-value">{pipelineStatus.label}</span>
              <span className="admin-reports-ledger-meta">{pipelineStatus.reason}</span>
            </div>

            <div className="admin-reports-ledger-item">
              <span className="admin-reports-ledger-label">Interim Errors (24h UTC)</span>
              <span className="admin-reports-ledger-value" data-testid="interim-error-count">
                {rolling24hErrors.length}
              </span>
              <span className="admin-reports-ledger-meta">
                {getUtcDateKey(1)} .. {getUtcDateKey(0)} UTC
              </span>
            </div>

            <div className="admin-reports-ledger-item" data-testid="synthetic-check2-status">
              <span className="admin-reports-ledger-label">Synthetic check2</span>
              <div>
                <span className={`admin-reports-pill ${check2Summary.badgeClass}`}>
                  {check2Summary.badgeText}
                </span>
              </div>
              <span className="admin-reports-ledger-meta">{check2Summary.timeText}</span>
            </div>

            <div className="admin-reports-ledger-item" data-testid="synthetic-check3-status">
              <span className="admin-reports-ledger-label">Synthetic check3</span>
              <div>
                <span className={`admin-reports-pill ${check3Summary.badgeClass}`}>
                  {check3Summary.badgeText}
                </span>
              </div>
              <span className="admin-reports-ledger-meta">{check3Summary.timeText}</span>
            </div>
          </div>

          <div className="admin-reports-killswitch-row">
            <div>
              <span className="admin-reports-ledger-label">Runtime Kill-Switch</span>
              <div className="admin-reports-ledger-meta">
                <code>/reports/config/mode</code> · Active:{' '}
                <strong data-testid="active-reporting-mode">{reportingMode}</strong>
              </div>
            </div>

            <div
              className="admin-reports-mode-group"
              role="radiogroup"
              aria-label="Runtime reporting mode"
            >
              {MODE_OPTIONS.map((option) => {
                const active = reportingMode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={savingMode}
                    className={`admin-reports-mode-btn${active ? ` is-active mode-${option.value}` : ''}`}
                    onClick={() => void handleModeChange(option.value)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="admin-reports-links-row" aria-label="External observability consoles">
            <span className="admin-reports-ledger-label" style={{ marginRight: '0.25rem' }}>
              Consoles
            </span>
            {EXTERNAL_OBSERVABILITY_LINKS.map((link) => (
              <a
                key={link.id}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="admin-reports-external-link"
              >
                <span>{link.label}</span>
                <IconExternalLink size={16} aria-hidden="true" />
              </a>
            ))}
          </div>
        </section>

        {/* Preserved Monitor: Unresolved Result Diagnostics */}
        <section
          className="admin-reports-sheet"
          aria-labelledby="unresolved-diagnostics-heading"
          data-testid="unresolved-result-diagnostics"
        >
          <div className="admin-reports-header-row">
            <h2 id="unresolved-diagnostics-heading" className="admin-reports-section-heading">
              Unresolved Result Diagnostics
            </h2>
            <span className="admin-reports-pill pill-neutral">
              {unresolvedDiagnosticsRows.length} unresolved · {unresolvedLookupAttempted}{' '}
              lookup attempts
            </span>
          </div>

          {!unresolvedDiagnosticsLoaded ? (
            <div className="admin-reports-empty-state" style={{ marginTop: '1rem' }}>
              Loading unresolved result diagnostics…
            </div>
          ) : unresolvedDiagnosticsError ? (
            <div className="admin-reports-alert" role="alert">
              <IconAlertTriangle size={18} aria-hidden="true" />
              <span>{unresolvedDiagnosticsError}</span>
            </div>
          ) : unresolvedDiagnosticsRows.length === 0 ? (
            <div className="admin-reports-empty-state" style={{ marginTop: '1rem' }}>
              No unresolved result diagnostics queued.
            </div>
          ) : (
            <div className="admin-reports-scroll-container">
              <table className="admin-reports-table" style={{ minWidth: '940px' }}>
                <thead>
                  <tr>
                    {[
                      'Result ID',
                      'Student ID',
                      'Context',
                      'Reason',
                      'Source Lookup',
                      'Strongest Source Clue',
                      'Schema',
                      'Created (ICT)',
                      'Updated (ICT)',
                    ].map((header) => (
                      <th key={header}>{header}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {unresolvedDiagnosticsRows.map((row) => (
                    <tr key={row.resultId}>
                      <td style={{ fontWeight: 600 }}>{row.resultId}</td>
                      <td>{row.studentId}</td>
                      <td>{row.contextType}</td>
                      <td>{row.unresolvedReason}</td>
                      <td>{row.sourceLookupAttempted ? 'Attempted' : 'Not attempted'}</td>
                      <td>{row.strongestKnownSourceClue || 'None'}</td>
                      <td style={{ fontWeight: 600 }}>
                        {typeof row.reportVersion === 'number'
                          ? `v${row.reportVersion}`
                          : 'legacy'}
                      </td>
                      <td>{formatVietnamTimestamp(row.createdAt)}</td>
                      <td>{formatVietnamTimestamp(row.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Preserved Monitor: Reading V2 Audit Events */}
        <section
          className="admin-reports-sheet"
          aria-labelledby="reading-v2-audit-heading"
          data-testid="reading-v2-audit-monitor"
        >
          <div className="admin-reports-header-row">
            <h2 id="reading-v2-audit-heading" className="admin-reports-section-heading">
              Reading V2 Audit Monitor
            </h2>
            <span className="admin-reports-pill pill-neutral">
              {readingV2AuditRows.length} recent events
            </span>
          </div>

          {!readingV2AuditLoaded ? (
            <div className="admin-reports-empty-state" style={{ marginTop: '1rem' }}>
              Loading Reading V2 audit events…
            </div>
          ) : readingV2AuditError ? (
            <div className="admin-reports-alert" role="alert">
              <IconAlertTriangle size={18} aria-hidden="true" />
              <span>{readingV2AuditError}</span>
            </div>
          ) : readingV2AuditRows.length === 0 ? (
            <div className="admin-reports-empty-state" style={{ marginTop: '1rem' }}>
              No Reading V2 audit events recorded.
            </div>
          ) : (
            <div className="admin-reports-scroll-container">
              <table className="admin-reports-table" style={{ minWidth: '720px' }}>
                <thead>
                  <tr>
                    {['Action', 'Entity', 'Actor', 'Source', 'Time (ICT)'].map(
                      (header) => (
                        <th key={header}>{header}</th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {readingV2AuditRows.map((row) => {
                    const timestamp = getReadingV2AuditTimestamp(row);
                    return (
                      <tr key={row.id || `${row.action || 'event'}:${timestamp}`}>
                        <td style={{ fontWeight: 600 }}>
                          {row.action || 'unknown_action'}
                        </td>
                        <td>
                          {row.entityType || 'entity'}:{row.entityId || row.id || 'unknown'}
                        </td>
                        <td>
                          {row.actorRole || 'actor'}:{row.actorId || 'unknown'}
                        </td>
                        <td>{row.sourceRoute || 'Not recorded'}</td>
                        <td>{formatVietnamTimestamp(timestamp)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Scrubbed Interim Error Inspection (Rolling 24h UTC, no PII/userName/diagnosticUrl) */}
        <section
          className="admin-reports-sheet"
          aria-labelledby="interim-errors-heading"
          data-testid="interim-errors-section"
        >
          <div className="admin-reports-header-row">
            <h2 id="interim-errors-heading" className="admin-reports-section-heading">
              Interim Error Log (24h UTC)
            </h2>
            <span className="admin-reports-pill pill-neutral">
              {filteredErrors.length} / {rolling24hErrors.length} records
            </span>
          </div>

          <div className="admin-reports-filter-row">
            <div>
              <label
                htmlFor="interim-feature-filter"
                className="admin-reports-ledger-label"
                style={{ display: 'block', marginBottom: '0.4rem' }}
              >
                Feature
              </label>
              <NativeSelect
                id="interim-feature-filter"
                options={featureFilterOptions}
                value={selectedFeatureFilter}
                onChange={(value: string) => setSelectedFeatureFilter(value)}
              />
            </div>

            <div>
              <label
                htmlFor="interim-sort-select"
                className="admin-reports-ledger-label"
                style={{ display: 'block', marginBottom: '0.4rem' }}
              >
                Sort
              </label>
              <NativeSelect
                id="interim-sort-select"
                options={sortOptions}
                value={sortMode}
                onChange={(value: string) => setSortMode(value as ErrorSortOption)}
              />
            </div>
          </div>

          <div className="admin-reports-severity-group" role="group" aria-label="Severity filter">
            {(['crash', 'error', 'warning'] as const).map((severity) => (
              <label
                key={severity}
                className={`admin-reports-severity-toggle${severityFilters[severity] ? ' is-checked' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={severityFilters[severity]}
                  onChange={(event) =>
                    setSeverityFilters((prev) => ({
                      ...prev,
                      [severity]: event.target.checked,
                    }))
                  }
                />
                <span style={{ textTransform: 'capitalize' }}>{severity}</span>
              </label>
            ))}
          </div>

          {filteredErrors.length === 0 ? (
            <div className="admin-reports-empty-state" style={{ marginTop: '1rem' }}>
              No interim errors in the last 24h UTC match the active filters.
            </div>
          ) : (
            <div className="admin-reports-scroll-container">
              <table className="admin-reports-table" style={{ minWidth: '720px' }}>
                <thead>
                  <tr>
                    {['Severity', 'Message & Route', 'Feature', 'Role', 'Time (ICT)'].map(
                      (header) => (
                        <th key={header}>{header}</th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {filteredErrors.map((record) => {
                    const rowKey = getRecordKey(record);
                    const severity: ErrorSeverity = record.severity || 'error';
                    const isExpanded = expandedErrorId === rowKey;
                    const duplicateCount = record.duplicateCount || 1;
                    const breadcrumbs = normalizeBreadcrumbs(record.breadcrumbs);

                    return (
                      <React.Fragment key={rowKey}>
                        <tr
                          className="admin-reports-error-row"
                          tabIndex={0}
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedErrorId((prev) => (prev === rowKey ? null : rowKey))
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              setExpandedErrorId((prev) =>
                                prev === rowKey ? null : rowKey
                              );
                            }
                          }}
                        >
                          <td>
                            <span className={`admin-reports-pill pill-${severity}`}>
                              <span style={{ textTransform: 'capitalize' }}>{severity}</span>
                              {duplicateCount > 1 && <span>×{duplicateCount}</span>}
                            </span>
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>
                              {truncateText(record.message)}
                            </div>
                            <div className="admin-reports-ledger-meta">
                              {record.page || 'Unknown route'}
                            </div>
                          </td>
                          <td>{getFeatureName(record.feature)}</td>
                          <td style={{ textTransform: 'capitalize' }}>
                            {(record.userRole || 'unknown').replace(/_/g, ' ')}
                          </td>
                          <td>{formatVietnamTimestamp(record.timestamp)}</td>
                        </tr>

                        {isExpanded && (
                          <tr>
                            <td colSpan={5} className="admin-reports-error-detail-cell">
                              <div className="admin-reports-header-row" style={{ marginBottom: '0.75rem' }}>
                                <div className="admin-reports-ledger-meta">
                                  ID: <code>{record.id || 'unknown'}</code> · Browser:{' '}
                                  {record.browser || 'Unknown'} · Screen:{' '}
                                  {record.screenSize || 'Unknown'}
                                </div>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="admin-reports-btn-touch"
                                  icon={<IconCopy size={16} aria-hidden="true" />}
                                  onClick={(event: React.MouseEvent) => {
                                    event.stopPropagation();
                                    void handleCopyScrubbedError(record);
                                  }}
                                >
                                  Copy Summary
                                </Button>
                              </div>

                              <div className="admin-reports-ledger-label">Message</div>
                              <pre className="admin-reports-pre">
                                {record.message || 'No message captured'}
                              </pre>

                              <div
                                className="admin-reports-ledger-label"
                                style={{ marginTop: '0.75rem' }}
                              >
                                Stack Trace
                              </div>
                              <pre className="admin-reports-pre">
                                {record.stack || 'No stack trace available'}
                              </pre>

                              {record.componentStack && (
                                <>
                                  <div
                                    className="admin-reports-ledger-label"
                                    style={{ marginTop: '0.75rem' }}
                                  >
                                    Component Stack
                                  </div>
                                  <pre className="admin-reports-pre">
                                    {record.componentStack}
                                  </pre>
                                </>
                              )}

                              {record.contextData && (
                                <>
                                  <div
                                    className="admin-reports-ledger-label"
                                    style={{ marginTop: '0.75rem' }}
                                  >
                                    Context Data
                                  </div>
                                  <pre className="admin-reports-pre">
                                    {formatJsonBlock(record.contextData)}
                                  </pre>
                                </>
                              )}

                              {breadcrumbs.length > 0 && (
                                <>
                                  <div
                                    className="admin-reports-ledger-label"
                                    style={{ marginTop: '0.75rem' }}
                                  >
                                    Breadcrumbs
                                  </div>
                                  <pre className="admin-reports-pre">
                                    {breadcrumbs
                                      .map(
                                        (entry, index) =>
                                          `${index + 1}. ${formatVietnamTimestamp(entry.timestamp)} | ${entry.type || 'event'} | ${entry.target || 'unknown'}`
                                      )
                                      .join('\n')}
                                  </pre>
                                </>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AdminLayout>
  );
};

export default AdminReportsPage;

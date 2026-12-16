/**
 * AdminReportsPage — Health & Audit Workspace
 *
 * Super admin operational status, runtime kill-switch, interim scrubbed error log,
 * data integrity monitors + ownership reindex, durable audit trail, and live service health.
 *
 * Route: /admin/reports (?tab=observability|integrity|audit|services)
 * Allowed Roles: super_admin only
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useInRouterContext,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import {
  IconActivity,
  IconAlertTriangle,
  IconArrowLeft,
  IconBellRinging,
  IconCircleCheck,
  IconClockPause,
  IconCloudOff,
  IconCopy,
  IconDatabaseSearch,
  IconExternalLink,
  IconFileText,
  IconHeadphones,
  IconRefresh,
  IconSettings,
  IconShieldCheck,
} from '@tabler/icons-react';
import {
  get,
  limitToLast,
  onValue,
  query,
  ref,
  set,
} from 'firebase/database';
import { FEATURE_REGISTRY } from '../config/featureRegistry';
import { Button, NativeSelect, toast } from '../components/modern';
import {
  AdminContextualInspector,
  AdminDangerConfirmDialog,
  AdminLedgerTable,
  AdminPageHeader,
  AdminStateBlock,
  AdminStatusPill,
  AdminUnderlineTabs,
  type AdminStatusTone,
  type AdminUnderlineTabItem,
} from '../components/admin/shell';
import { ExternalAudioImpactCounts } from '../components/external-audio/ExternalAudioStorage';
import { AdminLayout } from '../components/navigation';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { aiPort, type AiGatewayHealth } from '../services/ai-port';
import { getRecentAuditLogs, logAuditEvent } from '../services/auditService';
import {
  createExternalAudioClient,
  externalAudioHealth,
  resolveExternalAudioOrigin,
  type AdminAudioConnection,
  type ExternalAudioImpact,
} from '../services/externalAudioClient';
import { externalNotificationClient } from '../services/externalNotifications';
import { database } from '../services/firebase';
import { withRestoreGuard } from '../services/restoreGuard';
import { isSentryEnabled, onSentryUnavailable } from '../services/sentryClient';
import {
  applyTeacherResultReindexPlan,
  buildTeacherResultReindexPlan,
  type ScopedIndexLocation,
  type TeacherIndexReindexPlan,
} from '../services/resultVisibilityReindex.service';
import type {
  EnhancedTestResultRecord,
  UnresolvedResultVisibilityReportEntry,
} from '../types/results.types';
import type { AuditAction, AuditLogEntry, SecurityAuthContext } from '../types/security.types';
import './AdminReportsPage.css';

export type ReportingMode = 'full' | 'errors-only' | 'off';
export type PipelineStatusState =
  | 'reporting_unavailable'
  | 'degraded'
  | 'no_telemetry'
  | 'healthy';

export type HealthAuditTab = 'observability' | 'integrity' | 'audit' | 'services';

type ErrorSeverity = 'crash' | 'error' | 'warning';
type ErrorSortOption = 'newest' | 'frequency';

export interface SyntheticCheckEntry {
  checkedAt?: number;
  status?: 'passing' | 'failing' | string;
  checkId?: string;
  durationMs?: number;
  cleanupVerified?: boolean;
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

const AUDIT_ACTION_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'ALL', label: 'All actions' },
  { value: 'CREATE', label: 'Create' },
  { value: 'UPDATE', label: 'Update' },
  { value: 'DELETE', label: 'Delete' },
  { value: 'ROLE_CHANGE', label: 'Role change' },
  { value: 'STATUS_CHANGE', label: 'Status change' },
  { value: 'ACCESS_DENIED', label: 'Access denied' },
  { value: 'LOGIN', label: 'Login' },
  { value: 'LOGOUT', label: 'Logout' },
];

const DECREE_13_RETENTION_ROWS: ReadonlyArray<{
  surface: string;
  tier: string;
  retention: string;
  compliance: string;
  tone: AdminStatusTone;
  notes: string;
}> = [
  {
    surface: 'Sentry',
    tier: 'Developer Free (Phases 1-2A) -> Team (Phase 3A)',
    retention: '30 days (Free) / 90 days (Team)',
    compliance: 'Decree 13 Art. 20/25 DPA Pending',
    tone: 'warning',
    notes: 'Session Replay 0%; sendDefaultPii: false; server IP scrubbing ON.',
  },
  {
    surface: 'Cloudflare Workers Logs',
    tier: 'Free plan (50 subreq / 10ms CPU)',
    retention: '3 days',
    compliance: 'HMAC-SHA256 actorHash only',
    tone: 'healthy',
    notes: 'No raw UIDs or unsalted client hashes; 7 days only if Paid enabled.',
  },
  {
    surface: 'Interim RTDB /reports/errors',
    tier: 'Firebase RTDB',
    retention: '30 days',
    compliance: 'Scrubbed telemetry envelope',
    tone: 'info',
    notes: 'Append-only leaf writes (userId === auth.uid); retired in Phase 2A.',
  },
  {
    surface: 'Durable RTDB /audit_logs',
    tier: 'Firebase RTDB',
    retention: '365 days',
    compliance: 'Zero emails / PII negated',
    tone: 'healthy',
    notes: 'Append-only leaf writes; super_admin read-only.',
  },
  {
    surface: 'Firebase Analytics (GA4)',
    tier: 'Deferred (Phase 2B)',
    retention: '2 months',
    compliance: 'Google Cloud DPA Pending',
    tone: 'warning',
    notes: 'Google Signals & Ads Personalization OFF; disabled on synthetic probes.',
  },
  {
    surface: 'Legacy /reports/events & R2 diagnostic-reports/',
    tier: 'Retired',
    retention: '0 days',
    compliance: 'Writes disabled / purged',
    tone: 'neutral',
    notes: 'Client writes removed in Phase 0A; lifecycle deletion in Phase 0B.',
  },
];

function parseHealthAuditTab(raw: string | null): HealthAuditTab {
  if (raw === 'integrity' || raw === 'audit' || raw === 'services' || raw === 'observability') {
    return raw;
  }
  return 'observability';
}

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
      now - check2.checkedAt <= CHECK2_FRESHNESS_MS,
  );
  const check3Fresh = Boolean(
    check3 &&
      typeof check3.checkedAt === 'number' &&
      Number.isFinite(check3.checkedAt) &&
      now - check3.checkedAt <= CHECK3_FRESHNESS_MS,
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
        `${interimErrorCount24h} interim ${interimErrorCount24h === 1 ? 'error' : 'errors'} (24h UTC)`,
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
    durationMs:
      typeof record.durationMs === 'number' && Number.isFinite(record.durationMs)
        ? Math.max(0, Math.round(record.durationMs))
        : undefined,
    cleanupVerified:
      typeof record.cleanupVerified === 'boolean' ? record.cleanupVerified : undefined,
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
  breadcrumbs: unknown,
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
      return <IconCircleCheck size={16} aria-hidden="true" />;
    case 'degraded':
      return <IconAlertTriangle size={16} aria-hidden="true" />;
    case 'no_telemetry':
      return <IconClockPause size={16} aria-hidden="true" />;
    case 'reporting_unavailable':
      return <IconCloudOff size={16} aria-hidden="true" />;
  }
}

function renderSyntheticCheckSummary(
  label: string,
  entry: SyntheticCheckEntry | null | undefined,
  isFresh: boolean,
  thresholdLabel: string,
): { badgeClass: string; badgeText: string; timeText: string; detailText: string | null } {
  if (!entry) {
    return {
      badgeClass: 'pill-neutral',
      badgeText: `${label}: Missing`,
      timeText: `Expected ${thresholdLabel}`,
      detailText: null,
    };
  }

  const timeText = formatVietnamTimestamp(entry.checkedAt);
  const detailParts: string[] = [];
  if (typeof entry.durationMs === 'number' && entry.durationMs >= 0) {
    detailParts.push(`${entry.durationMs.toLocaleString('en-US')} ms`);
  }
  if (entry.cleanupVerified === true) {
    detailParts.push('0-orphan cleanup verified');
  } else if (entry.cleanupVerified === false) {
    detailParts.push('Cleanup verification failed');
  }
  const detailText = detailParts.length > 0 ? detailParts.join(' · ') : null;

  if (entry.status !== 'passing') {
    return {
      badgeClass: 'pill-crash',
      badgeText: `${label}: ${entry.status || 'Failing'}`,
      timeText,
      detailText,
    };
  }

  if (!isFresh) {
    return {
      badgeClass: 'pill-neutral',
      badgeText: `${label}: Stale (${thresholdLabel})`,
      timeText,
      detailText,
    };
  }

  return {
    badgeClass: 'state-healthy',
    badgeText: `${label}: Passing`,
    timeText,
    detailText,
  };
}

function buildExistingTeacherMap(
  raw: unknown,
): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object') return map;

  for (const [teacherId, resultsMap] of Object.entries(raw as Record<string, unknown>)) {
    if (!resultsMap || typeof resultsMap !== 'object') continue;
    for (const resultId of Object.keys(resultsMap as Record<string, unknown>)) {
      if (!map[resultId]) map[resultId] = [];
      map[resultId].push(teacherId);
    }
  }
  return map;
}

function buildExistingScopedMap(
  raw: unknown,
): Record<string, ScopedIndexLocation[]> {
  const map: Record<string, ScopedIndexLocation[]> = {};
  if (!raw || typeof raw !== 'object') return map;

  for (const [scopeId, studentsMap] of Object.entries(raw as Record<string, unknown>)) {
    if (!studentsMap || typeof studentsMap !== 'object') continue;
    for (const [studentId, resultsMap] of Object.entries(studentsMap as Record<string, unknown>)) {
      if (!resultsMap || typeof resultsMap !== 'object') continue;
      for (const resultId of Object.keys(resultsMap as Record<string, unknown>)) {
        if (!map[resultId]) map[resultId] = [];
        map[resultId].push({ scopeId, studentId });
      }
    }
  }
  return map;
}

/**
 * Router bridge mounted only when rendered inside a React Router context.
 * Syncs `?tab=` query param and exposes SPA navigate without breaking routerless unit tests.
 */
const RouterTabBridge: React.FC<{
  activeTab: HealthAuditTab;
  onTabFromUrl: (tab: HealthAuditTab) => void;
  navigateRef: React.MutableRefObject<((to: string) => void) | null>;
  syncUrlTabRef: React.MutableRefObject<((tab: HealthAuditTab) => void) | null>;
}> = ({ activeTab, onTabFromUrl, navigateRef, syncUrlTabRef }) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  useEffect(() => {
    navigateRef.current = (to: string) => navigate(to);
    return () => {
      navigateRef.current = null;
    };
  }, [navigate, navigateRef]);

  useEffect(() => {
    syncUrlTabRef.current = (tab: HealthAuditTab) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (tab === 'observability') {
            next.delete('tab');
          } else {
            next.set('tab', tab);
          }
          return next;
        },
        { replace: true },
      );
    };
    return () => {
      syncUrlTabRef.current = null;
    };
  }, [setSearchParams, syncUrlTabRef]);

  const urlTab = searchParams.get('tab');
  useEffect(() => {
    const parsed = parseHealthAuditTab(urlTab);
    if (parsed !== activeTab && urlTab !== null) {
      onTabFromUrl(parsed);
    }
  }, [urlTab, activeTab, onTabFromUrl]);

  return null;
};

const AdminReportsPage: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const { navigateTo } = useNavigation('admin');
  const inRouter = useInRouterContext();
  const routerNavigateRef = useRef<((to: string) => void) | null>(null);
  const syncUrlTabRef = useRef<((tab: HealthAuditTab) => void) | null>(null);

  const [activeTab, setActiveTab] = useState<HealthAuditTab>(() => {
    if (typeof window === 'undefined') return 'observability';
    return parseHealthAuditTab(new URLSearchParams(window.location.search).get('tab'));
  });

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
  const [sentryActive, setSentryActive] = useState<boolean>(() => isSentryEnabled());

  useEffect(() => {
    setSentryActive(isSentryEnabled());
    return onSentryUnavailable(() => {
      setSentryActive(false);
    });
  }, []);
  const [disableReportingOpen, setDisableReportingOpen] = useState(false);

  // Ownership Reindex workflow state
  const [previewingReindex, setPreviewingReindex] = useState(false);
  const [applyingReindex, setApplyingReindex] = useState(false);
  const [reindexPlan, setReindexPlan] = useState<TeacherIndexReindexPlan | null>(null);
  const [reindexDialogOpen, setReindexDialogOpen] = useState(false);

  // Audit Trail tab state
  const [auditRows, setAuditRows] = useState<AuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState<string>('ALL');
  const [inspectedAuditRow, setInspectedAuditRow] = useState<AuditLogEntry | null>(null);

  // Service Health tab state
  const [aiHealth, setAiHealth] = useState<AiGatewayHealth | null>(null);
  const [aiHealthLoading, setAiHealthLoading] = useState(false);
  const [aiHealthError, setAiHealthError] = useState<string | null>(null);

  const [audioRows, setAudioRows] = useState<AdminAudioConnection[]>([]);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [audioImpact, setAudioImpact] = useState<
    Record<string, ExternalAudioImpact | 'checking' | 'unavailable'>
  >({});

  const isSuperAdmin = profile?.role === 'super_admin';

  const authContext = useMemo<SecurityAuthContext | null>(() => {
    if (!user?.uid || !profile?.role) return null;
    return {
      userId: user.uid,
      userRole: profile.role,
      activeRole: profile.role,
      roles: [profile.role],
      isActive: true,
    };
  }, [user?.uid, profile?.role]);

  const externalAudioClient = useMemo(() => {
    if (!user || typeof user.getIdToken !== 'function') return null;
    const origin =
      resolveExternalAudioOrigin({ role: 'super_admin' }) ??
      (import.meta.env.VITE_R2_UPLOAD_WORKER_URL as string | undefined);
    return origin ? createExternalAudioClient(origin, () => user.getIdToken()) : null;
  }, [user]);

  const handleTabChange = useCallback((nextTab: HealthAuditTab) => {
    setActiveTab(nextTab);
    syncUrlTabRef.current?.(nextTab);
  }, []);

  const navigateToPeopleInspect = useCallback(
    (entityId: string) => {
      const targetUrl = `/admin/people?inspect=${encodeURIComponent(entityId)}`;
      if (routerNavigateRef.current) {
        routerNavigateRef.current(targetUrl);
        return;
      }
      navigateTo('ADMIN_PEOPLE', {}, { reason: `inspect_${entityId}` });
    },
    [navigateTo],
  );

  const navigateToSettingsTab = useCallback(
    (tab: 'ai' | 'notifications' | 'maintenance') => {
      const targetUrl = `/admin/settings?tab=${tab}`;
      if (routerNavigateRef.current) {
        routerNavigateRef.current(targetUrl);
        return;
      }
      navigateTo('ADMIN_SETTINGS', {}, { reason: `reports_settings_${tab}` });
    },
    [navigateTo],
  );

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
      },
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
      },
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
          prev.todayErrors ? { ...prev, todayErrors: null } : prev,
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
      },
    );

    const unsubscribeYesterday = onValue(
      ref(database, `/reports/errors/${yesterdayUtcDate}`),
      (snapshot) => {
        setReadErrors((prev) =>
          prev.yesterdayErrors ? { ...prev, yesterdayErrors: null } : prev,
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
      },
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
            : 'Failed to load unresolved result diagnostics.',
        );
        setUnresolvedDiagnosticsLoaded(true);
      },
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
      limitToLast(25),
    );
    const unsubscribe = onValue(
      auditQuery,
      (snapshot) => {
        const rows = snapshotToRecords<ReadingV2AuditMonitorRow>(snapshot.val()).sort(
          (left, right) =>
            getReadingV2AuditTimestamp(right) - getReadingV2AuditTimestamp(left),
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
            : 'Failed to load Reading V2 audit events.',
        );
        setReadingV2AuditLoaded(true);
      },
    );

    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, []);

  const loadAuditTrail = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const entries = await getRecentAuditLogs(100);
      setAuditRows(entries);
    } catch (error) {
      setAuditRows([]);
      setAuditError(
        error instanceof Error ? error.message : 'Failed to load audit logs.',
      );
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const loadAiGatewayHealth = useCallback(async (manual = false) => {
    setAiHealthLoading(true);
    setAiHealthError(null);
    try {
      const healthResult = await aiPort.getAiGatewayHealth();
      setAiHealth(healthResult);
      if (manual) {
        toast.info('AI Gateway health refreshed.');
      }
    } catch (error) {
      setAiHealthError(
        error instanceof Error ? error.message : 'AI Gateway health is unavailable.',
      );
    } finally {
      setAiHealthLoading(false);
    }
  }, []);

  const loadExternalAudioHealth = useCallback(async () => {
    setAudioLoading(true);
    setAudioError(null);
    try {
      if (!externalAudioClient) {
        throw new Error('External audio health endpoint is not configured.');
      }
      const result = await externalAudioClient.adminHealth();
      const order: Record<string, number> = { active: 0, archived: 1, revoked: 2 };
      const sorted = [...result.connections].sort(
        (a, b) => (order[a.state] ?? 3) - (order[b.state] ?? 3) || b.checkedAt - a.checkedAt,
      );
      setAudioRows(sorted);
    } catch (error) {
      setAudioError(
        error instanceof Error ? error.message : 'External audio health is unavailable.',
      );
    } finally {
      setAudioLoading(false);
    }
  }, [externalAudioClient]);

  const loadExternalAudioImpact = async (row: AdminAudioConnection) => {
    setAudioImpact((prev) => ({ ...prev, [row.id]: 'checking' }));
    try {
      if (!externalAudioClient) {
        throw new Error('External audio client unavailable.');
      }
      const counts = await externalAudioClient.adminImpact(row.ownerId, row.id);
      setAudioImpact((prev) => ({ ...prev, [row.id]: counts }));
    } catch {
      setAudioImpact((prev) => ({ ...prev, [row.id]: 'unavailable' }));
    }
  };

  useEffect(() => {
    if (!isSuperAdmin) return;
    if (activeTab === 'audit') {
      void loadAuditTrail();
    } else if (activeTab === 'services') {
      void loadAiGatewayHealth(false);
      void loadExternalAudioHealth();
    }
  }, [activeTab, isSuperAdmin, loadAuditTrail, loadAiGatewayHealth, loadExternalAudioHealth]);

  const rolling24hErrors = useMemo(() => {
    const cutoff = nowMs - DAY_MS;
    return [...todayErrors, ...yesterdayErrors].filter(
      (record) => typeof record.timestamp === 'number' && record.timestamp >= cutoff,
    );
  }, [todayErrors, yesterdayErrors, nowMs]);

  const activeReadErrors = useMemo(
    () => Object.values(readErrors).filter((message): message is string => Boolean(message)),
    [readErrors],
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
    [reportingMode, activeReadErrors.length, syntheticStatus, rolling24hErrors.length, nowMs],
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

  const filteredAuditRows = useMemo(() => {
    const needle = auditSearch.trim().toLowerCase();
    return auditRows.filter((row) => {
      if (auditActionFilter !== 'ALL' && row.action !== (auditActionFilter as AuditAction)) {
        return false;
      }
      if (!needle) return true;
      const haystack = `${row.action} ${row.target} ${row.targetId} ${row.userId} ${row.userRole}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [auditRows, auditSearch, auditActionFilter]);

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

    if (nextMode === 'off') {
      setDisableReportingOpen(true);
      return;
    }

    setSavingMode(true);
    try {
      const guardedWrite = withRestoreGuard('reporting-mode-change', false)(async () => {
        await set(ref(database, '/reports/config/mode'), nextMode);
        return true;
      });
      const written = await guardedWrite();
      if (!written) {
        throw new Error('Reporting mode change blocked during restore.');
      }
      logAuditEvent(
        {
          action: 'UPDATE',
          target: 'reporting_mode',
          targetId: '/reports/config/mode',
          details: { previousMode: reportingMode, nextMode },
        },
        authContext,
      );
      setReportingMode(nextMode);
      setReadErrors((prev) => (prev.mode ? { ...prev, mode: null } : prev));
      const label =
        MODE_OPTIONS.find((option) => option.value === nextMode)?.label || nextMode;
      toast.success(`Reporting mode set to ${label}.`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Failed to update reporting mode.',
      );
    } finally {
      setSavingMode(false);
    }
  };

  const confirmDisableReporting = async () => {
    setDisableReportingOpen(false);
    setSavingMode(true);
    try {
      const guardedWrite = withRestoreGuard('reporting-mode-change', false)(async () => {
        await set(ref(database, '/reports/config/mode'), 'off');
        return true;
      });
      const written = await guardedWrite();
      if (!written) {
        throw new Error('Reporting mode change blocked during restore.');
      }
      logAuditEvent(
        {
          action: 'UPDATE',
          target: 'reporting_mode',
          targetId: '/reports/config/mode',
          details: { previousMode: reportingMode, nextMode: 'off' },
        },
        authContext,
      );
      setReportingMode('off');
      setReadErrors((prev) => (prev.mode ? { ...prev, mode: null } : prev));
      toast.success('Reporting mode set to Off.');
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Failed to disable reporting.',
      );
    } finally {
      setSavingMode(false);
    }
  };

  const handlePreviewReindex = async () => {
    if (previewingReindex || applyingReindex) return;
    setPreviewingReindex(true);
    try {
      const [resultsSnap, teacherKeysSnap, courseIdxSnap, classIdxSnap] = await Promise.all([
        get(ref(database, 'test_results')),
        get(ref(database, 'teacher_result_keys')),
        get(ref(database, 'test_results_by_course')),
        get(ref(database, 'test_results_by_class')),
      ]);

      const rawResults = resultsSnap.exists() ? (resultsSnap.val() as Record<string, unknown>) : {};
      const results = Object.entries(rawResults)
        .filter(([, value]) => Boolean(value && typeof value === 'object'))
        .map(([resultId, value]) => ({
          resultId,
          ...(value as Record<string, unknown>),
        })) as Array<EnhancedTestResultRecord>;

      const plan = buildTeacherResultReindexPlan({
        results,
        existingTeacherIdsByResultId: buildExistingTeacherMap(
          teacherKeysSnap.exists() ? teacherKeysSnap.val() : null,
        ),
        existingCourseLocationsByResultId: buildExistingScopedMap(
          courseIdxSnap.exists() ? courseIdxSnap.val() : null,
        ),
        existingClassLocationsByResultId: buildExistingScopedMap(
          classIdxSnap.exists() ? classIdxSnap.val() : null,
        ),
      });

      setReindexPlan(plan);
      setReindexDialogOpen(true);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Could not build ownership reindex plan.',
      );
    } finally {
      setPreviewingReindex(false);
    }
  };

  const handleConfirmReindex = async () => {
    if (!reindexPlan || applyingReindex) return;
    setApplyingReindex(true);
    try {
      const guardedApply = withRestoreGuard<TeacherIndexReindexPlan | null>(
        'result-visibility-reindex',
        null,
      )(async () => applyTeacherResultReindexPlan(reindexPlan));

      const applied = await guardedApply();
      if (!applied) {
        throw new Error('Ownership reindex blocked while a backup restore is in progress.');
      }

      logAuditEvent(
        {
          action: 'UPDATE',
          target: 'result_visibility_reindex',
          targetId: 'teacher_result_keys',
          details: {
            rebuiltCount: applied.rebuiltCount,
            deletedCount: applied.deletedCount,
            skippedCount: applied.skippedCount,
            unresolvedCount: applied.unresolvedCount,
            updateKeysCount: Object.keys(applied.updates).length,
          },
        },
        authContext,
      );

      setReindexDialogOpen(false);
      setReindexPlan(null);
      toast.success(
        `Ownership reindex applied: ${applied.rebuiltCount} rebuilt, ${applied.deletedCount} stale removed.`,
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Failed to apply ownership reindex.',
      );
    } finally {
      setApplyingReindex(false);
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
                `${index + 1}. ${formatVietnamTimestamp(entry.timestamp)} | ${entry.type || 'event'} | ${entry.target || 'unknown'}`,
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
    '<=15m',
  );
  const check3Summary = renderSyntheticCheckSummary(
    'check3',
    syntheticStatus?.check3,
    pipelineStatus.check3Fresh,
    '<=30m',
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
    (row) => row.sourceLookupAttempted,
  ).length;

  const tabs: ReadonlyArray<AdminUnderlineTabItem<HealthAuditTab>> = [
    {
      id: 'observability',
      label: 'Observability',
      icon: <IconActivity size={16} stroke={1.8} aria-hidden="true" />,
      count: rolling24hErrors.length > 0 ? rolling24hErrors.length : undefined,
    },
    {
      id: 'integrity',
      label: 'Data Integrity',
      icon: <IconDatabaseSearch size={16} stroke={1.8} aria-hidden="true" />,
      count: unresolvedDiagnosticsRows.length > 0 ? unresolvedDiagnosticsRows.length : undefined,
    },
    {
      id: 'audit',
      label: 'Audit Trail',
      icon: <IconFileText size={16} stroke={1.8} aria-hidden="true" />,
    },
    {
      id: 'services',
      label: 'Service Health',
      icon: <IconShieldCheck size={16} stroke={1.8} aria-hidden="true" />,
    },
  ];

  const reindexUpdateCount = reindexPlan ? Object.keys(reindexPlan.updates).length : 0;

  return (
    <AdminLayout
      pageTitle="Health & Audit"
      currentPage="reports"
      onNavigate={handleSidebarNavigate}
      onLogout={handleLogout}
      userRole={profile?.role}
    >
      {inRouter ? (
        <RouterTabBridge
          activeTab={activeTab}
          onTabFromUrl={setActiveTab}
          navigateRef={routerNavigateRef}
          syncUrlTabRef={syncUrlTabRef}
        />
      ) : null}

      <div className="admin-reports-page">
        <AdminPageHeader
          title="Health & Audit"
          meta={
            <>
              <span
                className={`admin-reports-pipeline-badge state-${pipelineStatus.state}`}
                data-testid="pipeline-status-badge"
                data-state={pipelineStatus.state}
              >
                {renderStatusIcon(pipelineStatus.state)}
                <span>{pipelineStatus.label}</span>
              </span>
              <span>{formatVietnamTimestamp(nowMs)}</span>
            </>
          }
          actions={
            <div className="admin-reports-actions">
              <Button
                variant="outline"
                className="admin-reports-btn-touch"
                icon={<IconArrowLeft size={18} aria-hidden="true" />}
                onClick={() =>
                  navigateTo('ADMIN_DASHBOARD', {}, { reason: 'reports_back' })
                }
              >
                Overview
              </Button>
              <Button
                variant="outline"
                className="admin-reports-btn-touch"
                icon={<IconSettings size={18} aria-hidden="true" />}
                onClick={() => navigateToSettingsTab('ai')}
              >
                Platform Config
              </Button>
            </div>
          }
        />

        <AdminUnderlineTabs
          items={tabs}
          activeId={activeTab}
          onChange={handleTabChange}
          ariaLabel="Health and Audit sections"
        />

        {activeTab === 'observability' && (
          <>
            {/* 4-State Pipeline Status & Runtime Kill-Switch */}
            <section
              className="admin-reports-sheet"
              aria-labelledby="pipeline-status-heading"
              data-testid="pipeline-status-card"
            >
              <div className="admin-reports-header-row">
                <h2 id="pipeline-status-heading" className="admin-reports-section-heading">
                  Telemetry Pipeline &amp; Kill-Switch
                </h2>
                <AdminStatusPill
                  tone={
                    pipelineStatus.state === 'healthy'
                      ? 'healthy'
                      : pipelineStatus.state === 'degraded'
                        ? 'danger'
                        : pipelineStatus.state === 'reporting_unavailable'
                          ? 'warning'
                          : 'neutral'
                  }
                  label={pipelineStatus.label}
                />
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
                    {getUtcDateKey(1, nowMs)} .. {getUtcDateKey(0, nowMs)} UTC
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
                  {check2Summary.detailText && (
                    <span className="admin-reports-ledger-meta">{check2Summary.detailText}</span>
                  )}
                </div>

                <div className="admin-reports-ledger-item" data-testid="synthetic-check3-status">
                  <span className="admin-reports-ledger-label">Synthetic check3</span>
                  <div>
                    <span className={`admin-reports-pill ${check3Summary.badgeClass}`}>
                      {check3Summary.badgeText}
                    </span>
                  </div>
                  <span className="admin-reports-ledger-meta">{check3Summary.timeText}</span>
                  {check3Summary.detailText && (
                    <span className="admin-reports-ledger-meta">{check3Summary.detailText}</span>
                  )}
                </div>
              </div>

              <div className="admin-reports-killswitch-row">
                <div>
                  <span className="admin-reports-ledger-label">Runtime Kill-Switch</span>
                  <div className="admin-reports-ledger-meta">
                    <code>/reports/config/mode</code> · Active:{' '}
                    <strong data-testid="active-reporting-mode">{reportingMode}</strong>
                    {' · '}
                    <span data-testid="sentry-capture-status">
                      {sentryActive
                        ? 'Error capture: Sentry SDK active'
                        : 'Error capture: Interim RTDB fallback (VITE_SENTRY_DSN unset)'}
                    </span>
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

            {/* Scrubbed Interim Error Inspection */}
            <section
              className="admin-reports-sheet"
              aria-labelledby="interim-errors-heading"
              data-testid="interim-errors-section"
            >
              <div className="admin-reports-header-row">
                <h2 id="interim-errors-heading" className="admin-reports-section-heading">
                  Interim Error Log (24h UTC)
                </h2>
                <AdminStatusPill
                  tone={filteredErrors.length > 0 ? 'warning' : 'neutral'}
                  label={`${filteredErrors.length} / ${rolling24hErrors.length} records`}
                />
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
                <div className="admin-reports-empty-state">
                  No interim errors in the last 24h UTC match the active filters.
                </div>
              ) : (
                <AdminLedgerTable label="Interim error records" className="admin-reports-table-region">
                  <table className="admin-reports-table" style={{ minWidth: '720px' }}>
                    <thead>
                      <tr>
                        {['Severity', 'Message & Route', 'Feature', 'Role', 'Time (ICT)'].map(
                          (header) => (
                            <th key={header}>{header}</th>
                          ),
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
                                    prev === rowKey ? null : rowKey,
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
                                              `${index + 1}. ${formatVietnamTimestamp(entry.timestamp)} | ${entry.type || 'event'} | ${entry.target || 'unknown'}`,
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
                </AdminLedgerTable>
              )}
            </section>
          </>
        )}

        {activeTab === 'integrity' && (
          <>
            {/* Unresolved Result Diagnostics + Preview & Reindex Ownership */}
            <section
              className="admin-reports-sheet"
              aria-labelledby="unresolved-diagnostics-heading"
              data-testid="unresolved-result-diagnostics"
            >
              <div className="admin-reports-header-row">
                <h2 id="unresolved-diagnostics-heading" className="admin-reports-section-heading">
                  Unresolved Result Diagnostics
                </h2>
                <div className="admin-reports-actions">
                  <AdminStatusPill
                    tone={unresolvedDiagnosticsRows.length > 0 ? 'warning' : 'neutral'}
                    label={`${unresolvedDiagnosticsRows.length} unresolved · ${unresolvedLookupAttempted} lookup attempts`}
                  />
                  <Button
                    variant="outline"
                    className="admin-reports-btn-touch"
                    icon={<IconDatabaseSearch size={16} aria-hidden="true" />}
                    disabled={previewingReindex || applyingReindex}
                    onClick={() => void handlePreviewReindex()}
                  >
                    {previewingReindex ? 'Scanning Ownership…' : 'Preview & Reindex Ownership'}
                  </Button>
                </div>
              </div>

              {!unresolvedDiagnosticsLoaded ? (
                <div className="admin-reports-empty-state">
                  Loading unresolved result diagnostics…
                </div>
              ) : unresolvedDiagnosticsError ? (
                <div className="admin-reports-alert" role="alert">
                  <IconAlertTriangle size={18} aria-hidden="true" />
                  <span>{unresolvedDiagnosticsError}</span>
                </div>
              ) : unresolvedDiagnosticsRows.length === 0 ? (
                <div className="admin-reports-empty-state">
                  No unresolved result diagnostics queued.
                </div>
              ) : (
                <AdminLedgerTable
                  label="Unresolved result visibility queue"
                  className="admin-reports-table-region"
                >
                  <table className="admin-reports-table" style={{ minWidth: '940px' }}>
                    <thead>
                      <tr>
                        {[
                          'Result ID',
                          'Student',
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
                          <td className="admin-reports-mono" style={{ fontWeight: 600 }}>
                            {row.resultId}
                          </td>
                          <td>
                            {row.studentId ? (
                              <button
                                type="button"
                                className="admin-entity-link"
                                onClick={() => navigateToPeopleInspect(row.studentId)}
                              >
                                {row.studentId}
                              </button>
                            ) : (
                              'Unknown'
                            )}
                          </td>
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
                </AdminLedgerTable>
              )}
            </section>

            {/* Reading V2 Audit Monitor */}
            <section
              className="admin-reports-sheet"
              aria-labelledby="reading-v2-audit-heading"
              data-testid="reading-v2-audit-monitor"
            >
              <div className="admin-reports-header-row">
                <h2 id="reading-v2-audit-heading" className="admin-reports-section-heading">
                  Reading V2 Audit Monitor
                </h2>
                <AdminStatusPill
                  tone="neutral"
                  label={`${readingV2AuditRows.length} recent events`}
                />
              </div>

              {!readingV2AuditLoaded ? (
                <div className="admin-reports-empty-state">
                  Loading Reading V2 audit events…
                </div>
              ) : readingV2AuditError ? (
                <div className="admin-reports-alert" role="alert">
                  <IconAlertTriangle size={18} aria-hidden="true" />
                  <span>{readingV2AuditError}</span>
                </div>
              ) : readingV2AuditRows.length === 0 ? (
                <div className="admin-reports-empty-state">
                  No Reading V2 audit events recorded.
                </div>
              ) : (
                <AdminLedgerTable
                  label="Reading V2 audit events"
                  className="admin-reports-table-region"
                >
                  <table className="admin-reports-table" style={{ minWidth: '720px' }}>
                    <thead>
                      <tr>
                        {['Action', 'Entity', 'Actor', 'Source', 'Time (ICT)'].map(
                          (header) => (
                            <th key={header}>{header}</th>
                          ),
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
                            <td className="admin-reports-mono">
                              {row.entityType || 'entity'}:{row.entityId || row.id || 'unknown'}
                            </td>
                            <td>
                              {row.actorId ? (
                                <button
                                  type="button"
                                  className="admin-entity-link"
                                  onClick={() => navigateToPeopleInspect(row.actorId!)}
                                >
                                  {row.actorRole || 'actor'}:{row.actorId}
                                </button>
                              ) : (
                                `${row.actorRole || 'actor'}:unknown`
                              )}
                            </td>
                            <td>{row.sourceRoute || 'Not recorded'}</td>
                            <td>{formatVietnamTimestamp(timestamp)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </AdminLedgerTable>
              )}
            </section>
          </>
        )}

        {activeTab === 'audit' && (
          <section
            className="admin-reports-sheet"
            data-testid="audit-trail-section"
            aria-labelledby="audit-trail-heading"
          >
            <div className="admin-reports-header-row">
              <h2 id="audit-trail-heading" className="admin-reports-section-heading">
                Audit Trail
              </h2>
              <div className="admin-reports-actions">
                <AdminStatusPill
                  tone="neutral"
                  label={`${filteredAuditRows.length} / ${auditRows.length} events`}
                />
                <Button
                  variant="outline"
                  className="admin-reports-btn-touch"
                  icon={<IconRefresh size={16} aria-hidden="true" />}
                  disabled={auditLoading}
                  onClick={() => void loadAuditTrail()}
                >
                  {auditLoading ? 'Refreshing…' : 'Refresh'}
                </Button>
              </div>
            </div>

            <div className="admin-reports-filter-row">
              <div>
                <label
                  htmlFor="audit-search-input"
                  className="admin-reports-ledger-label"
                  style={{ display: 'block', marginBottom: '0.4rem' }}
                >
                  Search target, actor, or action
                </label>
                <input
                  id="audit-search-input"
                  type="search"
                  className="admin-reports-input"
                  placeholder="Filter by target, ID, or actor UID…"
                  value={auditSearch}
                  onChange={(event) => setAuditSearch(event.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="audit-action-filter"
                  className="admin-reports-ledger-label"
                  style={{ display: 'block', marginBottom: '0.4rem' }}
                >
                  Action
                </label>
                <NativeSelect
                  id="audit-action-filter"
                  options={[...AUDIT_ACTION_OPTIONS]}
                  value={auditActionFilter}
                  onChange={(value: string) => setAuditActionFilter(value)}
                />
              </div>
            </div>

            {auditLoading ? (
              <div className="admin-reports-table-region">
                <AdminStateBlock variant="loading" title="Loading recent audit logs…" />
              </div>
            ) : auditError ? (
              <div className="admin-reports-table-region">
                <AdminStateBlock
                  variant="error"
                  title="Could not load audit trail"
                  detail={auditError}
                  onRetry={() => void loadAuditTrail()}
                />
              </div>
            ) : filteredAuditRows.length === 0 ? (
              <div className="admin-reports-empty-state">
                No audit events match the active filters.
              </div>
            ) : (
              <AdminLedgerTable
                label="Durable audit log entries"
                className="admin-reports-table-region"
              >
                <table className="admin-reports-table" style={{ minWidth: '720px' }}>
                  <thead>
                    <tr>
                      <th>Action</th>
                      <th>Target</th>
                      <th>Actor</th>
                      <th>Role</th>
                      <th>Time (ICT)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAuditRows.map((row) => (
                      <tr
                        key={row.id}
                        className="admin-reports-audit-row"
                        tabIndex={0}
                        onClick={() => setInspectedAuditRow(row)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setInspectedAuditRow(row);
                          }
                        }}
                      >
                        <td>
                          <AdminStatusPill
                            tone={
                              row.action === 'DELETE' || row.action === 'ACCESS_DENIED'
                                ? 'danger'
                                : row.action === 'ROLE_CHANGE' || row.action === 'STATUS_CHANGE'
                                  ? 'warning'
                                  : 'neutral'
                            }
                            label={row.action}
                          />
                        </td>
                        <td className="admin-reports-mono">
                          {row.target}:{row.targetId}
                        </td>
                        <td>
                          {row.userId && row.userId !== 'anonymous' ? (
                            <button
                              type="button"
                              className="admin-entity-link"
                              onClick={(event) => {
                                event.stopPropagation();
                                navigateToPeopleInspect(row.userId);
                              }}
                            >
                              {row.userId}
                            </button>
                          ) : (
                            'System'
                          )}
                        </td>
                        <td>{row.userRole}</td>
                        <td>{formatVietnamTimestamp(Date.parse(row.timestamp))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </AdminLedgerTable>
            )}
          </section>
        )}

        {activeTab === 'services' && (
          <div className="admin-reports-service-stack" data-testid="service-health-section">
            {/* Live AI Gateway Health */}
            <section className="admin-reports-sheet" aria-labelledby="service-ai-heading">
              <div className="admin-reports-header-row">
                <h2 id="service-ai-heading" className="admin-reports-section-heading">
                  AI Gateway Health
                </h2>
                <div className="admin-reports-actions">
                  <Button
                    variant="outline"
                    className="admin-reports-btn-touch"
                    icon={<IconRefresh size={16} aria-hidden="true" />}
                    disabled={aiHealthLoading}
                    onClick={() => void loadAiGatewayHealth(true)}
                  >
                    {aiHealthLoading ? 'Refreshing…' : 'Refresh Health'}
                  </Button>
                  <Button
                    variant="outline"
                    className="admin-reports-btn-touch"
                    onClick={() => navigateToSettingsTab('ai')}
                  >
                    Manage Gateway
                  </Button>
                </div>
              </div>

              {aiHealthLoading && !aiHealth ? (
                <div className="admin-reports-table-region">
                  <AdminStateBlock variant="loading" title="Checking AI Gateway health…" />
                </div>
              ) : aiHealthError && !aiHealth ? (
                <div className="admin-reports-table-region">
                  <AdminStateBlock
                    variant="error"
                    title="AI Gateway health unavailable"
                    detail={aiHealthError}
                    onRetry={() => void loadAiGatewayHealth(true)}
                  />
                </div>
              ) : aiHealth ? (
                <>
                  <div className="admin-reports-ledger-grid">
                    <div className="admin-reports-ledger-item">
                      <span className="admin-reports-ledger-label">Gemini Key Pool</span>
                      <span className="admin-reports-ledger-value">
                        {aiHealth.keys.gemini.active} / {aiHealth.keys.gemini.total} active
                      </span>
                    </div>
                    <div className="admin-reports-ledger-item">
                      <span className="admin-reports-ledger-label">Groq Key Pool</span>
                      <span className="admin-reports-ledger-value">
                        {aiHealth.keys.groq.active} / {aiHealth.keys.groq.total} active
                      </span>
                    </div>
                    <div className="admin-reports-ledger-item">
                      <span className="admin-reports-ledger-label">Tracked Pools</span>
                      <span className="admin-reports-ledger-value">{aiHealth.pools.length}</span>
                    </div>
                  </div>

                  {aiHealth.pools.length > 0 && (
                    <AdminLedgerTable
                      label="AI Gateway pool telemetry"
                      className="admin-reports-table-region"
                    >
                      <table className="admin-reports-table" style={{ minWidth: '640px' }}>
                        <thead>
                          <tr>
                            <th>Provider / Model</th>
                            <th>Pool Key</th>
                            <th>Req / Min</th>
                            <th>Req / Day</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {aiHealth.pools.map((pool) => {
                            const coolingDown = pool.cooldownRemainingSeconds > 0;
                            return (
                              <tr key={`${pool.provider}:${pool.keyId}:${pool.model}`}>
                                <td>
                                  <div style={{ fontWeight: 600 }}>{pool.model}</div>
                                  <div className="admin-reports-ledger-meta">{pool.provider}</div>
                                </td>
                                <td className="admin-reports-mono">{pool.keyId}</td>
                                <td>{pool.requestsThisMinute}</td>
                                <td>{pool.requestsToday}</td>
                                <td>
                                  <AdminStatusPill
                                    tone={coolingDown ? 'warning' : 'healthy'}
                                    label={
                                      coolingDown
                                        ? `Cooldown ${pool.cooldownRemainingSeconds}s`
                                        : 'Healthy'
                                    }
                                  />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </AdminLedgerTable>
                  )}
                </>
              ) : null}
            </section>

            {/* Live External Audio Health (relocated from Settings) */}
            <section className="admin-reports-sheet" aria-labelledby="service-audio-heading">
              <div className="admin-reports-header-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <IconHeadphones size={20} aria-hidden="true" />
                  <h2 id="service-audio-heading" className="admin-reports-section-heading">
                    External Audio Source Health
                  </h2>
                </div>
                <Button
                  variant="outline"
                  className="admin-reports-btn-touch"
                  icon={<IconRefresh size={16} aria-hidden="true" />}
                  disabled={audioLoading}
                  onClick={() => void loadExternalAudioHealth()}
                >
                  {audioLoading ? 'Checking…' : 'Refresh Audio Health'}
                </Button>
              </div>

              {audioLoading && audioRows.length === 0 ? (
                <div className="admin-reports-table-region">
                  <AdminStateBlock variant="loading" title="Checking external audio sources…" />
                </div>
              ) : audioError ? (
                <div className="admin-reports-table-region">
                  <AdminStateBlock
                    variant="error"
                    title="External audio health unavailable"
                    detail={audioError}
                    onRetry={() => void loadExternalAudioHealth()}
                  />
                </div>
              ) : audioRows.length === 0 ? (
                <div className="admin-reports-empty-state">
                  No connected external audio sources.
                </div>
              ) : (
                (['active', 'archived'] as const).map((group) => {
                  const groupRows = audioRows.filter((row) =>
                    group === 'active' ? row.state === 'active' : row.state !== 'active',
                  );
                  if (groupRows.length === 0) return null;
                  return (
                    <div key={group} style={{ marginTop: '1rem' }}>
                      <div className="admin-reports-header-row">
                        <h3 className="admin-reports-subsection-heading">
                          {group === 'active' ? 'Active sources' : 'Archived sources'}
                        </h3>
                        <AdminStatusPill
                          tone={group === 'active' ? 'healthy' : 'neutral'}
                          label={`${groupRows.length} ${group}`}
                        />
                      </div>
                      <ul
                        className="admin-reports-audio-list"
                        aria-label={`${group === 'active' ? 'Active' : 'Archived'} audio source health`}
                      >
                        {groupRows.map((row) => {
                          const counts = audioImpact[row.id];
                          return (
                            <li key={row.id} className="admin-reports-audio-item">
                              <div className="admin-reports-header-row">
                                <strong>
                                  {row.bucketName} · {row.prefix || 'Whole bucket'}
                                </strong>
                                <AdminStatusPill
                                  tone={
                                    row.state === 'active'
                                      ? 'healthy'
                                      : row.state === 'revoked'
                                        ? 'danger'
                                        : 'neutral'
                                  }
                                  label={
                                    row.state === 'active'
                                      ? 'Active'
                                      : row.state === 'revoked'
                                        ? 'Revoked'
                                        : 'Archived'
                                  }
                                />
                              </div>
                              <div className="admin-reports-ledger-meta">
                                Owner:{' '}
                                <button
                                  type="button"
                                  className="admin-entity-link"
                                  onClick={() => navigateToPeopleInspect(row.ownerId)}
                                >
                                  {row.ownerId}
                                </button>{' '}
                                · {externalAudioHealth(row.health)} · Last check:{' '}
                                {row.lastSuccessfulAt !== undefined
                                  ? formatVietnamTimestamp(row.lastSuccessfulAt)
                                  : 'Unavailable'}
                              </div>
                              <div>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="admin-reports-btn-touch"
                                  disabled={counts === 'checking'}
                                  onClick={() => void loadExternalAudioImpact(row)}
                                >
                                  {counts === 'checking'
                                    ? 'Checking linked use…'
                                    : 'Check linked use'}
                                </Button>
                              </div>
                              {counts === 'unavailable' && (
                                <p role="alert" style={{ margin: 0, color: '#9a3d34' }}>
                                  Could not check linked use. Try again.
                                </p>
                              )}
                              {counts && typeof counts !== 'string' && (
                                <ExternalAudioImpactCounts counts={counts} />
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })
              )}
            </section>

            {/* External Notifications Pilot Posture */}
            <section className="admin-reports-sheet" aria-labelledby="service-notifications-heading">
              <div className="admin-reports-header-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <IconBellRinging size={20} aria-hidden="true" />
                  <h2 id="service-notifications-heading" className="admin-reports-section-heading">
                    External Notifications Posture
                  </h2>
                </div>
                <div className="admin-reports-actions">
                  <AdminStatusPill
                    tone={externalNotificationClient.isEnabled() ? 'info' : 'neutral'}
                    label={
                      externalNotificationClient.isEnabled()
                        ? 'Pilot allowlist active'
                        : 'External worker disabled'
                    }
                  />
                  <Button
                    variant="outline"
                    className="admin-reports-btn-touch"
                    onClick={() => navigateToSettingsTab('notifications')}
                  >
                    Configure Delivery
                  </Button>
                </div>
              </div>
              <dl className="admin-kv-grid" style={{ marginTop: '1rem' }}>
                <div>
                  <dt>Rollout Gate</dt>
                  <dd>Pilot allowlist enforced at Worker boundary</dd>
                </div>
                <div>
                  <dt>Alerting Window</dt>
                  <dd>07:00-22:00 ICT dual-channel; email-only overnight</dd>
                </div>
                <div>
                  <dt>Delivery Authority</dt>
                  <dd>Managed via Platform Config -&gt; External Notifications</dd>
                </div>
              </dl>
            </section>

            {/* Decree 13 Compliance & Retention Schedule */}
            <section className="admin-reports-sheet" aria-labelledby="service-decree13-heading">
              <div className="admin-reports-header-row">
                <h2 id="service-decree13-heading" className="admin-reports-section-heading">
                  Decree 13 Compliance &amp; Retention Schedule
                </h2>
                <AdminStatusPill tone="info" label="Vietnam Decree 13/2023/ND-CP" />
              </div>

              <AdminLedgerTable
                label="Decree 13 retention and compliance schedule"
                className="admin-reports-table-region"
              >
                <table className="admin-reports-table" style={{ minWidth: '780px' }}>
                  <thead>
                    <tr>
                      <th>Surface / Vendor</th>
                      <th>Active Tier</th>
                      <th>Retention</th>
                      <th>Compliance Gate</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DECREE_13_RETENTION_ROWS.map((item) => (
                      <tr key={item.surface}>
                        <td style={{ fontWeight: 600 }}>{item.surface}</td>
                        <td>{item.tier}</td>
                        <td>{item.retention}</td>
                        <td>
                          <AdminStatusPill tone={item.tone} label={item.compliance} />
                        </td>
                        <td>{item.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </AdminLedgerTable>
            </section>
          </div>
        )}
      </div>

      {/* Audit Log Entry Contextual Inspector */}
      <AdminContextualInspector
        open={inspectedAuditRow !== null}
        title={inspectedAuditRow ? `Audit Event: ${inspectedAuditRow.action}` : 'Audit Event'}
        subtitle={
          inspectedAuditRow
            ? formatVietnamTimestamp(Date.parse(inspectedAuditRow.timestamp))
            : undefined
        }
        onClose={() => setInspectedAuditRow(null)}
      >
        {inspectedAuditRow && (
          <div className="admin-reports-inspector-section">
            <dl className="admin-kv-grid">
              <div>
                <dt>Event ID</dt>
                <dd className="admin-reports-mono">{inspectedAuditRow.id}</dd>
              </div>
              <div>
                <dt>Action</dt>
                <dd>{inspectedAuditRow.action}</dd>
              </div>
              <div>
                <dt>Target</dt>
                <dd className="admin-reports-mono">
                  {inspectedAuditRow.target}:{inspectedAuditRow.targetId}
                </dd>
              </div>
              <div>
                <dt>Actor</dt>
                <dd>
                  {inspectedAuditRow.userId ? (
                    <button
                      type="button"
                      className="admin-entity-link"
                      onClick={() => navigateToPeopleInspect(inspectedAuditRow.userId)}
                    >
                      {inspectedAuditRow.userId}
                    </button>
                  ) : (
                    'System'
                  )}
                </dd>
              </div>
              <div>
                <dt>Actor Role</dt>
                <dd>{inspectedAuditRow.userRole}</dd>
              </div>
              <div>
                <dt>Timestamp (ICT)</dt>
                <dd>{formatVietnamTimestamp(Date.parse(inspectedAuditRow.timestamp))}</dd>
              </div>
            </dl>
            <div>
              <div className="admin-reports-ledger-label">Details Payload</div>
              <pre className="admin-reports-pre">
                {formatJsonBlock(inspectedAuditRow.details)}
              </pre>
            </div>
          </div>
        )}
      </AdminContextualInspector>

      {/* Tier-2 Kill-Switch Disable Dialog */}
      <AdminDangerConfirmDialog
        opened={disableReportingOpen}
        onClose={() => setDisableReportingOpen(false)}
        onConfirm={confirmDisableReporting}
        tier="high-impact"
        title="Disable runtime reporting"
        description="Setting /reports/config/mode to Off stops client error reporting across the platform and marks the pipeline as Reporting unavailable."
        impactItems={[
          { label: 'Target path', value: '/reports/config/mode', tone: 'warning' },
          { label: 'Current mode', value: reportingMode, tone: 'neutral' },
          { label: 'Next mode', value: 'off', tone: 'danger' },
        ]}
        confirmationPhrase="DISABLE REPORTING"
        confirmLabel="Disable reporting"
        safetyNotice="This change is protected by restore-guard middleware and logged to /audit_logs."
        busy={savingMode}
        busyMessage="Updating reporting kill-switch…"
      />

      {/* Result Visibility Ownership Reindex Confirmation Dialog */}
      <AdminDangerConfirmDialog
        opened={reindexDialogOpen}
        onClose={() => {
          if (!applyingReindex) {
            setReindexDialogOpen(false);
          }
        }}
        onConfirm={handleConfirmReindex}
        tier="standard"
        tone={reindexUpdateCount > 0 ? 'warning' : 'primary'}
        title="Apply ownership reindex plan"
        description={
          reindexUpdateCount > 0
            ? 'Review the dry-run diff before updating teacher, course, and class result indexes.'
            : 'All resolved results are already synchronized across teacher, course, and class indexes.'
        }
        impactItems={
          reindexPlan
            ? [
                {
                  label: 'Index entries to rebuild',
                  value: String(reindexPlan.rebuiltCount),
                  tone: reindexPlan.rebuiltCount > 0 ? 'warning' : 'neutral',
                },
                {
                  label: 'Stale entries to remove',
                  value: String(reindexPlan.deletedCount),
                  tone: reindexPlan.deletedCount > 0 ? 'danger' : 'neutral',
                },
                {
                  label: 'Unchanged / skipped',
                  value: String(reindexPlan.skippedCount),
                  tone: 'neutral',
                },
                {
                  label: 'Still unresolved',
                  value: String(reindexPlan.unresolvedCount),
                  tone: reindexPlan.unresolvedCount > 0 ? 'warning' : 'success',
                },
              ]
            : undefined
        }
        confirmLabel={reindexUpdateCount > 0 ? `Apply ${reindexUpdateCount} updates` : 'Confirm no-op'}
        safetyNotice="Execution is protected by restore-guard middleware and recorded in /audit_logs."
        busy={applyingReindex}
        busyMessage="Applying ownership reindex…"
      />
    </AdminLayout>
  );
};

export default AdminReportsPage;

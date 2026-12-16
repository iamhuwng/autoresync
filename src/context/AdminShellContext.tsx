import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onValue, ref } from 'firebase/database';
import { ROUTES } from '../constants/routes';
import { useSecureService } from '../hooks/useSecureService';
import { database } from '../services/firebase';
import { getAllUsersSecure, type UserProfile } from '../services/userService';
import { getClasses } from '../services/classManager';
import { getAllCourses } from '../services/courseManager';
import queryOptimizer from '../services/firebaseQueryOptimizer';

export interface AdminQuickSearchResult {
  id: string;
  kind: 'workspace' | 'action' | 'user' | 'class' | 'course' | 'material' | 'session';
  title: string;
  subtitle?: string;
  badge?: string;
  path: string;
  state?: string;
}

export interface AdminShellBadges {
  operations: number;
  people: number;
  materials: number;
  sessions: number;
}

export interface AdminShellPipelineHealth {
  state: 'healthy' | 'degraded' | 'no_telemetry' | 'reporting_unavailable';
  label: string;
}

export interface AdminShellContextValue {
  sidebarCollapsed: boolean;
  toggleSidebarCollapsed: () => void;
  quickFinderOpen: boolean;
  openQuickFinder: () => void;
  closeQuickFinder: () => void;
  quickSearchLoading: boolean;
  quickSearchError: string | null;
  pageTitle: string;
  setPageTitle: (title: string) => void;
  badges: AdminShellBadges;
  setBadges: (partial: Partial<AdminShellBadges>) => void;
  pipelineHealth: AdminShellPipelineHealth;
  refreshShellPulse: () => Promise<void>;
  searchQuickFinderEntities: (query: string) => AdminQuickSearchResult[];
}

const STORAGE_KEY = 'luyentap:admin:rail-collapsed';
const CHECK2_FRESHNESS_MS = 15 * 60 * 1000;
const CHECK3_FRESHNESS_MS = 30 * 60 * 1000;

const STATIC_RESULTS: AdminQuickSearchResult[] = [
  { id: 'ws-operations', kind: 'workspace', title: 'Operations', subtitle: 'Action queue & platform pulse', path: ROUTES.ADMIN_OVERVIEW },
  { id: 'ws-people', kind: 'workspace', title: 'People & Access', subtitle: 'Directory, requests, invitations & deletions', path: ROUTES.ADMIN_PEOPLE },
  { id: 'act-invitations', kind: 'action', title: 'Teacher Invitations', subtitle: 'Generate or revoke invite codes', path: `${ROUTES.ADMIN_PEOPLE}?tab=invitations` },
  { id: 'act-deletions', kind: 'action', title: 'Scheduled Account Deletions', subtitle: 'Review grace-period deletion queue', path: `${ROUTES.ADMIN_PEOPLE}?tab=deletions` },
  { id: 'ws-academics', kind: 'workspace', title: 'Classes & Courses', subtitle: 'Cross-teacher rosters, links & enrollments', path: ROUTES.ADMIN_ACADEMICS },
  { id: 'ws-materials', kind: 'workspace', title: 'Materials & Reviews', subtitle: 'Multi-family catalog, book reviews & taxonomy', path: ROUTES.ADMIN_MATERIALS },
  { id: 'act-book-reviews', kind: 'action', title: 'Public Book Review Queue', subtitle: 'Approve, reject, or return public book submissions', path: `${ROUTES.ADMIN_MATERIALS}?tab=reviews` },
  { id: 'act-taxonomy', kind: 'action', title: 'Taxonomy (Test Types, Course Types, Tags)', subtitle: 'Configure shared academic classifications', path: `${ROUTES.ADMIN_MATERIALS}?tab=taxonomy` },
  { id: 'act-retired', kind: 'action', title: 'Retired & Quarantine Boundary', subtitle: 'Read-only retired material families', path: `${ROUTES.ADMIN_MATERIALS}?tab=retired` },
  { id: 'ws-sessions', kind: 'workspace', title: 'Live Sessions', subtitle: 'Active, waiting & expired unclosed sessions', path: ROUTES.ADMIN_SESSIONS },
  { id: 'ws-health', kind: 'workspace', title: 'Health & Audit', subtitle: 'Observability, data integrity & service health', path: ROUTES.ADMIN_HEALTH },
  { id: 'act-integrity', kind: 'action', title: 'Unresolved Result Visibility & Reindex', subtitle: 'Inspect and resolve teacher ownership drift', path: `${ROUTES.ADMIN_HEALTH}?tab=integrity` },
  { id: 'act-audit', kind: 'action', title: 'Security Audit Trail (/audit_logs)', subtitle: 'Searchable append-only administrative log', path: `${ROUTES.ADMIN_HEALTH}?tab=audit` },
  { id: 'ws-backup', kind: 'workspace', title: 'Backup & Recovery', subtitle: 'R2 snapshots, media delta & guarded restore', path: ROUTES.ADMIN_BACKUP },
  { id: 'ws-settings', kind: 'workspace', title: 'Platform Config', subtitle: 'AI Gateway keys, external notifications & maintenance', path: ROUTES.ADMIN_SETTINGS },
];

const readCollapsed = () => {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
};

interface SyntheticCheckRecord {
  checkedAt?: number;
  status?: string;
}

interface SyntheticStatusSnapshot {
  check2?: SyntheticCheckRecord;
  check3?: SyntheticCheckRecord;
}

export function evaluateShellPipelineHealth(
  mode: string | null,
  synthetic: SyntheticStatusSnapshot | null,
  hasReadError: boolean,
  now: number = Date.now(),
): AdminShellPipelineHealth {
  const effectiveMode = mode === 'full' || mode === 'off' || mode === 'errors-only' ? mode : 'errors-only';
  if (effectiveMode === 'off' || hasReadError) {
    return { state: 'reporting_unavailable', label: 'Reporting unavailable' };
  }
  const c2 = synthetic?.check2;
  const c3 = synthetic?.check3;
  const c2Bad = Boolean(c2?.status && c2.status !== 'passing');
  const c3Bad = Boolean(c3?.status && c3.status !== 'passing');
  if (c2Bad || c3Bad) {
    return { state: 'degraded', label: 'Degraded' };
  }
  const c2Fresh = Boolean(c2?.status === 'passing' && typeof c2.checkedAt === 'number' && now - c2.checkedAt <= CHECK2_FRESHNESS_MS);
  const c3Fresh = Boolean(c3?.status === 'passing' && typeof c3.checkedAt === 'number' && now - c3.checkedAt <= CHECK3_FRESHNESS_MS);
  if (!c2Fresh || !c3Fresh) {
    return { state: 'no_telemetry', label: 'No telemetry' };
  }
  return { state: 'healthy', label: 'Healthy' };
}

export const AdminShellContext = createContext<AdminShellContextValue | null>(null);

export const AdminShellProvider = ({ children }: { children: React.ReactNode }) => {
  const { authContext } = useSecureService();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readCollapsed);
  const [quickFinderOpen, setQuickFinderOpen] = useState(false);
  const [quickSearchLoading, setQuickSearchLoading] = useState(false);
  const [quickSearchError, setQuickSearchError] = useState<string | null>(null);
  const [entities, setEntities] = useState<AdminQuickSearchResult[]>([]);
  const [pageTitle, setPageTitle] = useState('Operations');
  const [badges, setBadgesState] = useState<AdminShellBadges>({
    operations: 0,
    people: 0,
    materials: 0,
    sessions: 0,
  });

  const [reportMode, setReportMode] = useState<string | null>(null);
  const [syntheticStatus, setSyntheticStatus] = useState<SyntheticStatusSnapshot | null>(null);
  const [modeReadError, setModeReadError] = useState(false);
  const [synthReadError, setSynthReadError] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadedAtRef = useRef(0);

  // Re-evaluate freshness thresholds every 60s so stale synthetic checks never remain falsely green
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Truthful ambient pipeline subscription (never falsely green when probes are absent/stale)
  useEffect(() => {
    if (!database) return undefined;
    let active = true;
    const unsubMode = onValue(
      ref(database, '/reports/config/mode'),
      (snap) => {
        if (!active) return;
        setModeReadError(false);
        const val = snap.val();
        setReportMode(typeof val === 'string' ? val : null);
      },
      () => {
        if (active) setModeReadError(true);
      },
    );
    const unsubSynth = onValue(
      ref(database, '/reports/synthetic_status'),
      (snap) => {
        if (!active) return;
        setSynthReadError(false);
        const val = snap.val();
        setSyntheticStatus(val && typeof val === 'object' ? (val as SyntheticStatusSnapshot) : null);
      },
      () => {
        if (active) setSynthReadError(true);
      },
    );
    return () => {
      active = false;
      unsubMode();
      unsubSynth();
    };
  }, []);

  const pipelineHealth = useMemo(
    () => evaluateShellPipelineHealth(reportMode, syntheticStatus, modeReadError || synthReadError, nowMs),
    [reportMode, syntheticStatus, modeReadError, synthReadError, nowMs],
  );

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((value) => {
      const next = !value;
      try {
        window.localStorage.setItem(STORAGE_KEY, String(next));
      } catch {
        // storage is optional
      }
      return next;
    });
  }, []);

  const openQuickFinder = useCallback(() => setQuickFinderOpen(true), []);
  const closeQuickFinder = useCallback(() => setQuickFinderOpen(false), []);
  const setBadges = useCallback((partial: Partial<AdminShellBadges>) => {
    setBadgesState((current) => {
      let changed = false;
      const next = { ...current };
      for (const [key, value] of Object.entries(partial) as Array<
        [keyof AdminShellBadges, number | undefined]
      >) {
        if (typeof value === 'number' && current[key] !== value) {
          next[key] = value;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, []);

  const refreshShellPulse = useCallback(async () => {
    if (Date.now() - loadedAtRef.current < 60_000 && entities.length > 0) return;
    loadedAtRef.current = Date.now();
    setQuickSearchLoading(true);
    setQuickSearchError(null);

    try {
      const settled = await Promise.allSettled([
        getAllUsersSecure(authContext),
        getClasses(),
        getAllCourses(),
        queryOptimizer.getAllTests(true),
      ]);

      const nextEntities: AdminQuickSearchResult[] = [];
      const failedCount = settled.filter((r) => r.status === 'rejected').length;

      const users = settled[0].status === 'fulfilled' ? (settled[0].value as UserProfile[]) : [];
      const classes = settled[1].status === 'fulfilled' ? (settled[1].value as unknown as Array<Record<string, unknown>>) : [];
      const courses = settled[2].status === 'fulfilled' ? (settled[2].value as unknown as Array<Record<string, unknown>>) : [];
      const materials = settled[3].status === 'fulfilled' ? (settled[3].value as Array<Record<string, unknown>>) : [];

      users.forEach((user) => {
        nextEntities.push({
          id: `user:${user.uid}`,
          kind: 'user',
          title: user.displayName || user.email || user.uid,
          subtitle: user.email || user.uid,
          badge: user.isSyntheticProbe ? 'synthetic probe' : user.role,
          path: `${ROUTES.ADMIN_PEOPLE}?inspect=${encodeURIComponent(user.uid)}`,
          state: user.status,
        });
      });

      classes.forEach((item, index) => {
        const id = String(item.id ?? item.classId ?? index);
        const code = typeof item.classCode === 'string' ? item.classCode : undefined;
        nextEntities.push({
          id: `class:${id}`,
          kind: 'class',
          title: String(item.name ?? item.title ?? `Class ${id}`),
          subtitle: code ? `Code: ${code}` : id,
          badge: typeof item.status === 'string' ? item.status : undefined,
          path: `${ROUTES.ADMIN_ACADEMICS}?tab=classes&inspect=${encodeURIComponent(id)}`,
        });
      });

      courses.forEach((item, index) => {
        const id = String(item.id ?? item.courseId ?? index);
        nextEntities.push({
          id: `course:${id}`,
          kind: 'course',
          title: String(item.name ?? item.title ?? `Course ${id}`),
          subtitle: typeof item.courseType === 'string' ? item.courseType : id,
          badge: item.archivedAt ? 'archived' : 'active',
          path: `${ROUTES.ADMIN_ACADEMICS}?tab=courses&inspect=${encodeURIComponent(id)}`,
        });
      });

      materials.slice(0, 200).forEach((item, index) => {
        const id = String(item.id ?? item.testId ?? index);
        nextEntities.push({
          id: `material:${id}`,
          kind: 'material',
          title: String(item.title ?? item.name ?? `Material ${id}`),
          subtitle: typeof item.testType === 'string' ? item.testType : id,
          path: `${ROUTES.ADMIN_MATERIALS}?inspect=${encodeURIComponent(id)}`,
        });
      });

      setEntities(nextEntities);
      if (failedCount === settled.length) {
        setQuickSearchError('Could not load directory records; workspace shortcuts remain available.');
      }
    } finally {
      setQuickSearchLoading(false);
    }
  }, [authContext, entities.length]);

  useEffect(() => {
    if (quickFinderOpen) {
      void refreshShellPulse();
    }
  }, [quickFinderOpen, refreshShellPulse]);

  const searchQuickFinderEntities = useCallback(
    (query: string) => {
      const needle = query.trim().toLocaleLowerCase();
      const combined = [...STATIC_RESULTS, ...entities];
      if (!needle) {
        return STATIC_RESULTS.slice(0, 12);
      }
      return combined
        .filter((item) =>
          `${item.title} ${item.subtitle ?? ''} ${item.badge ?? ''} ${item.id}`
            .toLocaleLowerCase()
            .includes(needle),
        )
        .slice(0, 40);
    },
    [entities],
  );

  const value = useMemo<AdminShellContextValue>(
    () => ({
      sidebarCollapsed,
      toggleSidebarCollapsed,
      quickFinderOpen,
      openQuickFinder,
      closeQuickFinder,
      quickSearchLoading,
      quickSearchError,
      pageTitle,
      setPageTitle,
      badges,
      setBadges,
      pipelineHealth,
      refreshShellPulse,
      searchQuickFinderEntities,
    }),
    [
      sidebarCollapsed,
      toggleSidebarCollapsed,
      quickFinderOpen,
      openQuickFinder,
      closeQuickFinder,
      quickSearchLoading,
      quickSearchError,
      pageTitle,
      badges,
      setBadges,
      pipelineHealth,
      refreshShellPulse,
      searchQuickFinderEntities,
    ],
  );

  return <AdminShellContext.Provider value={value}>{children}</AdminShellContext.Provider>;
};

export function useAdminShell(): AdminShellContextValue {
  const value = useContext(AdminShellContext);
  if (!value) throw new Error('useAdminShell must be used within AdminShellProvider');
  return value;
}

export function useOptionalAdminShell(): AdminShellContextValue | null {
  return useContext(AdminShellContext);
}

export const useAdminQuickSearch = () => useAdminShell().searchQuickFinderEntities;

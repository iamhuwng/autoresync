/**
 * AdminBackupPage — Warm-Matte Backup & Recovery Workspace
 *
 * Manages R2 snapshot backups, local media delta exports, system health,
 * honest coverage boundaries, and guarded restore previews/execution.
 *
 * Route: /admin/backup
 * Allowed Roles: super_admin (r2-backup-worker enforces ADMIN_UID owner match)
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconAlertTriangle,
  IconArrowRight,
  IconClock,
  IconCloudDownload,
  IconDatabase,
  IconDownload,
  IconHistory,
  IconInfoCircle,
  IconLock,
  IconPhoto,
  IconPlayerPlay,
  IconRefresh,
  IconRestore,
  IconShieldCheck,
} from '@tabler/icons-react';
import * as backupService from '../services/backupService';
import { logAuditEvent } from '../services/auditService';
import { AdminLayout } from '../components/navigation';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { NativeDialog } from '../components/assignment/NativeDialog';
import { Button, toast } from '../components/modern';
import {
  AdminDangerConfirmDialog,
  AdminLedgerTable,
  AdminPageHeader,
  AdminStateBlock,
  AdminStatusPill,
} from '../components/admin/shell';
import type { SecurityAuthContext } from '../types/security.types';
import './AdminBackupPage.css';

interface BackupEntry {
  backupId: string;
  type: string;
  trigger: string;
  createdAt: string;
  status: string;
  includesFirestore: boolean;
  totalSizeBytes: number;
  entityCounts: {
    rtdb: Record<string, number>;
    firestore: Record<string, number>;
  };
  firestoreSkipReason: string | null;
}

interface HealthStatus {
  status: string;
  primaryR2: boolean;
  backupR2: boolean;
  firebase: boolean;
  quotaStatus: {
    firestoreReadsToday: number;
    rtdbBytesThisMonth: number;
  };
  mediaChain?: {
    lastBackupId: string | null;
    sequenceNumber: number;
    lastBackupDate: string | null;
    chainLength: number;
    checkpointInterval: number;
  };
}

interface RestorePreview {
  backupId: string;
  backupDate: string;
  categories: Array<{
    name: string;
    backupCount: number;
    currentCount: number;
    difference: number;
    status: string;
  }>;
  includesFirestore: boolean;
  firestoreMergeAvailable: {
    available: boolean;
    fromBackupId?: string;
    fromDate?: string;
  };
  gdprExcludedCount: number;
  warnings: string[];
}

interface MediaDeltaPlan {
  type: string;
  sequenceNumber: number;
  files: Array<{ key: string; sizeBytes: number }>;
  totalSizeBytes: number;
  chainInfo: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return 'Not recorded';
  return new Date(parsed).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function timeAgo(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return 'Unknown';
  const diff = Math.max(0, Date.now() - parsed);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function isForbiddenBackupError(error: unknown): boolean {
  if (!error) return false;
  const message = error instanceof Error ? error.message : String(error);
  return /\b403\b|forbidden|admin_uid|not authorized/i.test(message);
}

function getNextMonday3AM(): string {
  const now = new Date();
  const day = now.getUTCDay();
  const daysUntilMonday = day === 0 ? 1 : day === 1 ? 7 : 8 - day;
  const next = new Date(now);
  next.setUTCDate(now.getUTCDate() + daysUntilMonday);
  next.setUTCHours(3, 0, 0, 0);
  return `${next.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })} 3:00 AM UTC`;
}

const AdminBackupPage: React.FC = () => {
  const [history, setHistory] = useState<BackupEntry[]>([]);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbiddenAlert, setForbiddenAlert] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [backupInProgress, setBackupInProgress] = useState(false);
  const [backupProgress, setBackupProgress] = useState<{
    phase: string;
    progress: number;
    currentNode: string;
  } | null>(null);

  const [restorePreview, setRestorePreview] = useState<RestorePreview | null>(null);
  const [restoreInProgress, setRestoreInProgress] = useState(false);
  const [restoreScope, setRestoreScope] = useState<Record<string, boolean>>({});
  const [restoreMode, setRestoreMode] = useState<'smart_auto' | 'per_entity'>('smart_auto');
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);

  const [pendingMediaDelta, setPendingMediaDelta] = useState<MediaDeltaPlan | null>(null);
  const [mediaDownloadInProgress, setMediaDownloadInProgress] = useState(false);
  const [mediaDownloadProgress, setMediaDownloadProgress] = useState<{
    current: number;
    total: number;
    currentFile: string;
  } | null>(null);

  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  const { user, profile, logout } = useAuth();
  const { navigateTo } = useNavigation('admin');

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

  const recordWorkerError = useCallback((error: unknown, fallbackMessage: string) => {
    const message = error instanceof Error ? error.message : fallbackMessage;
    if (isForbiddenBackupError(error)) {
      setForbiddenAlert(message);
    }
    return message;
  }, []);

  const loadData = useCallback(async () => {
    setLoadError(null);
    try {
      const [historyResult, healthResult] = await Promise.allSettled([
        backupService.getBackupHistory(),
        backupService.getHealthStatus(),
      ]);

      let sawForbidden: string | null = null;
      let sawGenericError: string | null = null;

      if (historyResult.status === 'fulfilled') {
        setHistory(historyResult.value);
      } else {
        setHistory([]);
        const msg =
          historyResult.reason instanceof Error
            ? historyResult.reason.message
            : 'Failed to load backup history.';
        if (isForbiddenBackupError(historyResult.reason)) {
          sawForbidden = msg;
        } else {
          sawGenericError = msg;
        }
      }

      if (healthResult.status === 'fulfilled') {
        setHealth(healthResult.value);
      } else {
        setHealth(null);
        const msg =
          healthResult.reason instanceof Error
            ? healthResult.reason.message
            : 'Failed to load backup worker health.';
        if (isForbiddenBackupError(healthResult.reason)) {
          sawForbidden = sawForbidden ?? msg;
        } else {
          sawGenericError = sawGenericError ?? msg;
        }
      }

      setForbiddenAlert(sawForbidden);
      if (!sawForbidden && sawGenericError) {
        setLoadError(sawGenericError);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, []);

  const acquireWakeLock = useCallback(async () => {
    try {
      if ('wakeLock' in navigator) {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
      }
    } catch {
      // Wake lock unavailable or denied; proceed without it.
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      await wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  }, []);

  const handleTriggerBackup = async () => {
    try {
      setBackupInProgress(true);
      setBackupProgress({ phase: 'Starting...', progress: 0, currentNode: '' });
      toast.info('Manual backup started.');

      const { backupId } = await backupService.triggerBackup();
      logAuditEvent(
        {
          action: 'CREATE',
          target: 'backup_snapshot',
          targetId: backupId,
          details: { trigger: 'manual' },
        },
        authContext,
      );

      pollingRef.current = setInterval(async () => {
        try {
          const status = await backupService.getBackupStatus(backupId);
          setBackupProgress({
            phase: status.phase,
            progress: status.progress,
            currentNode: status.currentNode,
          });

          if (status.completedAt) {
            if (pollingRef.current) clearInterval(pollingRef.current);
            pollingRef.current = null;
            setBackupInProgress(false);
            setBackupProgress(null);

            if (status.error) {
              toast.error(`Backup failed: ${status.error}`);
            } else {
              toast.success('Backup completed.');
            }
            void loadData();
          }
        } catch {
          // Status check failed; will retry on next poll interval.
        }
      }, 3000);
    } catch (error) {
      setBackupInProgress(false);
      setBackupProgress(null);
      const message = recordWorkerError(error, 'Failed to start backup.');
      toast.error(`Failed to start backup: ${message}`);
    }
  };

  const handleDownload = async (backupId: string) => {
    try {
      toast.info('Downloading backup archive...');
      const blob = await backupService.downloadBackup(backupId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${backupId}.zip`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success('Backup download complete.');
    } catch (error) {
      const message = recordWorkerError(error, 'Download failed.');
      toast.error(`Download failed: ${message}`);
    }
  };

  const handleCalculateMediaBackup = async () => {
    try {
      setMediaDownloadInProgress(true);
      toast.info('Calculating media delta...');

      const delta = await backupService.getMediaDelta();
      if (delta.files.length === 0) {
        toast.info('No new media files since last backup.');
        setMediaDownloadInProgress(false);
        return;
      }

      setPendingMediaDelta(delta);
    } catch (error) {
      setMediaDownloadInProgress(false);
      const message = recordWorkerError(error, 'Media delta calculation failed.');
      toast.error(`Media backup failed: ${message}`);
    }
  };

  const handleConfirmMediaDownload = async () => {
    const delta = pendingMediaDelta;
    setPendingMediaDelta(null);
    if (!delta) {
      setMediaDownloadInProgress(false);
      return;
    }

    try {
      await acquireWakeLock();

      if ('showDirectoryPicker' in window) {
        try {
          const dirHandle = await (
            window as unknown as {
              showDirectoryPicker: (opts: { mode: string }) => Promise<{
                getFileHandle: (
                  name: string,
                  opts: { create: boolean },
                ) => Promise<{
                  createWritable: () => Promise<{
                    write: (data: Blob) => Promise<void>;
                    close: () => Promise<void>;
                  }>;
                }>;
              }>;
            }
          ).showDirectoryPicker({ mode: 'readwrite' });

          for (let i = 0; i < delta.files.length; i += 3) {
            const batch = delta.files.slice(i, i + 3);
            await Promise.all(
              batch.map(async (file) => {
                const fileName = file.key.split('/').pop() || file.key;
                setMediaDownloadProgress({
                  current: i + 1,
                  total: delta.files.length,
                  currentFile: fileName,
                });
                const blob = await backupService.downloadMediaFile(file.key);
                const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
                const writable = await fileHandle.createWritable();
                await writable.write(blob);
                await writable.close();
              }),
            );
          }
        } catch (err: unknown) {
          if (err instanceof Error && err.name === 'AbortError') {
            toast.info('Folder selection cancelled.');
            return;
          }
          throw err;
        }
      } else {
        toast.info('Folder selection is unsupported in this browser. Downloading files individually.');
        for (let i = 0; i < delta.files.length; i++) {
          const file = delta.files[i];
          if (!file) continue;
          const fileName = file.key.split('/').pop() || file.key;
          setMediaDownloadProgress({
            current: i + 1,
            total: delta.files.length,
            currentFile: fileName,
          });
          const blob = await backupService.downloadMediaFile(file.key);
          const url = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = url;
          anchor.download = fileName;
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          URL.revokeObjectURL(url);
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }

      toast.success(
        `Media export complete: ${delta.files.length} files saved locally (not stored in R2 archive).`,
      );
    } catch (error) {
      const message = recordWorkerError(error, 'Media backup failed.');
      toast.error(`Media backup failed: ${message}`);
    } finally {
      setMediaDownloadInProgress(false);
      setMediaDownloadProgress(null);
      await releaseWakeLock();
    }
  };

  const handleRestorePreview = async (backupId: string) => {
    try {
      toast.info('Generating restore preview...');
      const preview = await backupService.getRestorePreview(backupId);
      setRestorePreview(preview);
      const initialScope: Record<string, boolean> = {};
      preview.categories.forEach((cat) => {
        initialScope[cat.name] = cat.name !== 'notifications';
      });
      setRestoreScope(initialScope);
      setRestoreMode('smart_auto');
    } catch (error) {
      const message = recordWorkerError(error, 'Preview failed.');
      toast.error(`Preview failed: ${message}`);
    }
  };

  const confirmRestore = async () => {
    const activePreview = restorePreview;
    setRestoreConfirmOpen(false);
    if (!activePreview) return;

    try {
      setRestoreInProgress(true);
      await acquireWakeLock();
      toast.info('Restore started.');

      const selectedScope = Object.entries(restoreScope)
        .filter(([, selected]) => selected)
        .map(([name]) => name);

      const scopePayload =
        selectedScope.length === activePreview.categories.length ? ['all'] : selectedScope;

      const { restoreId } = await backupService.executeRestore({
        backupId: activePreview.backupId,
        scope: scopePayload,
        mode: restoreMode,
        mergeFirestoreFromBackupId: activePreview.firestoreMergeAvailable.fromBackupId,
      });

      logAuditEvent(
        {
          action: 'UPDATE',
          target: 'backup_restore',
          targetId: restoreId,
          details: {
            status: 'initiated',
            backupId: activePreview.backupId,
            mode: restoreMode,
            scope: scopePayload,
          },
        },
        authContext,
      );

      setRestorePreview(null);

      pollingRef.current = setInterval(async () => {
        try {
          const status = await backupService.getRestoreStatus(restoreId);

          if (status.completedAt) {
            if (pollingRef.current) clearInterval(pollingRef.current);
            pollingRef.current = null;
            setRestoreInProgress(false);

            if (status.error) {
              toast.error(`Restore failed: ${status.error}`);
            } else {
              toast.success('Restore complete.');
              logAuditEvent(
                {
                  action: 'UPDATE',
                  target: 'backup_restore',
                  targetId: restoreId,
                  details: {
                    status: 'completed',
                    backupId: activePreview.backupId,
                  },
                },
                authContext,
              );
            }
            await releaseWakeLock();
            void loadData();
          }
        } catch {
          // Will retry on next poll interval.
        }
      }, 3000);
    } catch (error) {
      setRestoreInProgress(false);
      await releaseWakeLock();
      const message = recordWorkerError(error, 'Restore failed.');
      toast.error(`Restore failed: ${message}`);
    }
  };

  const anyOperationInProgress =
    backupInProgress || restoreInProgress || mediaDownloadInProgress;

  const lastBackup = history.length > 0 ? history[0] : null;
  const totalBackups = history.length;
  const completedBackups = history.filter((entry) => entry.status === 'complete').length;
  const failedBackups = history.filter((entry) => entry.status === 'failed').length;
  const selectedScopeCount = Object.values(restoreScope).filter(Boolean).length;

  return (
    <AdminLayout
      pageTitle="Backup & Recovery"
      currentPage="backup"
      onNavigate={handleSidebarNavigate}
      onLogout={handleLogout}
      userRole={profile?.role}
    >
      <div className="admin-backup-page">
        <AdminPageHeader
          title="Backup & Recovery"
          meta={
            health ? (
              <AdminStatusPill
                tone={health.status === 'ok' ? 'healthy' : 'warning'}
                label={health.status === 'ok' ? 'Worker healthy' : 'Check required'}
              />
            ) : null
          }
          actions={
            <div className="admin-backup-actions">
              <Button
                variant="primary"
                className="admin-backup-btn-touch"
                icon={<IconPlayerPlay size={16} aria-hidden="true" />}
                disabled={anyOperationInProgress || Boolean(forbiddenAlert)}
                onClick={() => void handleTriggerBackup()}
              >
                {backupInProgress ? 'Backup Running…' : 'Run Manual Backup'}
              </Button>
              <Button
                variant="outline"
                className="admin-backup-btn-touch"
                icon={<IconCloudDownload size={16} aria-hidden="true" />}
                disabled={anyOperationInProgress || Boolean(forbiddenAlert)}
                onClick={() => void handleCalculateMediaBackup()}
              >
                {mediaDownloadInProgress ? 'Exporting Media…' : 'Media Delta Export'}
              </Button>
              <Button
                variant="outline"
                className="admin-backup-btn-touch"
                icon={<IconRefresh size={16} aria-hidden="true" />}
                disabled={anyOperationInProgress}
                onClick={() => void loadData()}
              >
                Refresh
              </Button>
            </div>
          }
        />

        {/* Single-Owner Break-Glass 403 Alert */}
        {forbiddenAlert && (
          <div
            className="admin-backup-alert admin-backup-alert--danger"
            role="alert"
            data-testid="backup-single-owner-alert"
          >
            <IconLock size={20} stroke={1.85} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <p className="admin-backup-alert__title">
                Single-owner break-glass restriction (HTTP 403)
              </p>
              <p className="admin-backup-alert__body">
                <code>r2-backup-worker</code> authorizes only the configured{' '}
                <code>ADMIN_UID</code> owner account. Sign in with the primary owner account to
                trigger snapshots, export media deltas, or execute restores. ({forbiddenAlert})
              </p>
            </div>
          </div>
        )}

        {/* Generic worker load error */}
        {!forbiddenAlert && loadError && (
          <AdminStateBlock
            variant="error"
            title="Backup worker status could not be loaded"
            detail={loadError}
            onRetry={() => void loadData()}
          />
        )}

        {/* Wake lock active warning */}
        {anyOperationInProgress && (
          <div className="admin-backup-alert admin-backup-alert--warning" role="status">
            <IconAlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>
              Keep this tab open and prevent system sleep until the active backup or restore
              operation completes.
            </span>
          </div>
        )}

        {/* Active Backup Progress */}
        {backupProgress && (
          <section className="admin-backup-sheet" aria-label="Backup progress">
            <div className="admin-backup-sheet-header">
              <h2 className="admin-backup-section-heading">
                <IconDatabase size={18} aria-hidden="true" />
                <span>Backup In Progress</span>
              </h2>
              <AdminStatusPill tone="info" label={`${backupProgress.progress}%`} />
            </div>
            <div className="admin-backup-progress-track">
              <div
                className="admin-backup-progress-fill"
                style={{ width: `${Math.min(100, Math.max(0, backupProgress.progress))}%` }}
              />
            </div>
            <div className="admin-backup-progress-meta">
              <span>{backupProgress.phase}</span>
              {backupProgress.currentNode && <span>Node: {backupProgress.currentNode}</span>}
            </div>
          </section>
        )}

        {/* Active Media Download Progress */}
        {mediaDownloadProgress && (
          <section className="admin-backup-sheet" aria-label="Media download progress">
            <div className="admin-backup-sheet-header">
              <h2 className="admin-backup-section-heading">
                <IconPhoto size={18} aria-hidden="true" />
                <span>Media Delta Export In Progress</span>
              </h2>
              <AdminStatusPill
                tone="info"
                label={`${mediaDownloadProgress.current} / ${mediaDownloadProgress.total}`}
              />
            </div>
            <div className="admin-backup-progress-track">
              <div
                className="admin-backup-progress-fill"
                style={{
                  width: `${Math.min(
                    100,
                    (mediaDownloadProgress.current / Math.max(1, mediaDownloadProgress.total)) * 100,
                  )}%`,
                }}
              />
            </div>
            <div className="admin-backup-progress-meta">
              <span>Downloading: {mediaDownloadProgress.currentFile}</span>
              <span>
                {mediaDownloadProgress.current} / {mediaDownloadProgress.total} files
              </span>
            </div>
          </section>
        )}

        {loading ? (
          <AdminStateBlock variant="loading" title="Loading backup worker state…" />
        ) : (
          <>
            {/* Summary & Connectivity Sheet */}
            <section className="admin-backup-sheet" aria-labelledby="backup-status-heading">
              <div className="admin-backup-sheet-header">
                <h2 id="backup-status-heading" className="admin-backup-section-heading">
                  <IconShieldCheck size={18} aria-hidden="true" />
                  <span>System Posture</span>
                </h2>
                <AdminStatusPill
                  tone="neutral"
                  label={`Next scheduled: ${getNextMonday3AM()}`}
                />
              </div>

              <div className="admin-backup-summary-grid">
                <div className="admin-backup-metric">
                  <span className="admin-backup-metric__label">Worker Health</span>
                  <span className="admin-backup-metric__value">
                    {health?.status === 'ok' ? 'Healthy' : health ? 'Degraded' : 'Unavailable'}
                  </span>
                  <span className="admin-backup-metric__meta">R2 lifecycle: 77 days</span>
                </div>

                <div className="admin-backup-metric">
                  <span className="admin-backup-metric__label">Snapshots Stored</span>
                  <span className="admin-backup-metric__value">{totalBackups}</span>
                  <span className="admin-backup-metric__meta">
                    {completedBackups} complete · {failedBackups} failed
                  </span>
                </div>

                <div className="admin-backup-metric">
                  <span className="admin-backup-metric__label">Last Snapshot</span>
                  <span className="admin-backup-metric__value">
                    {lastBackup ? timeAgo(lastBackup.createdAt) : 'Never'}
                  </span>
                  <span className="admin-backup-metric__meta">
                    {lastBackup ? formatDate(lastBackup.createdAt) : 'No completed runs'}
                  </span>
                </div>

                <div className="admin-backup-metric">
                  <span className="admin-backup-metric__label">Latest Archive Size</span>
                  <span className="admin-backup-metric__value">
                    {lastBackup ? formatBytes(lastBackup.totalSizeBytes) : '—'}
                  </span>
                  <span className="admin-backup-metric__meta">Every Monday 03:00 UTC</span>
                </div>
              </div>

              {health && (
                <div className="admin-backup-connectivity" aria-label="Storage connectivity">
                  <AdminStatusPill
                    tone={health.primaryR2 ? 'healthy' : 'danger'}
                    label={`Primary R2: ${health.primaryR2 ? 'Connected' : 'Disconnected'}`}
                  />
                  <AdminStatusPill
                    tone={health.backupR2 ? 'healthy' : 'danger'}
                    label={`Backup R2: ${health.backupR2 ? 'Connected' : 'Disconnected'}`}
                  />
                  <AdminStatusPill
                    tone={health.firebase ? 'healthy' : 'danger'}
                    label={`Firebase: ${health.firebase ? 'Connected' : 'Disconnected'}`}
                  />
                  <span className="admin-backup-connectivity__quota">
                    Firestore reads today:{' '}
                    <strong>{health.quotaStatus.firestoreReadsToday.toLocaleString()}</strong>
                  </span>
                </div>
              )}
            </section>

            {/* Honest Coverage Matrix Sheet */}
            <section
              className="admin-backup-sheet"
              aria-labelledby="backup-coverage-heading"
              data-testid="backup-coverage-matrix"
            >
              <div className="admin-backup-sheet-header">
                <h2 id="backup-coverage-heading" className="admin-backup-section-heading">
                  <IconInfoCircle size={18} aria-hidden="true" />
                  <span>Coverage Matrix</span>
                </h2>
                <AdminStatusPill tone="info" label="Explicit backup boundaries" />
              </div>

              <div className="admin-backup-coverage-grid">
                <div className="admin-backup-coverage-col">
                  <div className="admin-backup-coverage-col__head">
                    <h3 className="admin-backup-subheading" style={{ margin: 0 }}>
                      R2 Snapshot ZIP
                    </h3>
                    <AdminStatusPill tone="healthy" label="In R2 archive" />
                  </div>
                  <ul className="admin-backup-coverage-list">
                    <li>RTDB application roots (users, classes, courses, tests, results)</li>
                    <li>
                      Selective reporting nodes: <code>/reports/config</code> &amp;{' '}
                      <code>/reports/result_visibility</code>
                    </li>
                    <li>
                      Firestore collections excluding <code>parsingCache</code>
                    </li>
                  </ul>
                </div>

                <div className="admin-backup-coverage-col">
                  <div className="admin-backup-coverage-col__head">
                    <h3 className="admin-backup-subheading" style={{ margin: 0 }}>
                      Media Delta Export
                    </h3>
                    <AdminStatusPill tone="warning" label="Local device only" />
                  </div>
                  <ul className="admin-backup-coverage-list">
                    <li>Downloaded directly to your local machine via delta chain</li>
                    <li>Not stored inside the R2 snapshot ZIP archive</li>
                    <li>Copy downloaded media folders to external storage for offline redundancy</li>
                  </ul>
                </div>

                <div className="admin-backup-coverage-col">
                  <div className="admin-backup-coverage-col__head">
                    <h3 className="admin-backup-subheading" style={{ margin: 0 }}>
                      Outside Archive
                    </h3>
                    <AdminStatusPill tone="neutral" label="Excluded" />
                  </div>
                  <ul className="admin-backup-coverage-list">
                    <li>
                      Worker DO/KV state (<code>thcs-gemma</code> model switches &amp; AI key pool)
                    </li>
                    <li>
                      Ephemeral <code>system_flags</code> and transient restore locks
                    </li>
                    <li>
                      Schedule changes require <code>wrangler.toml</code> Worker redeployment
                    </li>
                  </ul>
                </div>
              </div>
            </section>

            {/* Snapshot History Ledger */}
            <section className="admin-backup-sheet" aria-labelledby="backup-history-heading">
              <div className="admin-backup-sheet-header">
                <h2 id="backup-history-heading" className="admin-backup-section-heading">
                  <IconHistory size={18} aria-hidden="true" />
                  <span>Snapshot Ledger</span>
                </h2>
                <AdminStatusPill tone="neutral" label={`${history.length} snapshots`} />
              </div>

              {history.length === 0 ? (
                <AdminStateBlock
                  variant="empty"
                  title="No snapshots recorded yet"
                  detail="Run a manual backup or wait for the scheduled Monday 03:00 UTC job."
                />
              ) : (
                <AdminLedgerTable label="Backup snapshot history">
                  <table style={{ minWidth: '760px' }}>
                    <thead>
                      <tr>
                        <th>Backup ID</th>
                        <th>Created</th>
                        <th>Trigger</th>
                        <th>Status</th>
                        <th>Size</th>
                        <th>Firestore</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((entry) => (
                        <tr key={entry.backupId}>
                          <td className="admin-backup-mono">{entry.backupId}</td>
                          <td>{formatDate(entry.createdAt)}</td>
                          <td>
                            <AdminStatusPill
                              tone={entry.trigger === 'auto' ? 'info' : 'neutral'}
                              label={entry.trigger === 'auto' ? 'Scheduled' : 'Manual'}
                            />
                          </td>
                          <td>
                            <AdminStatusPill
                              tone={
                                entry.status === 'complete'
                                  ? 'healthy'
                                  : entry.status === 'failed'
                                    ? 'danger'
                                    : 'warning'
                              }
                              label={entry.status}
                            />
                          </td>
                          <td>{formatBytes(entry.totalSizeBytes)}</td>
                          <td>
                            <AdminStatusPill
                              tone={entry.includesFirestore ? 'healthy' : 'warning'}
                              label={entry.includesFirestore ? 'Included' : 'Skipped'}
                            />
                          </td>
                          <td>
                            <div className="admin-backup-row-actions">
                              <button
                                type="button"
                                className="admin-backup-row-btn"
                                onClick={() => void handleDownload(entry.backupId)}
                                disabled={anyOperationInProgress}
                              >
                                <IconDownload size={14} aria-hidden="true" />
                                <span>Download ZIP</span>
                              </button>
                              {entry.status === 'complete' && (
                                <button
                                  type="button"
                                  className="admin-backup-row-btn"
                                  onClick={() => void handleRestorePreview(entry.backupId)}
                                  disabled={anyOperationInProgress}
                                >
                                  <IconRestore size={14} aria-hidden="true" />
                                  <span>Preview Restore</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </AdminLedgerTable>
              )}
            </section>

            {/* Media Delta Chain Status */}
            <section className="admin-backup-sheet" aria-labelledby="media-chain-heading">
              <div className="admin-backup-sheet-header">
                <h2 id="media-chain-heading" className="admin-backup-section-heading">
                  <IconClock size={18} aria-hidden="true" />
                  <span>Media Delta Chain</span>
                </h2>
                <AdminStatusPill
                  tone={health?.mediaChain?.sequenceNumber ? 'info' : 'neutral'}
                  label={
                    health?.mediaChain?.sequenceNumber
                      ? `Position #${health.mediaChain.sequenceNumber}`
                      : 'No local exports'
                  }
                />
              </div>

              {health?.mediaChain && health.mediaChain.sequenceNumber > 0 ? (
                <>
                  <div className="admin-backup-chain-pills">
                    {Array.from(
                      { length: Math.min(health.mediaChain.sequenceNumber, 10) },
                      (_, index) => {
                        const n = index + 1;
                        const interval = health.mediaChain?.checkpointInterval || 6;
                        const isFull = n === 1 || n % interval === 0;
                        return (
                          <React.Fragment key={n}>
                            {index > 0 && (
                              <IconArrowRight
                                size={14}
                                className="admin-backup-chain-arrow"
                                aria-hidden="true"
                              />
                            )}
                            <AdminStatusPill
                              tone={isFull ? 'info' : 'warning'}
                              label={`${isFull ? 'Full' : 'Delta'} #${n}`}
                            />
                          </React.Fragment>
                        );
                      },
                    )}
                    {health.mediaChain.sequenceNumber > 10 && (
                      <span className="admin-backup-chain-arrow">
                        +{health.mediaChain.sequenceNumber - 10} more
                      </span>
                    )}
                  </div>
                  <dl className="admin-kv-grid">
                    <div>
                      <dt>Last Media Export</dt>
                      <dd>
                        {health.mediaChain.lastBackupDate
                          ? timeAgo(health.mediaChain.lastBackupDate)
                          : 'Never'}
                      </dd>
                    </div>
                    <div>
                      <dt>Chain Position</dt>
                      <dd>#{health.mediaChain.sequenceNumber}</dd>
                    </div>
                    <div>
                      <dt>Next Full Checkpoint</dt>
                      <dd>
                        {(() => {
                          const interval = health.mediaChain.checkpointInterval || 6;
                          const remaining =
                            interval - (health.mediaChain.sequenceNumber % interval);
                          return remaining === interval
                            ? 'Next export'
                            : `In ${remaining} export${remaining !== 1 ? 's' : ''}`;
                        })()}
                      </dd>
                    </div>
                  </dl>
                </>
              ) : (
                <AdminStateBlock
                  variant="empty"
                  compact
                  title="No media delta exports recorded yet."
                  detail="Use Media Delta Export above to save new R2 media files locally."
                />
              )}
            </section>
          </>
        )}
      </div>

      {/* Restore Preview NativeDialog (320px-safe) */}
      {restorePreview && (
        <NativeDialog
          opened={true}
          onClose={() => {
            if (!restoreInProgress) {
              setRestorePreview(null);
            }
          }}
          title={`Restore Preview: ${restorePreview.backupId}`}
          subtitle={`Snapshot captured ${formatDate(restorePreview.backupDate)}`}
          size="lg"
          busy={restoreInProgress}
          closeOnBackdropClick={false}
          footer={
            <div className="admin-backup-dialog-footer">
              <Button
                variant="outline"
                className="admin-backup-btn-touch"
                disabled={restoreInProgress}
                onClick={() => setRestorePreview(null)}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                className="admin-backup-btn-touch"
                disabled={restoreInProgress || selectedScopeCount === 0}
                onClick={() => setRestoreConfirmOpen(true)}
              >
                {restoreInProgress
                  ? 'Restoring…'
                  : `Continue to Restore (${restoreMode === 'smart_auto' ? 'Smart Auto' : 'Per-Entity'})`}
              </Button>
            </div>
          }
        >
          <div className="admin-backup-preview-body">
            {/* Automatic pre-restore safety snapshot notice */}
            <div className="admin-backup-alert admin-backup-alert--info" role="note">
              <IconShieldCheck size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>
                An automatic pre-restore safety snapshot is captured before any writes begin.
              </span>
            </div>

            {/* Warnings */}
            {restorePreview.warnings.map((warning, index) => (
              <div key={index} className="admin-backup-alert admin-backup-alert--warning" role="alert">
                <IconAlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>{warning}</span>
              </div>
            ))}

            {/* Firestore merge notice */}
            {!restorePreview.includesFirestore && restorePreview.firestoreMergeAvailable.available && (
              <div className="admin-backup-alert admin-backup-alert--info" role="note">
                <IconInfoCircle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  Firestore data will be merged automatically from backup{' '}
                  <code>{restorePreview.firestoreMergeAvailable.fromBackupId}</code> (
                  {formatDate(restorePreview.firestoreMergeAvailable.fromDate || '')}).
                </span>
              </div>
            )}

            {/* Scope Selection */}
            <div>
              <div className="admin-backup-sheet-header" style={{ marginBottom: '0.6rem' }}>
                <h3 className="admin-backup-subheading" style={{ margin: 0 }}>
                  Restore Scope
                </h3>
                <div className="admin-backup-row-actions">
                  <button
                    type="button"
                    className="admin-backup-row-btn"
                    onClick={() => {
                      const all: Record<string, boolean> = {};
                      restorePreview.categories.forEach((cat) => {
                        all[cat.name] = true;
                      });
                      setRestoreScope(all);
                    }}
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    className="admin-backup-row-btn"
                    onClick={() => {
                      const none: Record<string, boolean> = {};
                      restorePreview.categories.forEach((cat) => {
                        none[cat.name] = false;
                      });
                      setRestoreScope(none);
                    }}
                  >
                    Deselect All
                  </button>
                </div>
              </div>

              <div className="admin-backup-scope-grid">
                {restorePreview.categories.map((cat) => {
                  const checked = Boolean(restoreScope[cat.name]);
                  return (
                    <label
                      key={cat.name}
                      className={`admin-backup-scope-chip${checked ? ' is-selected' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) =>
                          setRestoreScope((prev) => ({
                            ...prev,
                            [cat.name]: event.target.checked,
                          }))
                        }
                      />
                      <span>{cat.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Responsive 320px-safe diff table */}
            <AdminLedgerTable label="Restore category diff preview">
              <table style={{ minWidth: '520px' }}>
                <thead>
                  <tr>
                    <th>Node / Collection</th>
                    <th>Backup</th>
                    <th>Current</th>
                    <th>Diff</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {restorePreview.categories.map((cat) => (
                    <tr key={cat.name}>
                      <td style={{ fontWeight: 600 }}>{cat.name}</td>
                      <td>{cat.backupCount.toLocaleString()}</td>
                      <td>{cat.currentCount.toLocaleString()}</td>
                      <td
                        className={
                          cat.difference > 0
                            ? 'admin-backup-diff-pos'
                            : cat.difference < 0
                              ? 'admin-backup-diff-neg'
                              : undefined
                        }
                      >
                        {cat.difference > 0 ? '+' : ''}
                        {cat.difference}
                      </td>
                      <td>
                        <AdminStatusPill
                          tone={
                            cat.status === 'match'
                              ? 'healthy'
                              : cat.status === 'extra'
                                ? 'info'
                                : 'warning'
                          }
                          label={cat.status}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </AdminLedgerTable>

            {/* GDPR Exclusion Summary */}
            {restorePreview.gdprExcludedCount > 0 && (
              <div className="admin-backup-alert admin-backup-alert--info" role="note">
                <IconShieldCheck size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  {restorePreview.gdprExcludedCount} GDPR-deleted{' '}
                  {restorePreview.gdprExcludedCount === 1 ? 'entity' : 'entities'} will remain
                  excluded from restore.
                </span>
              </div>
            )}

            {/* Restore Mode */}
            <div className="admin-backup-mode-box">
              <h3 className="admin-backup-subheading" style={{ margin: 0 }}>
                Restore Mode
              </h3>
              <label className="admin-backup-mode-option">
                <input
                  type="radio"
                  name="restoreMode"
                  value="smart_auto"
                  checked={restoreMode === 'smart_auto'}
                  onChange={() => setRestoreMode('smart_auto')}
                />
                <span>
                  <strong>Smart Auto</strong> — Skip entities that already exist and restore only
                  missing ones (Recommended).
                </span>
              </label>
              <label className="admin-backup-mode-option">
                <input
                  type="radio"
                  name="restoreMode"
                  value="per_entity"
                  checked={restoreMode === 'per_entity'}
                  onChange={() => setRestoreMode('per_entity')}
                />
                <span>
                  <strong>Per-Entity Manual</strong> — Review conflicting entities individually.
                </span>
              </label>
            </div>
          </div>
        </NativeDialog>
      )}

      {/* Tier-2 Restore Confirmation Dialog */}
      <AdminDangerConfirmDialog
        opened={restoreConfirmOpen}
        onClose={() => setRestoreConfirmOpen(false)}
        onConfirm={confirmRestore}
        tier="high-impact"
        title="Confirm disaster recovery restore"
        description="This writes snapshot data back into Firebase RTDB/Firestore. Side-effect services are paused by restore-guard while active."
        impactItems={
          restorePreview
            ? [
                { label: 'Snapshot ID', value: restorePreview.backupId, tone: 'warning' },
                { label: 'Restore mode', value: restoreMode, tone: 'neutral' },
                {
                  label: 'Selected categories',
                  value: `${selectedScopeCount} / ${restorePreview.categories.length}`,
                  tone: 'warning',
                },
                {
                  label: 'GDPR exclusions',
                  value: String(restorePreview.gdprExcludedCount),
                  tone: 'success',
                },
              ]
            : undefined
        }
        confirmationPhrase={`RESTORE ${restorePreview?.backupId ?? ''}`}
        confirmLabel="Execute restore"
        safetyNotice="An automatic pre-restore safety snapshot is created first, and this action is recorded in /audit_logs."
        busy={restoreInProgress}
        busyMessage="Executing restore…"
      />

      {/* Tier-1 Media Delta Download Confirmation Dialog (replaces window.confirm) */}
      <AdminDangerConfirmDialog
        opened={pendingMediaDelta !== null}
        onClose={() => {
          setPendingMediaDelta(null);
          setMediaDownloadInProgress(false);
        }}
        onConfirm={handleConfirmMediaDownload}
        tier="standard"
        tone="primary"
        title="Download local media delta"
        description="Media files are exported directly to your local device and are not stored in the R2 snapshot archive."
        impactItems={
          pendingMediaDelta
            ? [
                {
                  label: 'Export type',
                  value: `${pendingMediaDelta.type} #${pendingMediaDelta.sequenceNumber}`,
                  tone: 'neutral',
                },
                {
                  label: 'Files to download',
                  value: String(pendingMediaDelta.files.length),
                  tone: 'warning',
                },
                {
                  label: 'Total transfer size',
                  value: formatBytes(pendingMediaDelta.totalSizeBytes),
                  tone: 'neutral',
                },
                {
                  label: 'Chain info',
                  value: pendingMediaDelta.chainInfo,
                  tone: 'neutral',
                },
              ]
            : undefined
        }
        confirmLabel="Start local download"
        safetyNotice="Keep this tab open until all files finish downloading."
      />
    </AdminLayout>
  );
};

export default AdminBackupPage;

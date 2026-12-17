/**
 * AdminSettingsPage — Platform Config Workspace
 *
 * Scoped 3-tab Warm-Matte super_admin configuration workspace:
 * 1. AI Gateway & Keys (?tab=ai)
 * 2. External Notifications (?tab=notifications)
 * 3. Maintenance — Legacy Ownership Migration (?tab=maintenance)
 *
 * Route: /admin/settings
 * Allowed Roles: super_admin only
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useInRouterContext, useSearchParams } from 'react-router-dom';
import {
  IconAlertCircle,
  IconBellRinging,
  IconCpu,
  IconEye,
  IconEyeOff,
  IconKey,
  IconPlus,
  IconRefresh,
  IconTool,
  IconTrash,
} from '@tabler/icons-react';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { AiGatewayControlsPanel } from '../components/admin/AiGatewayControlsPanel';
import { AdminLayout } from '../components/navigation';
import { Button, toast } from '../components/modern';
import { NativeDialog } from '../components/assignment/NativeDialog';
import {
  AdminDangerConfirmDialog,
  AdminLedgerTable,
  AdminPageHeader,
  AdminStateBlock,
  AdminStatusPill,
  AdminUnderlineTabs,
  type AdminUnderlineTabItem,
} from '../components/admin/shell';
import AIMaintenanceBanner from '../components/ai/AIMaintenanceBanner';
import { ExternalConnectionManagePanel } from '../components/notifications/external';
import {
  type AIProvider,
  type APIKeyEntry,
  type APIKeysConfig,
  addAPIKey,
  deleteAPIKey,
  getAPIKeys,
  subscribeToAPIKeys,
  updateAPIKey,
} from '../services/api-keys.service';
import { logAuditEvent } from '../services/auditService';
import { externalNotificationClient } from '../services/externalNotifications';
import {
  dryRunOwnershipMigration,
  runOwnershipMigrationGuarded,
} from '../services/migrations/addOwnershipFields';
import { reportingService } from '../services/reportingService';
import { getAllUsersSecure, type UserProfile } from '../services/userService';
import type { SecurityAuthContext } from '../types/security.types';

export type PlatformConfigTab = 'ai' | 'notifications' | 'maintenance';

function parsePlatformConfigTab(raw: string | null): PlatformConfigTab {
  if (raw === 'notifications' || raw === 'maintenance' || raw === 'ai') {
    return raw;
  }
  return 'ai';
}

function formatKeyDate(timestamp?: number): string {
  if (!timestamp) return 'Not recorded';
  return new Date(timestamp).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

const RouterTabBridge: React.FC<{
  activeTab: PlatformConfigTab;
  onTabFromUrl: (tab: PlatformConfigTab) => void;
  syncUrlTabRef: React.MutableRefObject<((tab: PlatformConfigTab) => void) | null>;
}> = ({ activeTab, onTabFromUrl, syncUrlTabRef }) => {
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    syncUrlTabRef.current = (tab: PlatformConfigTab) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (tab === 'ai') {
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
    const parsed = parsePlatformConfigTab(urlTab);
    if (parsed !== activeTab && urlTab !== null) {
      onTabFromUrl(parsed);
    }
  }, [urlTab, activeTab, onTabFromUrl]);

  return null;
};

interface AddKeyDialogProps {
  opened: boolean;
  provider: AIProvider | null;
  onClose: () => void;
  onAdd: (provider: AIProvider, label: string, key: string) => Promise<void>;
}

const AddKeyDialog: React.FC<AddKeyDialogProps> = ({
  opened,
  provider,
  onClose,
  onAdd,
}) => {
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const labelInputId = useId();
  const keyInputId = useId();

  useEffect(() => {
    if (opened) {
      setLabel('');
      setApiKey('');
      setShowKey(false);
      setError('');
    }
  }, [opened]);

  if (!provider) return null;

  const providerMeta =
    provider === 'gemini'
      ? { name: 'Google Gemini', placeholder: 'AIza...' }
      : { name: 'Groq', placeholder: 'gsk_...' };

  const submitKey = async () => {
    const trimmedLabel = label.trim();
    const trimmedKey = apiKey.trim();
    if (!trimmedLabel || !trimmedKey) {
      setError('Enter both a label and an API key.');
      return;
    }
    if (trimmedLabel.length > 80) {
      setError('Key label must be 80 characters or fewer.');
      return;
    }
    if (trimmedKey.length < 16 || trimmedKey.length > 256 || /\s/.test(trimmedKey)) {
      setError('API key must be 16–256 characters with no spaces.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      await onAdd(provider, trimmedLabel, trimmedKey);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save API key.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    await submitKey();
  };

  const fieldInputStyle: React.CSSProperties = {
    width: '100%',
    minHeight: '44px',
    padding: '0.55rem 0.8rem',
    borderRadius: '8px',
    border: '1px solid var(--admin-border-strong, #d7d3c6)',
    background: 'var(--admin-canvas, #faf8f3)',
    color: 'var(--admin-ink, #2f3831)',
    fontSize: '0.875rem',
    fontFamily: 'inherit',
  };

  return (
    <NativeDialog
      opened={opened}
      onClose={onClose}
      title={`Add ${providerMeta.name} API Key`}
      icon={<IconKey size={18} aria-hidden="true" />}
      size="sm"
      busy={submitting}
      closeOnBackdropClick={false}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', width: '100%' }}>
          <Button
            variant="outline"
            style={{ minHeight: '44px' }}
            disabled={submitting}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            style={{ minHeight: '44px' }}
            disabled={submitting || !label.trim() || !apiKey.trim()}
            onClick={() => void submitKey()}
          >
            {submitting ? 'Saving…' : 'Save Key'}
          </Button>
        </div>
      }
    >
      <form
        onSubmit={(event) => void handleSubmit(event)}
        style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}
      >
        <div>
          <label
            htmlFor={labelInputId}
            style={{
              display: 'block',
              fontSize: '0.82rem',
              fontWeight: 600,
              color: 'var(--admin-ink, #2f3831)',
              marginBottom: '0.4rem',
            }}
          >
            Key Label
          </label>
          <input
            id={labelInputId}
            type="text"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="e.g., Production Key 1"
            style={fieldInputStyle}
          />
        </div>

        <div>
          <label
            htmlFor={keyInputId}
            style={{
              display: 'block',
              fontSize: '0.82rem',
              fontWeight: 600,
              color: 'var(--admin-ink, #2f3831)',
              marginBottom: '0.4rem',
            }}
          >
            API Key
          </label>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <input
              id={keyInputId}
              type={showKey ? 'text' : 'password'}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={providerMeta.placeholder}
              style={{ ...fieldInputStyle, paddingRight: '3.25rem' }}
            />
            <button
              type="button"
              aria-label={showKey ? 'Hide API key' : 'Show API key'}
              onClick={() => setShowKey((prev) => !prev)}
              style={{
                position: 'absolute',
                right: '0.25rem',
                minWidth: '44px',
                minHeight: '44px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'transparent',
                border: 0,
                borderRadius: '8px',
                cursor: 'pointer',
                color: 'var(--admin-muted, #63685e)',
              }}
            >
              {showKey ? <IconEyeOff size={18} aria-hidden="true" /> : <IconEye size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.75rem 0.9rem',
              borderRadius: '8px',
              background: 'var(--admin-danger, #f5e2df)',
              border: '1px solid var(--admin-danger-border, #e5bdb7)',
              color: 'var(--admin-danger-ink, #9a3d34)',
              fontSize: '0.84rem',
            }}
          >
            <IconAlertCircle size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </form>
    </NativeDialog>
  );
};

interface ProviderKeyPoolSheetProps {
  provider: AIProvider;
  title: string;
  keys: APIKeyEntry[];
  onOpenAdd: (provider: AIProvider) => void;
  onToggle: (provider: AIProvider, keyId: string, nextActive: boolean) => void;
  onRequestDelete: (provider: AIProvider, entry: APIKeyEntry) => void;
}

const ProviderKeyPoolSheet: React.FC<ProviderKeyPoolSheetProps> = ({
  provider,
  title,
  keys,
  onOpenAdd,
  onToggle,
  onRequestDelete,
}) => {
  const activeCount = keys.filter((entry) => entry.isActive).length;

  return (
    <section className="admin-sheet" aria-labelledby={`key-pool-${provider}-heading`}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.85rem',
          flexWrap: 'wrap',
          marginBottom: '1rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <IconKey size={18} style={{ color: 'var(--admin-accent, #3f6a58)' }} aria-hidden="true" />
          <h2
            id={`key-pool-${provider}-heading`}
            style={{
              margin: 0,
              fontFamily: 'var(--admin-serif, Georgia, serif)',
              fontWeight: 400,
              fontSize: '1.15rem',
              color: 'var(--admin-heading, #384a3b)',
            }}
          >
            {title}
          </h2>
          <AdminStatusPill
            tone={activeCount > 0 ? 'healthy' : 'warning'}
            label={`${activeCount} / ${keys.length} active`}
          />
        </div>

        <Button
          variant="primary"
          size="sm"
          style={{ minHeight: '44px' }}
          onClick={() => onOpenAdd(provider)}
        >
          <IconPlus size={16} aria-hidden="true" />
          <span>Add {provider === 'gemini' ? 'Gemini' : 'Groq'} Key</span>
        </Button>
      </div>

      {keys.length === 0 ? (
        <AdminStateBlock
          variant="empty"
          compact
          title={`No ${provider === 'gemini' ? 'Gemini' : 'Groq'} keys configured.`}
          detail="Keys are stored in server-only Cloudflare KV and rotated across active entries."
        />
      ) : (
        <AdminLedgerTable label={`${title} pool`}>
          <table style={{ minWidth: '580px' }}>
            <thead>
              <tr>
                <th>Label</th>
                <th>Key Preview</th>
                <th>Status</th>
                <th>Added</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((entry) => (
                <tr key={entry.id}>
                  <td style={{ fontWeight: 600 }}>{entry.label}</td>
                  <td style={{ fontFamily: 'var(--admin-mono, monospace)', fontSize: '0.82rem' }}>
                    {entry.keyPreview}
                  </td>
                  <td>
                    <AdminStatusPill
                      tone={entry.isActive ? 'healthy' : 'neutral'}
                      label={entry.isActive ? 'Active' : 'Inactive'}
                    />
                  </td>
                  <td>{formatKeyDate(entry.createdAt)}</td>
                  <td>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
                      <button
                        type="button"
                        aria-label={`${entry.isActive ? 'Deactivate' : 'Activate'} ${entry.label}`}
                        onClick={() => onToggle(provider, entry.id, !entry.isActive)}
                        style={{
                          minWidth: '44px',
                          minHeight: '44px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: '8px',
                          border: '1px solid var(--admin-border-strong, #d7d3c6)',
                          background: 'var(--admin-canvas, #faf8f3)',
                          color: 'var(--admin-ink, #2f3831)',
                          cursor: 'pointer',
                        }}
                      >
                        {entry.isActive ? (
                          <IconEyeOff size={18} aria-hidden="true" />
                        ) : (
                          <IconEye size={18} aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${entry.label}`}
                        onClick={() => onRequestDelete(provider, entry)}
                        style={{
                          minWidth: '44px',
                          minHeight: '44px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: '8px',
                          border: '1px solid var(--admin-danger-border, #e5bdb7)',
                          background: 'var(--admin-danger, #f5e2df)',
                          color: 'var(--admin-danger-ink, #9a3d34)',
                          cursor: 'pointer',
                        }}
                      >
                        <IconTrash size={18} aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminLedgerTable>
      )}
    </section>
  );
};

const AdminSettingsPage: React.FC = () => {
  const { user, profile, logout } = useAuth();
  const { navigateTo } = useNavigation('admin');
  const inRouter = useInRouterContext();
  const syncUrlTabRef = useRef<((tab: PlatformConfigTab) => void) | null>(null);
  const ownerSelectId = useId();

  const [activeTab, setActiveTab] = useState<PlatformConfigTab>(() => {
    if (typeof window === 'undefined') return 'ai';
    return parsePlatformConfigTab(new URLSearchParams(window.location.search).get('tab'));
  });

  // AI Keys state
  const [config, setConfig] = useState<APIKeysConfig | null>(null);
  const [loadingKeys, setLoadingKeys] = useState(true);
  const [keysError, setKeysError] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addModalProvider, setAddModalProvider] = useState<AIProvider | null>(null);
  const [pendingDeleteKey, setPendingDeleteKey] = useState<{
    provider: AIProvider;
    entry: APIKeyEntry;
  } | null>(null);
  const [deletingKey, setDeletingKey] = useState(false);

  // Maintenance / Ownership Migration state
  const [verifiedOwners, setVerifiedOwners] = useState<UserProfile[]>([]);
  const [loadingOwners, setLoadingOwners] = useState(false);
  const [ownersError, setOwnersError] = useState<string | null>(null);
  const [selectedOwnerUid, setSelectedOwnerUid] = useState('');
  const [dryRunResult, setDryRunResult] = useState<{
    testsToMigrate: number;
    classesToMigrate: number;
    testsUsingFallbackOwner?: number;
    classesUsingFallbackOwner?: number;
  } | null>(null);
  const [scanningMigration, setScanningMigration] = useState(false);
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const [migrationDialogOpen, setMigrationDialogOpen] = useState(false);
  const [runningMigration, setRunningMigration] = useState(false);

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

  const handleTabChange = useCallback((nextTab: PlatformConfigTab) => {
    setActiveTab(nextTab);
    syncUrlTabRef.current?.(nextTab);
  }, []);

  const loadAPIKeys = useCallback(async (force = false) => {
    setLoadingKeys(true);
    setKeysError(null);
    try {
      const data = await getAPIKeys(force);
      setConfig(data);
    } catch (error) {
      setKeysError(
        error instanceof Error && error.message
          ? error.message
          : 'Could not reach the AI gateway to load API keys.',
      );
    } finally {
      setLoadingKeys(false);
    }
  }, []);

  useEffect(() => {
    if (!isSuperAdmin) return;
    const unsubscribe = subscribeToAPIKeys((newConfig) => {
      setConfig(newConfig);
      setKeysError(null);
      setLoadingKeys(false);
    });
    return () => unsubscribe();
  }, [isSuperAdmin]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    void loadAPIKeys(false);
  }, [isSuperAdmin, loadAPIKeys]);

  const loadVerifiedOwners = useCallback(async () => {
    if (!authContext) return;
    setLoadingOwners(true);
    setOwnersError(null);
    try {
      const users = await getAllUsersSecure(authContext);
      const eligible = users
        .filter((item) => item.role === 'super_admin' || item.role === 'teacher')
        .sort((left, right) => {
          if (left.role !== right.role) {
            return left.role === 'super_admin' ? -1 : 1;
          }
          return (left.displayName || left.email || left.uid).localeCompare(
            right.displayName || right.email || right.uid,
          );
        });
      setVerifiedOwners(eligible);
      setSelectedOwnerUid((prev) => {
        if (prev && eligible.some((owner) => owner.uid === prev)) return prev;
        return eligible[0]?.uid ?? '';
      });
    } catch (error) {
      setOwnersError(
        error instanceof Error ? error.message : 'Failed to load eligible owner accounts.',
      );
    } finally {
      setLoadingOwners(false);
    }
  }, [authContext]);

  const runDryRunScan = useCallback(async () => {
    setScanningMigration(true);
    setMigrationError(null);
    try {
      const result = await dryRunOwnershipMigration();
      setDryRunResult(result);
    } catch (error) {
      setMigrationError(
        error instanceof Error ? error.message : 'Failed to scan legacy ownership records.',
      );
    } finally {
      setScanningMigration(false);
    }
  }, []);

  useEffect(() => {
    if (!isSuperAdmin || activeTab !== 'maintenance') return;
    void loadVerifiedOwners();
    void runDryRunScan();
  }, [isSuperAdmin, activeTab, loadVerifiedOwners, runDryRunScan]);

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

  const trackAdminAction = useCallback(
    (actionName: string, metadata?: Record<string, unknown>) => {
      reportingService.trackAction('adminPanel', actionName, metadata);
    },
    [],
  );

  const handleKeysReconciled = useCallback(async () => {
    await loadAPIKeys(true);
  }, [loadAPIKeys]);

  const handleAddKey = useCallback(
    async (provider: AIProvider, label: string, key: string) => {
      if (!user?.uid) throw new Error('Not authenticated');
      try {
        const saved = await addAPIKey(provider, label, key);
        if (saved && saved.created === false) {
          toast.info(
            `This ${provider} key is already in the pool as "${saved.label || 'an existing key'}".`,
          );
          return;
        }
        reportingService.trackAction('adminPanel', 'addAIKey', { provider });
        logAuditEvent(
          {
            action: 'CREATE',
            target: 'ai_api_key',
            targetId: `${provider}:${label}`,
            details: { provider, label },
          },
          authContext,
        );
        toast.success(`Added ${provider} key.`);
      } catch (error) {
        const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
        toast.error(`Could not add ${provider} key${detail}.`);
        throw error;
      }
    },
    [user?.uid, authContext],
  );

  const handleToggleKey = useCallback(
    async (provider: AIProvider, keyId: string, isActive: boolean) => {
      if (!user?.uid) return;
      try {
        await updateAPIKey(keyId, isActive);
        reportingService.trackAction('adminPanel', 'toggleAIKey', { provider, isActive });
        logAuditEvent(
          {
            action: 'UPDATE',
            target: 'ai_api_key',
            targetId: keyId,
            details: { provider, isActive },
          },
          authContext,
        );
        toast.success(`${provider} key ${isActive ? 'activated' : 'deactivated'}.`);
      } catch (error) {
        const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
        toast.error(`Could not update ${provider} key${detail}.`);
      }
    },
    [user?.uid, authContext],
  );

  const handleConfirmDeleteKey = async () => {
    if (!pendingDeleteKey || !user?.uid) return;
    const { provider, entry } = pendingDeleteKey;
    setDeletingKey(true);
    try {
      await deleteAPIKey(entry.id);
      reportingService.trackAction('adminPanel', 'deleteAIKey', { provider });
      logAuditEvent(
        {
          action: 'DELETE',
          target: 'ai_api_key',
          targetId: entry.id,
          details: { provider, label: entry.label },
        },
        authContext,
      );
      setPendingDeleteKey(null);
      toast.success(`Removed ${provider} key.`);
    } catch (error) {
      const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
      toast.error(`Could not remove ${provider} key${detail}.`);
    } finally {
      setDeletingKey(false);
    }
  };

  const handleExecuteMigration = async () => {
    if (!selectedOwnerUid || runningMigration) return;
    setRunningMigration(true);
    try {
      const result = await runOwnershipMigrationGuarded(selectedOwnerUid);
      logAuditEvent(
        {
          action: 'UPDATE',
          target: 'legacy_ownership_migration',
          targetId: selectedOwnerUid,
          details: {
            success: result.success,
            testsUpdated: result.testsUpdated,
            classesUpdated: result.classesUpdated,
            errorCount: result.errors.length,
          },
        },
        authContext,
      );
      setMigrationDialogOpen(false);
      if (result.success) {
        toast.success(
          `Ownership migration completed: ${result.testsUpdated} tests, ${result.classesUpdated} classes updated.`,
        );
      } else {
        toast.warning(
          `Ownership migration finished with ${result.errors.length} error(s): ${result.errors[0] || 'Check logs.'}`,
        );
      }
      await runDryRunScan();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Ownership migration failed.',
      );
    } finally {
      setRunningMigration(false);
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

  const geminiKeys = Object.values(config?.gemini || {});
  const groqKeys = Object.values(config?.groq || {});
  const selectedOwner = verifiedOwners.find((owner) => owner.uid === selectedOwnerUid) ?? null;

  const tabs: ReadonlyArray<AdminUnderlineTabItem<PlatformConfigTab>> = [
    {
      id: 'ai',
      label: 'AI Gateway & Keys',
      icon: <IconCpu size={16} stroke={1.8} aria-hidden="true" />,
      count: geminiKeys.length + groqKeys.length,
    },
    {
      id: 'notifications',
      label: 'External Notifications',
      icon: <IconBellRinging size={16} stroke={1.8} aria-hidden="true" />,
    },
    {
      id: 'maintenance',
      label: 'Maintenance',
      icon: <IconTool size={16} stroke={1.8} aria-hidden="true" />,
      count:
        dryRunResult && dryRunResult.testsToMigrate + dryRunResult.classesToMigrate > 0
          ? dryRunResult.testsToMigrate + dryRunResult.classesToMigrate
          : undefined,
    },
  ];

  return (
    <AdminLayout
      pageTitle="Platform Config"
      currentPage="settings"
      onNavigate={handleSidebarNavigate}
      onLogout={handleLogout}
      userRole={profile?.role}
    >
      {inRouter ? (
        <RouterTabBridge
          activeTab={activeTab}
          onTabFromUrl={setActiveTab}
          syncUrlTabRef={syncUrlTabRef}
        />
      ) : null}

      <div
        style={{
          maxWidth: '1200px',
          width: '100%',
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '1.25rem',
          minWidth: 0,
        }}
      >
        <AdminPageHeader title="Platform Config" />

        <AdminUnderlineTabs
          items={tabs}
          activeId={activeTab}
          onChange={handleTabChange}
          ariaLabel="Platform configuration sections"
        />

        {/* Tab 1: AI Gateway & Keys */}
        {activeTab === 'ai' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <AIMaintenanceBanner />

            <AiGatewayControlsPanel
              onKeysReconciled={handleKeysReconciled}
              onTrackAction={trackAdminAction}
            />

            {loadingKeys && !config ? (
              <AdminStateBlock variant="loading" title="Loading API key pool metadata…" />
            ) : keysError && !config ? (
              <AdminStateBlock
                variant="error"
                title="Could not load API keys."
                detail={keysError}
                onRetry={() => void loadAPIKeys(true)}
              />
            ) : (
              <>
                {keysError && (
                  <AdminStateBlock
                    variant="error"
                    compact
                    title="API key list may be stale."
                    detail={keysError}
                    onRetry={() => void loadAPIKeys(true)}
                  />
                )}
                <ProviderKeyPoolSheet
                  provider="gemini"
                  title="Google Gemini API Keys"
                  keys={geminiKeys}
                  onOpenAdd={(provider) => {
                    setAddModalProvider(provider);
                    setAddModalOpen(true);
                  }}
                  onToggle={(provider, keyId, nextActive) =>
                    void handleToggleKey(provider, keyId, nextActive)
                  }
                  onRequestDelete={(provider, entry) =>
                    setPendingDeleteKey({ provider, entry })
                  }
                />

                <ProviderKeyPoolSheet
                  provider="groq"
                  title="Groq API Keys"
                  keys={groqKeys}
                  onOpenAdd={(provider) => {
                    setAddModalProvider(provider);
                    setAddModalOpen(true);
                  }}
                  onToggle={(provider, keyId, nextActive) =>
                    void handleToggleKey(provider, keyId, nextActive)
                  }
                  onRequestDelete={(provider, entry) =>
                    setPendingDeleteKey({ provider, entry })
                  }
                />
              </>
            )}
          </div>
        )}

        {/* Tab 2: External Notifications */}
        {activeTab === 'notifications' && (
          <section className="admin-sheet" aria-labelledby="external-notifications-heading">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.85rem',
                flexWrap: 'wrap',
                marginBottom: '1rem',
              }}
            >
              <h2
                id="external-notifications-heading"
                style={{
                  margin: 0,
                  fontFamily: 'var(--admin-serif, Georgia, serif)',
                  fontWeight: 400,
                  fontSize: '1.2rem',
                  color: 'var(--admin-heading, #384a3b)',
                }}
              >
                External Notifications Governance
              </h2>
              <AdminStatusPill
                tone={externalNotificationClient.isEnabled() ? 'info' : 'neutral'}
                label={
                  externalNotificationClient.isEnabled()
                    ? 'Pilot Allowlist Active'
                    : 'Delivery Worker Disabled'
                }
              />
            </div>

            <p
              style={{
                margin: '0 0 1.25rem',
                padding: '0.75rem 0.9rem',
                borderRadius: '8px',
                background: 'var(--admin-canvas, #faf8f3)',
                border: '1px solid var(--admin-border, #e7e3d8)',
                color: 'var(--admin-muted, #63685e)',
                fontSize: '0.84rem',
              }}
            >
              Delivery posture is pilot-gated: external channels honor allowlisted recipients,
              opt-in preferences, and quiet hours enforced at the Cloudflare Worker boundary.
            </p>

            <ExternalConnectionManagePanel mode="super_admin" />
          </section>
        )}

        {/* Tab 3: Maintenance (Repaired /admin/migration home) */}
        {activeTab === 'maintenance' && (
          <section
            className="admin-sheet"
            aria-labelledby="ownership-migration-heading"
            data-testid="maintenance-migration-section"
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.85rem',
                flexWrap: 'wrap',
                marginBottom: '1rem',
              }}
            >
              <h2
                id="ownership-migration-heading"
                style={{
                  margin: 0,
                  fontFamily: 'var(--admin-serif, Georgia, serif)',
                  fontWeight: 400,
                  fontSize: '1.2rem',
                  color: 'var(--admin-heading, #384a3b)',
                }}
              >
                Legacy Ownership Migration
              </h2>
              <Button
                variant="outline"
                size="sm"
                style={{ minHeight: '44px' }}
                disabled={scanningMigration || runningMigration}
                onClick={() => void runDryRunScan()}
              >
                <IconRefresh size={16} aria-hidden="true" />
                <span>{scanningMigration ? 'Scanning…' : 'Run Dry-Run Scan'}</span>
              </Button>
            </div>

            {migrationError && (
              <div style={{ marginBottom: '1rem' }}>
                <AdminStateBlock
                  variant="error"
                  compact
                  title="Dry-run scan failed"
                  detail={migrationError}
                  onRetry={() => void runDryRunScan()}
                />
              </div>
            )}

            <p
              style={{
                margin: '0 0 1rem',
                padding: '0.75rem 0.9rem',
                borderRadius: '8px',
                background: 'var(--admin-canvas, #faf8f3)',
                border: '1px solid var(--admin-border, #e7e3d8)',
                color: 'var(--admin-muted, #63685e)',
                fontSize: '0.84rem',
              }}
            >
              Safe defaults: legacy tests missing <code>isPublic</code> are set to{' '}
              <strong>private (false)</strong> — never auto-published. Existing valid teacher UIDs
              in <code>createdBy</code> / <code>ownerId</code> / <code>teacherId</code> are
              preserved; the selected account below is used only as a fallback for unowned
              placeholder records.
            </p>

            <dl className="admin-kv-grid" style={{ marginBottom: '1.25rem' }}>
              <div>
                <dt>Tests Missing Ownership</dt>
                <dd data-testid="migration-tests-count" style={{ fontWeight: 600, fontSize: '1.2rem' }}>
                  {dryRunResult ? dryRunResult.testsToMigrate : '—'}
                </dd>
              </div>
              <div>
                <dt>Classes Missing Owner</dt>
                <dd data-testid="migration-classes-count" style={{ fontWeight: 600, fontSize: '1.2rem' }}>
                  {dryRunResult ? dryRunResult.classesToMigrate : '—'}
                </dd>
              </div>
              {typeof dryRunResult?.testsUsingFallbackOwner === 'number' &&
                typeof dryRunResult?.classesUsingFallbackOwner === 'number' && (
                  <div>
                    <dt>Unowned Records Using Fallback</dt>
                    <dd style={{ fontWeight: 600, fontSize: '0.95rem' }}>
                      {dryRunResult.testsUsingFallbackOwner} tests ·{' '}
                      {dryRunResult.classesUsingFallbackOwner} classes
                    </dd>
                  </div>
                )}
              <div>
                <dt>Guard Status</dt>
                <dd>
                  <AdminStatusPill tone="healthy" label="Restore-guard + Audit enabled" />
                </dd>
              </div>
            </dl>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', maxWidth: '520px' }}>
              <label
                htmlFor={ownerSelectId}
                style={{
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  color: 'var(--admin-ink, #2f3831)',
                }}
              >
                Verified Target Owner Account
              </label>

              {ownersError ? (
                <AdminStateBlock
                  variant="error"
                  compact
                  title="Could not load verified owner accounts"
                  detail={ownersError}
                  onRetry={() => void loadVerifiedOwners()}
                />
              ) : (
                <select
                  id={ownerSelectId}
                  value={selectedOwnerUid}
                  disabled={loadingOwners || runningMigration || verifiedOwners.length === 0}
                  onChange={(event) => setSelectedOwnerUid(event.target.value)}
                  style={{
                    minHeight: '44px',
                    padding: '0.5rem 0.75rem',
                    borderRadius: '8px',
                    border: '1px solid var(--admin-border-strong, #d7d3c6)',
                    background: 'var(--admin-canvas, #faf8f3)',
                    color: 'var(--admin-ink, #2f3831)',
                    fontSize: '0.875rem',
                    fontFamily: 'inherit',
                  }}
                >
                  {verifiedOwners.length === 0 ? (
                    <option value="">
                      {loadingOwners ? 'Loading accounts…' : 'No eligible admin or teacher accounts'}
                    </option>
                  ) : (
                    verifiedOwners.map((owner) => (
                      <option key={owner.uid} value={owner.uid}>
                        {owner.displayName || owner.email || owner.uid} ({owner.role}) — {owner.uid}
                      </option>
                    ))
                  )}
                </select>
              )}

              <div style={{ marginTop: '0.5rem' }}>
                <Button
                  variant="danger"
                  style={{ minHeight: '44px' }}
                  disabled={
                    !selectedOwnerUid ||
                    runningMigration ||
                    scanningMigration ||
                    (dryRunResult !== null &&
                      dryRunResult.testsToMigrate === 0 &&
                      dryRunResult.classesToMigrate === 0)
                  }
                  onClick={() => setMigrationDialogOpen(true)}
                >
                  Execute Ownership Migration
                </Button>
              </div>
            </div>
          </section>
        )}
      </div>

      {/* Add Key NativeDialog */}
      <AddKeyDialog
        opened={addModalOpen}
        provider={addModalProvider}
        onClose={() => setAddModalOpen(false)}
        onAdd={handleAddKey}
      />

      {/* Tier-1 Delete API Key Confirmation */}
      <AdminDangerConfirmDialog
        opened={pendingDeleteKey !== null}
        onClose={() => setPendingDeleteKey(null)}
        onConfirm={handleConfirmDeleteKey}
        tier="standard"
        tone="danger"
        title="Delete API key"
        description="Removing this key immediately drops it from Cloudflare KV rotation."
        impactItems={
          pendingDeleteKey
            ? [
                { label: 'Provider', value: pendingDeleteKey.provider, tone: 'neutral' },
                { label: 'Label', value: pendingDeleteKey.entry.label, tone: 'warning' },
                { label: 'Key Preview', value: pendingDeleteKey.entry.keyPreview, tone: 'neutral' },
              ]
            : undefined
        }
        confirmLabel="Delete key"
        safetyNotice="This deletion is recorded in /audit_logs."
        busy={deletingKey}
        busyMessage="Removing API key…"
      />

      {/* Tier-2 Legacy Ownership Migration Confirmation */}
      <AdminDangerConfirmDialog
        opened={migrationDialogOpen}
        onClose={() => setMigrationDialogOpen(false)}
        onConfirm={handleExecuteMigration}
        tier="high-impact"
        tone="danger"
        title="Migrate legacy ownership fields"
        description="Backfills missing ownerId/isPublic (defaulting isPublic to private) on legacy tests and createdBy on unowned legacy classes without reassigning valid teacher UIDs."
        impactItems={[
          {
            label: 'Target owner',
            value: selectedOwner
              ? `${selectedOwner.displayName || selectedOwner.email} (${selectedOwner.uid})`
              : selectedOwnerUid,
            tone: 'warning',
          },
          {
            label: 'Tests to migrate',
            value: String(dryRunResult?.testsToMigrate ?? 0),
            tone: 'warning',
          },
          {
            label: 'Classes to migrate',
            value: String(dryRunResult?.classesToMigrate ?? 0),
            tone: 'warning',
          },
        ]}
        confirmationPhrase="MIGRATE LEGACY OWNERSHIP"
        confirmLabel="Run migration"
        safetyNotice="Execution is protected by restore-guard middleware and recorded in /audit_logs."
        busy={runningMigration}
        busyMessage="Migrating legacy ownership…"
      />
    </AdminLayout>
  );
};

export default AdminSettingsPage;

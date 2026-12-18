import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  IconActivity,
  IconRefresh,
  IconShieldCheck,
  IconToggleLeft,
  IconToggleRight,
} from '@tabler/icons-react';
import {
  MODEL_IDS,
  type ModelId,
} from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import {
  aiPort,
  type AiGatewayHealth,
  type ModelSwitchesMap,
} from '../../services/ai-port';
import { logAuditEvent } from '../../services/auditService';
import { useAuth } from '../../hooks/useAuth';
import type { SecurityAuthContext } from '../../types/security.types';
import { Button, toast } from '../modern';
import {
  AdminDangerConfirmDialog,
  AdminLedgerTable,
  AdminStateBlock,
  AdminStatusPill,
} from './shell';

interface ModelDisplayMeta {
  readonly label: string;
  readonly providerLabel: string;
  readonly roleSummary: string;
}

const MODEL_DISPLAY_META: Readonly<Record<ModelId, ModelDisplayMeta>> = {
  'groq/qwen3.8-27b': {
    label: 'Qwen 3.8 27B',
    providerLabel: 'Groq',
    roleSummary: 'Primary light route',
  },
  'cf/gemma-4-26b-a4b-it': {
    label: 'Gemma 4 26B',
    providerLabel: 'Cloudflare Workers AI',
    roleSummary: 'Account-wide fallback',
  },
  'gemini/gemini-3.5-flash-lite': {
    label: 'Gemini 3.5 Flash Lite',
    providerLabel: 'Google Gemini',
    roleSummary: 'Large-context & heavy route',
  },
};

export interface AiGatewayControlsPanelProps {
  onKeysReconciled: () => Promise<void>;
  onTrackAction: (actionName: string, metadata?: Record<string, unknown>) => void;
}

function formatCooldownStatus(
  cooldownRemainingSeconds: number,
  cooldownReason: string | null,
): string {
  if (cooldownRemainingSeconds <= 0) {
    return 'Healthy';
  }
  const reasonLabel = cooldownReason ? ` (${cooldownReason})` : '';
  return `Cooldown ${cooldownRemainingSeconds}s${reasonLabel}`;
}

export const AiGatewayControlsPanel: React.FC<AiGatewayControlsPanelProps> = ({
  onKeysReconciled,
  onTrackAction,
}) => {
  const { user, profile } = useAuth();
  const [switches, setSwitches] = useState<ModelSwitchesMap | null>(null);
  const [health, setHealth] = useState<AiGatewayHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [togglingModelId, setTogglingModelId] = useState<ModelId | null>(null);
  const [pendingDisableModelId, setPendingDisableModelId] = useState<ModelId | null>(null);
  const [reconcileDialogOpen, setReconcileDialogOpen] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const writeGeneration = useRef(0);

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

  const reconcileDisabled =
    loading || refreshing || togglingModelId !== null || reconciling;

  const loadGatewayState = useCallback(async (isManualRefresh = false) => {
    const readGeneration = writeGeneration.current;
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setLoadError(null);

    try {
      const [switchesResult, healthResult] = await Promise.all([
        aiPort.getAiModelSwitches(),
        aiPort.getAiGatewayHealth(),
      ]);
      if (readGeneration !== writeGeneration.current) return;
      setSwitches(switchesResult);
      setHealth(healthResult);
      if (isManualRefresh) {
        toast.info('AI gateway health refreshed.');
      }
    } catch (error) {
      if (readGeneration !== writeGeneration.current) return;
      const message =
        error instanceof Error ? error.message : 'AI gateway status unavailable.';
      setLoadError(message);
      if (isManualRefresh) {
        toast.error('Could not refresh AI gateway health.');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadGatewayState(false);
  }, [loadGatewayState]);

  const applyModelSwitch = async (modelId: ModelId, nextDisabled: boolean) => {
    setTogglingModelId(modelId);
    try {
      const updatedSwitches = await aiPort.setAiModelSwitch(modelId, nextDisabled);
      writeGeneration.current += 1;
      setSwitches(updatedSwitches);
      setHealth((prev) => (prev ? { ...prev, switches: updatedSwitches } : prev));
      onTrackAction('toggleAiModelSwitch', { modelId, disabled: nextDisabled });
      logAuditEvent(
        {
          action: 'UPDATE',
          target: 'ai_gateway_model_switch',
          targetId: modelId,
          details: { disabled: nextDisabled },
        },
        authContext,
      );
      const label = MODEL_DISPLAY_META[modelId]?.label ?? modelId;
      toast.success(
        nextDisabled
          ? `Disabled model ${label} (${modelId}).`
          : `Enabled model ${label} (${modelId}).`,
      );
    } catch {
      const label = MODEL_DISPLAY_META[modelId]?.label ?? modelId;
      toast.error(`Could not update switch for ${label} (${modelId}).`);
    } finally {
      setTogglingModelId(null);
    }
  };

  const handleToggleModel = (modelId: ModelId) => {
    if (!switches || togglingModelId !== null) return;
    const currentlyDisabled = switches[modelId]?.disabled === true;
    const nextDisabled = !currentlyDisabled;

    if (nextDisabled) {
      setPendingDisableModelId(modelId);
      return;
    }

    void applyModelSwitch(modelId, false);
  };

  const handleConfirmDisableModel = async () => {
    const modelId = pendingDisableModelId;
    setPendingDisableModelId(null);
    if (!modelId) return;
    await applyModelSwitch(modelId, true);
  };

  const handleRefreshHealth = async () => {
    onTrackAction('refreshAiGatewayHealth');
    await loadGatewayState(true);
  };

  const handleReconcileKeys = async () => {
    if (reconcileDisabled) return;
    setReconcileDialogOpen(false);
    setReconciling(true);
    try {
      let summary;
      try {
        summary = await aiPort.reconcileAiKeys();
      } catch {
        toast.error('Could not reconcile AI keys. Please try again.');
        return;
      }

      const readGeneration = ++writeGeneration.current;
      onTrackAction('reconcileAiKeys', {
        added: summary.added,
        updated: summary.updated,
        removed: summary.removed,
        total: summary.total,
      });
      logAuditEvent(
        {
          action: 'UPDATE',
          target: 'ai_gateway_keys',
          targetId: 'reconcile',
          details: {
            added: summary.added,
            updated: summary.updated,
            removed: summary.removed,
            total: summary.total,
          },
        },
        authContext,
      );
      toast.success(
        `Reconciled AI keys: ${summary.added} added, ${summary.updated} updated, ${summary.removed} removed (${summary.total} total).`,
      );

      const [keysResult, healthResult] = await Promise.allSettled([
        onKeysReconciled(),
        aiPort.getAiGatewayHealth(),
      ]);
      if (
        healthResult.status === 'fulfilled' &&
        readGeneration === writeGeneration.current
      ) {
        setHealth(healthResult.value);
        setSwitches(healthResult.value.switches);
        setLoadError(null);
      }
      if (keysResult.status === 'rejected' || healthResult.status === 'rejected') {
        toast.warning(
          'AI keys were reconciled, but the panel could not refresh. Reload this page to see the latest state.',
        );
      }
    } finally {
      setReconciling(false);
    }
  };

  const pendingModelMeta = pendingDisableModelId
    ? MODEL_DISPLAY_META[pendingDisableModelId]
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      {/* Model Switches Sheet */}
      <section className="admin-sheet" aria-labelledby="ai-gateway-switches-heading">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.85rem',
            flexWrap: 'wrap',
            marginBottom: '0.9rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <IconShieldCheck size={20} style={{ color: 'var(--admin-accent, #3f6a58)' }} aria-hidden="true" />
            <h2
              id="ai-gateway-switches-heading"
              style={{
                margin: 0,
                fontFamily: 'var(--admin-serif, Georgia, serif)',
                fontWeight: 400,
                fontSize: '1.2rem',
                color: 'var(--admin-heading, #384a3b)',
              }}
            >
              AI Gateway Model Switches
            </h2>
            <AdminStatusPill tone="info" label="Worker DO/KV authority" />
          </div>

          <Button
            variant="outline"
            size="sm"
            style={{ minHeight: '44px' }}
            onClick={() => {
              setReconcileDialogOpen(true);
              onTrackAction('openAiKeyReconcileConfirmation');
            }}
            disabled={reconcileDisabled}
          >
            <IconRefresh size={16} aria-hidden="true" />
            <span>{reconciling ? 'Reconciling Keys…' : 'Reconcile Keys'}</span>
          </Button>
        </div>

        <p
          style={{
            margin: '0 0 1rem',
            fontSize: '0.82rem',
            color: 'var(--admin-muted, #63685e)',
            padding: '0.65rem 0.85rem',
            borderRadius: '8px',
            background: 'var(--admin-canvas, #faf8f3)',
            border: '1px solid var(--admin-border, #e7e3d8)',
          }}
        >
          Cloudflare Worker DO/KV (<code>thcs-gemma</code>) is authoritative for gateway routing
          and API key pools. Legacy bypass routes and direct browser key paths are retired.
        </p>

        {loading ? (
          <AdminStateBlock variant="loading" compact title="Loading AI gateway model switches…" />
        ) : loadError && !switches ? (
          <AdminStateBlock
            variant="error"
            compact
            title="Could not load AI gateway controls"
            detail={loadError}
            onRetry={() => void loadGatewayState(true)}
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {MODEL_IDS.map((modelId) => {
              const meta = MODEL_DISPLAY_META[modelId];
              const isDisabled = switches?.[modelId]?.disabled === true;
              const isEnabled = !isDisabled;
              const isBusy = togglingModelId === modelId;

              return (
                <div
                  key={modelId}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '1rem',
                    flexWrap: 'wrap',
                    padding: '0.9rem 1rem',
                    borderRadius: '10px',
                    background: 'var(--admin-canvas, #faf8f3)',
                    border: '1px solid var(--admin-border, #e7e3d8)',
                  }}
                >
                  <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.55rem',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span
                        style={{
                          fontWeight: 600,
                          color: 'var(--admin-ink, #2f3831)',
                          fontSize: '0.92rem',
                        }}
                      >
                        {meta.label}
                      </span>
                      <AdminStatusPill
                        tone={isEnabled ? 'healthy' : 'neutral'}
                        label={isEnabled ? 'Enabled' : 'Disabled'}
                      />
                    </div>
                    <div
                      style={{
                        fontSize: '0.8rem',
                        color: 'var(--admin-muted, #63685e)',
                        marginTop: '0.25rem',
                        overflowWrap: 'anywhere',
                      }}
                    >
                      <code style={{ fontFamily: 'var(--admin-mono, monospace)' }}>{modelId}</code> ·{' '}
                      {meta.providerLabel} · {meta.roleSummary}
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={isEnabled}
                    aria-label={`Toggle ${meta.label} (${modelId})`}
                    disabled={isBusy || togglingModelId !== null}
                    onClick={() => handleToggleModel(modelId)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.45rem',
                      minHeight: '44px',
                      minWidth: '88px',
                      padding: '0.45rem 0.85rem',
                      borderRadius: '8px',
                      border: `1px solid ${
                        isEnabled
                          ? 'var(--admin-accent, #3f6a58)'
                          : 'var(--admin-border-strong, #d7d3c6)'
                      }`,
                      background: isEnabled
                        ? 'var(--admin-accent-soft, #e7f0e4)'
                        : 'var(--admin-surface, #fffefa)',
                      color: isEnabled
                        ? 'var(--admin-section-ink, #263d31)'
                        : 'var(--admin-muted, #63685e)',
                      fontWeight: 600,
                      fontSize: '0.84rem',
                      cursor: isBusy || togglingModelId !== null ? 'not-allowed' : 'pointer',
                      opacity: isBusy ? 0.65 : 1,
                      flexShrink: 0,
                    }}
                  >
                    {isEnabled ? (
                      <IconToggleRight size={20} aria-hidden="true" />
                    ) : (
                      <IconToggleLeft size={20} aria-hidden="true" />
                    )}
                    <span>{isBusy ? 'Updating…' : isEnabled ? 'On' : 'Off'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Gateway Health Sheet */}
      <section className="admin-sheet" aria-labelledby="ai-gateway-health-heading">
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
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <IconActivity size={20} style={{ color: 'var(--admin-accent, #3f6a58)' }} aria-hidden="true" />
            <h2
              id="ai-gateway-health-heading"
              style={{
                margin: 0,
                fontFamily: 'var(--admin-serif, Georgia, serif)',
                fontWeight: 400,
                fontSize: '1.2rem',
                color: 'var(--admin-heading, #384a3b)',
              }}
            >
              AI Gateway Health
            </h2>
          </div>

          <Button
            variant="outline"
            size="sm"
            style={{ minHeight: '44px' }}
            onClick={() => void handleRefreshHealth()}
            disabled={loading || refreshing}
          >
            <IconRefresh size={16} aria-hidden="true" />
            <span>{refreshing ? 'Refreshing…' : 'Refresh Health'}</span>
          </Button>
        </div>

        {loading ? (
          <AdminStateBlock variant="loading" compact title="Loading AI gateway health…" />
        ) : loadError && !health ? (
          <AdminStateBlock
            variant="error"
            compact
            title="Gateway health unavailable"
            detail={loadError}
            onRetry={() => void handleRefreshHealth()}
          />
        ) : health ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <dl className="admin-kv-grid">
              <div>
                <dt>Gemini Keys</dt>
                <dd style={{ fontWeight: 600 }}>
                  {health.keys.gemini.active} / {health.keys.gemini.total} active
                </dd>
              </div>
              <div>
                <dt>Groq Keys</dt>
                <dd style={{ fontWeight: 600 }}>
                  {health.keys.groq.active} / {health.keys.groq.total} active
                </dd>
              </div>
              <div>
                <dt>Active Pool Entries</dt>
                <dd style={{ fontWeight: 600 }}>{health.pools.length}</dd>
              </div>
            </dl>

            {health.pools.length === 0 ? (
              <AdminStateBlock
                variant="empty"
                compact
                title="No model pools have recorded activity yet."
              />
            ) : (
              <AdminLedgerTable label="AI gateway pool telemetry">
                <table style={{ minWidth: '620px' }}>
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
                    {health.pools.map((pool) => {
                      const isCoolingDown = pool.cooldownRemainingSeconds > 0;
                      const statusText = formatCooldownStatus(
                        pool.cooldownRemainingSeconds,
                        pool.cooldownReason,
                      );
                      return (
                        <tr key={`${pool.provider}:${pool.keyId}:${pool.model}`}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{pool.model}</div>
                            <div style={{ fontSize: '0.76rem', color: 'var(--admin-muted, #63685e)' }}>
                              {pool.provider}
                            </div>
                          </td>
                          <td style={{ fontFamily: 'var(--admin-mono, monospace)', fontSize: '0.82rem' }}>
                            {pool.keyId}
                          </td>
                          <td style={{ fontWeight: 600 }}>{pool.requestsThisMinute}</td>
                          <td style={{ fontWeight: 600 }}>{pool.requestsToday}</td>
                          <td>
                            <AdminStatusPill
                              tone={isCoolingDown ? 'warning' : 'healthy'}
                              label={statusText}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </AdminLedgerTable>
            )}
          </div>
        ) : null}
      </section>

      {/* Tier-1 Model Disable Confirmation */}
      <AdminDangerConfirmDialog
        opened={pendingDisableModelId !== null}
        onClose={() => setPendingDisableModelId(null)}
        onConfirm={handleConfirmDisableModel}
        tier="standard"
        tone="warning"
        title="Disable AI gateway model"
        description="Traffic routed to this model will fall back to remaining enabled models in the gateway."
        impactItems={
          pendingDisableModelId && pendingModelMeta
            ? [
                { label: 'Model', value: pendingModelMeta.label, tone: 'warning' },
                { label: 'Model ID', value: pendingDisableModelId, tone: 'neutral' },
                { label: 'Provider', value: pendingModelMeta.providerLabel, tone: 'neutral' },
                { label: 'Role', value: pendingModelMeta.roleSummary, tone: 'neutral' },
              ]
            : undefined
        }
        confirmLabel="Disable model"
        safetyNotice="This change takes effect immediately in Worker DO/KV and is logged to /audit_logs."
        busy={togglingModelId !== null}
      />

      {/* Tier-2 Reconcile Keys Confirmation */}
      <AdminDangerConfirmDialog
        opened={reconcileDialogOpen}
        onClose={() => {
          setReconcileDialogOpen(false);
          onTrackAction('cancelAiKeyReconcile');
        }}
        onConfirm={handleReconcileKeys}
        tier="high-impact"
        tone="danger"
        title="Reconcile AI gateway keys"
        description="Use only for post-rollback recovery. Wait about 60 seconds for KV propagation to settle and ensure no key edits are in progress. Reconciliation removes keys that are missing from KV."
        impactItems={[
          { label: 'Authority', value: 'Cloudflare Worker DO/KV (thcs-gemma)', tone: 'warning' },
          { label: 'Risk', value: 'Removes keys absent from KV snapshot', tone: 'danger' },
        ]}
        confirmationPhrase="RECONCILE KEYS"
        confirmLabel="Confirm reconciliation"
        safetyNotice="This reconciliation run is recorded in /audit_logs."
        busy={reconciling}
        busyMessage="Reconciling AI keys…"
      />
    </div>
  );
};

export default AiGatewayControlsPanel;

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  IconActivity,
  IconAlertCircle,
  IconCheck,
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
import { Button, Card, toast } from '../modern';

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

function formatCooldownStatus(cooldownRemainingSeconds: number, cooldownReason: string | null): string {
  if (cooldownRemainingSeconds <= 0) {
    return 'Healthy';
  }
  const reasonLabel = cooldownReason ? ` (${cooldownReason})` : '';
  return `Cooldown: ${cooldownRemainingSeconds}s${reasonLabel}`;
}

export const AiGatewayControlsPanel: React.FC<AiGatewayControlsPanelProps> = ({
  onKeysReconciled,
  onTrackAction,
}) => {
  const [switches, setSwitches] = useState<ModelSwitchesMap | null>(null);
  const [health, setHealth] = useState<AiGatewayHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [togglingModelId, setTogglingModelId] = useState<ModelId | null>(null);
  const [confirmingReconcile, setConfirmingReconcile] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const writeGeneration = useRef(0);
  const reconcileButton = useRef<HTMLButtonElement>(null);
  const confirmationId = useId();
  const reconcileDisabled = loading || refreshing || togglingModelId !== null || reconciling;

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
      const message = error instanceof Error ? error.message : 'AI gateway status unavailable.';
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

  const handleToggleModel = async (modelId: ModelId) => {
    if (!switches || togglingModelId !== null) return;
    const currentlyDisabled = switches[modelId]?.disabled === true;
    const nextDisabled = !currentlyDisabled;

    setTogglingModelId(modelId);
    try {
      const updatedSwitches = await aiPort.setAiModelSwitch(modelId, nextDisabled);
      writeGeneration.current += 1;
      setSwitches(updatedSwitches);
      setHealth((prev) => (prev ? { ...prev, switches: updatedSwitches } : prev));
      onTrackAction('toggleAiModelSwitch', { modelId, disabled: nextDisabled });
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

  const handleRefreshHealth = async () => {
    onTrackAction('refreshAiGatewayHealth');
    await loadGatewayState(true);
  };

  const handleCancelReconcile = () => {
    setConfirmingReconcile(false);
    onTrackAction('cancelAiKeyReconcile');
    reconcileButton.current?.focus();
  };

  const handleReconcileKeys = async () => {
    if (!confirmingReconcile || reconcileDisabled) return;
    setConfirmingReconcile(false);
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
      toast.success(
        `Reconciled AI keys: ${summary.added} added, ${summary.updated} updated, ${summary.removed} removed (${summary.total} total).`,
      );

      const [keysResult, healthResult] = await Promise.allSettled([
        onKeysReconciled(),
        aiPort.getAiGatewayHealth(),
      ]);
      if (healthResult.status === 'fulfilled' && readGeneration === writeGeneration.current) {
        setHealth(healthResult.value);
        setSwitches(healthResult.value.switches);
        setLoadError(null);
      }
      if (keysResult.status === 'rejected' || healthResult.status === 'rejected') {
        toast.warning('AI keys were reconciled, but the panel could not refresh. Reload this page to see the latest state.');
      }
    } finally {
      setReconciling(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', marginBottom: '1.5rem' }}>
      {/* Model Switches Card */}
      <Card variant="glass" style={{ padding: '1.5rem' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            flexWrap: 'wrap',
            marginBottom: '1rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                background: 'rgba(139, 92, 246, 0.12)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#7c3aed',
              }}
            >
              <IconShieldCheck size={20} />
            </div>
            <div>
              <h2 style={{ fontSize: '1.1rem', fontWeight: 600, color: '#1e293b', margin: 0 }}>
                AI Gateway Model Switches
              </h2>
              <p style={{ fontSize: '0.8rem', color: '#64748b', margin: 0 }}>
                Temporarily disable or re-enable individual gateway models without redeploying
              </p>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            ref={reconcileButton}
            aria-controls={confirmationId}
            aria-expanded={confirmingReconcile}
            onClick={() => {
              if (confirmingReconcile) {
                handleCancelReconcile();
              } else {
                setConfirmingReconcile(true);
                onTrackAction('openAiKeyReconcileConfirmation');
              }
            }}
            disabled={reconcileDisabled}
          >
            <IconRefresh
              size={15}
              style={reconciling ? { animation: 'spin 1s linear infinite' } : undefined}
            />
            {reconciling ? 'Reconciling Keys…' : 'Reconcile Keys'}
          </Button>
        </div>

        <div id={confirmationId} hidden={!confirmingReconcile} style={{ marginBottom: '1rem' }}>
          <p id={`${confirmationId}-warning`} style={{ margin: '0 0 0.75rem' }}>
            Use this only for post-rollback recovery. Wait about 60 seconds for KV propagation to settle
            and make sure no key edits are in progress. Reconciliation can remove keys that are missing from KV.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            <Button variant="outline" size="sm" onClick={handleCancelReconcile}>Cancel</Button>
            <Button
              variant="warning"
              size="sm"
              aria-describedby={`${confirmationId}-warning`}
              disabled={reconcileDisabled}
              onClick={() => void handleReconcileKeys()}
              style={{ color: '#2a1208' }}
            >
              Confirm Reconciliation
            </Button>
          </div>
        </div>

        {loading ? (
          <p role="status" style={{ color: '#64748b', fontSize: '0.875rem', margin: '0.5rem 0' }}>
            Loading AI gateway model switches…
          </p>
        ) : loadError && !switches ? (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.75rem 1rem',
              borderRadius: '10px',
              background: 'rgba(239, 68, 68, 0.08)',
              border: '1px solid rgba(239, 68, 68, 0.2)',
              color: '#b91c1c',
              fontSize: '0.875rem',
            }}
          >
            <IconAlertCircle size={16} />
            <span>Could not load AI gateway controls: {loadError}</span>
          </div>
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
                    padding: '0.9rem 1rem',
                    borderRadius: '12px',
                    background: isEnabled
                      ? 'rgba(16, 185, 129, 0.05)'
                      : 'rgba(148, 163, 184, 0.08)',
                    border: `1px solid ${
                      isEnabled
                        ? 'rgba(16, 185, 129, 0.22)'
                        : 'rgba(148, 163, 184, 0.28)'
                    }`,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 600, color: '#1e293b', fontSize: '0.9375rem' }}>
                        {meta.label}
                      </span>
                      <span
                        style={{
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          padding: '0.15rem 0.5rem',
                          borderRadius: '999px',
                          background: isEnabled ? 'rgba(16, 185, 129, 0.14)' : 'rgba(100, 116, 139, 0.16)',
                          color: isEnabled ? '#047857' : '#475569',
                        }}
                      >
                        {isEnabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '0.2rem' }}>
                      <code style={{ fontFamily: 'monospace' }}>{modelId}</code> · {meta.providerLabel} · {meta.roleSummary}
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={isEnabled}
                    aria-label={`Toggle ${meta.label} (${modelId})`}
                    disabled={isBusy || togglingModelId !== null}
                    onClick={() => void handleToggleModel(modelId)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.4rem',
                      padding: '0.45rem 0.75rem',
                      borderRadius: '8px',
                      border: `1px solid ${isEnabled ? 'rgba(16, 185, 129, 0.35)' : 'rgba(148, 163, 184, 0.4)'}`,
                      background: isEnabled ? 'rgba(16, 185, 129, 0.12)' : 'rgba(241, 245, 249, 0.9)',
                      color: isEnabled ? '#047857' : '#475569',
                      fontWeight: 600,
                      fontSize: '0.8125rem',
                      cursor: isBusy || togglingModelId !== null ? 'not-allowed' : 'pointer',
                      opacity: isBusy ? 0.65 : 1,
                      flexShrink: 0,
                    }}
                  >
                    {isEnabled ? <IconToggleRight size={20} /> : <IconToggleLeft size={20} />}
                    <span>{isBusy ? 'Updating…' : isEnabled ? 'On' : 'Off'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Gateway Health Card */}
      <Card variant="glass" style={{ padding: '1.5rem' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            flexWrap: 'wrap',
            marginBottom: '1rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '10px',
                background: 'rgba(14, 165, 233, 0.12)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#0284c7',
              }}
            >
              <IconActivity size={20} />
            </div>
            <div>
              <h2 style={{ fontSize: '1.1rem', fontWeight: 600, color: '#1e293b', margin: 0 }}>
                AI Gateway Health
              </h2>
              <p style={{ fontSize: '0.8rem', color: '#64748b', margin: 0 }}>
                Live key pool counts, quota usage, and active cooldown status
              </p>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleRefreshHealth()}
            disabled={loading || refreshing}
          >
            <IconRefresh
              size={15}
              style={refreshing ? { animation: 'spin 1s linear infinite' } : undefined}
            />
            {refreshing ? 'Refreshing…' : 'Refresh Health'}
          </Button>
        </div>

        {loading ? (
          <p role="status" style={{ color: '#64748b', fontSize: '0.875rem', margin: '0.5rem 0' }}>
            Loading AI gateway health…
          </p>
        ) : loadError && !health ? (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.75rem 1rem',
              borderRadius: '10px',
              background: 'rgba(239, 68, 68, 0.08)',
              border: '1px solid rgba(239, 68, 68, 0.2)',
              color: '#b91c1c',
              fontSize: '0.875rem',
            }}
          >
            <IconAlertCircle size={16} />
            <span>Gateway health unavailable: {loadError}</span>
          </div>
        ) : health ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* Provider key count summary */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                gap: '0.75rem',
              }}
            >
              <div
                style={{
                  padding: '0.85rem 1rem',
                  borderRadius: '10px',
                  background: 'rgba(99, 102, 241, 0.06)',
                  border: '1px solid rgba(99, 102, 241, 0.18)',
                }}
              >
                <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#4f46e5' }}>
                  Gemini Keys
                </div>
                <div style={{ fontSize: '1.125rem', fontWeight: 700, color: '#1e293b', marginTop: '0.2rem' }}>
                  {health.keys.gemini.active} / {health.keys.gemini.total} active
                </div>
              </div>
              <div
                style={{
                  padding: '0.85rem 1rem',
                  borderRadius: '10px',
                  background: 'rgba(16, 185, 129, 0.06)',
                  border: '1px solid rgba(16, 185, 129, 0.18)',
                }}
              >
                <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#059669' }}>
                  Groq Keys
                </div>
                <div style={{ fontSize: '1.125rem', fontWeight: 700, color: '#1e293b', marginTop: '0.2rem' }}>
                  {health.keys.groq.active} / {health.keys.groq.total} active
                </div>
              </div>
            </div>

            {/* Pool activity list */}
            {health.pools.length === 0 ? (
              <p
                style={{
                  color: '#64748b',
                  fontSize: '0.875rem',
                  textAlign: 'center',
                  padding: '1.25rem',
                  margin: 0,
                  borderRadius: '10px',
                  background: 'rgba(148, 163, 184, 0.06)',
                  border: '1px dashed rgba(148, 163, 184, 0.35)',
                }}
              >
                No model pools have recorded activity yet.
              </p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '0.8125rem',
                  }}
                >
                  <thead>
                    <tr style={{ borderBottom: '1px solid rgba(203, 213, 225, 0.7)', textAlign: 'left', color: '#475569' }}>
                      <th style={{ padding: '0.5rem 0.6rem' }}>Provider / Model</th>
                      <th style={{ padding: '0.5rem 0.6rem' }}>Pool Key</th>
                      <th style={{ padding: '0.5rem 0.6rem' }}>Req / Min</th>
                      <th style={{ padding: '0.5rem 0.6rem' }}>Req / Day</th>
                      <th style={{ padding: '0.5rem 0.6rem' }}>Status</th>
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
                        <tr
                          key={`${pool.provider}:${pool.keyId}:${pool.model}`}
                          style={{ borderBottom: '1px solid rgba(226, 232, 240, 0.7)' }}
                        >
                          <td style={{ padding: '0.6rem', color: '#1e293b', fontWeight: 500 }}>
                            <div>{pool.model}</div>
                            <div style={{ fontSize: '0.72rem', color: '#64748b' }}>{pool.provider}</div>
                          </td>
                          <td style={{ padding: '0.6rem', fontFamily: 'monospace', color: '#475569' }}>
                            {pool.keyId}
                          </td>
                          <td style={{ padding: '0.6rem', color: '#1e293b', fontWeight: 600 }}>
                            {pool.requestsThisMinute}
                          </td>
                          <td style={{ padding: '0.6rem', color: '#1e293b', fontWeight: 600 }}>
                            {pool.requestsToday}
                          </td>
                          <td style={{ padding: '0.6rem' }}>
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '0.3rem',
                                padding: '0.2rem 0.55rem',
                                borderRadius: '999px',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                                background: isCoolingDown
                                  ? 'rgba(245, 158, 11, 0.14)'
                                  : 'rgba(16, 185, 129, 0.14)',
                                color: isCoolingDown ? '#b45309' : '#047857',
                              }}
                            >
                              {!isCoolingDown && <IconCheck size={13} />}
                              {statusText}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </Card>
    </div>
  );
};

export default AiGatewayControlsPanel;

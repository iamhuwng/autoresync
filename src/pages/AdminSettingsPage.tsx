/**
 * AdminSettingsPage
 * 
 * Super admin settings page for managing API keys and system configuration.
 * 
 * Route: /admin/settings
 * Allowed Roles: super_admin only
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { get, onValue, ref, remove as removeDb, set, update as updateDb } from 'firebase/database';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { AdminTagManager } from '../components/admin/AdminTagManager';
import { AiGatewayControlsPanel } from '../components/admin/AiGatewayControlsPanel';
import { TestTypeAdminPanel } from '../components/admin/TestTypeAdminPanel';
import { PublicBookReviewPanel } from '../components/admin/PublicBookReviewPanel';
import { AdminLayout } from '../components/navigation';
import { Card, Button, Input, toast } from '../components/modern';
import {
    IconKey,
    IconPlus,
    IconTrash,
    IconCheck,
    IconX,
    IconAlertCircle,
    IconRefresh,
    IconEye,
    IconEyeOff,
} from '@tabler/icons-react';
import {
    type AIProvider,
    type APIKeyEntry,
    type APIKeysConfig,
    getAPIKeys,
    addAPIKey,
    updateAPIKey,
    deleteAPIKey,
    subscribeToAPIKeys,
} from '../services/api-keys.service';
import { database } from '../services/firebase';
import { reportingService } from '../services/reportingService';
import {
    DEFAULT_MATERIAL_TEST_TYPES,
    createMaterialTestTypeConfigRepository,
} from '../services/materialCatalog/testTypeConfig.service';
import { createMaterialBooksRepository } from '../services/materialCatalog/materialBooks.service';
import { refreshPublicBookReadiness } from '../services/materialCatalog/publicBookReadiness.client';
import { resolveBookDeliveryWorkerOrigin } from '../services/book-delivery/bookDelivery.browser';
import AIMaintenanceBanner from '../components/ai/AIMaintenanceBanner';
import { ExternalAudioImpactCounts } from '../components/external-audio/ExternalAudioStorage';
import { ExternalConnectionManagePanel } from '../components/notifications/external';
import { externalNotificationClient } from '../services/externalNotifications';
import { createExternalAudioClient, externalAudioHealth, resolveExternalAudioOrigin, type AdminAudioConnection, type ExternalAudioImpact } from '../services/externalAudioClient';

// ============================================================================
// Types
// ============================================================================

interface KeyCardProps {
    entry: APIKeyEntry;
    onToggle: (id: string, isActive: boolean) => void;
    onDelete: (id: string) => void;
}

interface AddKeyModalProps {
    isOpen: boolean;
    provider: AIProvider | null;
    onClose: () => void;
    onAdd: (provider: AIProvider, label: string, key: string) => Promise<void>;
}

interface ReportingSettingsSectionProps {
    onOpenReports: () => void;
    onTrackAction: (actionName: string, metadata?: Record<string, unknown>) => void;
}

type ReportingMode = 'full' | 'errors-only' | 'off';

interface ReportingCategories {
    errors: boolean;
    events: boolean;
    performance: boolean;
    diagnostics: boolean;
}

type AdminSettingsSection = 'api_keys' | 'tags' | 'reporting' | 'test_types' | 'public_book_reviews' | 'external_audio' | 'external_notifications';

const ExternalAudioHealthSection: React.FC<{
    user: NonNullable<ReturnType<typeof useAuth>['user']>;
    track: (action: string, metadata?: Record<string, unknown>) => void;
}> = ({ user, track }) => {
    const [rows, setRows] = useState<AdminAudioConnection[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [impact, setImpact] = useState<Record<string, ExternalAudioImpact | 'checking' | 'unavailable'>>({});
    const client = useMemo(() => {
        const origin = resolveExternalAudioOrigin({ role: 'super_admin' })
            ?? (import.meta.env.VITE_R2_UPLOAD_WORKER_URL as string | undefined);
        return origin ? createExternalAudioClient(origin, () => user.getIdToken()) : null;
    }, [user]);
    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            if (!client) throw new Error('External audio health is unavailable.');
            const result = await client.adminHealth();
            const order = { active: 0, archived: 1, revoked: 2 };
            setRows(result.connections.sort((a, b) => order[a.state] - order[b.state] || b.checkedAt - a.checkedAt));
        } catch { setError('External audio health is unavailable.'); }
        finally { setLoading(false); }
    }, [client]);
    useEffect(() => { void load(); }, [load]);

    async function loadImpact(row: AdminAudioConnection) {
        track('viewExternalAudioAdminImpact');
        setImpact((current) => ({ ...current, [row.id]: 'checking' }));
        try {
            if (!client) throw new Error('External audio health is unavailable.');
            const counts = await client.adminImpact(row.ownerId, row.id);
            setImpact((current) => ({ ...current, [row.id]: counts }));
        } catch {
            setImpact((current) => ({ ...current, [row.id]: 'unavailable' }));
        }
    }

    return <Card variant="glass" style={{ padding: '1.5rem' }}>
        <div className="external-audio-row">
            <h2 style={{ fontSize: '1.1rem', fontWeight: 600, margin: 0 }}>External audio source health</h2>
            <Button variant="outline" onClick={() => {
                track('refreshExternalAudioHealth');
                void load();
            }} disabled={loading}>Refresh health</Button>
        </div>
        {error && <p role="alert">{error}</p>}
        {loading && <p role="status">Checking source health…</p>}
        {!loading && !error && rows.length === 0 && <p>No connected external audio sources.</p>}
        {rows.length > 0 && <>
            {(['active', 'archived'] as const).map((group) => {
                const groupRows = rows.filter((row) => group === 'active' ? row.state === 'active' : row.state !== 'active');
                if (groupRows.length === 0) return null;
                return <section key={group} aria-labelledby={`external-audio-${group}-heading`} style={{ marginTop: 20 }}>
                    <div className="external-audio-row">
                        <h3 id={`external-audio-${group}-heading`} style={{ margin: 0, fontSize: '0.95rem' }}>{group === 'active' ? 'Active sources' : 'Archived sources'}</h3>
                        <span className="external-audio-state" aria-label={`${groupRows.length} ${group} sources`}>{groupRows.length}</span>
                    </div>
                    <ul className="external-audio-list" aria-label={`${group === 'active' ? 'Active' : 'Archived'} audio source health`} style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
                        {groupRows.map((row) => {
                            const counts = impact[row.id];
                            return <li key={row.id} className="external-audio-connection" style={{ padding: 14, border: '1px solid #d8dfe1', borderRadius: 8, background: '#fff' }}>
                                <div className="external-audio-row">
                                    <strong className="external-audio-filename">{row.bucketName} · {row.prefix || 'Whole bucket'}</strong>
                                    <span className="external-audio-state" data-state={row.state} style={{ padding: '3px 8px', borderRadius: 999, background: row.state === 'active' ? '#e8f7ee' : '#f1f4f6', color: row.state === 'active' ? '#176b3a' : '#586064', fontSize: '0.75rem', fontWeight: 700 }}>{row.state === 'active' ? 'Active' : row.state === 'revoked' ? 'Revoked' : 'Archived'}</span>
                                </div>
                                <p>Owner {row.ownerId}</p>
                                <p>{externalAudioHealth(row.health)}</p>
                                <p className="external-audio-hint">Last successful check {row.lastSuccessfulAt !== undefined
                                    ? new Date(row.lastSuccessfulAt).toLocaleString() : 'unavailable'}</p>
                                <div><Button variant="outline" size="sm" disabled={counts === 'checking'} onClick={() => void loadImpact(row)}>
                                    {counts === 'checking' ? 'Checking linked use…' : 'Check linked use'}
                                </Button></div>
                                {counts === 'unavailable' && <p role="alert">Could not check linked use. Try again.</p>}
                                {counts && typeof counts !== 'string' && <ExternalAudioImpactCounts counts={counts} />}
                            </li>;
                        })}
                    </ul>
                </section>;
            })}
        </>}
    </Card>;
};

// ============================================================================
// Sub-components
// ============================================================================

const KeyCard: React.FC<KeyCardProps> = ({ entry, onToggle, onDelete }) => {
    const [confirmDelete, setConfirmDelete] = useState(false);

    const formatDate = (timestamp: number) => {
        return new Date(timestamp).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        });
    };

    return (
        <div
            style={{
                display: 'flex',
                alignItems: 'center',
                gap: '1rem',
                padding: '1rem',
                background: entry.isActive ? 'rgba(16, 185, 129, 0.05)' : 'rgba(148, 163, 184, 0.05)',
                borderRadius: '12px',
                border: `1px solid ${entry.isActive ? 'rgba(16, 185, 129, 0.2)' : 'rgba(148, 163, 184, 0.2)'}`,
                transition: 'all 0.2s ease',
            }}
        >
            {/* Status Indicator */}
            <div
                style={{
                    width: '12px',
                    height: '12px',
                    borderRadius: '50%',
                    background: entry.isActive ? '#10b981' : '#94a3b8',
                    flexShrink: 0,
                }}
                title={entry.isActive ? 'Active' : 'Inactive'}
            />

            {/* Key Info */}
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.25rem' }}>
                    <span style={{ fontWeight: '600', color: '#1e293b' }}>{entry.label}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', fontSize: '0.8rem', color: '#64748b' }}>
                    <span style={{ fontFamily: 'monospace' }}>{entry.keyPreview}</span>
                    {entry.createdAt && <span>Added {formatDate(entry.createdAt)}</span>}
                </div>
            </div>

            {/* Actions */}
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button
                        onClick={() => onToggle(entry.id, !entry.isActive)}
                        style={{
                            padding: '0.5rem',
                            background: 'transparent',
                            border: 'none',
                            cursor: 'pointer',
                            borderRadius: '8px',
                            color: entry.isActive ? '#10b981' : '#94a3b8',
                            transition: 'all 0.2s',
                        }}
                        title={entry.isActive ? 'Deactivate' : 'Activate'}
                    >
                        {entry.isActive ? <IconEye size={18} /> : <IconEyeOff size={18} />}
                    </button>

                    {confirmDelete ? (
                        <div style={{ display: 'flex', gap: '0.25rem' }}>
                            <button
                                onClick={() => {
                                    onDelete(entry.id);
                                    setConfirmDelete(false);
                                }}
                                style={{
                                    padding: '0.5rem',
                                    background: '#ef4444',
                                    border: 'none',
                                    cursor: 'pointer',
                                    borderRadius: '8px',
                                    color: 'white',
                                }}
                                title="Confirm Delete"
                            >
                                <IconCheck size={16} />
                            </button>
                            <button
                                onClick={() => setConfirmDelete(false)}
                                style={{
                                    padding: '0.5rem',
                                    background: '#94a3b8',
                                    border: 'none',
                                    cursor: 'pointer',
                                    borderRadius: '8px',
                                    color: 'white',
                                }}
                                title="Cancel"
                            >
                                <IconX size={16} />
                            </button>
                        </div>
                    ) : (
                        <button
                            onClick={() => setConfirmDelete(true)}
                            style={{
                                padding: '0.5rem',
                                background: 'transparent',
                                border: 'none',
                                cursor: 'pointer',
                                borderRadius: '8px',
                                color: '#ef4444',
                                transition: 'all 0.2s',
                            }}
                            title="Delete"
                        >
                            <IconTrash size={18} />
                        </button>
                    )}
                </div>
        </div>
    );
};

const AddKeyModal: React.FC<AddKeyModalProps> = ({ isOpen, provider, onClose, onAdd }) => {
    const [label, setLabel] = useState('');
    const [apiKey, setApiKey] = useState('');
    const [showKey, setShowKey] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (isOpen) {
            setLabel('');
            setApiKey('');
            setShowKey(false);
            setError('');
        }
    }, [isOpen]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!provider || !label.trim() || !apiKey.trim()) {
            setError('Please fill in all fields');
            return;
        }

        setLoading(true);
        setError('');

        try {
            await onAdd(provider, label.trim(), apiKey.trim());
            onClose();
        } catch (err) {
            console.error('[AdminSettings] Key save failed:', err);
        } finally {
            setLoading(false);
        }
    };

    if (!isOpen || !provider) return null;

    const providerInfo = {
        gemini: {
            name: 'Google Gemini',
            color: '#6366f1',
            placeholder: 'AIza...',
        },
        groq: {
            name: 'Groq',
            color: '#10b981',
            placeholder: 'gsk_...',
        },
    };

    const info = providerInfo[provider];

    return (
        <div
            style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0, 0, 0, 0.5)',
                backdropFilter: 'blur(4px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 9999,
            }}
            onClick={onClose}
        >
            <div
                style={{
                    background: 'white',
                    borderRadius: '16px',
                    padding: '2rem',
                    width: '100%',
                    maxWidth: '480px',
                    margin: '1rem',
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                }}
                onClick={(e) => e.stopPropagation()}
            >
                <h2 style={{ fontSize: '1.25rem', fontWeight: '700', color: '#1e293b', marginBottom: '1.5rem' }}>
                    Add {info.name} API Key
                </h2>

                <form onSubmit={handleSubmit}>
                    <div style={{ marginBottom: '1rem' }}>
                        <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: '500', color: '#475569', marginBottom: '0.5rem' }}>
                            Label
                        </label>
                        <Input
                            type="text"
                            value={label}
                            onChange={(e) => setLabel(e.target.value)}
                            placeholder="e.g., Production Key 1"
                            style={{ width: '100%' }}
                        />
                    </div>

                    <div style={{ marginBottom: '1.5rem' }}>
                        <label style={{ display: 'block', fontSize: '0.875rem', fontWeight: '500', color: '#475569', marginBottom: '0.5rem' }}>
                            API Key
                        </label>
                        <div style={{ position: 'relative' }}>
                            <Input
                                type={showKey ? 'text' : 'password'}
                                value={apiKey}
                                onChange={(e) => setApiKey(e.target.value)}
                                placeholder={info.placeholder}
                                style={{ width: '100%', paddingRight: '3rem' }}
                            />
                            <button
                                type="button"
                                onClick={() => setShowKey(!showKey)}
                                style={{
                                    position: 'absolute',
                                    right: '0.75rem',
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    background: 'transparent',
                                    border: 'none',
                                    cursor: 'pointer',
                                    color: '#64748b',
                                }}
                            >
                                {showKey ? <IconEyeOff size={18} /> : <IconEye size={18} />}
                            </button>
                        </div>
                    </div>

                    {error && (
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.5rem',
                                padding: '0.75rem',
                                background: 'rgba(239, 68, 68, 0.1)',
                                borderRadius: '8px',
                                marginBottom: '1rem',
                                color: '#ef4444',
                                fontSize: '0.875rem',
                            }}
                        >
                            <IconAlertCircle size={16} />
                            {error}
                        </div>
                    )}

                    <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                        <Button variant="glass" onClick={onClose} disabled={loading}>
                            Cancel
                        </Button>
                        <Button
                            variant="primary"
                            type="submit"
                            disabled={loading || !label.trim() || !apiKey.trim()}
                            style={{ background: info.color }}
                        >
                            {loading ? 'Adding...' : 'Add Key'}
                        </Button>
                    </div>
                </form>
            </div>
        </div>
    );
};

const ReportingSettingsSection: React.FC<ReportingSettingsSectionProps> = ({
    onOpenReports,
    onTrackAction,
}) => {
    const [mode, setModeState] = useState<ReportingMode>('full');
    const [categories, setCategoriesState] = useState<ReportingCategories>({
        errors: true,
        events: true,
        performance: true,
        diagnostics: true,
    });
    const [advancedOpen, setAdvancedOpen] = useState(true);
    const [retentionInput, setRetentionInput] = useState('');
    const [savedRetentionDays, setSavedRetentionDays] = useState(30);

    useEffect(() => {
        const modeRef = ref(database, '/reports/config/mode');
        const categoriesRef = ref(database, '/reports/config/categories');
        const retentionRef = ref(database, '/reports/config/retention/autoPurgeDays');

        const unsubscribeMode = onValue(modeRef, (snapshot) => {
            const value = snapshot.val();
            if (value === 'full' || value === 'errors-only' || value === 'off') {
                setModeState(value);
                return;
            }

            setModeState('full');
        });

        const unsubscribeCategories = onValue(categoriesRef, (snapshot) => {
            const value = snapshot.val();
            if (value && typeof value === 'object') {
                setCategoriesState({
                    errors: value.errors !== false,
                    events: value.events !== false,
                    performance: value.performance !== false,
                    diagnostics: value.diagnostics !== false,
                });
                return;
            }

            setCategoriesState({
                errors: true,
                events: true,
                performance: true,
                diagnostics: true,
            });
        });

        const unsubscribeRetention = onValue(retentionRef, (snapshot) => {
            const value = snapshot.val();
            if (typeof value === 'number' && Number.isFinite(value)) {
                setSavedRetentionDays(value);
                return;
            }

            setSavedRetentionDays(30);
        });

        return () => {
            if (typeof unsubscribeMode === 'function') unsubscribeMode();
            if (typeof unsubscribeCategories === 'function') unsubscribeCategories();
            if (typeof unsubscribeRetention === 'function') unsubscribeRetention();
        };
    }, []);

    const handleModeChange = async (nextMode: ReportingMode) => {
        await set(ref(database, '/reports/config/mode'), nextMode);
        onTrackAction('updateReportingMode', { mode: nextMode });
    };

    const handleCategoryToggle = async (
        category: keyof ReportingCategories,
        enabled: boolean
    ) => {
        await set(ref(database, `/reports/config/categories/${category}`), enabled);
        onTrackAction('toggleReportingCategory', { category, enabled });
    };

    const handleSaveRetention = async () => {
        const parsed = Number(retentionInput || savedRetentionDays || 30);
        if (!Number.isFinite(parsed) || parsed <= 0) {
            return;
        }

        await set(ref(database, '/reports/config/retention/autoPurgeDays'), parsed);
        setRetentionInput('');
        onTrackAction('saveReportingRetention', { days: parsed });
    };

    const handleAdvancedPanelToggle = () => {
        const nextExpanded = !advancedOpen;
        setAdvancedOpen(nextExpanded);
        onTrackAction('toggleReportingAdvancedPanel', {
            expanded: nextExpanded,
        });
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <Card variant="glass" style={{ padding: '1.5rem' }}>
                <h2 style={{ fontSize: '1.1rem', fontWeight: '600', color: '#1e293b', marginTop: 0 }}>
                    Reporting & Observability
                </h2>
                <p style={{ color: '#64748b', lineHeight: 1.6, margin: '0.5rem 0 1rem' }}>
                    Control the reporting pipeline, telemetry categories, and data retention policy.
                </p>

                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    {[
                        { key: 'full', label: 'Full', detail: 'Errors, events, diagnostics' },
                        { key: 'errors-only', label: 'Errors Only', detail: 'Disable event tracking' },
                        { key: 'off', label: 'Off', detail: 'Stop collecting reports' },
                    ].map((option) => (
                        <button
                            key={option.key}
                            type="button"
                            onClick={() => void handleModeChange(option.key as ReportingMode)}
                            style={{
                                border: 'none',
                                borderRadius: '16px',
                                padding: '0.95rem 1rem',
                                background: mode === option.key
                                    ? 'linear-gradient(135deg, rgba(37, 99, 235, 0.12), rgba(59, 130, 246, 0.18))'
                                    : 'rgba(255, 255, 255, 0.75)',
                                color: mode === option.key ? '#1d4ed8' : '#334155',
                                fontWeight: 700,
                                cursor: 'pointer',
                                minWidth: '180px',
                                textAlign: 'left',
                                boxShadow: mode === option.key
                                    ? '0 10px 25px rgba(37, 99, 235, 0.12)'
                                    : 'inset 0 0 0 1px rgba(226, 232, 240, 0.8)',
                            }}
                        >
                            <div>{option.label}</div>
                            <div style={{ marginTop: '0.35rem', fontSize: '0.82rem', fontWeight: 600, color: '#64748b' }}>
                                {option.detail}
                            </div>
                        </button>
                    ))}
                </div>
            </Card>

            {mode === 'full' && (
                <Card variant="glass" style={{ padding: '1.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
                        <div>
                            <h2 style={{ fontSize: '1.1rem', fontWeight: '600', color: '#1e293b', marginTop: 0, marginBottom: '0.4rem' }}>
                                Advanced Categories
                            </h2>
                            <p style={{ color: '#64748b', lineHeight: 1.6, margin: 0 }}>
                                Fine-tune which reporting categories stay active in Full mode.
                            </p>
                        </div>
                        <Button
                            variant="glass"
                            onClick={handleAdvancedPanelToggle}
                        >
                            {advancedOpen ? 'Hide Advanced Panel' : 'Show Advanced Panel'}
                        </Button>
                    </div>

                    {advancedOpen && (
                        <div
                            style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                                gap: '1rem',
                                marginTop: '1rem',
                            }}
                        >
                            {([
                                ['errors', 'Errors', 'Capture application failures and crash reports'],
                                ['events', 'Events', 'Track feature usage and user actions'],
                                ['performance', 'Performance', 'Reserve a toggle for future performance telemetry'],
                                ['diagnostics', 'Diagnostics', 'Upload diagnostic bundles for deep inspection'],
                            ] as Array<[keyof ReportingCategories, string, string]>).map(([key, label, detail]) => (
                                <label
                                    key={key}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'flex-start',
                                        gap: '0.75rem',
                                        padding: '1rem',
                                        borderRadius: '14px',
                                        background: categories[key]
                                            ? 'rgba(16, 185, 129, 0.08)'
                                            : 'rgba(148, 163, 184, 0.08)',
                                        cursor: 'pointer',
                                    }}
                                >
                                    <input
                                        type="checkbox"
                                        checked={categories[key]}
                                        onChange={(event) =>
                                            void handleCategoryToggle(key, event.target.checked)
                                        }
                                    />
                                    <div>
                                        <div style={{ fontWeight: 700, color: '#1e293b' }}>{label}</div>
                                        <div style={{ marginTop: '0.35rem', fontSize: '0.85rem', color: '#64748b', lineHeight: 1.5 }}>
                                            {detail}
                                        </div>
                                    </div>
                                </label>
                            ))}
                        </div>
                    )}
                </Card>
            )}

            <Card variant="glass" style={{ padding: '1.5rem' }}>
                <h2 style={{ fontSize: '1.1rem', fontWeight: '600', color: '#1e293b', marginTop: 0 }}>
                    Data Retention
                </h2>
                <p style={{ color: '#64748b', lineHeight: 1.6, margin: '0.5rem 0 1rem' }}>
                    Set the auto-purge threshold used by the reporting admin tools.
                </p>

                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: '240px', flex: 1 }}>
                        <Input
                            type="number"
                            label="Auto-Purge Days"
                            value={retentionInput}
                            onChange={(event) => setRetentionInput(event.target.value)}
                            placeholder={String(savedRetentionDays || 30)}
                            min={1}
                            fullWidth
                        />
                    </div>
                    <Button variant="primary" onClick={() => void handleSaveRetention()}>
                        Save Retention
                    </Button>
                </div>

                <p style={{ margin: '0.85rem 0 0', fontSize: '0.85rem', color: '#64748b' }}>
                    Current saved retention: <strong>{savedRetentionDays} days</strong>
                </p>
            </Card>

            <Card
                variant="glass"
                style={{
                    padding: '1.5rem',
                    background:
                        'linear-gradient(135deg, rgba(15, 23, 42, 0.92), rgba(37, 99, 235, 0.88))',
                    color: '#e2e8f0',
                }}
            >
                <div
                    style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: '1rem',
                        flexWrap: 'wrap',
                    }}
                >
                    <div style={{ maxWidth: '640px' }}>
                        <h2
                            style={{
                                fontSize: '1.1rem',
                                fontWeight: '600',
                                color: '#f8fafc',
                                marginTop: 0,
                                marginBottom: '0.45rem',
                            }}
                        >
                            Manage Reporting Data
                        </h2>
                        <p style={{ color: '#cbd5e1', lineHeight: 1.6, margin: 0 }}>
                            Review retention warnings, inspect diagnostic bundles, and run
                            the purge workflow from the dedicated Reports workspace.
                        </p>
                    </div>
                    <Button
                        variant="primary"
                        onClick={() => {
                            onTrackAction('viewReports', { source: 'admin_settings' });
                            onOpenReports();
                        }}
                    >
                        Open Reports Workspace
                    </Button>
                </div>
            </Card>
        </div>
    );
};

// ============================================================================
// Main Component
// ============================================================================

const AdminSettingsPage: React.FC = () => {
    const { user, profile, logout } = useAuth();
    const { navigateTo } = useNavigation('admin');

    const [config, setConfig] = useState<APIKeysConfig | null>(null);
    const [loading, setLoading] = useState(true);
    const [addModalOpen, setAddModalOpen] = useState(false);
    const [addModalProvider, setAddModalProvider] = useState<AIProvider | null>(null);
    const [activeSection, setActiveSection] = useState<AdminSettingsSection>('api_keys');

    const isSuperAdmin = profile?.role === 'super_admin';
    const testTypeRepository = useMemo(
        () =>
            createMaterialTestTypeConfigRepository({
                read: async (path) => {
                    const snapshot = await get(ref(database, path));
                    return snapshot.val();
                },
                write: async (path, value) => {
                    await set(ref(database, path), value);
                },
            }),
        []
    );
    const materialBooksRepository = useMemo(
        () =>
            createMaterialBooksRepository({
                refreshPublicReadiness: async (bookId) => {
                    if (!user) throw new Error('public_book_readiness_unavailable');
                    await refreshPublicBookReadiness({ baseUrl: resolveBookDeliveryWorkerOrigin(), bookId, getIdToken: () => user.getIdToken() });
                },
                read: async (path) => {
                    const snapshot = await get(ref(database, path));
                    return snapshot.val();
                },
                write: async (path, value) => {
                    await set(ref(database, path), value);
                },
                remove: async (path) => {
                    await removeDb(ref(database, path));
                },
                update: async (payload) => {
                    await updateDb(ref(database), payload);
                },
            }),
        [user]
    );

    // Refresh Worker key metadata while this page is open.
    useEffect(() => {
        if (!isSuperAdmin) return;

        const unsubscribe = subscribeToAPIKeys((newConfig) => {
            setConfig(newConfig);
            setLoading(false);
        });

        return () => unsubscribe();
    }, [isSuperAdmin]);

    // Initial load
    useEffect(() => {
        if (!isSuperAdmin) return;

        getAPIKeys().then((data) => {
            setConfig(data);
            setLoading(false);
        }).catch(() => setLoading(false));
    }, [isSuperAdmin]);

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
            navigateTo(route as any, {}, { reason: `admin_nav_${page}` });
        }
    };

    const handleAddKey = useCallback(async (provider: AIProvider, label: string, key: string) => {
        if (!user?.uid) throw new Error('Not authenticated');
        try {
            await addAPIKey(provider, label, key);
            reportingService.trackAction('adminPanel', 'addAIKey', { provider });
            toast.success(`Added ${provider} key.`);
        } catch (error) {
            toast.error(`Could not add ${provider} key.`);
            throw error;
        }
    }, [user?.uid]);

    const handleToggleKey = useCallback(async (provider: AIProvider, keyId: string, isActive: boolean) => {
        if (!user?.uid) return;
        try {
            await updateAPIKey(keyId, isActive);
            reportingService.trackAction('adminPanel', 'toggleAIKey', { provider, isActive });
            toast.success(`${provider} key ${isActive ? 'activated' : 'deactivated'}.`);
        } catch {
            toast.error(`Could not update ${provider} key.`);
        }
    }, [user?.uid]);

    const handleDeleteKey = useCallback(async (provider: AIProvider, keyId: string) => {
        if (!user?.uid) return;
        try {
            await deleteAPIKey(keyId);
            reportingService.trackAction('adminPanel', 'deleteAIKey', { provider });
            toast.success(`Removed ${provider} key.`);
        } catch {
            toast.error(`Could not remove ${provider} key.`);
        }
    }, [user?.uid]);

    const trackAdminAction = useCallback(
        (actionName: string, metadata?: Record<string, unknown>) => {
            reportingService.trackAction('adminPanel', actionName, metadata);
        },
        []
    );

    const handleKeysReconciled = useCallback(async () => {
        const refreshed = await getAPIKeys(true);
        setConfig(refreshed);
    }, []);

    const handleSectionChange = useCallback(
        (section: AdminSettingsSection) => {
            setActiveSection(section);

            if (section === 'test_types') {
                trackAdminAction('switchTestTypeSettingsSection', { section });
            } else if (section === 'public_book_reviews') {
                trackAdminAction('switchPublicBookReviewsSettingsSection', { section });
            } else if (section === 'external_notifications') {
                trackAdminAction('switchExternalNotificationsSettingsSection', { section });
            }
        },
        [trackAdminAction]
    );

    const openReportsWorkspace = useCallback(() => {
        navigateTo('ADMIN_REPORTS', {}, { reason: 'settings_manage_reporting_data' });
    }, [navigateTo]);

    const openAddModal = (provider: AIProvider) => {
        setAddModalProvider(provider);
        setAddModalOpen(true);
    };

    const geminiKeys = Object.values(config?.gemini || {});
    const groqKeys = Object.values(config?.groq || {});

    if (!isSuperAdmin) {
        return (
            <div style={{ padding: '2rem', textAlign: 'center' }}>
                <h2>Access Denied</h2>
                <p>This page is only accessible to super administrators.</p>
            </div>
        );
    }

    return (
        <AdminLayout
            pageTitle="Settings"
            currentPage="settings"
            onNavigate={handleSidebarNavigate}
            onLogout={handleLogout}
            userRole={profile?.role}
        >
            <div style={{ maxWidth: '900px', margin: '0 auto' }}>
                {/* Header */}
                <div style={{ marginBottom: '2rem' }}>
                    <h1
                        style={{
                            fontSize: '2rem',
                            fontWeight: '700',
                            background: 'linear-gradient(135deg, #6366f1, #8b5cf6)',
                            WebkitBackgroundClip: 'text',
                            WebkitTextFillColor: 'transparent',
                            marginBottom: '0.5rem',
                        }}
                    >
                        Settings ⚙️
                    </h1>
                    <p style={{ color: '#64748b', fontSize: '1rem' }}>
                        Manage API keys and system configuration
                    </p>
                </div>

                {/* AI Maintenance Banner */}
                <AIMaintenanceBanner />

                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1.5rem' }}>
                    <Button
                        variant={activeSection === 'api_keys' ? 'primary' : 'glass'}
                        aria-label="Show API keys settings section"
                        onClick={() => handleSectionChange('api_keys')}
                    >
                        API Keys
                    </Button>
                    <Button
                        variant={activeSection === 'tags' ? 'primary' : 'glass'}
                        aria-label="Show tags settings section"
                        onClick={() => handleSectionChange('tags')}
                    >
                        Tags
                    </Button>
                    <Button
                        variant={activeSection === 'reporting' ? 'primary' : 'glass'}
                        aria-label="Show reporting settings section"
                        onClick={() => handleSectionChange('reporting')}
                    >
                        Reporting
                    </Button>
                    <Button
                        variant={activeSection === 'test_types' ? 'primary' : 'glass'}
                        aria-label="Show Test Types settings section"
                        onClick={() => handleSectionChange('test_types')}
                    >
                        Test Types
                    </Button>
                    <Button
                        variant={activeSection === 'public_book_reviews' ? 'primary' : 'glass'}
                        aria-label="Show public Book reviews settings section"
                        onClick={() => handleSectionChange('public_book_reviews')}
                    >
                        Book Reviews
                    </Button>
                    <Button
                        variant={activeSection === 'external_audio' ? 'primary' : 'glass'}
                        aria-label="Show external audio settings section"
                        onClick={() => handleSectionChange('external_audio')}
                    >
                        External Audio
                    </Button>
                    {externalNotificationClient.isEnabled() ? (
                        <Button
                            variant={activeSection === 'external_notifications' ? 'primary' : 'glass'}
                            aria-label="Show external notifications governance section"
                            onClick={() => handleSectionChange('external_notifications')}
                        >
                            External Notifications
                        </Button>
                    ) : null}
                </div>

                {loading ? (
                    <Card variant="glass" style={{ padding: '3rem', textAlign: 'center' }}>
                        <IconRefresh size={32} style={{ color: '#6366f1', animation: 'spin 1s linear infinite' }} />
                        <p style={{ marginTop: '1rem', color: '#64748b' }}>Loading settings...</p>
                    </Card>
                ) : activeSection === 'reporting' ? (
                    <ReportingSettingsSection
                        onOpenReports={openReportsWorkspace}
                        onTrackAction={trackAdminAction}
                    />
                ) : activeSection === 'tags' ? (
                    <AdminTagManager />
                ) : activeSection === 'test_types' ? (
                    <TestTypeAdminPanel
                        context={{ uid: user?.uid || '', role: profile?.role || '' }}
                        repository={testTypeRepository}
                        onTrackAction={trackAdminAction}
                    />
                ) : activeSection === 'public_book_reviews' ? (
                    <PublicBookReviewPanel
                        context={{
                            actorId: user?.uid || '',
                            actorRole: profile?.role || '',
                            testTypeConfigs: DEFAULT_MATERIAL_TEST_TYPES,
                        }}
                        repository={materialBooksRepository}
                        onTrackAction={trackAdminAction}
                    />
                ) : activeSection === 'external_audio' && user ? (
                    <ExternalAudioHealthSection user={user} track={trackAdminAction} />
                ) : activeSection === 'external_notifications' ? (
                    <ExternalConnectionManagePanel mode="super_admin" />
                ) : (
                    <>
                        {/* AI Gateway Model Switches, Health & Key Reconciliation */}
                        <AiGatewayControlsPanel
                            onKeysReconciled={handleKeysReconciled}
                            onTrackAction={trackAdminAction}
                        />

                        {/* Gemini API Keys */}
                        <Card variant="glass" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                    <div
                                        style={{
                                            width: '40px',
                                            height: '40px',
                                            borderRadius: '10px',
                                            background: 'rgba(99, 102, 241, 0.1)',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            color: '#6366f1',
                                        }}
                                    >
                                        <IconKey size={20} />
                                    </div>
                                    <div>
                                        <h2 style={{ fontSize: '1.1rem', fontWeight: '600', color: '#1e293b', margin: 0 }}>
                                            Google Gemini API Keys
                                        </h2>
                                        <p style={{ fontSize: '0.8rem', color: '#64748b', margin: 0 }}>
                                            {geminiKeys.length} key{geminiKeys.length !== 1 ? 's' : ''} configured
                                        </p>
                                    </div>
                                </div>
                                <Button
                                    variant="primary"
                                    onClick={() => openAddModal('gemini')}
                                    style={{ background: '#6366f1' }}
                                >
                                    <IconPlus size={16} />
                                    Add Key
                                </Button>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                {geminiKeys.length === 0 ? (
                                    <p style={{ color: '#94a3b8', textAlign: 'center', padding: '2rem' }}>
                                        No Gemini API keys configured. Add one to enable AI features.
                                    </p>
                                ) : (
                                    geminiKeys.map((entry) => (
                                        <KeyCard
                                            key={entry.id}
                                            entry={entry}
                                            onToggle={(id, isActive) => handleToggleKey('gemini', id, isActive)}
                                            onDelete={(id) => handleDeleteKey('gemini', id)}
                                        />
                                    ))
                                )}
                            </div>
                        </Card>

                        {/* Groq API Keys */}
                        <Card variant="glass" style={{ padding: '1.5rem', marginBottom: '1.5rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                                    <div
                                        style={{
                                            width: '40px',
                                            height: '40px',
                                            borderRadius: '10px',
                                            background: 'rgba(16, 185, 129, 0.1)',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            color: '#10b981',
                                        }}
                                    >
                                        <IconKey size={20} />
                                    </div>
                                    <div>
                                        <h2 style={{ fontSize: '1.1rem', fontWeight: '600', color: '#1e293b', margin: 0 }}>
                                            Groq API Keys
                                        </h2>
                                        <p style={{ fontSize: '0.8rem', color: '#64748b', margin: 0 }}>
                                            {groqKeys.length} key{groqKeys.length !== 1 ? 's' : ''} configured
                                        </p>
                                    </div>
                                </div>
                                <Button
                                    variant="primary"
                                    onClick={() => openAddModal('groq')}
                                    style={{ background: '#10b981' }}
                                >
                                    <IconPlus size={16} />
                                    Add Key
                                </Button>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                {groqKeys.length === 0 ? (
                                    <p style={{ color: '#94a3b8', textAlign: 'center', padding: '2rem' }}>
                                        No Groq API keys configured. Add one to enable fallback AI.
                                    </p>
                                ) : (
                                    groqKeys.map((entry) => (
                                        <KeyCard
                                            key={entry.id}
                                            entry={entry}
                                            onToggle={(id, isActive) => handleToggleKey('groq', id, isActive)}
                                            onDelete={(id) => handleDeleteKey('groq', id)}
                                        />
                                    ))
                                )}
                            </div>
                        </Card>

                        {/* Info Card */}
                        <Card variant="glass" style={{ padding: '1rem', background: 'rgba(99, 102, 241, 0.05)' }}>
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', fontSize: '0.875rem', color: '#475569' }}>
                                <IconAlertCircle size={18} style={{ color: '#6366f1', flexShrink: 0, marginTop: '2px' }} />
                                <div>
                                    <strong>How it works:</strong>
                                    <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.25rem' }}>
                                        <li>Keys are stored in server-only Cloudflare KV and never returned to the browser after saving</li>
                                        <li>All active keys are used in rotation for load balancing</li>
                                        <li>Deactivate keys to temporarily disable them without deleting</li>
                                    </ul>
                                </div>
                            </div>
                        </Card>
                    </>
                )}
            </div>

            {/* Add Key Modal */}
            <AddKeyModal
                isOpen={addModalOpen}
                provider={addModalProvider}
                onClose={() => setAddModalOpen(false)}
                onAdd={handleAddKey}
            />

            {/* Spin animation */}
            <style>{`
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      `}</style>
        </AdminLayout>
    );
};

export default AdminSettingsPage;

import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import {
    IconArrowDown,
    IconArrowUp,
    IconBan,
    IconEdit,
    IconPlus,
} from '@tabler/icons-react';
import {
    materialCatalogIds,
    type MaterialCatalogMaterialKind,
    type MaterialTestTypeConfig,
    type MaterialTestTypeId,
} from '../../types/materialCatalog.types';
import {
    createTestType,
    deactivateTestType,
    DEFAULT_MATERIAL_TEST_TYPES,
    sortMaterialTestTypesByDisplayOrder,
    updateTestType,
    type MaterialCatalogAdminContext,
    type MaterialTestTypeConfigRepository,
} from '../../services/materialCatalog/testTypeConfig.service';
import { NativeDialog } from '../assignment/NativeDialog';
import { toast } from '../modern/ToastNotification';
import {
    AdminDangerConfirmDialog,
    AdminLedgerTable,
    AdminStateBlock,
    AdminStatusPill,
} from './shell';
import './admin-warm-matte.css';

export type TestTypeAdminPanelMoveDirection = 'up' | 'down';

export interface TestTypeAdminPanelProps {
    readonly testTypes?: readonly MaterialTestTypeConfig[];
    readonly loading?: boolean;
    readonly error?: string | null;
    readonly permissionDenied?: boolean;
    readonly onRetry?: () => void;
    readonly onCreateTestType?: () => void;
    readonly onEditTestType?: (testTypeId: MaterialTestTypeId) => void;
    readonly onDeactivateTestType?: (testTypeId: MaterialTestTypeId) => void;
    readonly onMoveTestType?: (
        testTypeId: MaterialTestTypeId,
        direction: TestTypeAdminPanelMoveDirection
    ) => void;
    readonly onAllowedMaterialKindToggle?: (
        testTypeId: MaterialTestTypeId,
        materialKind: MaterialCatalogMaterialKind,
        enabled: boolean
    ) => void;
    readonly onTrackAction?: (actionName: string, metadata?: Record<string, unknown>) => void;
    readonly context?: MaterialCatalogAdminContext;
    readonly repository?: MaterialTestTypeConfigRepository;
}

const VISIBLE_MATERIAL_KINDS: readonly {
    readonly id: MaterialCatalogMaterialKind;
    readonly label: string;
}[] = [
    { id: 'full-test', label: 'Full test' },
    { id: 'reading-passage', label: 'Reading passage' },
    { id: 'book', label: 'Book' },
];

interface EditorFormState {
    readonly mode: 'create' | 'edit';
    readonly testTypeId: string;
    readonly label: string;
    readonly shortLabel: string;
    readonly allowedMaterialKinds: readonly MaterialCatalogMaterialKind[];
}

export const TestTypeAdminPanel: React.FC<TestTypeAdminPanelProps> = ({
    testTypes: controlledTestTypes,
    loading: controlledLoading,
    error: controlledError,
    permissionDenied = false,
    onRetry,
    onCreateTestType,
    onEditTestType,
    onDeactivateTestType,
    onMoveTestType,
    onAllowedMaterialKindToggle,
    onTrackAction,
    context,
    repository,
}) => {
    const idInputId = useId();
    const labelInputId = useId();
    const shortLabelInputId = useId();

    const [loadedTypes, setLoadedTypes] = useState<readonly MaterialTestTypeConfig[]>(
        DEFAULT_MATERIAL_TEST_TYPES
    );
    const [internalLoading, setInternalLoading] = useState(Boolean(repository && !controlledTestTypes));
    const [internalError, setInternalError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [editorState, setEditorState] = useState<EditorFormState | null>(null);
    const [deactivateTarget, setDeactivateTarget] = useState<MaterialTestTypeConfig | null>(null);

    const loadFromRepository = useCallback(async () => {
        if (!repository) return;
        setInternalLoading(true);
        setInternalError(null);
        try {
            const list = await repository.listTestTypes();
            setLoadedTypes(list.length > 0 ? list : DEFAULT_MATERIAL_TEST_TYPES);
        } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed to load test types.';
            setInternalError(message);
        } finally {
            setInternalLoading(false);
        }
    }, [repository]);

    useEffect(() => {
        if (repository && !controlledTestTypes) {
            void loadFromRepository();
        }
    }, [controlledTestTypes, loadFromRepository, repository]);

    const items = useMemo(
        () => sortMaterialTestTypesByDisplayOrder(controlledTestTypes ?? loadedTypes),
        [controlledTestTypes, loadedTypes]
    );

    const isLoading = controlledLoading ?? internalLoading;
    const activeError = controlledError ?? internalError;
    const canMutateViaRepository = Boolean(repository && context);

    const handleOpenCreate = () => {
        if (onCreateTestType) {
            onCreateTestType();
            return;
        }
        setEditorState({
            mode: 'create',
            testTypeId: '',
            label: '',
            shortLabel: '',
            allowedMaterialKinds: ['full-test', 'reading-passage', 'book'],
        });
    };

    const handleOpenEdit = (item: MaterialTestTypeConfig) => {
        if (onEditTestType) {
            onEditTestType(item.testTypeId);
            return;
        }
        setEditorState({
            mode: 'edit',
            testTypeId: item.testTypeId,
            label: item.label,
            shortLabel: item.shortLabel,
            allowedMaterialKinds: item.allowedMaterialKinds,
        });
    };

    const handleSaveEditor = async () => {
        if (!editorState || !repository || !context) return;
        const label = editorState.label.trim();
        const shortLabel = editorState.shortLabel.trim() || label;
        const testTypeId =
            editorState.mode === 'create'
                ? (editorState.testTypeId.trim() || label)
                      .toLowerCase()
                      .replace(/[^a-z0-9-]+/g, '-')
                      .replace(/^-+|-+$/g, '')
                : editorState.testTypeId;

        if (!label || !testTypeId) {
            toast.error('Enter a valid test type ID and label.');
            return;
        }

        const brandedTestTypeId = materialCatalogIds.testTypeId(testTypeId);
        const nowIso = context.now?.() ?? new Date().toISOString();

        setSaving(true);
        try {
            if (editorState.mode === 'create') {
                await createTestType(
                    {
                        testTypeId: brandedTestTypeId,
                        canonicalKey: label.toUpperCase(),
                        label,
                        shortLabel,
                        aliases: [],
                        active: true,
                        teacherSelectable: true,
                        displayOrder: items.length + 1,
                        defaultPinnedRank: null,
                        readingSourceOrderLabel: 'Passage',
                        readingSourceOrderLabelPlural: 'Passages',
                        logoUrl: '',
                        logoAlt: `${label} logo`,
                        colorToken: 'blue',
                        iconToken: 'book-open',
                        allowedMaterialKinds: [...editorState.allowedMaterialKinds],
                        createdAt: nowIso,
                        updatedAt: nowIso,
                        updatedBy: context.uid,
                    },
                    context,
                    repository
                );
                onTrackAction?.('createTestType', { testTypeId });
                toast.success(`Created test type "${label}".`);
            } else {
                await updateTestType(
                    brandedTestTypeId,
                    {
                        label,
                        shortLabel,
                        allowedMaterialKinds: [...editorState.allowedMaterialKinds],
                    },
                    context,
                    repository
                );
                onTrackAction?.('updateTestType', { testTypeId });
                toast.success(`Updated test type "${label}".`);
            }
            setEditorState(null);
            await loadFromRepository();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not save test type.');
        } finally {
            setSaving(false);
        }
    };

    const handleToggleKind = async (
        item: MaterialTestTypeConfig,
        kind: MaterialCatalogMaterialKind
    ) => {
        const currentlyEnabled = item.allowedMaterialKinds.includes(kind);
        const nextEnabled = !currentlyEnabled;
        if (onAllowedMaterialKindToggle) {
            onAllowedMaterialKindToggle(item.testTypeId, kind, nextEnabled);
            return;
        }
        if (!repository || !context) return;

        const nextKinds = nextEnabled
            ? [...item.allowedMaterialKinds, kind]
            : item.allowedMaterialKinds.filter((existing) => existing !== kind);
        if (nextKinds.length === 0) {
            toast.error('At least one material kind must remain enabled.');
            return;
        }

        setSaving(true);
        try {
            await updateTestType(
                item.testTypeId,
                { allowedMaterialKinds: nextKinds },
                context,
                repository
            );
            onTrackAction?.('toggleTestTypeMaterialKind', {
                testTypeId: item.testTypeId,
                kind,
                enabled: nextEnabled,
            });
            await loadFromRepository();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not update material kinds.');
        } finally {
            setSaving(false);
        }
    };

    const handleMove = async (
        item: MaterialTestTypeConfig,
        direction: TestTypeAdminPanelMoveDirection
    ) => {
        if (onMoveTestType) {
            onMoveTestType(item.testTypeId, direction);
            return;
        }
        if (!repository || !context) return;

        const currentIndex = items.findIndex((entry) => entry.testTypeId === item.testTypeId);
        const swapIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
        if (currentIndex < 0 || swapIndex < 0 || swapIndex >= items.length) return;

        const neighbor = items[swapIndex];
        setSaving(true);
        try {
            await updateTestType(
                item.testTypeId,
                { displayOrder: neighbor.displayOrder },
                context,
                repository
            );
            await updateTestType(
                neighbor.testTypeId,
                { displayOrder: item.displayOrder },
                context,
                repository
            );
            onTrackAction?.('reorderTestType', { testTypeId: item.testTypeId, direction });
            await loadFromRepository();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not reorder test types.');
        } finally {
            setSaving(false);
        }
    };

    const handleConfirmDeactivate = async () => {
        if (!deactivateTarget) return;
        if (onDeactivateTestType) {
            onDeactivateTestType(deactivateTarget.testTypeId);
            setDeactivateTarget(null);
            return;
        }
        if (!repository || !context) return;

        setSaving(true);
        try {
            await deactivateTestType(deactivateTarget.testTypeId, context, repository);
            onTrackAction?.('deactivateTestType', { testTypeId: deactivateTarget.testTypeId });
            toast.success(`Deactivated "${deactivateTarget.label}".`);
            setDeactivateTarget(null);
            await loadFromRepository();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not deactivate test type.');
        } finally {
            setSaving(false);
        }
    };

    if (permissionDenied) {
        return (
            <AdminStateBlock
                variant="error"
                title="Permission denied while loading test types."
            />
        );
    }

    if (activeError) {
        return (
            <AdminStateBlock
                variant="error"
                title={activeError}
                actionLabel="Retry"
                onRetry={onRetry ?? (repository ? () => void loadFromRepository() : undefined)}
            />
        );
    }

    if (isLoading) {
        return <AdminStateBlock variant="loading" title="Loading test types..." />;
    }

    return (
        <div className="admin-wm-stack">
            <div className="admin-wm-group admin-wm-group--between">
                <span className="admin-wm-muted admin-tabular-nums">
                    {items.length} configured test types
                </span>
                {(onCreateTestType || canMutateViaRepository) && (
                    <button
                        type="button"
                        className="admin-wm-btn admin-wm-btn--primary admin-wm-btn--sm"
                        onClick={handleOpenCreate}
                        disabled={saving}
                    >
                        <IconPlus size={15} stroke={1.8} aria-hidden="true" />
                        <span>Add test type</span>
                    </button>
                )}
            </div>

            {items.length === 0 ? (
                <AdminStateBlock variant="empty" title="No test types configured." />
            ) : (
                <AdminLedgerTable label="Test types">
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">Test Type</th>
                                <th scope="col">Allowed Kinds</th>
                                <th scope="col">Status</th>
                                <th scope="col">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {items.map((item, index) => (
                                <tr key={item.testTypeId}>
                                    <td>
                                        <div style={{ fontWeight: 600 }}>{item.label}</div>
                                        <div className="admin-wm-dim admin-tabular-nums">
                                            {item.testTypeId} · #{item.displayOrder}
                                        </div>
                                    </td>
                                    <td>
                                        <div className="admin-chip-row">
                                            {VISIBLE_MATERIAL_KINDS.map((kind) => {
                                                const active = item.allowedMaterialKinds.includes(
                                                    kind.id
                                                );
                                                return (
                                                    <button
                                                        key={kind.id}
                                                        type="button"
                                                        className="admin-chip"
                                                        aria-pressed={active}
                                                        disabled={
                                                            saving ||
                                                            (!onAllowedMaterialKindToggle &&
                                                                !canMutateViaRepository)
                                                        }
                                                        onClick={() =>
                                                            void handleToggleKind(item, kind.id)
                                                        }
                                                    >
                                                        {kind.label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </td>
                                    <td>
                                        <AdminStatusPill
                                            tone={item.active === false ? 'neutral' : 'healthy'}
                                            label={item.active === false ? 'Inactive' : 'Active'}
                                        />
                                    </td>
                                    <td>
                                        <div className="admin-wm-group admin-wm-group--nowrap">
                                            <button
                                                type="button"
                                                className="admin-wm-icon-btn"
                                                aria-label={`Move ${item.label} up`}
                                                disabled={saving || index === 0}
                                                onClick={() => void handleMove(item, 'up')}
                                            >
                                                <IconArrowUp size={16} stroke={1.8} aria-hidden="true" />
                                            </button>
                                            <button
                                                type="button"
                                                className="admin-wm-icon-btn"
                                                aria-label={`Move ${item.label} down`}
                                                disabled={saving || index === items.length - 1}
                                                onClick={() => void handleMove(item, 'down')}
                                            >
                                                <IconArrowDown size={16} stroke={1.8} aria-hidden="true" />
                                            </button>
                                            <button
                                                type="button"
                                                className="admin-wm-icon-btn admin-wm-icon-btn--accent"
                                                aria-label={`Edit ${item.label}`}
                                                disabled={saving}
                                                onClick={() => handleOpenEdit(item)}
                                            >
                                                <IconEdit size={16} stroke={1.8} aria-hidden="true" />
                                            </button>
                                            {item.active !== false && (
                                                <button
                                                    type="button"
                                                    className="admin-wm-icon-btn admin-wm-icon-btn--danger"
                                                    aria-label={`Deactivate ${item.label}`}
                                                    disabled={saving}
                                                    onClick={() => setDeactivateTarget(item)}
                                                >
                                                    <IconBan size={16} stroke={1.8} aria-hidden="true" />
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

            <NativeDialog
                opened={Boolean(editorState)}
                onClose={() => {
                    if (!saving) setEditorState(null);
                }}
                title={editorState?.mode === 'edit' ? 'Edit test type' : 'Add test type'}
                size="sm"
                busy={saving}
                footerEndAligned
                footer={
                    <div className="admin-wm-root admin-wm-group admin-wm-group--end">
                        <button
                            type="button"
                            className="admin-wm-btn admin-wm-btn--subtle"
                            disabled={saving}
                            onClick={() => setEditorState(null)}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="admin-wm-btn admin-wm-btn--primary"
                            disabled={saving}
                            onClick={() => void handleSaveEditor()}
                        >
                            {saving ? 'Saving...' : 'Save'}
                        </button>
                    </div>
                }
            >
                {editorState && (
                    <div className="admin-wm-root admin-wm-stack">
                        {editorState.mode === 'create' && (
                            <div className="admin-wm-field">
                                <label htmlFor={idInputId} className="admin-wm-label">
                                    Test Type ID
                                </label>
                                <input
                                    id={idInputId}
                                    type="text"
                                    className="admin-wm-input"
                                    placeholder="e.g. ielts-academic"
                                    value={editorState.testTypeId}
                                    onChange={(event) =>
                                        setEditorState({
                                            ...editorState,
                                            testTypeId: event.currentTarget.value,
                                        })
                                    }
                                />
                            </div>
                        )}
                        <div className="admin-wm-field">
                            <label htmlFor={labelInputId} className="admin-wm-label">
                                Label
                            </label>
                            <input
                                id={labelInputId}
                                type="text"
                                className="admin-wm-input"
                                value={editorState.label}
                                onChange={(event) =>
                                    setEditorState({
                                        ...editorState,
                                        label: event.currentTarget.value,
                                    })
                                }
                            />
                        </div>
                        <div className="admin-wm-field">
                            <label htmlFor={shortLabelInputId} className="admin-wm-label">
                                Short Label
                            </label>
                            <input
                                id={shortLabelInputId}
                                type="text"
                                className="admin-wm-input"
                                value={editorState.shortLabel}
                                onChange={(event) =>
                                    setEditorState({
                                        ...editorState,
                                        shortLabel: event.currentTarget.value,
                                    })
                                }
                            />
                        </div>
                    </div>
                )}
            </NativeDialog>

            <AdminDangerConfirmDialog
                opened={Boolean(deactivateTarget)}
                onClose={() => {
                    if (!saving) setDeactivateTarget(null);
                }}
                onConfirm={handleConfirmDeactivate}
                tier="standard"
                tone="warning"
                title={`Deactivate "${deactivateTarget?.label ?? ''}"`}
                description={
                    <p style={{ margin: 0 }}>
                        Hides this test type from new material creation while preserving existing tagged materials.
                    </p>
                }
                confirmLabel="Deactivate"
                busy={saving}
            />
        </div>
    );
};

export default TestTypeAdminPanel;

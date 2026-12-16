import React, { useId, useState } from 'react';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { useAuth } from '../../hooks/useAuth';
import { useSecureService } from '../../hooks/useSecureService';
import {
    saveHomeworkTagsConfig,
    useHomeworkTags,
    type HomeworkTag,
} from '../../hooks/useHomeworkTags';
import { logAuditEvent } from '../../services/auditService';
import { toast } from '../modern/ToastNotification';
import {
    AdminDangerConfirmDialog,
    AdminLedgerTable,
    AdminStateBlock,
} from './shell';
import './admin-warm-matte.css';

const TAG_SWATCHES = ['#3f6a58', '#2a5373', '#8c4a2f', '#6b5b95', '#63685e'] as const;

export function AdminTagManager(): React.ReactElement {
    const { user } = useAuth();
    const { authContext } = useSecureService();
    const { tags, loading } = useHomeworkTags();
    const labelInputId = useId();
    const [label, setLabel] = useState('');
    const [color, setColor] = useState<string>(TAG_SWATCHES[0]);
    const [saving, setSaving] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState<HomeworkTag | null>(null);

    const handleAddTag = async (event: React.FormEvent) => {
        event.preventDefault();
        const trimmed = label.trim();
        if (!user?.uid || !trimmed) return;

        const slug = trimmed
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        const tagId = slug || `tag-${Date.now()}`;

        if (tags.some((existing) => existing.id === tagId)) {
            toast.error(`A tag with ID "${tagId}" already exists.`);
            return;
        }

        setSaving(true);
        try {
            const nextTags = [...tags, { id: tagId, label: trimmed, color }];
            await saveHomeworkTagsConfig(nextTags, user.uid);
            logAuditEvent(
                {
                    action: 'CREATE',
                    target: 'homework_tag',
                    targetId: tagId,
                    details: { label: trimmed, color },
                },
                authContext
            );
            setLabel('');
            toast.success(`Added tag "${trimmed}".`);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not save homework tag.');
        } finally {
            setSaving(false);
        }
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget || !user?.uid) return;
        setSaving(true);
        try {
            const nextTags = tags.filter((item) => item.id !== deleteTarget.id);
            await saveHomeworkTagsConfig(nextTags, user.uid);
            logAuditEvent(
                {
                    action: 'DELETE',
                    target: 'homework_tag',
                    targetId: deleteTarget.id,
                    details: { label: deleteTarget.label },
                },
                authContext
            );
            toast.success(`Removed tag "${deleteTarget.label}".`);
            setDeleteTarget(null);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not remove homework tag.');
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return <AdminStateBlock variant="loading" title="Loading homework tags..." />;
    }

    return (
        <div className="admin-wm-stack">
            <form
                className="admin-sheet admin-wm-group"
                onSubmit={(event) => void handleAddTag(event)}
            >
                <div className="admin-wm-field" style={{ flex: '1 1 200px', minWidth: 0 }}>
                    <label htmlFor={labelInputId} className="admin-wm-label">
                        New Homework Tag
                    </label>
                    <input
                        id={labelInputId}
                        type="text"
                        className="admin-wm-input"
                        placeholder="Tag label..."
                        value={label}
                        disabled={saving}
                        onChange={(event) => setLabel(event.currentTarget.value)}
                    />
                </div>
                <div className="admin-chip-row" role="group" aria-label="Tag color">
                    {TAG_SWATCHES.map((swatch) => (
                        <button
                            key={swatch}
                            type="button"
                            className="admin-chip"
                            aria-pressed={color === swatch}
                            aria-label={`Color ${swatch}`}
                            onClick={() => setColor(swatch)}
                        >
                            <span
                                aria-hidden="true"
                                style={{
                                    width: '12px',
                                    height: '12px',
                                    borderRadius: '999px',
                                    background: swatch,
                                }}
                            />
                        </button>
                    ))}
                </div>
                <button
                    type="submit"
                    className="admin-wm-btn admin-wm-btn--primary"
                    disabled={saving || !label.trim()}
                >
                    <IconPlus size={15} stroke={1.8} aria-hidden="true" />
                    <span>Add Tag</span>
                </button>
            </form>

            {tags.length === 0 ? (
                <AdminStateBlock variant="empty" title="No homework tags configured." />
            ) : (
                <AdminLedgerTable label="Homework tags">
                    <table>
                        <thead>
                            <tr>
                                <th scope="col">Tag</th>
                                <th scope="col">Identifier</th>
                                <th scope="col">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {tags.map((tag) => (
                                <tr key={tag.id}>
                                    <td>
                                        <span className="admin-wm-badge">
                                            <span
                                                aria-hidden="true"
                                                style={{
                                                    width: '10px',
                                                    height: '10px',
                                                    borderRadius: '999px',
                                                    background: tag.color || '#3f6a58',
                                                }}
                                            />
                                            <span>{tag.label}</span>
                                        </span>
                                    </td>
                                    <td className="admin-wm-dim admin-tabular-nums">{tag.id}</td>
                                    <td>
                                        <button
                                            type="button"
                                            className="admin-wm-icon-btn admin-wm-icon-btn--danger"
                                            aria-label={`Delete tag ${tag.label}`}
                                            disabled={saving}
                                            onClick={() => setDeleteTarget(tag)}
                                        >
                                            <IconTrash size={16} stroke={1.8} aria-hidden="true" />
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </AdminLedgerTable>
            )}

            <AdminDangerConfirmDialog
                opened={Boolean(deleteTarget)}
                onClose={() => {
                    if (!saving) setDeleteTarget(null);
                }}
                onConfirm={handleConfirmDelete}
                tier="standard"
                tone="danger"
                title={`Remove tag "${deleteTarget?.label ?? ''}"`}
                description={
                    <p style={{ margin: 0 }}>
                        Removes this homework tag from future assignment creation while keeping historical homework records intact.
                    </p>
                }
                confirmLabel="Remove tag"
                busy={saving}
            />
        </div>
    );
}

export default AdminTagManager;

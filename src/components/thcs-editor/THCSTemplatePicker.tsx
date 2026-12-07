/**
 * THCSTemplatePicker — Soft Iris template picker dialog (Phase 3, Task 7.4)
 */
import { useState, useEffect, useRef } from 'react';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { useAuth } from '../../hooks/useAuth';
import { getMyTemplates, getPublicTemplates } from '../../services/thcsTemplateService';
import type { THCSTestTemplate } from '../../services/thcsTemplateService';
import './THCSStudio.css';

interface THCSTemplatePickerProps {
    opened: boolean;
    onClose: () => void;
    onSelect: (template: THCSTestTemplate) => void;
}

export function THCSTemplatePicker({ opened, onClose, onSelect }: THCSTemplatePickerProps) {
    const { user } = useAuth();
    const [activeTab, setActiveTab] = useState<'mine' | 'public'>('mine');
    const [myTemplates, setMyTemplates] = useState<THCSTestTemplate[]>([]);
    const [publicTemplates, setPublicTemplates] = useState<THCSTestTemplate[]>([]);
    const [loading, setLoading] = useState(false);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const dialogRef = useRef<HTMLDialogElement>(null);
    const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        if (opened && !dialog.open) dialog.showModal();
        if (!opened && dialog.open) dialog.close();
    }, [opened]);

    useEffect(() => {
        if (!opened || !user?.uid) return;
        let cancelled = false;

        const load = async () => {
            setLoading(true);
            try {
                const [mine, pub] = await Promise.all([
                    getMyTemplates(user.uid),
                    getPublicTemplates(),
                ]);
                if (!cancelled) {
                    setMyTemplates(mine);
                    setPublicTemplates(pub.filter((t) => t.ownerId !== user.uid));
                }
            } catch (err) {
                console.error('[THCSTemplatePicker] Load error:', err);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        void load();
        setSelectedId(null);
        return () => { cancelled = true; };
    }, [opened, user?.uid]);

    const currentList = activeTab === 'mine' ? myTemplates : publicTemplates;
    const selectedTemplate = [...myTemplates, ...publicTemplates].find((t) => t.id === selectedId);

    const handleCreate = () => {
        if (selectedTemplate) {
            trackAction('selectTemplate', { source: activeTab });
            onSelect(selectedTemplate);
            onClose();
        }
    };

    return (
        <dialog
            ref={dialogRef}
            onClose={onClose}
            onCancel={(event) => { event.preventDefault(); onClose(); }}
            onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
            aria-label="Create from Template"
            className="thcs-sd-dialog thcs-sd-dialog--lg"
        >
            <div className="thcs-sd-dialog__header">
                <div>
                    <h2 className="thcs-sd-dialog__title">Create from Template</h2>
                    <p className="thcs-sd-dialog__subtitle">
                        Templates provide section names, question counts, and point distribution.
                    </p>
                </div>
                <button type="button" className="thcs-icon-btn" onClick={onClose} aria-label="Close">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                </button>
            </div>

            <div className="thcs-tabs" role="tablist" aria-label="Template source">
                <button
                    type="button"
                    role="tab"
                    className="thcs-tab"
                    aria-selected={activeTab === 'mine'}
                    onClick={() => { setActiveTab('mine'); trackAction('viewTemplateSource', { source: 'mine' }); }}
                >
                    My Templates <span className="thcs-tab__count">{myTemplates.length}</span>
                </button>
                <button
                    type="button"
                    role="tab"
                    className="thcs-tab"
                    aria-selected={activeTab === 'public'}
                    onClick={() => { setActiveTab('public'); trackAction('viewTemplateSource', { source: 'public' }); }}
                >
                    Public <span className="thcs-tab__count">{publicTemplates.length}</span>
                </button>
            </div>

            <div className="thcs-sd-dialog__body">
                {loading ? (
                    <p style={{ margin: '1rem 0', textAlign: 'center', fontSize: '0.84rem', color: 'var(--thcs-ink-muted)' }}>
                        Loading templates…
                    </p>
                ) : currentList.length === 0 ? (
                    <p style={{ margin: '1rem 0', textAlign: 'center', fontSize: '0.84rem', color: 'var(--thcs-ink-muted)' }}>
                        {activeTab === 'mine'
                            ? 'No personal templates yet. Save a test structure from the Review step.'
                            : 'No public templates available yet.'}
                    </p>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                        {currentList.map((tpl) => {
                            const isSelected = tpl.id === selectedId;
                            const totalQ = (tpl.sections || []).reduce((s, sec) => s + (sec.questionCount || 0), 0);
                            const totalPts = (tpl.sections || []).reduce((s, sec) => s + (sec.points || 0), 0);
                            return (
                                <button
                                    key={tpl.id}
                                    type="button"
                                    onClick={() => setSelectedId(tpl.id)}
                                    style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '0.2rem',
                                        width: '100%',
                                        textAlign: 'left',
                                        padding: '0.7rem 0.85rem',
                                        borderRadius: '6px',
                                        border: isSelected ? '1px solid var(--thcs-indigo)' : '1px solid var(--thcs-hairline)',
                                        background: isSelected ? 'var(--thcs-wash-active)' : 'var(--thcs-canvas)',
                                        cursor: 'pointer',
                                        font: 'inherit',
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
                                        <strong style={{ fontSize: '0.875rem', color: isSelected ? 'var(--thcs-indigo-slate)' : 'var(--thcs-ink)' }}>
                                            {tpl.name}
                                        </strong>
                                        <span style={{ fontSize: '0.75rem', color: 'var(--thcs-ink-muted)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                                            {(tpl.sections || []).length} sections · {totalQ} Q · {totalPts} pts
                                        </span>
                                    </div>
                                    {tpl.description && (
                                        <span style={{ fontSize: '0.76rem', color: 'var(--thcs-ink-sec)' }}>
                                            {tpl.description}
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            <div className="thcs-sd-dialog__footer thcs-sd-dialog__footer--end">
                <button type="button" className="thcs-btn thcs-btn--ghost" onClick={onClose}>
                    Cancel
                </button>
                <button
                    type="button"
                    className="thcs-btn thcs-btn--primary"
                    disabled={!selectedTemplate}
                    onClick={handleCreate}
                >
                    Use Template →
                </button>
            </div>
        </dialog>
    );
}

export default THCSTemplatePicker;

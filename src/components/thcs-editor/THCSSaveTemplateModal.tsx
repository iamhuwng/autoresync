/**
 * THCSSaveTemplateModal — Soft Iris Save as Template dialog (Phase 3, Task 7.3)
 */
import { useEffect, useRef, useState } from 'react';
import { toast } from '../modern';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { saveTestAsTemplate } from '../../services/thcsTemplateService';
import type { THCSTest } from '../../types/thcs-test.types';
import './THCSStudio.css';

interface THCSSaveTemplateModalProps {
    opened: boolean;
    onClose: () => void;
    test: THCSTest;
}

export function THCSSaveTemplateModal({ opened, onClose, test }: THCSSaveTemplateModalProps) {
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [isPublic, setIsPublic] = useState(false);
    const [saving, setSaving] = useState(false);
    const dialogRef = useRef<HTMLDialogElement>(null);
    const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        if (opened && !dialog.open) dialog.showModal();
        if (!opened && dialog.open) dialog.close();
    }, [opened]);

    const handleSave = async () => {
        if (!name.trim()) {
            toast.error('Template name is required.');
            return;
        }

        trackAction('saveTemplate');
        setSaving(true);
        try {
            const result = await saveTestAsTemplate(test, name.trim(), description.trim(), isPublic);
            toast.success(`Saved template "${name.trim()}" (ID: ${result.templateId.slice(0, 8)}…).`);
            setName('');
            setDescription('');
            setIsPublic(false);
            onClose();
        } catch (err) {
            console.error('[THCSSaveTemplateModal] Save failed:', err);
            toast.error('Could not save template. Please try again.');
        } finally {
            setSaving(false);
        }
    };

    const sectionSummary = (test.sections || [])
        .map((s) => `${s.name} (${s.questions.length}Q, ${s.totalPoints}pts)`)
        .join(' · ');

    return (
        <dialog
            ref={dialogRef}
            onClose={onClose}
            onCancel={(event) => { event.preventDefault(); onClose(); }}
            onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
            aria-label="Save as Template"
            className="thcs-sd-dialog"
        >
            <div className="thcs-sd-dialog__header">
                <div>
                    <h2 className="thcs-sd-dialog__title">Save as Template</h2>
                    <p className="thcs-sd-dialog__subtitle">
                        Saves section names, point distribution, and question types without question content.
                    </p>
                </div>
                <button type="button" className="thcs-icon-btn" onClick={onClose} aria-label="Close">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                </button>
            </div>

            <div className="thcs-sd-dialog__body">
                <div className="thcs-q-subpanel">
                    <span className="thcs-micro">
                        Structure · {(test.sections || []).length} section(s) · Grade {test.metadata?.gradeLevel || '?'}
                    </span>
                    <div style={{ fontSize: '0.78rem', color: 'var(--thcs-ink-sec)', lineHeight: 1.45 }}>
                        {sectionSummary || 'No sections'}
                    </div>
                </div>

                <label className="thcs-field">
                    <span className="thcs-field__label">Template Name</span>
                    <input
                        className="thcs-line-input"
                        placeholder="e.g., Đề Giữa Kì Lớp 9 — 4 kỹ năng"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                    />
                </label>

                <label className="thcs-field">
                    <span className="thcs-field__label">Description (optional)</span>
                    <textarea
                        className="thcs-line-textarea"
                        placeholder="Notes about this test structure..."
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        rows={2}
                    />
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', fontSize: '0.8125rem', cursor: 'pointer' }}>
                    <input
                        className="thcs-check"
                        type="checkbox"
                        checked={isPublic}
                        onChange={(e) => setIsPublic(e.target.checked)}
                    />
                    <span>Share in Public Templates</span>
                </label>
            </div>

            <div className="thcs-sd-dialog__footer thcs-sd-dialog__footer--end">
                <button type="button" className="thcs-btn thcs-btn--ghost" onClick={onClose} disabled={saving}>
                    Cancel
                </button>
                <button type="button" className="thcs-btn thcs-btn--primary" onClick={handleSave} disabled={saving}>
                    {saving ? 'Saving…' : 'Save Template'}
                </button>
            </div>
        </dialog>
    );
}

export default THCSSaveTemplateModal;

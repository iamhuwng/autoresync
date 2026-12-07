/**
 * THCSBulkPasteModal — Soft Iris bulk question paste dialog (Phase 3, Task 8.2)
 */
import { useState, useMemo, useEffect, useRef } from 'react';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { parseQuestionText } from '../../utils/thcsQuestionParser';
import type { ParsedQuestion } from '../../utils/thcsQuestionParser';
import './THCSStudio.css';

interface THCSBulkPasteModalProps {
    opened: boolean;
    onClose: () => void;
    onImport: (questions: ParsedQuestion[]) => void;
    sectionName: string;
}

export function THCSBulkPasteModal({ opened, onClose, onImport, sectionName }: THCSBulkPasteModalProps) {
    const [text, setText] = useState('');
    const [format, setFormat] = useState<'mcq' | 'fill-in'>('mcq');
    const dialogRef = useRef<HTMLDialogElement>(null);
    const { trackAction } = useFeatureTracking(FEATURE_IDS.testCreation);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        if (opened && !dialog.open) dialog.showModal();
        if (!opened && dialog.open) dialog.close();
    }, [opened]);

    const parseResult = useMemo(() => {
        if (!text.trim()) return { questions: [], errors: [] };
        return parseQuestionText(text, format);
    }, [text, format]);

    const handleImport = () => {
        if (parseResult.questions.length === 0) return;
        trackAction('bulkPasteQuestions', { count: parseResult.questions.length, format });
        onImport(parseResult.questions);
        setText('');
        onClose();
    };

    const handleClose = () => {
        setText('');
        onClose();
    };

    return (
        <dialog
            ref={dialogRef}
            onClose={handleClose}
            onCancel={(event) => { event.preventDefault(); handleClose(); }}
            onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
            aria-label={`Paste Questions — ${sectionName}`}
            className="thcs-sd-dialog thcs-sd-dialog--lg"
        >
            <div className="thcs-sd-dialog__header">
                <div>
                    <h2 className="thcs-sd-dialog__title">Paste Questions — {sectionName}</h2>
                    <p className="thcs-sd-dialog__subtitle">
                        Choose the format matching your pasted questions to import directly into this group.
                    </p>
                </div>
                <button type="button" className="thcs-icon-btn" onClick={handleClose} aria-label="Close">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                </button>
            </div>

            <div className="thcs-sd-dialog__body">
                <label className="thcs-field">
                    <span className="thcs-field__label">Format</span>
                    <select
                        className="thcs-line-select"
                        value={format}
                        onChange={(event) => setFormat(event.currentTarget.value as 'mcq' | 'fill-in')}
                    >
                        <option value="mcq">MCQ (1 per line, with A/B/C/D options)</option>
                        <option value="fill-in">Fill-in-the-blank (with ___ markers)</option>
                    </select>
                </label>

                <label className="thcs-field">
                    <span className="thcs-field__label">Paste your questions here</span>
                    <textarea
                        placeholder={
                            format === 'mcq'
                                ? 'Câu 1: What is the capital of France?\nA. London\nB. Paris\nC. Berlin\nD. Madrid\nĐáp án: B\n\nCâu 2: ...'
                                : 'The capital of France is ___.\nAnswer: Paris\n\nShe ___ to school every day.\nAnswer: goes'
                        }
                        value={text}
                        onChange={(e) => setText(e.currentTarget.value)}
                        rows={10}
                        style={{
                            width: '100%',
                            minHeight: '9rem',
                            padding: '0.75rem',
                            boxSizing: 'border-box',
                            border: '1px solid var(--thcs-control-border)',
                            borderRadius: '6px',
                            background: 'var(--thcs-iris)',
                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                            fontSize: '0.8125rem',
                            lineHeight: 1.5,
                            color: 'var(--thcs-ink)',
                            resize: 'vertical',
                        }}
                    />
                </label>

                {text.trim() && (
                    <div
                        style={{
                            padding: '0.5rem 0.75rem',
                            borderLeft: `3px solid ${parseResult.questions.length > 0 ? 'var(--thcs-ok)' : 'var(--thcs-danger)'}`,
                            background: parseResult.questions.length > 0 ? 'var(--thcs-ok-bg)' : 'var(--thcs-danger-bg)',
                            color: parseResult.questions.length > 0 ? 'var(--thcs-ok)' : 'var(--thcs-danger)',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            fontVariantNumeric: 'tabular-nums',
                        }}
                    >
                        {parseResult.questions.length} question{parseResult.questions.length !== 1 ? 's' : ''} detected
                        {parseResult.errors.length > 0 && ` · ${parseResult.errors.length} warning${parseResult.errors.length !== 1 ? 's' : ''}`}
                    </div>
                )}

                {parseResult.errors.length > 0 && (
                    <div
                        role="status"
                        style={{
                            padding: '0.65rem 0.85rem',
                            borderLeft: '3px solid #c27803',
                            background: 'var(--thcs-warn-bg)',
                            color: 'var(--thcs-warn)',
                            fontSize: '0.78rem',
                        }}
                    >
                        <strong>Parse Warnings</strong>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem', marginTop: '0.3rem' }}>
                            {parseResult.errors.slice(0, 5).map((err, i) => (
                                <span key={i}>Line {err.line}: {err.message}</span>
                            ))}
                            {parseResult.errors.length > 5 && (
                                <span>…and {parseResult.errors.length - 5} more</span>
                            )}
                        </div>
                    </div>
                )}
            </div>

            <div className="thcs-sd-dialog__footer thcs-sd-dialog__footer--end">
                <button type="button" className="thcs-btn thcs-btn--ghost" onClick={handleClose}>
                    Cancel
                </button>
                <button
                    type="button"
                    className="thcs-btn thcs-btn--primary"
                    disabled={parseResult.questions.length === 0}
                    onClick={handleImport}
                >
                    Import {parseResult.questions.length} Question{parseResult.questions.length !== 1 ? 's' : ''} →
                </button>
            </div>
        </dialog>
    );
}

export default THCSBulkPasteModal;

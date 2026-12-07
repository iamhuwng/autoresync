/**
 * THCSVersionDropdown — Soft Iris version changelog viewer for Studio re-publish.
 * Replaces raw alert() with shared toast.error(); zero glass/gradient chrome.
 */
import React, { useState, useEffect } from 'react';
import { ref, get } from 'firebase/database';
// @ts-ignore
import { database } from '../../services/firebase';
import { reconstructVersion, type ChangelogEntry } from '../../services/thcsTestStorage';
import { toast } from '../modern/ToastNotification';
import type { THCSTest } from '../../types/thcs-test.types';
import './THCSStudio.css';

interface THCSVersionDropdownProps {
    testId: string;
    currentData: THCSTest;
}

const INITIAL_SHOW_COUNT = 20;

export const THCSVersionDropdown: React.FC<THCSVersionDropdownProps> = ({
    testId,
    currentData,
}) => {
    const [entries, setEntries] = useState<Array<{ key: string } & ChangelogEntry>>([]);
    const [loading, setLoading] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const [selectedKey, setSelectedKey] = useState<string | null>(null);
    const [reconstructedData, setReconstructedData] = useState<THCSTest | null>(null);
    const [reconstructing, setReconstructing] = useState(false);
    const [showDiff, setShowDiff] = useState(false);
    const [isOpen, setIsOpen] = useState(false);

    useEffect(() => {
        if (!testId) return;
        let cancelled = false;
        setLoading(true);
        const changelogRef = ref(database, `tests/${testId}/_changelog`);
        get(changelogRef)
            .then((snapshot) => {
                if (cancelled) return;
                if (snapshot.exists()) {
                    const data = snapshot.val();
                    const parsed = Object.entries(data)
                        .map(([key, entry]: [string, any]) => ({
                            key,
                            publishedAt: entry.publishedAt,
                            publishedBy: entry.publishedBy,
                            label: entry.label,
                            previousValues: entry.previousValues || {},
                        }))
                        .sort((a, b) => b.publishedAt - a.publishedAt);
                    setEntries(parsed);
                }
            })
            .catch((err) => {
                if (!cancelled) console.error('Failed to load changelog:', err);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; };
    }, [testId]);

    const handleViewVersion = async (key: string) => {
        setSelectedKey(key);
        setReconstructing(true);
        setReconstructedData(null);
        setShowDiff(false);

        try {
            const data = await reconstructVersion(testId, key);
            setReconstructedData(data);
        } catch (err) {
            console.error('Failed to reconstruct version:', err);
            toast.error('Could not load this version. Try again.');
        } finally {
            setReconstructing(false);
        }
    };

    const displayedEntries = showAll ? entries : entries.slice(0, INITIAL_SHOW_COUNT);

    if (entries.length === 0 && !loading) {
        return null;
    }

    const formatDate = (ts: number) => {
        const d = new Date(ts);
        return (
            d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }) +
            ' ' +
            d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
        );
    };

    const getNestedValue = (obj: any, path: string): any => {
        const parts = path.split('~');
        let current = obj;
        for (const part of parts) {
            if (current === undefined || current === null) return undefined;
            current = current[part];
        }
        return current;
    };

    const computeDiffFields = (): Array<{ path: string; oldVal: any; newVal: any }> => {
        if (!reconstructedData || !selectedKey) return [];
        const entry = entries.find((e) => e.key === selectedKey);
        if (!entry) return [];

        return Object.entries(entry.previousValues).map(([path, oldVal]) => ({
            path,
            oldVal,
            newVal: getNestedValue(currentData, path),
        }));
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            <button
                type="button"
                className="thcs-btn thcs-btn--sm"
                aria-expanded={isOpen}
                onClick={() => setIsOpen(!isOpen)}
                style={{ alignSelf: 'flex-start', fontVariantNumeric: 'tabular-nums' }}
            >
                <span>
                    Version history · v{entries.length + 1} ({entries.length} edit{entries.length !== 1 ? 's' : ''})
                </span>
                <svg
                    width="12"
                    height="12"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                    style={{ transform: isOpen ? 'rotate(180deg)' : undefined, transition: 'transform 0.14s ease' }}
                >
                    <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
            </button>

            {isOpen && (
                <div
                    style={{
                        borderRadius: '6px',
                        border: '1px solid var(--thcs-hairline)',
                        background: 'var(--thcs-canvas)',
                        padding: '0.65rem',
                        maxHeight: 280,
                        overflowY: 'auto',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.3rem',
                    }}
                >
                    {loading && (
                        <div style={{ textAlign: 'center', padding: '0.75rem', fontSize: '0.78rem', color: 'var(--thcs-ink-muted)' }}>
                            Loading…
                        </div>
                    )}

                    {displayedEntries.map((entry) => {
                        const selected = selectedKey === entry.key;
                        return (
                            <button
                                key={entry.key}
                                type="button"
                                onClick={() => setSelectedKey(entry.key)}
                                style={{
                                    width: '100%',
                                    textAlign: 'left',
                                    padding: '0.45rem 0.6rem',
                                    borderRadius: '5px',
                                    border: selected ? '1px solid var(--thcs-indigo)' : '1px solid transparent',
                                    background: selected ? 'var(--thcs-wash-active)' : 'transparent',
                                    cursor: 'pointer',
                                    font: 'inherit',
                                }}
                            >
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                                    <span style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--thcs-ink)' }}>
                                        {entry.label}
                                    </span>
                                    <span style={{ fontSize: '0.7rem', color: 'var(--thcs-ink-muted)', fontVariantNumeric: 'tabular-nums' }}>
                                        {formatDate(entry.publishedAt)}
                                    </span>
                                </div>
                                <div style={{ fontSize: '0.7rem', color: 'var(--thcs-ink-muted)', marginTop: 2 }}>
                                    by {entry.publishedBy.substring(0, 12)}…
                                </div>
                            </button>
                        );
                    })}

                    {entries.length > INITIAL_SHOW_COUNT && !showAll && (
                        <button
                            type="button"
                            className="thcs-text-link"
                            onClick={() => setShowAll(true)}
                            style={{ alignSelf: 'center', marginTop: '0.25rem' }}
                        >
                            Show all {entries.length} versions →
                        </button>
                    )}

                    {selectedKey && (
                        <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.4rem', paddingTop: '0.5rem', borderTop: '1px solid var(--thcs-hairline)' }}>
                            <button
                                type="button"
                                className="thcs-btn thcs-btn--sm"
                                style={{ flex: 1 }}
                                onClick={() => handleViewVersion(selectedKey)}
                                disabled={reconstructing}
                            >
                                {reconstructing ? 'Loading…' : 'View Version'}
                            </button>
                            <button
                                type="button"
                                className="thcs-btn thcs-btn--sm"
                                style={{ flex: 1 }}
                                onClick={() => setShowDiff(true)}
                                disabled={!reconstructedData || reconstructing}
                            >
                                Compare
                            </button>
                        </div>
                    )}
                </div>
            )}

            {/* Read-only version overlay */}
            {reconstructedData && !showDiff && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="Version snapshot"
                    style={{
                        position: 'fixed',
                        inset: 0,
                        background: 'rgba(15, 23, 42, 0.48)',
                        zIndex: 2400,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1rem',
                    }}
                    onClick={(e) => { if (e.target === e.currentTarget) setReconstructedData(null); }}
                >
                    <div
                        style={{
                            maxWidth: 760,
                            width: '100%',
                            maxHeight: '88dvh',
                            overflowY: 'auto',
                            borderRadius: '10px',
                            border: '1px solid var(--thcs-outer-border)',
                            background: 'var(--thcs-canvas)',
                            boxShadow: 'var(--thcs-shadow-modal)',
                        }}
                    >
                        <div className="thcs-sd-dialog__header">
                            <div>
                                <h3 className="thcs-sd-dialog__title">
                                    Version: {entries.find((e) => e.key === selectedKey)?.label || selectedKey}
                                </h3>
                                <p className="thcs-sd-dialog__subtitle">Read-only snapshot</p>
                            </div>
                            <button type="button" className="thcs-icon-btn" onClick={() => setReconstructedData(null)} aria-label="Close">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                                    <path d="M18 6 6 18M6 6l12 12" />
                                </svg>
                            </button>
                        </div>
                        <div className="thcs-sd-dialog__body">
                            <div style={{ fontSize: '0.875rem', fontWeight: 650 }}>{reconstructedData.metadata?.title}</div>
                            <div style={{ fontSize: '0.78rem', color: 'var(--thcs-ink-muted)', fontVariantNumeric: 'tabular-nums' }}>
                                {reconstructedData.questionCount} questions · {reconstructedData.totalPoints} pts · {reconstructedData.metadata?.duration}m · {reconstructedData.sections?.length || 0} sections
                            </div>
                            {reconstructedData.sections?.map((section, i) => (
                                <div key={section.id || i} className="thcs-q-subpanel">
                                    <div style={{ fontWeight: 650, fontSize: '0.84rem', color: 'var(--thcs-indigo-slate)' }}>
                                        {section.name}
                                    </div>
                                    <div style={{ fontSize: '0.75rem', color: 'var(--thcs-ink-muted)', fontVariantNumeric: 'tabular-nums' }}>
                                        {section.questions?.length || 0} questions · {section.totalPoints} pts · {section.pointMode}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {/* Diff overlay */}
            {showDiff && reconstructedData && (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="Compare version with current"
                    style={{
                        position: 'fixed',
                        inset: 0,
                        background: 'rgba(15, 23, 42, 0.48)',
                        zIndex: 2400,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1rem',
                    }}
                    onClick={(e) => { if (e.target === e.currentTarget) setShowDiff(false); }}
                >
                    <div
                        style={{
                            maxWidth: 860,
                            width: '100%',
                            maxHeight: '88dvh',
                            overflowY: 'auto',
                            borderRadius: '10px',
                            border: '1px solid var(--thcs-outer-border)',
                            background: 'var(--thcs-canvas)',
                            boxShadow: 'var(--thcs-shadow-modal)',
                        }}
                    >
                        <div className="thcs-sd-dialog__header">
                            <h3 className="thcs-sd-dialog__title">
                                Compare: {entries.find((e) => e.key === selectedKey)?.label} → Current
                            </h3>
                            <button type="button" className="thcs-icon-btn" onClick={() => setShowDiff(false)} aria-label="Close">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                                    <path d="M18 6 6 18M6 6l12 12" />
                                </svg>
                            </button>
                        </div>
                        <div className="thcs-sd-dialog__body">
                            {computeDiffFields().length === 0 ? (
                                <p style={{ margin: '1rem 0', textAlign: 'center', color: 'var(--thcs-ink-muted)', fontSize: '0.84rem' }}>
                                    No differences found.
                                </p>
                            ) : (
                                <table className="thcs-review-table">
                                    <thead>
                                        <tr>
                                            <th>Field</th>
                                            <th>Previous</th>
                                            <th>Current</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {computeDiffFields().map((field, i) => (
                                            <tr key={i}>
                                                <td style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.75rem' }}>
                                                    {field.path.replace(/~/g, ' → ')}
                                                </td>
                                                <td style={{ color: 'var(--thcs-danger)' }}>
                                                    {field.oldVal === null ? <em>New field</em> : String(field.oldVal).substring(0, 80)}
                                                </td>
                                                <td style={{ color: 'var(--thcs-ok)', textAlign: 'left' }}>
                                                    {field.newVal === undefined ? <em>Removed</em> : String(field.newVal).substring(0, 80)}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default THCSVersionDropdown;

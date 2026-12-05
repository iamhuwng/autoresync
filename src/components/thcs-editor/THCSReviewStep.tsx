/**
 * THCSReviewStep — Soft Iris Split Desk Review & Publish step (Opus 5.5 UX upgrades).
 * - Left #ffffff summary (part-grouped section table for >=4 sections) and grouped Readiness Checklist
 *   (Blockers with collapsed per-question missing-key jump chips, Warnings including key-spread skew, Passed).
 * - Right #f6f7fc Student Preview trigger, Publish Settings, Version History, Fix-next shortcut, and Publish actions.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { THCSPreviewOverlay } from './THCSPreviewOverlay';
import { THCSVersionDropdown } from './THCSVersionDropdown';
import { THCSSaveTemplateModal } from './THCSSaveTemplateModal';
import type { THCSTestMetadata, THCSSection, THCSTest } from '../../types/thcs-test.types';
import type { ThcsValidationIssue, ThcsValidationIssueTarget } from '../../hooks/thcs/useThcsValidation';
import {
    classifyThcsExamPart,
    getThcsAnswerKeyStats,
    getThcsKeySpread,
    getThcsSectionEffectivePoints,
    isThcsQuestionAnswered,
    THCS_EXAM_PARTS,
} from '../../utils/thcsQuestionReadiness';
import './THCSStudio.css';

export interface THCSReviewStepProps {
    metadata: THCSTestMetadata;
    sections: THCSSection[];
    isPublic: boolean;
    errors: string[];
    warnings: string[];
    issues?: ThcsValidationIssue[];
    isValid: boolean;
    isPublishing: boolean;
    isSavingDraft: boolean;
    publishedTestId: string | null;
    draftId: string | null;
    userId: string;
    showPublishWarnings: boolean;
    firstIssueTarget?: ThcsValidationIssueTarget | null;
    onJumpToIssue?: (target: ThcsValidationIssueTarget) => void;
    onOpenPreview?: () => void;
    onPublish: () => void;
    onSaveDraft: () => void;
    onDuplicate: () => void;
    onSetShowPublishWarnings: (val: boolean) => void;
    onIsPublicChange: (value: boolean) => void;
}

const THCSReviewStep: React.FC<THCSReviewStepProps> = ({
    metadata,
    sections,
    isPublic,
    errors,
    warnings,
    issues,
    isValid,
    isPublishing,
    isSavingDraft,
    publishedTestId,
    draftId,
    userId,
    showPublishWarnings,
    firstIssueTarget,
    onJumpToIssue,
    onOpenPreview,
    onPublish,
    onSaveDraft,
    onDuplicate,
    onSetShowPublishWarnings,
    onIsPublicChange,
}) => {
    const [showLocalPreview, setShowLocalPreview] = useState(false);
    const [showTemplateModal, setShowTemplateModal] = useState(false);
    const [saveAsTemplate, setSaveAsTemplate] = useState(false);
    const publishWarningsDialog = useRef<HTMLDialogElement>(null);

    useEffect(() => {
        const dialog = publishWarningsDialog.current;
        if (!dialog) return;
        if (showPublishWarnings && !dialog.open) dialog.showModal();
        if (!showPublishWarnings && dialog.open) dialog.close();
    }, [showPublishWarnings]);

    const totalQuestions = sections.reduce((sum, s) => sum + s.questions.length, 0);
    const totalPoints = Math.round(sections.reduce((sum, s) => sum + getThcsSectionEffectivePoints(s), 0) * 100) / 100;
    const { missingCount, totalQuestions: gradableCount } = getThcsAnswerKeyStats(sections);
    const keySpread = useMemo(() => getThcsKeySpread(sections), [sections]);

    const missingKeyQuestions = useMemo(() => {
        const list: Array<{ sectionId: string; questionId: string; questionNumber: number }> = [];
        sections.forEach((sec) => {
            sec.questions.forEach((q) => {
                if (q.type !== 'raw-text-fallback' && !isThcsQuestionAnswered(q)) {
                    list.push({ sectionId: sec.id, questionId: q.id, questionNumber: q.questionNumber });
                }
            });
        });
        return list;
    }, [sections]);

    const groupedSummary = useMemo(() => {
        if (sections.length < 4) return null;
        return THCS_EXAM_PARTS.map((part) => {
            const items = sections
                .map((section, idx) => ({ section, idx }))
                .filter(({ section }) => classifyThcsExamPart(section) === part.key);
            const partQuestions = items.reduce((sum, { section }) => sum + section.questions.length, 0);
            const partPoints = Math.round(
                items.reduce((sum, { section }) => sum + getThcsSectionEffectivePoints(section), 0) * 100,
            ) / 100;
            return { part, items, partQuestions, partPoints };
        }).filter((g) => g.items.length > 0);
    }, [sections]);

    const testObj: THCSTest = {
        id: publishedTestId || draftId || '',
        testType: 'THCS-THPT',
        createdBy: userId,
        ownerId: userId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        metadata,
        sections,
        totalPoints,
        questionCount: totalQuestions,
        isPublic,
        isComplete: true,
    } as THCSTest;

    const allAnswered = gradableCount === 0 ? sections.length > 0 : missingCount === 0;
    const pointsConfigured = totalPoints > 0;
    const setupOk = Boolean(
        metadata.title?.trim() &&
        metadata.duration > 0 &&
        metadata.gradeLevel &&
        metadata.examType?.trim(),
    );

    const structuredContentErrors = useMemo(() => {
        if (issues) {
            return issues.filter((i) => i.severity === 'error' && i.category === 'content');
        }
        return errors
            .filter(
                (e) =>
                    !e.toLowerCase().includes('answer') &&
                    !e.toLowerCase().includes('points') &&
                    !e.toLowerCase().includes('title') &&
                    !e.toLowerCase().includes('duration'),
            )
            .map((message) => ({
                severity: 'error' as const,
                category: 'content' as const,
                message,
                target: firstIssueTarget ?? undefined,
            }));
    }, [issues, errors, firstIssueTarget]);

    const combinedWarnings = useMemo(() => {
        const list = [...warnings];
        if (keySpread.isSkewed && keySpread.dominantLetter) {
            list.push(
                `MCQ answer key skew: ${keySpread.counts[keySpread.dominantLetter]}/${keySpread.total} answers (${keySpread.dominantPct}%) are ${keySpread.dominantLetter}.`,
            );
        }
        return list;
    }, [warnings, keySpread]);

    const blockers: Array<{
        key: string;
        label: string;
        actionLabel?: string;
        onAction?: () => void;
        missingChips?: typeof missingKeyQuestions;
    }> = [];

    const hasSetupErrors = issues ? issues.some((i) => i.severity === 'error' && i.category === 'setup') : !setupOk;
    if (hasSetupErrors) {
        blockers.push({
            key: 'setup',
            label: 'Title, grade, exam type, and duration are required',
            actionLabel: onJumpToIssue ? 'Fix in Setup' : undefined,
            onAction: onJumpToIssue ? () => onJumpToIssue({ step: 0 }) : undefined,
        });
    }
    const hasAnswerKeyErrors = issues
        ? issues.some((i) => i.severity === 'error' && i.category === 'answer-key')
        : !allAnswered;
    if (hasAnswerKeyErrors) {
        blockers.push({
            key: 'answers',
            label: `${missingCount} question${missingCount === 1 ? '' : 's'} missing answer keys`,
            actionLabel: onJumpToIssue ? 'Fix in Answer Key' : undefined,
            onAction: onJumpToIssue ? () => onJumpToIssue({ step: 2, filterMissing: true }) : undefined,
            missingChips: missingKeyQuestions,
        });
    }
    structuredContentErrors.forEach((issue, i) => {
        const target = issue.target ?? firstIssueTarget ?? undefined;
        blockers.push({
            key: `content-${i}`,
            label: issue.message,
            actionLabel: onJumpToIssue && target ? 'Go to issue' : undefined,
            onAction: onJumpToIssue && target ? () => onJumpToIssue(target) : undefined,
        });
    });

    const passedChecks: string[] = [];
    if (!hasSetupErrors) passedChecks.push('Title, grade, exam type, and duration set');
    if (!hasAnswerKeyErrors && gradableCount > 0) passedChecks.push('Answer key is complete');
    if (pointsConfigured) passedChecks.push(`Total points configured (${totalPoints} pts)`);

    const handlePreviewClick = () => {
        if (onOpenPreview) {
            onOpenPreview();
        } else {
            setShowLocalPreview(true);
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto' }}>
            <div className="thcs-review-desk">
                {/* LEFT PURE WHITE PLANE */}
                <div className="thcs-review-left">
                    <div>
                        <span className="thcs-micro">Test Summary</span>
                        <h2
                            style={{
                                margin: '0.35rem 0 0',
                                fontSize: '1.15rem',
                                fontWeight: 650,
                                letterSpacing: '-0.02em',
                                color: 'var(--thcs-ink)',
                            }}
                        >
                            {metadata.title || '(untitled)'}
                        </h2>
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: '0.4rem',
                                marginTop: '0.35rem',
                                fontSize: '0.78rem',
                                color: 'var(--thcs-ink-muted)',
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        >
                            <span className="thcs-dot thcs-dot--sky" aria-hidden="true" />
                            <span style={{ color: 'var(--thcs-ink-sec)', fontWeight: 500 }}>THCS-THPT</span>
                            <span>·</span>
                            <span>Grade {metadata.gradeLevel || '—'}</span>
                            <span>·</span>
                            <span>{metadata.duration || 0}m</span>
                            <span>·</span>
                            <span>{metadata.examType || '—'}</span>
                            <span>·</span>
                            <span>{totalQuestions} question{totalQuestions !== 1 ? 's' : ''}</span>
                            <span>·</span>
                            <span>{totalPoints} pts</span>
                        </div>
                    </div>

                    {sections.length > 0 && (
                        <table className="thcs-review-table">
                            <thead>
                                <tr>
                                    <th>Section</th>
                                    <th>Questions</th>
                                    <th>Points</th>
                                </tr>
                            </thead>
                            <tbody>
                                {groupedSummary
                                    ? groupedSummary.map(({ part, items, partQuestions, partPoints }) => (
                                        <React.Fragment key={part.key}>
                                            <tr style={{ background: 'var(--thcs-iris)' }}>
                                                <td style={{ fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--thcs-ink-muted)', paddingLeft: '0.35rem' }}>
                                                    {part.label}
                                                </td>
                                                <td style={{ fontSize: '0.72rem', fontWeight: 650, color: 'var(--thcs-ink-muted)' }}>
                                                    {partQuestions}
                                                </td>
                                                <td style={{ fontSize: '0.72rem', fontWeight: 650, color: 'var(--thcs-ink-muted)', paddingRight: '0.35rem' }}>
                                                    {partPoints}
                                                </td>
                                            </tr>
                                            {items.map(({ section, idx }) => (
                                                <tr key={section.id || idx}>
                                                    <td style={{ paddingLeft: '0.65rem' }}>{section.name || `Part ${idx + 1}`}</td>
                                                    <td>{section.questions.length}</td>
                                                    <td>{getThcsSectionEffectivePoints(section)}</td>
                                                </tr>
                                            ))}
                                        </React.Fragment>
                                    ))
                                    : sections.map((section, idx) => (
                                        <tr key={section.id || idx}>
                                            <td>{section.name || `Part ${idx + 1}`}</td>
                                            <td>{section.questions.length}</td>
                                            <td>{getThcsSectionEffectivePoints(section)}</td>
                                        </tr>
                                    ))}
                            </tbody>
                        </table>
                    )}

                    {/* Grouped Readiness Checklist: Blockers → Warnings → Passed */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                        <span className="thcs-micro">Readiness Checklist</span>

                        {blockers.length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--thcs-danger)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                    Blockers ({blockers.length})
                                </span>
                                {blockers.map((item) => (
                                    <div key={item.key} style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                        <CheckRow
                                            label={item.label}
                                            ok={false}
                                            actionLabel={item.actionLabel}
                                            onAction={item.onAction}
                                        />
                                        {item.missingChips && item.missingChips.length > 0 && onJumpToIssue && (
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', paddingLeft: '1.4rem' }}>
                                                {item.missingChips.slice(0, 12).map((chip) => (
                                                    <button
                                                        key={chip.questionId}
                                                        type="button"
                                                        className="thcs-health-chip is-warn"
                                                        style={{ padding: '0.1rem 0.45rem', fontSize: '0.7rem' }}
                                                        onClick={() =>
                                                            onJumpToIssue({
                                                                step: 1,
                                                                sectionId: chip.sectionId,
                                                                questionId: chip.questionId,
                                                            })
                                                        }
                                                    >
                                                        Q{chip.questionNumber}
                                                    </button>
                                                ))}
                                                {item.missingChips.length > 12 && (
                                                    <span style={{ fontSize: '0.72rem', color: 'var(--thcs-ink-muted)', alignSelf: 'center' }}>
                                                        +{item.missingChips.length - 12} more
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}

                        {combinedWarnings.length > 0 && (
                            <div
                                style={{
                                    padding: '0.75rem 0.9rem',
                                    borderLeft: '3px solid #c27803',
                                    background: 'var(--thcs-warn-bg)',
                                    borderRadius: '0 6px 6px 0',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '0.3rem',
                                }}
                            >
                                <span className="thcs-micro" style={{ color: 'var(--thcs-warn)' }}>
                                    Warnings ({combinedWarnings.length})
                                </span>
                                {combinedWarnings.map((w, i) => (
                                    <div key={i} style={{ fontSize: '0.8rem', color: 'var(--thcs-warn)', lineHeight: 1.45 }}>
                                        {w.replace(/^⚠️\s*/, '')}
                                    </div>
                                ))}
                            </div>
                        )}

                        {passedChecks.length > 0 && (
                            <details className="thcs-details" style={{ borderWidth: 1, borderStyle: 'solid', borderColor: 'var(--thcs-hairline)', borderRadius: 6 }}>
                                <summary style={{ padding: '0.45rem 0.75rem' }}>
                                    <span style={{ fontSize: '0.74rem', fontWeight: 650, color: 'var(--thcs-ok)' }}>
                                        Passed ({passedChecks.length})
                                    </span>
                                    <span className="thcs-details__preview">
                                        {passedChecks.join(' · ')}
                                    </span>
                                </summary>
                                <div className="thcs-details__body" style={{ padding: '0.55rem 0.75rem', gap: '0.35rem' }}>
                                    {passedChecks.map((label) => (
                                        <CheckRow key={label} label={label} ok={true} />
                                    ))}
                                </div>
                            </details>
                        )}
                    </div>
                </div>

                {/* RIGHT SOFT IRIS PLANE */}
                <div className="thcs-review-right">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                        <span className="thcs-micro">Student Preview</span>
                        <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--thcs-ink-sec)', lineHeight: 1.45 }}>
                            Inspect the student layout or test interactive timing and auto-grading before publishing.
                        </p>
                        <div>
                            <button type="button" className="thcs-btn" onClick={handlePreviewClick}>
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                                    <circle cx="12" cy="12" r="3" />
                                </svg>
                                Open Full Preview
                            </button>
                        </div>
                    </div>

                    <div style={{ paddingTop: '1rem', borderTop: '1px solid var(--thcs-hairline)', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                        <span className="thcs-micro">Publish Settings</span>
                        <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem', fontSize: '0.8125rem', cursor: 'pointer' }}>
                            <input
                                className="thcs-check"
                                type="checkbox"
                                aria-label="Share in Public Library"
                                checked={isPublic}
                                onChange={(e) => onIsPublicChange(e.target.checked)}
                                style={{ marginTop: 2 }}
                            />
                            <span>
                                <strong style={{ display: 'block', fontWeight: 600, color: 'var(--thcs-ink)' }}>
                                    Share in Public Library
                                </strong>
                                <span style={{ fontSize: '0.74rem', color: 'var(--thcs-ink-muted)' }}>
                                    Allow other teachers to assign or copy this test
                                </span>
                            </span>
                        </label>

                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.55rem', fontSize: '0.8125rem', cursor: 'pointer' }}>
                            <input
                                className="thcs-check"
                                type="checkbox"
                                checked={saveAsTemplate}
                                onChange={(e) => setSaveAsTemplate(e.currentTarget.checked)}
                            />
                            <span>Save section structure as Template</span>
                        </label>
                    </div>

                    {publishedTestId && (
                        <div style={{ paddingTop: '1rem', borderTop: '1px solid var(--thcs-hairline)' }}>
                            <THCSVersionDropdown testId={publishedTestId} currentData={testObj} />
                        </div>
                    )}

                    <div style={{ marginTop: 'auto', paddingTop: '1rem', borderTop: '1px solid var(--thcs-hairline)', display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                        {!isValid && firstIssueTarget && onJumpToIssue && (
                            <button
                                type="button"
                                className="thcs-btn"
                                style={{ width: '100%', borderColor: 'var(--thcs-warn-border)', color: 'var(--thcs-warn)', background: 'var(--thcs-warn-bg)' }}
                                onClick={() => onJumpToIssue(firstIssueTarget)}
                            >
                                Fix next issue →
                            </button>
                        )}

                        <button
                            type="button"
                            className="thcs-btn thcs-btn--primary"
                            style={{ width: '100%' }}
                            disabled={!isValid || isPublishing}
                            onClick={() => {
                                if (saveAsTemplate) setShowTemplateModal(true);
                                onPublish();
                            }}
                        >
                            {isPublishing ? 'Publishing…' : 'Publish Test'}
                        </button>

                        {!isValid && errors.length > 0 && (
                            <p role="status" style={{ margin: 0, fontSize: '0.75rem', color: 'var(--thcs-warn)', lineHeight: 1.4 }}>
                                {errors[0]}
                                {errors.length > 1 ? ` (+${errors.length - 1} more)` : ''}
                            </p>
                        )}

                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <button
                                type="button"
                                className="thcs-btn"
                                style={{ flex: 1 }}
                                disabled={isSavingDraft}
                                onClick={onSaveDraft}
                            >
                                {isSavingDraft ? 'Saving...' : 'Save as Draft'}
                            </button>
                            {draftId && (
                                <button
                                    type="button"
                                    className="thcs-btn thcs-btn--ghost"
                                    style={{ flex: 1 }}
                                    onClick={onDuplicate}
                                >
                                    Duplicate as draft
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Publish Warnings Dialog */}
            <dialog
                ref={publishWarningsDialog}
                className="thcs-sd-dialog thcs-sd-dialog--sm"
                aria-label="Publish with Warnings?"
                onClose={() => onSetShowPublishWarnings(false)}
                onCancel={(event) => {
                    event.preventDefault();
                    onSetShowPublishWarnings(false);
                }}
                onKeyDown={(event) => {
                    if (event.key === 'Escape') event.stopPropagation();
                }}
            >
                <div className="thcs-sd-dialog__header">
                    <h3 className="thcs-sd-dialog__title">Publish with Warnings?</h3>
                </div>
                <div className="thcs-sd-dialog__body">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                        {warnings.map((w, i) => (
                            <div
                                key={i}
                                style={{
                                    padding: '0.45rem 0.7rem',
                                    borderLeft: '3px solid #c27803',
                                    background: 'var(--thcs-warn-bg)',
                                    fontSize: '0.8125rem',
                                    color: 'var(--thcs-warn)',
                                }}
                            >
                                {w.replace(/^⚠️\s*/, '')}
                            </div>
                        ))}
                    </div>
                </div>
                <div className="thcs-sd-dialog__footer thcs-sd-dialog__footer--end">
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--ghost"
                        onClick={() => onSetShowPublishWarnings(false)}
                        autoFocus
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        className="thcs-btn thcs-btn--primary"
                        onClick={onPublish}
                        disabled={isPublishing}
                    >
                        Proceed Anyway
                    </button>
                </div>
            </dialog>

            {/* Fallback Preview Overlay when rendered standalone without host preview */}
            {showLocalPreview && !onOpenPreview && (
                <THCSPreviewOverlay
                    sections={sections}
                    metadata={metadata}
                    onClose={() => setShowLocalPreview(false)}
                />
            )}

            <THCSSaveTemplateModal
                opened={showTemplateModal}
                onClose={() => setShowTemplateModal(false)}
                test={testObj}
            />
        </div>
    );
};

const CheckRow: React.FC<{
    label: string;
    ok: boolean;
    actionLabel?: string;
    onAction?: () => void;
}> = ({ label, ok, actionLabel, onAction }) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', fontSize: '0.8125rem', color: ok ? 'var(--thcs-ink)' : 'var(--thcs-warn)' }}>
        {ok ? (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#176b35" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 6 9 17l-5-5" />
            </svg>
        ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#805b00" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 8v5M12 16h.01" />
            </svg>
        )}
        <span>{label}</span>
        {!ok && actionLabel && onAction && (
            <button type="button" className="thcs-text-link" onClick={onAction}>
                {actionLabel}
            </button>
        )}
    </div>
);

export default THCSReviewStep;

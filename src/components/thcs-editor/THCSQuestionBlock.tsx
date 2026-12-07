/**
 * THCSQuestionBlock — Soft Iris focused question editor.
 * Zero @mantine/core imports; supports readOnly mode and safe async image upload by question ID.
 */
import React, { useRef, useState, useCallback, useEffect } from 'react';
import type { THCSQuestion, MCQIntent, THCSQuestionType } from '../../types/thcs-test.types';
import { INSTRUCTION_TEMPLATES } from '../../types/thcs-test.types';
import THCSPronunciationOptions from './THCSPronunciationOptions';
import THCSErrorIdentification from './THCSErrorIdentification';
import THCSFillInBlock from './THCSFillInBlock';
import THCSWritingBlock from './THCSWritingBlock';
import THCSClozeWordBankBlock from './THCSClozeWordBankBlock';
import r2StorageService from '../../services/r2Storage';
import { useClipboard } from '../../core/platform/hooks/useClipboard';
import { toast } from '../modern/ToastNotification';
import { parseSmartPastedMcq } from '../../utils/thcsQuestionReadiness';
import './THCSStudio.css';

interface THCSQuestionBlockProps {
    question: THCSQuestion;
    questionIndex: number;
    globalNumber: number;
    sectionPointMode: 'auto' | 'manual';
    draftId: string | null;
    readOnly?: boolean;
    onUpdate: (question: THCSQuestion) => void;
    onPatchById?: (questionId: string, patch: Partial<THCSQuestion> & { _imageKey?: string }) => void;
    onUploadingChange?: (uploading: boolean) => void;
    onDelete: () => void;
    onMoveUp: () => void;
    onMoveDown: () => void;
    canMoveUp: boolean;
    canMoveDown: boolean;
    onTrackAction?: (actionName: string, metadata?: Record<string, unknown>) => void;
}

const QUESTION_TYPE_OPTIONS = [
    {
        group: 'MCQ',
        items: [
            { value: 'pronunciation', label: 'Pronunciation' },
            { value: 'word-stress', label: 'Word Stress' },
            { value: 'mcq-grammar', label: 'Grammar MCQ' },
            { value: 'mcq-vocabulary', label: 'Vocabulary MCQ' },
            { value: 'mcq-sign-notice', label: 'Sign/Notice MCQ' },
            { value: 'dialogue-response', label: 'Dialogue Response' },
            { value: 'reading-cloze-mcq', label: 'Reading Cloze' },
            { value: 'reading-comprehension', label: 'Reading Comprehension' },
            { value: 'reading-announcement', label: 'Reading Announcement' },
            { value: 'sentence-arrangement', label: 'Sentence Arrangement' },
            { value: 'closest-meaning', label: 'Closest Meaning' },
            { value: 'error-identification', label: 'Error Identification' },
            { value: 'synonym-mcq', label: 'Synonym' },
            { value: 'antonym-mcq', label: 'Antonym' },
            { value: 'word-reference', label: 'Word Reference' },
        ],
    },
    {
        group: 'Fill-in',
        items: [
            { value: 'verb-form', label: 'Verb Form (Fill-in)' },
            { value: 'word-form', label: 'Word Form (Fill-in)' },
        ],
    },
    {
        group: 'Writing',
        items: [
            { value: 'sentence-rewrite', label: 'Sentence Rewrite (Given Start)' },
            { value: 'sentence-rewrite-keyword', label: 'Sentence Rewrite (Keyword)' },
        ],
    },
    {
        group: 'Cloze',
        items: [
            { value: 'reading-cloze-wordbank', label: 'Cloze Word Bank' },
        ],
    },
];

const LABELS = ['A', 'B', 'C', 'D'] as const;

const THCSQuestionBlock: React.FC<THCSQuestionBlockProps> = ({
    question,
    questionIndex: _questionIndex,
    globalNumber,
    sectionPointMode,
    readOnly = false,
    onUpdate,
    onPatchById,
    onUploadingChange,
    onDelete,
    onMoveUp,
    onMoveDown,
    canMoveUp,
    canMoveDown,
    onTrackAction,
}) => {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const latestQuestionRef = useRef(question);
    latestQuestionRef.current = question;

    const { availableImage, refreshImage } = useClipboard({ watchImages: !readOnly });
    const [showExplanation, setShowExplanation] = useState(!!question.explanation?.text);
    const [uploading, setUploading] = useState(false);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [showStudentView, setShowStudentView] = useState(false);
    const [pasteHover, setPasteHover] = useState(false);

    useEffect(() => {
        setShowExplanation(!!question.explanation?.text);
        setUploadError(null);
    }, [question.id]);

    const isFillIn = question.type === 'verb-form' || question.type === 'word-form';
    const isWriting = question.type === 'sentence-rewrite' || question.type === 'sentence-rewrite-keyword';
    const isCloze = question.type === 'reading-cloze-wordbank';
    const isPronunciation = question.type === 'pronunciation' || question.type === 'word-stress' || question.intent === 'pronunciation' || question.intent === 'word-stress';
    const isErrorId = question.type === 'error-identification' || question.intent === 'error-identification';
    const supportsVisualText =
        question.type === 'mcq-sign-notice' ||
        question.intent === 'mcq-sign-notice' ||
        question.type === 'reading-announcement' ||
        question.intent === 'reading-announcement';

    const handleTypeChange = (newType: THCSQuestionType) => {
        if (readOnly) return;
        onTrackAction?.('thcsQuestionTypeChanged', { questionNumber: globalNumber, type: newType });
        const isMCQNow = newType in INSTRUCTION_TEMPLATES;
        const updates: Partial<THCSQuestion> = { type: newType };

        if (isMCQNow) {
            updates.intent = newType as MCQIntent;
            updates.sentenceTemplate = undefined;
            updates.blankAnswers = undefined;
            updates.originalSentence = undefined;
            updates.sentenceStarter = undefined;
            updates.keyword = undefined;
            updates.modelAnswers = undefined;
            updates.passageTemplate = undefined;
            updates.wordBank = undefined;
            updates.blankMapping = undefined;
            updates.allowWordReuse = undefined;
            updates.autoGradeWriting = undefined;
        } else {
            updates.intent = undefined;
            updates.options = ['', '', '', ''];
            updates.correctAnswer = '' as any;
            updates.optionUnderlines = undefined;
            updates.underlinedParts = undefined;
        }

        onUpdate({ ...question, ...updates } as THCSQuestion);
    };

    const processImageFile = useCallback(
        async (file: File) => {
            if (readOnly) return;
            const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
            if (!ALLOWED_TYPES.includes(file.type)) {
                setUploadError('Unsupported format — use JPEG, PNG, WebP, or GIF');
                return;
            }
            if (file.size > 5 * 1024 * 1024) {
                setUploadError('File too large — max 5MB');
                return;
            }
            const targetQuestionId = question.id;
            const previousUrl = question.imageUrl;
            setUploadError(null);
            setUploading(true);
            onUploadingChange?.(true);
            try {
                const result = await r2StorageService.uploadImageReplacement(file, previousUrl, 'images');
                if (onPatchById) {
                    onPatchById(targetQuestionId, { imageUrl: result.url, _imageKey: result.key });
                } else if (latestQuestionRef.current.id === targetQuestionId) {
                    onUpdate({ ...latestQuestionRef.current, imageUrl: result.url, _imageKey: result.key } as any);
                }
            } catch (err) {
                console.error('R2 image upload failed:', err);
                setUploadError(err instanceof Error ? err.message : 'Upload failed');
            } finally {
                setUploading(false);
                onUploadingChange?.(false);
            }
        },
        [onPatchById, onUpdate, onUploadingChange, question.id, question.imageUrl, readOnly],
    );

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (readOnly) return;
        const file = e.target.files?.[0];
        if (!file) return;
        e.target.value = '';
        await processImageFile(file);
    };

    const handleClipboardPaste = useCallback(async () => {
        if (readOnly || uploading) return;
        onTrackAction?.('thcsQuestionImagePasteRequested', { questionNumber: globalNumber });
        const file = await refreshImage();
        if (!file) {
            setUploadError('No image found or clipboard access was blocked — focus this editor and press Ctrl+V');
            return;
        }
        await processImageFile(file);
    }, [globalNumber, onTrackAction, processImageFile, readOnly, refreshImage, uploading]);

    const handlePasteEvent = useCallback(
        (event: React.ClipboardEvent<HTMLDivElement>) => {
            if (readOnly || question.imageUrl || uploading) return;
            const image = Array.from(event.clipboardData.items)
                .find((item) => item.type.startsWith('image/'))
                ?.getAsFile();
            if (!image) return;
            event.preventDefault();
            event.stopPropagation();
            onTrackAction?.('thcsQuestionImagePasteRequested', { questionNumber: globalNumber });
            void processImageFile(image);
        },
        [globalNumber, onTrackAction, processImageFile, question.imageUrl, readOnly, uploading],
    );

    return (
        <div className="thcs-q-block" onPaste={handlePasteEvent}>
            {/* Header */}
            <div className="thcs-q-block__head">
                <span className="thcs-q-block__num">Q{globalNumber}</span>

                <select
                    className="thcs-line-select"
                    aria-label="Question type"
                    disabled={readOnly}
                    value={question.type}
                    onChange={(event) => handleTypeChange(event.target.value as THCSQuestionType)}
                    style={{ width: 'auto', minWidth: 185, fontSize: '0.8125rem', color: 'var(--thcs-ink-sec)', padding: '0.2rem 0' }}
                >
                    {QUESTION_TYPE_OPTIONS.map((group) => (
                        <optgroup key={group.group} label={group.group}>
                            {group.items.map((item) => (
                                <option key={item.value} value={item.value}>{item.label}</option>
                            ))}
                        </optgroup>
                    ))}
                </select>

                <div style={{ flex: 1 }} />

                <button
                    type="button"
                    className="thcs-muted-link"
                    style={{ fontSize: '0.75rem', marginLeft: 'auto' }}
                    aria-pressed={showStudentView}
                    onClick={() => setShowStudentView((prev) => !prev)}
                >
                    {showStudentView ? 'Edit' : 'Student view'}
                </button>

                {!readOnly && (
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.15rem' }}>
                        <button
                            type="button"
                            className="thcs-icon-btn"
                            title="Move question earlier"
                            aria-label="Move question up"
                            disabled={!canMoveUp}
                            onClick={() => {
                                onTrackAction?.('thcsQuestionMoved', { questionNumber: globalNumber, direction: 'up' });
                                onMoveUp();
                            }}
                        >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 19V5M5 12l7-7 7 7" />
                            </svg>
                        </button>
                        <button
                            type="button"
                            className="thcs-icon-btn"
                            title="Move question later"
                            aria-label="Move question down"
                            disabled={!canMoveDown}
                            onClick={() => {
                                onTrackAction?.('thcsQuestionMoved', { questionNumber: globalNumber, direction: 'down' });
                                onMoveDown();
                            }}
                        >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M12 5v14M19 12l-7 7-7-7" />
                            </svg>
                        </button>
                        <button
                            type="button"
                            className="thcs-icon-btn thcs-icon-btn--danger"
                            title="Delete question"
                            aria-label="Delete question"
                            onClick={() => {
                                onTrackAction?.('thcsQuestionDeleted', { questionNumber: globalNumber });
                                onDelete();
                            }}
                        >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                                <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
                            </svg>
                        </button>
                    </div>
                )}
            </div>

            {/* Inline Student View Preview OR Question Editor */}
            {showStudentView ? (
                <div className="thcs-student-preview" role="region" aria-label={`Student preview for question ${globalNumber}`}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span className="thcs-micro">Student View · Q{globalNumber}</span>
                        {question.correctAnswer && (
                            <span style={{ fontSize: '0.72rem', fontWeight: 650, color: 'var(--thcs-ok)' }}>
                                Key: {question.correctAnswer}
                            </span>
                        )}
                    </div>
                    {(question.questionText || question.sentenceTemplate || question.originalSentence || question.passageTemplate) && (
                        <div className="thcs-exam-serif" style={{ whiteSpace: 'pre-wrap' }}>
                            {question.questionText || question.sentenceTemplate || question.originalSentence || question.passageTemplate}
                        </div>
                    )}
                    {question.imageUrl && (
                        <img
                            src={question.imageUrl}
                            alt={question.imageCaption || `Question ${globalNumber}`}
                            style={{ maxWidth: '100%', maxHeight: 200, objectFit: 'contain', borderRadius: 6 }}
                        />
                    )}
                    {!isFillIn && !isWriting && !isCloze && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.45rem' }}>
                            {LABELS.map((label, idx) => {
                                const isKey = question.correctAnswer === label;
                                const raw = (isPronunciation ? question.optionUnderlines?.[idx] : undefined) || question.options?.[idx] || '';
                                const parts = raw.split(/(\{\{.*?\}\})/g);
                                return (
                                    <div
                                        key={label}
                                        style={{
                                            padding: '0.45rem 0.65rem',
                                            borderRadius: 6,
                                            borderWidth: 1,
                                            borderStyle: 'solid',
                                            borderColor: isKey ? 'var(--thcs-ok-border)' : 'var(--thcs-hairline)',
                                            background: isKey ? 'var(--thcs-ok-bg)' : 'var(--thcs-canvas)',
                                            fontSize: '0.86rem',
                                        }}
                                    >
                                        <strong style={{ marginRight: '0.4rem', color: isKey ? 'var(--thcs-ok)' : 'var(--thcs-ink-sec)' }}>
                                            {label}.
                                        </strong>
                                        <span className="thcs-exam-serif">
                                            {parts.map((part, pi) =>
                                                part.startsWith('{{') && part.endsWith('}}') ? (
                                                    <u key={pi}>{part.slice(2, -2)}</u>
                                                ) : (
                                                    <span key={pi}>{part}</span>
                                                ),
                                            )}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            ) : isFillIn ? (
                <THCSFillInBlock question={question} readOnly={readOnly} onUpdate={onUpdate} />
            ) : isWriting ? (
                <THCSWritingBlock question={question} readOnly={readOnly} onUpdate={onUpdate} />
            ) : isCloze ? (
                <THCSClozeWordBankBlock question={question} readOnly={readOnly} onUpdate={onUpdate} />
            ) : isErrorId ? (
                <THCSErrorIdentification
                    questionText={question.questionText}
                    underlinedParts={question.underlinedParts || ''}
                    correctAnswer={question.correctAnswer}
                    readOnly={readOnly}
                    onUpdate={(updates) => onUpdate({ ...question, ...updates } as THCSQuestion)}
                />
            ) : (
                <>
                    <label className="thcs-field">
                        <span className="thcs-field__label">Question Prompt</span>
                        <textarea
                            className="thcs-line-textarea thcs-exam-serif"
                            placeholder={
                                question.type === 'reading-cloze-mcq'
                                    ? 'Optional stem (passage blank shown alongside)...'
                                    : 'Enter question text (or paste a full question with A. B. C. D. to auto-split)...'
                            }
                            disabled={readOnly}
                            value={question.questionText}
                            onChange={(e) => onUpdate({ ...question, questionText: e.target.value })}
                            onPaste={(e) => {
                                if (readOnly || isPronunciation) return;
                                const pasted = e.clipboardData?.getData('text/plain') || '';
                                const parsed = parseSmartPastedMcq(pasted);
                                if (parsed) {
                                    e.preventDefault();
                                    onUpdate({
                                        ...question,
                                        questionText: parsed.questionText,
                                        options: parsed.options,
                                        ...(parsed.correctAnswer ? { correctAnswer: parsed.correctAnswer } : {}),
                                    });
                                    toast.success('Split pasted question into prompt and 4 options.');
                                }
                            }}
                            onBlur={() => onTrackAction?.('thcsQuestionTextUpdated', { questionNumber: globalNumber })}
                            rows={2}
                        />
                    </label>

                    {isPronunciation ? (
                        <THCSPronunciationOptions
                            options={question.options}
                            optionUnderlines={question.optionUnderlines || ['', '', '', '']}
                            correctAnswer={question.correctAnswer}
                            readOnly={readOnly}
                            onUpdate={(updates) =>
                                onUpdate({
                                    ...question,
                                    ...(updates.options && { options: updates.options }),
                                    ...(updates.optionUnderlines && { optionUnderlines: updates.optionUnderlines }),
                                    ...(updates.correctAnswer !== undefined && { correctAnswer: updates.correctAnswer }),
                                } as THCSQuestion)
                            }
                        />
                    ) : (
                        <div className="thcs-q-opt-list" role="radiogroup" aria-label={`Question ${globalNumber} correct answer`}>
                            {LABELS.map((label, i) => {
                                const isCorrect = question.correctAnswer === label;
                                return (
                                    <div key={label} className={`thcs-q-opt-row${isCorrect ? ' is-correct' : ''}`}>
                                        <input
                                            className="thcs-radio"
                                            type="radio"
                                            name={`correct-${question.id}`}
                                            aria-label={`Mark option ${label} as correct`}
                                            checked={isCorrect}
                                            disabled={readOnly}
                                            onChange={() => {
                                                if (readOnly) return;
                                                onTrackAction?.('thcsQuestionAnswerChanged', { questionNumber: globalNumber });
                                                onUpdate({ ...question, correctAnswer: label });
                                            }}
                                        />
                                        <span className="thcs-q-opt-key">{label}</span>
                                        <input
                                            className="thcs-line-input thcs-exam-serif"
                                            aria-label={`Option ${label}`}
                                            placeholder={`Option ${label}`}
                                            disabled={readOnly}
                                            value={question.options?.[i] || ''}
                                            onChange={(e) => {
                                                const newOpts = [...(question.options || ['', '', '', ''])] as [string, string, string, string];
                                                newOpts[i] = e.target.value;
                                                onUpdate({ ...question, options: newOpts });
                                            }}
                                            onBlur={() => onTrackAction?.('thcsQuestionOptionUpdated', { questionNumber: globalNumber, option: label })}
                                            style={{ flex: 1 }}
                                        />
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </>
            )}

            {/* Image attachment & paste zone */}
            <div>
                {question.imageUrl ? (
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.85rem',
                            padding: '0.6rem 0.75rem',
                            background: 'var(--thcs-iris)',
                            borderRadius: '6px',
                            border: '1px solid var(--thcs-hairline)',
                        }}
                    >
                        <img
                            src={question.imageUrl}
                            alt={question.imageCaption || ''}
                            style={{ maxWidth: 132, maxHeight: 88, borderRadius: '4px', objectFit: 'cover' }}
                        />
                        {!readOnly && (
                            <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    className="thcs-text-link"
                                    onClick={() => {
                                        onTrackAction?.('thcsQuestionImageUploadRequested', { questionNumber: globalNumber });
                                        fileInputRef.current?.click();
                                    }}
                                >
                                    Replace image
                                </button>
                                <button
                                    type="button"
                                    className="thcs-muted-link thcs-muted-link--danger"
                                    onClick={() => {
                                        onTrackAction?.('thcsQuestionImageRemoved', { questionNumber: globalNumber });
                                        onUpdate({ ...question, imageUrl: undefined, _imageKey: undefined } as any);
                                    }}
                                >
                                    Remove
                                </button>
                            </div>
                        )}
                    </div>
                ) : !readOnly ? (
                    <div
                        onPointerEnter={() => { void refreshImage(); }}
                        onDragOver={(e) => { e.preventDefault(); setPasteHover(true); }}
                        onDragLeave={() => setPasteHover(false)}
                        onDrop={(e) => {
                            e.preventDefault();
                            setPasteHover(false);
                            const file = e.dataTransfer.files[0];
                            if (file?.type.startsWith('image/')) {
                                onTrackAction?.('thcsQuestionImageDropRequested', { questionNumber: globalNumber });
                                void processImageFile(file);
                            }
                        }}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.75rem',
                            flexWrap: 'wrap',
                            padding: '0.5rem 0.7rem',
                            borderRadius: '6px',
                            border: pasteHover ? '1.5px dashed var(--thcs-indigo)' : '1px dashed var(--thcs-hairline)',
                            background: pasteHover ? 'var(--thcs-wash-active)' : 'transparent',
                        }}
                    >
                        <button
                            type="button"
                            className="thcs-text-link"
                            disabled={uploading}
                            onClick={() => {
                                onTrackAction?.('thcsQuestionImageUploadRequested', { questionNumber: globalNumber });
                                fileInputRef.current?.click();
                            }}
                        >
                            + Add Image
                        </button>
                        {availableImage && (
                            <button
                                type="button"
                                className="thcs-text-link"
                                disabled={uploading}
                                onClick={handleClipboardPaste}
                            >
                                Paste screenshot
                            </button>
                        )}
                        {uploading && (
                            <span style={{ fontSize: '0.75rem', color: 'var(--thcs-indigo-slate)', fontWeight: 600 }}>
                                Uploading…
                            </span>
                        )}
                        <span style={{ fontSize: '0.72rem', color: 'var(--thcs-ink-muted)', marginLeft: 'auto' }}>
                            or Ctrl+V / drag &amp; drop
                        </span>
                    </div>
                ) : null}

                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    hidden
                    disabled={readOnly}
                    onChange={handleImageUpload}
                />
                {uploadError && (
                    <p role="alert" style={{ color: 'var(--thcs-danger)', fontSize: '0.76rem', margin: '0.3rem 0 0' }}>
                        {uploadError}
                    </p>
                )}
            </div>

            {supportsVisualText && (
                <label className="thcs-field">
                    <span className="thcs-field__label">
                        {question.imageUrl ? 'Image description (optional)' : 'Visual text alternative (instead of an image)'}
                    </span>
                    <textarea
                        className="thcs-line-textarea"
                        aria-label="Visual text alternative"
                        disabled={readOnly}
                        value={question.imageCaption || ''}
                        onChange={(event) => onUpdate({ ...question, imageCaption: event.target.value })}
                        onBlur={() => {
                            if (question.imageCaption?.trim()) {
                                onTrackAction?.('thcsQuestionVisualTextUpdated', { questionNumber: globalNumber });
                            }
                        }}
                        placeholder="Type the sign, notice, or poster text students need to read..."
                        rows={3}
                    />
                </label>
            )}

            {/* Footer row: manual points + explanation disclosure */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '1rem',
                    flexWrap: 'wrap',
                    paddingTop: '0.55rem',
                    borderTop: '1px solid var(--thcs-hairline)',
                }}
            >
                {sectionPointMode === 'manual' && (
                    <label className="thcs-pts-inline">
                        <span>Points</span>
                        <input
                            className="thcs-line-input"
                            type="number"
                            aria-label="Question points"
                            disabled={readOnly}
                            value={question.points || 0}
                            onChange={(event) => onUpdate({ ...question, points: Number(event.target.value) || 0 })}
                            onBlur={() => onTrackAction?.('thcsQuestionPointsUpdated', { questionNumber: globalNumber })}
                            step={0.25}
                            min={0}
                        />
                    </label>
                )}

                <button
                    type="button"
                    className="thcs-muted-link"
                    onClick={() => {
                        onTrackAction?.('thcsQuestionExplanationToggled', { questionNumber: globalNumber, open: !showExplanation });
                        setShowExplanation(!showExplanation);
                    }}
                >
                    {showExplanation ? 'Hide Explanation' : '+ Explanation'}
                </button>
            </div>

            {showExplanation && (
                <label className="thcs-field">
                    <span className="thcs-field__label">Why is this answer correct?</span>
                    <textarea
                        className="thcs-line-textarea"
                        placeholder="Optional explanation for students..."
                        disabled={readOnly}
                        value={question.explanation?.text || ''}
                        onChange={(e) =>
                            onUpdate({
                                ...question,
                                explanation: {
                                    text: e.target.value,
                                    source: 'teacher',
                                    approvedByTeacher: true,
                                },
                            })
                        }
                        onBlur={() => onTrackAction?.('thcsQuestionExplanationUpdated', { questionNumber: globalNumber })}
                        rows={2}
                    />
                </label>
            )}
        </div>
    );
};

export default THCSQuestionBlock;

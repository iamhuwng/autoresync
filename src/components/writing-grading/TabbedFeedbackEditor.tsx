/**
 * TabbedFeedbackEditor — Tabbed criterion feedback editor with isolated per-tab Undo/Redo
 *
 * Keying the inner TipTap editor instance by `${taskNumber}-${activeTab}` ensures each
 * tab owns a completely isolated ProseMirror history stack so Ctrl+Z never bleeds HTML
 * from one criterion tab into another.
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
    IconArrowBackUp,
    IconArrowForwardUp,
    IconBold,
    IconItalic,
    IconList,
    IconListNumbers,
    IconUnderline,
} from '@tabler/icons-react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { isMeaningfulHtml } from '../../utils/writingGradingReadiness';
import './TabbedFeedbackEditor.css';

export type FeedbackTab = 'taskSummary' | 'ta' | 'cc' | 'lr' | 'gra';
type FeedbackEditorAction = 'bold' | 'italic' | 'underline' | 'bulletList' | 'orderedList' | 'undo' | 'redo';

export interface FeedbackContent {
    taskSummary: string;
    ta: string;
    cc: string;
    lr: string;
    gra: string;
}

export interface TabbedFeedbackEditorProps {
    taskNumber: 1 | 2;
    feedback: FeedbackContent;
    onChange: (feedback: FeedbackContent) => void;
    onTabChange?: (tab: FeedbackTab) => void;
    onEditorAction?: (action: FeedbackEditorAction, tab: FeedbackTab) => void;
    /** Optional programmatic focus trigger (e.g. clicking "Summary Required" in Readiness bar) */
    focusTabRequest?: { tab: FeedbackTab; nonce: number } | null;
}

interface TabConfig {
    id: FeedbackTab;
    label: string;
    placeholderLabel: string;
}

function normalizeFeedbackHtml(content: string) {
    return content || '<p></p>';
}

function getTabs(taskNumber: 1 | 2): TabConfig[] {
    return [
        { id: 'taskSummary', label: 'Task Summary', placeholderLabel: 'Task Summary' },
        { id: 'ta', label: taskNumber === 1 ? 'TA' : 'TR', placeholderLabel: taskNumber === 1 ? 'TA' : 'TR' },
        { id: 'cc', label: 'CC', placeholderLabel: 'CC' },
        { id: 'lr', label: 'LR', placeholderLabel: 'LR' },
        { id: 'gra', label: 'GRA', placeholderLabel: 'GRA' },
    ];
}

function getPlaceholder(tab: TabConfig) {
    return `Type detailed feedback for the ${tab.placeholderLabel} here...`;
}

interface SingleTabEditorProps {
    tabConfig: TabConfig;
    value: string;
    autoFocusNonce: number;
    onUpdateValue: (html: string) => void;
    onEditorAction?: (action: FeedbackEditorAction, tab: FeedbackTab) => void;
}

const SingleTabEditor: React.FC<SingleTabEditorProps> = ({
    tabConfig,
    value,
    autoFocusNonce,
    onUpdateValue,
    onEditorAction,
}) => {
    const lastEmittedRef = useRef<string | null>(null);
    const onUpdateRef = useRef(onUpdateValue);
    const lastFocusNonceRef = useRef(0);

    useEffect(() => {
        onUpdateRef.current = onUpdateValue;
    }, [onUpdateValue]);

    const preventToolbarBlur = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
    }, []);

    const editor = useEditor({
        extensions: [
            StarterKit.configure({
                heading: false,
                codeBlock: false,
                code: false,
                blockquote: false,
                horizontalRule: false,
            }),
            Placeholder.configure({
                placeholder: getPlaceholder(tabConfig),
            }),
        ],
        content: normalizeFeedbackHtml(value),
        onUpdate: ({ editor: ed }) => {
            const html = ed.getHTML();
            lastEmittedRef.current = html;
            onUpdateRef.current(html);
        },
    });

    useEffect(() => {
        if (!editor) return;
        const nextContent = normalizeFeedbackHtml(value);
        if (nextContent === lastEmittedRef.current || editor.getHTML() === nextContent) {
            return;
        }
        editor.commands.setContent(nextContent, { emitUpdate: false });
    }, [editor, value]);

    useEffect(() => {
        if (!editor) return;
        const editorEl = editor.view.dom as HTMLElement;
        editorEl.setAttribute('data-placeholder-text', getPlaceholder(tabConfig));
    }, [editor, tabConfig]);

    useEffect(() => {
        if (!editor || autoFocusNonce === 0 || autoFocusNonce === lastFocusNonceRef.current) {
            return;
        }
        lastFocusNonceRef.current = autoFocusNonce;
        editor.commands.focus('end');
    }, [autoFocusNonce, editor]);

    const runToolbarCommand = useCallback((action: FeedbackEditorAction) => {
        if (!editor) return;

        switch (action) {
        case 'bold':
            editor.chain().focus().toggleBold().run();
            break;
        case 'italic':
            editor.chain().focus().toggleItalic().run();
            break;
        case 'underline':
            editor.chain().focus().toggleUnderline().run();
            break;
        case 'bulletList':
            editor.chain().focus().toggleBulletList().run();
            break;
        case 'orderedList':
            editor.chain().focus().toggleOrderedList().run();
            break;
        case 'undo':
            editor.chain().focus().undo().run();
            break;
        case 'redo':
            editor.chain().focus().redo().run();
            break;
        default:
            return;
        }

        onEditorAction?.(action, tabConfig.id);
    }, [editor, onEditorAction, tabConfig.id]);

    if (!editor) return null;

    return (
        <>
            <div className="feedback-toolbar" id="feedback-toolbar" role="toolbar" aria-label="Feedback formatting">
                <button
                    className={`feedback-toolbar-btn ${editor.isActive('bold') ? 'active' : ''}`}
                    onMouseDown={preventToolbarBlur}
                    onClick={() => runToolbarCommand('bold')}
                    type="button"
                    title="Bold (Ctrl+B)"
                    aria-label="Bold"
                    aria-pressed={editor.isActive('bold')}
                >
                    <IconBold size={15} stroke={2} aria-hidden="true" />
                </button>
                <button
                    className={`feedback-toolbar-btn ${editor.isActive('italic') ? 'active' : ''}`}
                    onMouseDown={preventToolbarBlur}
                    onClick={() => runToolbarCommand('italic')}
                    type="button"
                    title="Italic (Ctrl+I)"
                    aria-label="Italic"
                    aria-pressed={editor.isActive('italic')}
                >
                    <IconItalic size={15} stroke={2} aria-hidden="true" />
                </button>
                <button
                    className={`feedback-toolbar-btn ${editor.isActive('underline') ? 'active' : ''}`}
                    onMouseDown={preventToolbarBlur}
                    onClick={() => runToolbarCommand('underline')}
                    type="button"
                    title="Underline (Ctrl+U)"
                    aria-label="Underline"
                    aria-pressed={editor.isActive('underline')}
                >
                    <IconUnderline size={15} stroke={2} aria-hidden="true" />
                </button>

                <span className="feedback-toolbar-sep" aria-hidden="true" />

                <button
                    className={`feedback-toolbar-btn ${editor.isActive('bulletList') ? 'active' : ''}`}
                    onMouseDown={preventToolbarBlur}
                    onClick={() => runToolbarCommand('bulletList')}
                    type="button"
                    title="Bullet List"
                    aria-label="Bullet List"
                    aria-pressed={editor.isActive('bulletList')}
                >
                    <IconList size={15} stroke={2} aria-hidden="true" />
                </button>
                <button
                    className={`feedback-toolbar-btn ${editor.isActive('orderedList') ? 'active' : ''}`}
                    onMouseDown={preventToolbarBlur}
                    onClick={() => runToolbarCommand('orderedList')}
                    type="button"
                    title="Numbered List"
                    aria-label="Numbered List"
                    aria-pressed={editor.isActive('orderedList')}
                >
                    <IconListNumbers size={15} stroke={2} aria-hidden="true" />
                </button>

                <span className="feedback-toolbar-sep" aria-hidden="true" />

                <button
                    className="feedback-toolbar-btn"
                    onMouseDown={preventToolbarBlur}
                    onClick={() => runToolbarCommand('undo')}
                    disabled={!editor.can().undo()}
                    type="button"
                    title="Undo (Ctrl+Z)"
                    aria-label="Undo"
                >
                    <IconArrowBackUp size={15} stroke={1.9} aria-hidden="true" />
                </button>
                <button
                    className="feedback-toolbar-btn"
                    onMouseDown={preventToolbarBlur}
                    onClick={() => runToolbarCommand('redo')}
                    disabled={!editor.can().redo()}
                    type="button"
                    title="Redo (Ctrl+Y)"
                    aria-label="Redo"
                >
                    <IconArrowForwardUp size={15} stroke={1.9} aria-hidden="true" />
                </button>
            </div>
            <div className="feedback-editor-content">
                <EditorContent editor={editor} />
            </div>
        </>
    );
};

const TabbedFeedbackEditor: React.FC<TabbedFeedbackEditorProps> = ({
    taskNumber,
    feedback,
    onChange,
    onTabChange,
    onEditorAction,
    focusTabRequest = null,
}) => {
    const [activeTab, setActiveTab] = useState<FeedbackTab>('taskSummary');
    const [focusNonce, setFocusNonce] = useState(0);
    const contentRef = useRef<FeedbackContent>({ ...feedback });
    const previousTaskNumberRef = useRef(taskNumber);
    const tabs = getTabs(taskNumber);
    const activeConfig = tabs.find((t) => t.id === activeTab)!;

    useEffect(() => {
        contentRef.current = { ...feedback };
        if (previousTaskNumberRef.current !== taskNumber) {
            previousTaskNumberRef.current = taskNumber;
            setActiveTab('taskSummary');
            onTabChange?.('taskSummary');
        }
    }, [feedback, onTabChange, taskNumber]);

    useEffect(() => {
        if (!focusTabRequest) return;
        setActiveTab(focusTabRequest.tab);
        setFocusNonce(focusTabRequest.nonce);
        onTabChange?.(focusTabRequest.tab);
    }, [focusTabRequest, onTabChange]);

    const handleTabSwitch = useCallback((tabId: FeedbackTab) => {
        if (tabId === activeTab) return;
        setActiveTab(tabId);
        onTabChange?.(tabId);
    }, [activeTab, onTabChange]);

    const handleActiveTabUpdate = useCallback((html: string) => {
        const next = { ...contentRef.current, [activeTab]: html };
        contentRef.current = next;
        onChange(next);
    }, [activeTab, onChange]);

    return (
        <div className="tabbed-feedback-editor" id="tabbed-feedback-editor">
            <div className="feedback-tabs" id="feedback-tabs" role="tablist" aria-label="Feedback criteria tabs">
                {tabs.map((tab) => {
                    const hasContent = isMeaningfulHtml(feedback[tab.id]);
                    const isRequiredEmpty = tab.id === 'taskSummary' && !hasContent;
                    return (
                        <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={activeTab === tab.id}
                            className={[
                                'feedback-tab',
                                activeTab === tab.id ? 'active' : '',
                                hasContent ? 'has-content' : '',
                                isRequiredEmpty ? 'is-required-empty' : '',
                            ].filter(Boolean).join(' ')}
                            onClick={() => handleTabSwitch(tab.id)}
                            id={`feedback-tab-${tab.id}`}
                            title={
                                isRequiredEmpty
                                    ? 'Task Summary is required before publishing'
                                    : hasContent
                                        ? `${tab.label} (filled)`
                                        : tab.label
                            }
                        >
                            {tab.label}
                        </button>
                    );
                })}
            </div>

            <SingleTabEditor
                key={`${taskNumber}-${activeTab}`}
                tabConfig={activeConfig}
                value={feedback[activeTab]}
                autoFocusNonce={focusNonce}
                onUpdateValue={handleActiveTabUpdate}
                onEditorAction={onEditorAction}
            />
        </div>
    );
};

export default TabbedFeedbackEditor;

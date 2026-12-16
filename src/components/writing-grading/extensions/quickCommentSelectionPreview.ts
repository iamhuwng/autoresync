import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface QuickCommentPreviewRange {
    from: number;
    to: number;
}

type QuickCommentPreviewMeta =
    | ({
        action: 'set';
    } & QuickCommentPreviewRange)
    | { action: 'clear' };

const QUICK_COMMENT_SELECTION_PREVIEW_KEY = new PluginKey<DecorationSet>('quickCommentSelectionPreview');

function buildDecorationSet(
    doc: ProseMirrorNode,
    range: QuickCommentPreviewRange | null,
): DecorationSet {
    if (
        !range
        || !Number.isInteger(range.from)
        || !Number.isInteger(range.to)
        || range.from < 0
        || range.from >= range.to
        || range.to > doc.content.size
    ) {
        return DecorationSet.empty;
    }

    return DecorationSet.create(doc, [
        Decoration.inline(range.from, range.to, {
            class: 'quick-comment-selection-preview',
        }),
    ]);
}

export const QuickCommentSelectionPreview = Extension.create({
    name: 'quickCommentSelectionPreview',

    addProseMirrorPlugins() {
        return [
            new Plugin({
                key: QUICK_COMMENT_SELECTION_PREVIEW_KEY,
                state: {
                    init: (_, state) => buildDecorationSet(state.doc, null),
                    apply(tr, decorationSet) {
                        const meta = tr.getMeta(QUICK_COMMENT_SELECTION_PREVIEW_KEY) as QuickCommentPreviewMeta | undefined;

                        if (meta?.action === 'clear') {
                            return DecorationSet.empty;
                        }

                        if (meta?.action === 'set') {
                            return buildDecorationSet(tr.doc, meta);
                        }

                        if (tr.docChanged) {
                            return DecorationSet.empty;
                        }

                        return decorationSet;
                    },
                },
                props: {
                    decorations(state) {
                        return QUICK_COMMENT_SELECTION_PREVIEW_KEY.getState(state) || DecorationSet.empty;
                    },
                },
            }),
        ];
    },
});

export function setQuickCommentSelectionPreview(editor: Editor, range: QuickCommentPreviewRange | null) {
    const nextMeta: QuickCommentPreviewMeta = range
        ? { action: 'set', ...range }
        : { action: 'clear' };

    editor.view.dispatch(editor.state.tr.setMeta(QUICK_COMMENT_SELECTION_PREVIEW_KEY, nextMeta));
}

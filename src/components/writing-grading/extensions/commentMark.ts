/**
 * commentMark — Custom TipTap Mark Extension
 *
 * Renders a unified Warm Editorial comment indicator on essay text via CSS classes
 * (no inline presentation styles). Links to a GradingComment via `data-comment-id`
 * and preserves category color metadata on `data-comment-color`.
 *
 * Priority 1001 (above Highlight's 1000) so comment style visually overrides
 * highlight when both marks overlap on the same text range.
 *
 * @module extensions/commentMark
 */

import { Mark, mergeAttributes } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { COMMENT_HIGHLIGHT_COLOR } from '../../../types/ielts-writing.types';

export interface CommentMarkOptions {
    /**
     * HTML attributes to add to the rendered `<span>`.
     * @default {}
     */
    HTMLAttributes: Record<string, string>;
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        commentMark: {
            /**
             * Set a comment mark on the current selection.
             */
            setCommentMark: (attributes: { commentId: string; color?: string }) => ReturnType;
            /**
             * Remove a comment mark from the current selection.
             */
            unsetCommentMark: () => ReturnType;
        };
    }
}

const COMMENT_MARK_ABUT_KEY = new PluginKey<DecorationSet>('commentMarkAbut');

function buildAbutDecorations(doc: ProseMirrorNode): DecorationSet {
    const decorations: Decoration[] = [];

    doc.descendants((node, pos) => {
        if (!node.isTextblock) {
            return true;
        }

        let prevCommentId: string | null = null;
        let offset = pos + 1;

        node.forEach((child) => {
            const childStart = offset;
            const childEnd = offset + child.nodeSize;
            offset = childEnd;

            if (!child.isText) {
                prevCommentId = null;
                return;
            }

            const commentMark = child.marks.find(
                (mark) => mark.type.name === 'commentMark'
                    && typeof mark.attrs?.commentId === 'string'
                    && mark.attrs.commentId.length > 0,
            );
            const currentCommentId = commentMark ? String(commentMark.attrs.commentId) : null;

            if (currentCommentId && prevCommentId && currentCommentId !== prevCommentId) {
                decorations.push(
                    Decoration.inline(childStart, childEnd, {
                        class: 'cm-abut',
                    }),
                );
            }

            prevCommentId = currentCommentId;
        });

        return false;
    });

    return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

export const CommentMark = Mark.create<CommentMarkOptions>({
    name: 'commentMark',

    // Higher priority than Highlight (1000) so comment style overrides
    // highlight on overlapping characters
    priority: 1001,

    // Don't extend mark when typing at the boundary
    inclusive: false,

    // Keep one comment mark per text slice so selection/click semantics stay deterministic.
    excludes: 'commentMark',

    addOptions() {
        return {
            HTMLAttributes: {},
        };
    },

    addAttributes() {
        return {
            commentId: {
                default: null,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-comment-id'),
                renderHTML: (attributes: Record<string, string>) => {
                    if (!attributes.commentId) return {};
                    return { 'data-comment-id': attributes.commentId };
                },
            },
            color: {
                default: COMMENT_HIGHLIGHT_COLOR,
                parseHTML: (element: HTMLElement) => element.getAttribute('data-comment-color') || COMMENT_HIGHLIGHT_COLOR,
                renderHTML: (attributes: Record<string, string>) => {
                    return { 'data-comment-color': attributes.color || COMMENT_HIGHLIGHT_COLOR };
                },
            },
        };
    },

    parseHTML() {
        return [
            {
                tag: 'span[data-comment-id]',
            },
        ];
    },

    renderHTML({ HTMLAttributes }) {
        const rawColor = typeof HTMLAttributes['data-comment-color'] === 'string'
            ? HTMLAttributes['data-comment-color']
            : COMMENT_HIGHLIGHT_COLOR;
        const safeColor = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : COMMENT_HIGHLIGHT_COLOR;
        const { style: _ignoredStyle, ...restAttributes } = HTMLAttributes;

        return [
            'span',
            mergeAttributes(this.options.HTMLAttributes, restAttributes, {
                class: 'comment-mark',
                'data-comment-color': safeColor,
            }),
            0, // 0 = render child content (the marked text)
        ];
    },

    addProseMirrorPlugins() {
        return [
            new Plugin({
                key: COMMENT_MARK_ABUT_KEY,
                state: {
                    init: (_, state) => buildAbutDecorations(state.doc),
                    apply(tr, decorationSet) {
                        return tr.docChanged ? buildAbutDecorations(tr.doc) : decorationSet;
                    },
                },
                props: {
                    decorations(state) {
                        return COMMENT_MARK_ABUT_KEY.getState(state) || DecorationSet.empty;
                    },
                },
            }),
        ];
    },

    addCommands() {
        return {
            setCommentMark:
                (attributes) =>
                    ({ commands }) => {
                        return commands.setMark(this.name, attributes);
                    },
            unsetCommentMark:
                () =>
                    ({ commands }) => {
                        return commands.unsetMark(this.name);
                    },
        };
    },
});

export default CommentMark;

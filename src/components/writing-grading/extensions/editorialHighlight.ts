/**
 * editorialHighlight — Shared TipTap Highlight Extension
 *
 * Single editorial butter-tint highlight extension (`multicolor: false`)
 * imported by both EssayEditor and WritingPublishedMarkupViewer so legacy
 * and active highlights render identically across grading and published results.
 *
 * @module extensions/editorialHighlight
 */

import Highlight from '@tiptap/extension-highlight';

export const EditorialHighlight = Highlight.configure({
    multicolor: false,
    HTMLAttributes: {
        class: 'essay-editorial-highlight',
    },
});

export default EditorialHighlight;

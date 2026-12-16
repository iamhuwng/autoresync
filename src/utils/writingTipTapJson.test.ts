import { describe, expect, it } from 'vitest';
import {
    buildPlainTextDocMap,
    convertTextToTipTapJson,
    extractPlainTextFromTipTapDoc,
    mapDocRangeToPlainTextRange,
    mapPlainTextRangeToDocRange,
} from './writingTipTapJson';

describe('convertTextToTipTapJson', () => {
    it('keeps single newlines as separate TipTap paragraphs', () => {
        expect(convertTextToTipTapJson('Line A\nLine B')).toEqual({
            type: 'doc',
            content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Line A' }] },
                { type: 'paragraph', content: [{ type: 'text', text: 'Line B' }] },
            ],
        });
    });

    it('keeps blank lines as empty TipTap paragraphs', () => {
        expect(convertTextToTipTapJson('Line A\n\nLine B')).toEqual({
            type: 'doc',
            content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Line A' }] },
                { type: 'paragraph', content: [] },
                { type: 'paragraph', content: [{ type: 'text', text: 'Line B' }] },
            ],
        });
    });

    it('preserves leading and trailing spaces exactly', () => {
        expect(convertTextToTipTapJson('    Indented line\nLine with trailing spaces    ')).toEqual({
            type: 'doc',
            content: [
                { type: 'paragraph', content: [{ type: 'text', text: '    Indented line' }] },
                { type: 'paragraph', content: [{ type: 'text', text: 'Line with trailing spaces    ' }] },
            ],
        });
    });

    it('keeps every repeated blank line', () => {
        expect(convertTextToTipTapJson('Line A\n\n\nLine B')).toEqual({
            type: 'doc',
            content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Line A' }] },
                { type: 'paragraph', content: [] },
                { type: 'paragraph', content: [] },
                { type: 'paragraph', content: [{ type: 'text', text: 'Line B' }] },
            ],
        });
    });

    it('keeps raw annotation offsets aligned after text conversion', () => {
        const essayText = 'Intro line\n\n    product A    rose\nFinal line';
        const anchorText = 'product A    rose';
        const startOffset = essayText.indexOf(anchorText);
        const endOffset = startOffset + anchorText.length;
        const converted = convertTextToTipTapJson(essayText);
        const flattened = extractPlainTextFromTipTapDoc(converted);

        expect(flattened).toBe(essayText);
        expect(flattened.slice(startOffset, endOffset)).toBe(anchorText);
    });
});

describe('mapPlainTextRangeToDocRange & mapDocRangeToPlainTextRange', () => {
    it('accounts for ProseMirror paragraph boundaries (+1 opening, +2 per paragraph break) on paragraphs 1..3', () => {
        const essayText = 'First para.\n\nSecond para has error here.\nThird para target.';
        const doc = convertTextToTipTapJson(essayText);

        // Paragraph 1: <p>(pos 0->1) "First para." (1..12) </p>(12->13)
        // Paragraph 2 (empty): <p>(13->14)</p>(14->15)
        // Paragraph 3: <p>(15->16) "Second para has error here." (16..43) </p>(43->44)
        // Paragraph 4: <p>(44->45) "Third para target." (45..63) </p>(63->64)
        const errFrom = essayText.indexOf('error');
        const errTo = errFrom + 'error'.length;
        const mapped2 = mapPlainTextRangeToDocRange(doc, errFrom, errTo, 'error');
        expect(mapped2).toEqual({
            from: 16 + 'Second para has '.length,
            to: 16 + 'Second para has error'.length,
            matchedText: 'error',
        });

        const targetFrom = essayText.indexOf('target');
        const targetTo = targetFrom + 'target'.length;
        const mapped3 = mapPlainTextRangeToDocRange(doc, targetFrom, targetTo, 'target');
        expect(mapped3).toEqual({
            from: 45 + 'Third para '.length,
            to: 45 + 'Third para target'.length,
            matchedText: 'target',
        });

        // Inverse mapping returns exact original plain-text offsets
        const inverse = mapDocRangeToPlainTextRange(doc, mapped3!.from, mapped3!.to);
        expect(inverse).toEqual({
            from: targetFrom,
            to: targetTo,
            text: 'target',
        });
    });

    it('maps accurately across paragraphs split into multiple marked text nodes', () => {
        const doc = {
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                    content: [
                        { type: 'text', text: 'Many ' },
                        { type: 'text', text: 'students', marks: [{ type: 'commentMark', attrs: { commentId: 'c1' } }] },
                        { type: 'text', text: ' goes to university.' },
                    ],
                },
            ],
        };
        const { plainText } = buildPlainTextDocMap(doc);
        expect(plainText).toBe('Many students goes to university.');

        const plainFrom = plainText.indexOf('students goes');
        const plainTo = plainFrom + 'students goes'.length;
        const mapped = mapPlainTextRangeToDocRange(doc, plainFrom, plainTo, 'students goes');
        expect(mapped).toEqual({
            from: 1 + 5,
            to: 1 + 5 + 'students goes'.length,
            matchedText: 'students goes',
        });
    });

    it('recovers when plain-text offset drifted slightly from expectedAnchorText and rejects absent/ambiguous anchors', () => {
        const essayText = 'In general, the chart shows clear growth.\nHowever, some regions experienced a sharp drop.';
        const doc = convertTextToTipTapJson(essayText);

        // Intentionally offset by +4 chars from true position
        const trueFrom = essayText.indexOf('sharp drop');
        const recovered = mapPlainTextRangeToDocRange(doc, trueFrom + 4, trueFrom + 14, 'sharp drop');
        expect(recovered?.matchedText).toBe('sharp drop');

        // Non-existent anchor returns null
        expect(mapPlainTextRangeToDocRange(doc, 0, 10, 'completely absent')).toBeNull();
    });
});

import { describe, expect, it } from 'vitest';
import {
  appendBlankTokenToTemplate,
  getPrimaryParagraphAlignment,
  hasCanonicalRichMarkup,
  parseRichTemplate,
  removeRichTemplateBlanks,
  serializeRichTemplate,
  stripRichTextTags,
} from './listeningV2RichText';
import { extractTemplateInteractionIds } from './listeningV2TextNormalization';

describe('listeningV2RichText codec', () => {
  it('keeps unformatted plain templates byte-for-byte identical', () => {
    const plain = 'More energy required because of {{i31}} and cost < $50 & > $10.';
    expect(hasCanonicalRichMarkup(plain)).toBe(false);
    const parsed = parseRichTemplate(plain);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.align).toBe('left');
    expect(serializeRichTemplate(parsed)).toBe(plain);
    expect(stripRichTextTags(plain)).toBe(plain);
  });

  it('round-trips nested inline marks, font sizes, and blanks while preserving extractTemplateInteractionIds', () => {
    const serialized = serializeRichTemplate([
      {
        align: 'center',
        segments: [
          { type: 'text', text: 'Advantage: ', marks: { bold: true } },
          { type: 'text', text: 'waves provide a ', marks: { italic: true, fontSize: 'lg' } },
          { type: 'blank', interactionId: 'i32' },
          { type: 'text', text: ' source (< 5%)', marks: { underline: true, strike: true } },
        ],
      },
    ]);

    expect(serialized).toContain('data-align="center"');
    expect(serialized).toContain('<strong>Advantage: </strong>');
    expect(serialized).toContain('<span data-fs="lg"><em>waves provide a </em></span>');
    expect(serialized).toContain('{{i32}}');
    expect(serialized).toContain('&lt; 5%');
    expect(extractTemplateInteractionIds(serialized)).toEqual(['i32']);

    const reparsed = parseRichTemplate(serialized);
    expect(reparsed).toEqual([
      {
        align: 'center',
        segments: [
          { type: 'text', text: 'Advantage: ', marks: { bold: true } },
          { type: 'text', text: 'waves provide a ', marks: { italic: true, fontSize: 'lg' } },
          { type: 'blank', interactionId: 'i32' },
          { type: 'text', text: ' source (< 5%)', marks: { underline: true, strike: true } },
        ],
      },
    ]);
    expect(stripRichTextTags(serialized)).toBe('Advantage: waves provide a {{i32}} source (< 5%)');
    expect(getPrimaryParagraphAlignment(serialized)).toBe('center');
  });

  it('treats unsafe HTML tags as inert literal text and escapes canonical tags typed as plain text', () => {
    const unsafe = '<script>alert(1)</script><img src=x onerror=alert(1)> <strong>Safe</strong>';
    const parsed = parseRichTemplate(unsafe);
    expect(parsed[0]!.segments).toEqual([
      { type: 'text', text: '<script>alert(1)</script><img src=x onerror=alert(1)> ', marks: {} },
      { type: 'text', text: 'Safe', marks: { bold: true } },
    ]);

    // Typing literal "<strong>" as unformatted text escapes it so it never turns into bold on reload
    const literalSerialized = serializeRichTemplate([
      { align: 'left', segments: [{ type: 'text', text: '<strong>literal</strong>', marks: {} }] },
    ]);
    const literalReparsed = parseRichTemplate(literalSerialized);
    expect(literalReparsed[0]!.segments).toEqual([
      { type: 'text', text: '<strong>literal</strong>', marks: {} },
    ]);
  });

  it('appends blank tokens safely inside aligned rich-text paragraphs', () => {
    const aligned = '<p data-align="right"><strong>Total:</strong></p>';
    const withBlank = appendBlankTokenToTemplate(aligned, 'i9');
    expect(withBlank).toBe('<p data-align="right"><strong>Total:</strong> {{i9}}</p>');
    expect(extractTemplateInteractionIds(withBlank)).toEqual(['i9']);
    expect(parseRichTemplate(withBlank)[0]!.align).toBe('right');
  });

  it('supports multi-paragraph templates with per-paragraph alignment', () => {
    const multi = serializeRichTemplate([
      { align: 'center', segments: [{ type: 'text', text: 'Header', marks: { bold: true, fontSize: 'xl' } }] },
      { align: 'justify', segments: [{ type: 'text', text: 'Body ', marks: {} }, { type: 'blank', interactionId: 'i1' }] },
    ]);
    const parsed = parseRichTemplate(multi);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.align).toBe('center');
    expect(parsed[1]!.align).toBe('justify');
    expect(extractTemplateInteractionIds(multi)).toEqual(['i1']);
  });

  it('round-trips escaped literal text on unmarked lines next to marked lines', () => {
    const paragraphs = [
      { align: 'left', segments: [{ type: 'text', text: 'Bold', marks: { bold: true } }] },
      { align: 'left', segments: [{ type: 'text', text: '<p>Literal & &lt; > ', marks: {} }, { type: 'blank', interactionId: 'i1' }] },
    ] as const;
    const serialized = serializeRichTemplate(paragraphs);

    expect(parseRichTemplate(serialized)).toEqual(paragraphs);
    expect(stripRichTextTags(serialized)).toBe('Bold\n<p>Literal & &lt; > {{i1}}');
    expect(parseRichTemplate('Start {{\ni1\n}}')[0]?.segments.at(-1)).toEqual({ type: 'blank', interactionId: 'i1' });
  });

  it('removes a blank and its empty mark wrappers while preserving remaining formatting and tokens', () => {
    const template = '<p data-align="right"><strong>Four &amp; five</strong> <u>{{i1}}</u> <em>{{i2}}</em></p>';
    expect(removeRichTemplateBlanks(template, 'i1', true)).toBe(
      '<p data-align="right"><strong>Four &amp; five</strong> {{i2}}</p>',
    );
    expect(removeRichTemplateBlanks(template, undefined, true)).toBe(
      '<p data-align="right"><strong>Four &amp; five</strong></p>',
    );
    expect(removeRichTemplateBlanks('<strong><em>{{i1}}</em></strong>')).toBe('');
  });
});

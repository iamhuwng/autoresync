import type { CSSProperties } from 'react';
import {
  ZALO_INDENT_STYLE_CODES,
  compileZaloRichText,
  getZaloColorHex,
  getZaloFontSizePx,
  isZaloColorCode,
  isZaloFontSizeCode,
  type ZaloStyleCode,
} from '@/services/externalNotifications';

export function buildZaloSpanCss(styles: readonly ZaloStyleCode[]): CSSProperties {
  const css: CSSProperties = {};
  const decorations: string[] = [];

  for (const code of styles) {
    if (code === 'b') css.fontWeight = 700;
    else if (code === 'i') css.fontStyle = 'italic';
    else if (code === 'u') decorations.push('underline');
    else if (code === 's') decorations.push('line-through');
    else if (isZaloFontSizeCode(code)) {
      const px = getZaloFontSizePx(code);
      if (px) css.fontSize = `${px}px`;
    } else if (isZaloColorCode(code)) {
      const hex = getZaloColorHex(code);
      if (hex) css.color = hex;
    }
  }

  if (decorations.length > 0) {
    css.textDecoration = decorations.join(' ');
  }
  return css;
}

export interface ZaloRichTextPreviewProps {
  readonly richMarkup: string;
}

/**
 * Renders a Zalo-formatted message using pure typed React nodes (zero `dangerouslySetInnerHTML`),
 * matching Zalo Bot Platform's supported inline styles, colors, font sizes, lists, and indents.
 */
export function ZaloRichTextPreview({ richMarkup }: ZaloRichTextPreviewProps) {
  const { lines } = compileZaloRichText(richMarkup);
  let orderedCounter = 0;

  return (
    <div className="ext-notif-preview__rich" data-testid="zalo-rich-preview">
      {lines.map((line, lineIdx) => {
        if (line.listStyle === 'lst_2') {
          orderedCounter += 1;
        } else {
          orderedCounter = 0;
        }
        const indentLevel = line.indent ? ZALO_INDENT_STYLE_CODES.indexOf(line.indent) + 1 : 0;

        return (
          <div
            key={lineIdx}
            className="ext-notif-preview__line"
            style={indentLevel > 0 ? { paddingInlineStart: `${indentLevel * 1.1}rem` } : undefined}
          >
            {line.listStyle === 'lst_1' ? (
              <span className="ext-notif-preview__marker" aria-hidden="true">•</span>
            ) : line.listStyle === 'lst_2' ? (
              <span className="ext-notif-preview__marker" aria-hidden="true">{orderedCounter}.</span>
            ) : null}
            <span className="ext-notif-preview__line-content">
              {line.spans.length === 0 ? (
                '\u00A0'
              ) : (
                line.spans.map((span, spanIdx) => (
                  <span key={spanIdx} style={buildZaloSpanCss(span.styles)}>
                    {span.text}
                  </span>
                ))
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

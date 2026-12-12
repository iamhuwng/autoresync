import { describe, expect, it } from 'vitest';
import {
  STUDENT_CONTRAST_PAIRINGS,
  STUDENT_CSS_VARIABLES,
  STUDENT_FOUNDATION_TOKENS,
  STUDENT_MOBILE_BREAKPOINT_PX,
  STUDENT_MOBILE_MEDIA_QUERY,
  STUDENT_VIEW_ROOT_SELECTOR,
  STUDENT_WARM_ACCENT_TOKENS,
  buildStudentWorkspaceCssText,
  isStudentMobileViewport,
} from './studentWorkspaceTokens';

/**
 * Parse a 6-digit hex color (#RRGGBB) into normalized [0, 1] sRGB channels.
 */
function parseHexToSrgb(hex: string): readonly [number, number, number] {
  const normalized = hex.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(normalized)) {
    throw new Error(`Expected 6-digit hex color, received: ${hex}`);
  }
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;
  return [r, g, b];
}

/**
 * WCAG 2.1 relative luminance (https://www.w3.org/TR/WCAG21/#dfn-relative-luminance).
 */
function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexToSrgb(hex).map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG 2.1 contrast ratio between two hex colors, ranging from 1.0 to 21.0.
 */
function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = relativeLuminance(foregroundHex);
  const l2 = relativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('studentWorkspaceTokens (PRD 0064 Task 0.6)', () => {
  it('preserves all protected foundation hex values exactly', () => {
    expect(STUDENT_FOUNDATION_TOKENS.paper).toBe('#F6F2E9');
    expect(STUDENT_FOUNDATION_TOKENS.surface).toBe('#FFFDF7');
    expect(STUDENT_FOUNDATION_TOKENS.sage).toBe('#DCE5D5');
    expect(STUDENT_FOUNDATION_TOKENS.accent).toBe('#4C6547');
    expect(STUDENT_FOUNDATION_TOKENS.ink).toBe('#333C32');
    expect(STUDENT_FOUNDATION_TOKENS.inkSecondary).toBe('#756F64');
    expect(STUDENT_FOUNDATION_TOKENS.borderQuiet).toBe('#E1DBCF');
    expect(STUDENT_FOUNDATION_TOKENS.lavender).toBe('#C5BFD8');
    expect(STUDENT_FOUNDATION_TOKENS.errorSurface).toBe('#E9D3C7');
  });

  it('preserves all four approved additive warm accents (Q163, Q173)', () => {
    expect(STUDENT_WARM_ACCENT_TOKENS.apricot.base).toBe('#DFC2AD');
    expect(STUDENT_WARM_ACCENT_TOKENS.dustyRose.base).toBe('#CFADA8');
    expect(STUDENT_WARM_ACCENT_TOKENS.honey.base).toBe('#DAC69D');
    expect(STUDENT_WARM_ACCENT_TOKENS.rosewood.base).toBe('#AC8270');
  });

  it('defines the canonical single 768px breakpoint contract (SH-9)', () => {
    expect(STUDENT_MOBILE_BREAKPOINT_PX).toBe(768);
    expect(STUDENT_MOBILE_MEDIA_QUERY).toBe('(max-width: 767.98px)');
    expect(isStudentMobileViewport(320)).toBe(true);
    expect(isStudentMobileViewport(375)).toBe(true);
    expect(isStudentMobileViewport(767)).toBe(true);
    expect(isStudentMobileViewport(768)).toBe(false);
    expect(isStudentMobileViewport(1024)).toBe(false);
    expect(isStudentMobileViewport(1366)).toBe(false);
  });

  it('scopes all emitted CSS custom properties strictly under .student-view-root', () => {
    const css = buildStudentWorkspaceCssText();
    expect(css.startsWith(`${STUDENT_VIEW_ROOT_SELECTOR} {\n`)).toBe(true);
    expect(css).not.toContain(':root');
    for (const [varName, value] of Object.entries(STUDENT_CSS_VARIABLES)) {
      expect(varName.startsWith('--student-')).toBe(true);
      expect(css).toContain(`  ${varName}: ${value};`);
    }
  });

  it('passes WCAG 2.1 AA contrast for every normal-text (>= 4.5:1) and large-text/UI (>= 3.0:1) pairing', () => {
    expect(STUDENT_CONTRAST_PAIRINGS.length).toBeGreaterThanOrEqual(40);

    const failures: string[] = [];
    for (const pairing of STUDENT_CONTRAST_PAIRINGS) {
      const ratio = contrastRatio(pairing.foreground, pairing.background);
      const expectedMin = pairing.category === 'normal-text' ? 4.5 : 3.0;
      expect(pairing.minRatio).toBe(expectedMin);

      if (ratio < expectedMin) {
        failures.push(
          `${pairing.id} (${pairing.label}): ${pairing.foreground} on ${pairing.background} = ${ratio.toFixed(2)}:1 < ${expectedMin}:1`,
        );
      }
    }

    expect(failures).toEqual([]);
  });
});

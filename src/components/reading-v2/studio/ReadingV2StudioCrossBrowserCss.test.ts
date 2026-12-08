import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const READING_V2_STUDIO_ROOT = path.resolve(process.cwd(), 'src/components/reading-v2/studio');

interface ParsedDeclaration {
  readonly prop: string;
  readonly value: string;
}

function collectCssFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectCssFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      results.push(full);
    }
  }
  return results.sort();
}

/**
 * Extracts leaf CSS rule declaration blocks (handling nested @media/@supports cleanly)
 * so cross-browser assertions evaluate exact same-rule, same-property declarations.
 */
function extractRuleBlocks(rawCss: string): readonly (readonly ParsedDeclaration[])[] {
  const stripped = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks: ParsedDeclaration[][] = [];
  const stack: string[] = [];

  for (let i = 0; i < stripped.length; i += 1) {
    const ch = stripped[i];
    if (ch === '{') {
      stack.push('');
    } else if (ch === '}') {
      const body = stack.pop();
      if (body && body.includes(':')) {
        const declarations: ParsedDeclaration[] = [];
        for (const chunk of body.split(';')) {
          const colonIdx = chunk.indexOf(':');
          if (colonIdx === -1) continue;
          const prop = chunk.slice(0, colonIdx).trim().toLowerCase();
          const value = chunk.slice(colonIdx + 1).trim();
          if (prop && value && !prop.startsWith('--') && !prop.startsWith('@')) {
            declarations.push({ prop, value });
          }
        }
        if (declarations.length > 0) {
          blocks.push(declarations);
        }
      }
    } else if (stack.length > 0) {
      stack[stack.length - 1] += ch;
    }
  }

  return blocks;
}

function auditCssDeclarations(rawCss: string, label: string): readonly string[] {
  const violations: string[] = [];
  const blocks = extractRuleBlocks(rawCss);

  blocks.forEach((declarations, blockIndex) => {
    declarations.forEach((decl, declIndex) => {
      if (decl.prop === 'backdrop-filter') {
        const hasWebkit = declarations.some(
          (candidate) => candidate.prop === '-webkit-backdrop-filter',
        );
        if (!hasWebkit) {
          violations.push(`${label} rule #${blockIndex + 1}: backdrop-filter missing -webkit-backdrop-filter`);
        }
      }

      if (/\ddvh\b/i.test(decl.value)) {
        const expectedFallback = decl.value.replace(/(\d)dvh\b/gi, '$1vh');
        const hasSamePropertyFallback = declarations
          .slice(0, declIndex)
          .some((prev) => prev.prop === decl.prop && prev.value.toLowerCase() === expectedFallback.toLowerCase());
        if (!hasSamePropertyFallback) {
          violations.push(
            `${label} rule #${blockIndex + 1}: ${decl.prop}: ${decl.value} missing preceding same-property vh fallback`,
          );
        }
      }

      if (
        (decl.prop === 'border'
          || decl.prop === 'border-top'
          || decl.prop === 'border-right'
          || decl.prop === 'border-bottom'
          || decl.prop === 'border-left')
        && /\bvar\s*\(/i.test(decl.value)
      ) {
        violations.push(
          `${label} rule #${blockIndex + 1}: shorthand ${decl.prop}: ${decl.value} uses var() (use longhand border-width/style/color)`,
        );
      }
    });
  });

  return violations;
}

describe('Reading V2 Studio cross-browser & Safari CSS guards', () => {
  const cssFiles = collectCssFiles(READING_V2_STUDIO_ROOT);

  it('finds all Reading V2 Studio Ambient Editorial CSS files to audit and confirms legacy monolith CSS is retired', () => {
    expect(cssFiles.length).toBeGreaterThanOrEqual(7);
    expect(cssFiles.some((file) => file.endsWith('ReadingV2StudioShell.css'))).toBe(false);
  });

  it('never uses bare hybrid-breaking pointer/hover media queries or level-4 width range syntax', () => {
    for (const file of cssFiles) {
      const rel = path.relative(READING_V2_STUDIO_ROOT, file);
      const content = fs.readFileSync(file, 'utf8');

      expect(content, `${rel} must not use bare (pointer: coarse)`).not.toMatch(/\(\s*pointer\s*:\s*coarse\s*\)/);
      expect(content, `${rel} must not use bare (hover: none)`).not.toMatch(/\(\s*hover\s*:\s*none\s*\)/);
      expect(content, `${rel} must not use bare (hover: hover)`).not.toMatch(/\(\s*hover\s*:\s*hover\s*\)/);
      expect(content, `${rel} must not use bare (pointer: fine)`).not.toMatch(/\(\s*pointer\s*:\s*fine\s*\)/);
      expect(content, `${rel} must use min/max features instead of range syntax`).not.toMatch(/@(?:media|container)\b[^{}]*[<>=]/i);
      expect(content, `${rel} must use transform instead of individual transform properties`).not.toMatch(
        /(?:^|[;{\n])\s*(?:scale|translate|rotate)\s*:/i,
      );
    }
  });

  it('enforces same-rule -webkit-backdrop-filter, same-property vh fallback for dvh, and longhand border-* with var()', () => {
    const allViolations: string[] = [];
    for (const file of cssFiles) {
      const rel = path.relative(READING_V2_STUDIO_ROOT, file);
      const content = fs.readFileSync(file, 'utf8');
      allViolations.push(...auditCssDeclarations(content, rel));
    }
    expect(allViolations).toEqual([]);
  });

  it('rejects inline unprefixed backdrop-filter, mismatched dvh fallback properties, and border shorthand with var()', () => {
    expect(auditCssDeclarations('.a { backdrop-filter: blur(8px); }', 'inline')).toHaveLength(1);
    expect(auditCssDeclarations('.b { height: 100vh; min-height: 100dvh; }', 'dvh')).toHaveLength(1);
    expect(auditCssDeclarations('.c { border: 1px solid var(--hairline); }', 'border')).toHaveLength(1);
    expect(
      auditCssDeclarations(
        '.ok { -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px); min-height: 100vh; min-height: 100dvh; border-width: 1px; border-style: solid; border-color: var(--hairline); }',
        'valid',
      ),
    ).toEqual([]);
  });
});

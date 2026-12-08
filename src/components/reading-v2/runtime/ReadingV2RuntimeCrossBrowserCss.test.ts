import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const READING_V2_RUNTIME_ROOT = path.resolve(process.cwd(), 'src/components/reading-v2/runtime');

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

describe('Reading V2 Runtime cross-browser & Safari CSS guards', () => {
  const cssFiles = collectCssFiles(READING_V2_RUNTIME_ROOT);

  it('finds Reading V2 runtime CSS files to audit', () => {
    expect(cssFiles.length).toBeGreaterThanOrEqual(7);
  });

  it('never uses bare hybrid-breaking pointer/hover media queries or level-4 width range syntax', () => {
    for (const file of cssFiles) {
      const rel = path.relative(READING_V2_RUNTIME_ROOT, file);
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

  it('pairs every backdrop-filter with -webkit-backdrop-filter and every dvh rule with a vh fallback', () => {
    for (const file of cssFiles) {
      const rel = path.relative(READING_V2_RUNTIME_ROOT, file);
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/);

      lines.forEach((line, idx) => {
        if (/^\s*backdrop-filter\s*:/.test(line)) {
          const prevLine = lines[idx - 1] ?? '';
          expect(prevLine, `${rel}:${idx + 1} missing -webkit-backdrop-filter before backdrop-filter`).toMatch(
            /^\s*-webkit-backdrop-filter\s*:/,
          );
        }
        if (/\bdvh\b|\d+dvh/.test(line)) {
          const prevLine = lines[idx - 1] ?? '';
          expect(prevLine, `${rel}:${idx + 1} missing vh fallback before dvh`).toMatch(/\d+vh/);
        }
      });
    }
  });

  it('defines all 3 Inspera contrast themes and 3 text size presets', () => {
    const themesCss = fs.readFileSync(
      path.join(READING_V2_RUNTIME_ROOT, 'styles/runtime-themes.css'),
      'utf8',
    );
    expect(themesCss).toContain('.reading-v2-runtime[data-contrast="white-on-black"]');
    expect(themesCss).toContain('.reading-v2-runtime[data-contrast="yellow-on-black"]');
    expect(themesCss).toContain('.reading-v2-runtime[data-text-size="regular"]');
    expect(themesCss).toContain('.reading-v2-runtime[data-text-size="large"]');
    expect(themesCss).toContain('.reading-v2-runtime[data-text-size="xlarge"]');
    expect(themesCss).toContain('.reading-v2-runtime[data-line-spacing="compact"]');
    expect(themesCss).toContain('.reading-v2-runtime[data-line-spacing="normal"]');
    expect(themesCss).toContain('.reading-v2-runtime[data-line-spacing="relaxed"]');
  });
});

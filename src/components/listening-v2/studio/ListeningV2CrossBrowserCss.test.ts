import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const LISTENING_V2_ROOT = path.resolve(process.cwd(), 'src/components/listening-v2');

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

describe('Listening V2 cross-browser & Safari CSS guards', () => {
  const cssFiles = collectCssFiles(LISTENING_V2_ROOT);

  it('finds Listening V2 CSS files to audit', () => {
    expect(cssFiles.length).toBeGreaterThanOrEqual(10);
  });

  it('never uses bare hybrid-breaking pointer/hover media queries or level-4 width range syntax', () => {
    for (const file of cssFiles) {
      const rel = path.relative(LISTENING_V2_ROOT, file);
      const content = fs.readFileSync(file, 'utf8');

      // Bare (pointer: coarse) or (hover: none) inflates UI on touchscreen Windows laptops in Brave
      expect(content, `${rel} must not use bare (pointer: coarse)`).not.toMatch(/\(\s*pointer\s*:\s*coarse\s*\)/);
      expect(content, `${rel} must not use bare (hover: none)`).not.toMatch(/\(\s*hover\s*:\s*none\s*\)/);
      expect(content, `${rel} must not use bare (hover: hover)`).not.toMatch(/\(\s*hover\s*:\s*hover\s*\)/);
      expect(content, `${rel} must not use bare (pointer: fine)`).not.toMatch(/\(\s*pointer\s*:\s*fine\s*\)/);

      // Safari < 16.4 drops Media Query Level 4 range syntax like (width > 768px)
      expect(content, `${rel} must use min/max features instead of range syntax`).not.toMatch(/@(?:media|container)\b[^{}]*[<>=]/i);

      expect(content, `${rel} must use transform instead of individual transform properties`).not.toMatch(
        /(?:^|[;{\n])\s*(?:scale|translate|rotate)\s*:/i,
      );
    }
  });

  it('pairs every backdrop-filter with -webkit-backdrop-filter and every 100dvh with a 100vh fallback', () => {
    for (const file of cssFiles) {
      const rel = path.relative(LISTENING_V2_ROOT, file);
      const content = fs.readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/);

      lines.forEach((line, idx) => {
        if (/^\s*backdrop-filter\s*:/.test(line)) {
          const prevLine = lines[idx - 1] ?? '';
          expect(prevLine, `${rel}:${idx + 1} missing -webkit-backdrop-filter before backdrop-filter`).toMatch(
            /^\s*-webkit-backdrop-filter\s*:/,
          );
        }
        if (/100dvh/.test(line)) {
          const prevLine = lines[idx - 1] ?? '';
          expect(prevLine, `${rel}:${idx + 1} missing 100vh fallback before 100dvh`).toMatch(/100vh/);
        }
      });
    }
  });

  it('prevents .lisv2-soft-seg segmented toggle from wrapping vertically', () => {
    const studioCss = fs.readFileSync(path.join(LISTENING_V2_ROOT, 'studio/listeningV2Studio.css'), 'utf8');
    const segBlock = /\.lisv2-soft-seg\s*\{[^}]*\}/.exec(studioCss)?.[0] ?? '';
    expect(segBlock).toContain('flex-wrap: nowrap');
    expect(segBlock).toContain('white-space: nowrap');
  });
});

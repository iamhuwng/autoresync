import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  checkMantineBoundary,
  findBannedPackageDependencies,
  findBannedPostcssPlugins,
  findMantineCssReferences,
  findMantineImports,
  parseArguments,
  selectRelevantCssFiles,
  selectRelevantSourceFiles,
} from '../check-mantine-boundary.mjs';

function makeFixtureRepo(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mantine-boundary-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = path.join(root, relPath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content, 'utf8');
  }
  return root;
}

test('findMantineImports detects single-line and multiline static imports', () => {
  const source = `
    import { Button } from '@mantine/core';
    import {
      useMediaQuery,
    } from "@mantine/hooks";
    export { notifications } from '@mantine/notifications';
  `;

  assert.deepEqual(findMantineImports(source, 'src/example.tsx'), [
    { line: 2, module: '@mantine/core' },
    { line: 3, module: '@mantine/hooks' },
    { line: 6, module: '@mantine/notifications' },
  ]);
});

test('findMantineImports ignores comments, ordinary strings, and negative regex assertions', () => {
  const source = `
    // import { Button } from '@mantine/core';
    const documentation = "Use @mantine/core only in legacy files";
    expect(css).not.toMatch(/backdrop-filter|@mantine/iu);
  `;

  assert.deepEqual(findMantineImports(source, 'src/example.ts'), []);
});

test('findMantineImports detects dynamic imports and require calls', () => {
  const source = `
    const modal = await import('@mantine/core');
    const hooks = require("@mantine/hooks");
  `;

  assert.deepEqual(findMantineImports(source, 'src/example.ts'), [
    { line: 2, module: '@mantine/core' },
    { line: 3, module: '@mantine/hooks' },
  ]);
});

test('selectRelevantSourceFiles and selectRelevantCssFiles normalize and filter paths', () => {
  assert.deepEqual(selectRelevantSourceFiles([
    'src\\components\\Legacy.tsx',
    'src/services/query.ts',
    'documentation/example.ts',
    'src/styles.css',
    'functions/src/index.ts',
  ]), [
    'src/components/Legacy.tsx',
    'src/services/query.ts',
  ]);

  assert.deepEqual(selectRelevantCssFiles([
    'src\\styles\\app.css',
    'src/components/card.css',
    'src/components/card.tsx',
    'public/legacy.css',
  ]), [
    'src/components/card.css',
    'src/styles/app.css',
  ]);
});

test('findMantineCssReferences detects .mantine- selectors, --mantine- custom properties, and @mantine/ imports while ignoring comments', () => {
  const css = `
    /* Zero .mantine-, --mantine-, or @import "@mantine/core/styles.css" dependencies */
    @import "@mantine/core/styles.css";
    @import url("@mantine/notifications/styles.css");
    .card {
      color: var(--mantine-color-gray-7);
    }
    .mantine-Modal-content {
      --mantine-spacing-md: 1rem;
    }
  `;

  assert.deepEqual(findMantineCssReferences(css), [
    { line: 3, token: '@mantine/' },
    { line: 4, token: '@mantine/' },
    { line: 6, token: '--mantine-' },
    { line: 8, token: '.mantine-' },
    { line: 9, token: '--mantine-' },
  ]);
});

test('findBannedPackageDependencies flags @mantine/*, postcss-preset-mantine, and postcss-simple-vars across dependency sections', () => {
  const pkgJson = JSON.stringify({
    dependencies: { react: '^19.0.0', '@mantine/core': '^8.0.0' },
    devDependencies: { 'postcss-preset-mantine': '^1.18.0', 'postcss-simple-vars': '^7.0.1' },
    peerDependencies: { '@mantine/hooks': '^8.0.0' },
    optionalDependencies: { '@mantine/notifications': '^8.0.0' },
  });

  assert.deepEqual(findBannedPackageDependencies(pkgJson), [
    { section: 'dependencies', pkg: '@mantine/core' },
    { section: 'devDependencies', pkg: 'postcss-preset-mantine' },
    { section: 'devDependencies', pkg: 'postcss-simple-vars' },
    { section: 'peerDependencies', pkg: '@mantine/hooks' },
    { section: 'optionalDependencies', pkg: '@mantine/notifications' },
  ]);
});

test('findBannedPostcssPlugins detects postcss-preset-mantine and postcss-simple-vars and ignores comments', () => {
  const clean = `
    // postcss-preset-mantine and postcss-simple-vars were removed
    module.exports = { plugins: { '@tailwindcss/postcss': {} } };
  `;
  const dirty = `
    module.exports = {
      plugins: {
        '@tailwindcss/postcss': {},
        'postcss-preset-mantine': {},
        'postcss-simple-vars': {},
      },
    };
  `;

  assert.deepEqual(findBannedPostcssPlugins(clean), []);
  assert.deepEqual(findBannedPostcssPlugins(dirty), [
    { line: 5, plugin: 'postcss-preset-mantine' },
    { line: 6, plugin: 'postcss-simple-vars' },
  ]);
});

test('parseArguments defaults to repo-wide mode and preserves --all, --base, and --files', () => {
  assert.deepEqual(parseArguments([]), { mode: 'all' });
  assert.deepEqual(parseArguments(['--all']), { mode: 'all' });
  assert.deepEqual(parseArguments(['--base', 'origin/main']), { mode: 'base', base: 'origin/main' });
  assert.deepEqual(parseArguments(['--files', 'src/a.ts', 'package.json']), {
    mode: 'files',
    files: ['src/a.ts', 'package.json'],
  });
});

test('checkMantineBoundary full-repo mode passes on clean repository', (t) => {
  const rootDir = makeFixtureRepo(t, {
    'package.json': JSON.stringify({ dependencies: { react: '^19.1.1' } }),
    'postcss.config.cjs': "module.exports = { plugins: { '@tailwindcss/postcss': {} } };\n",
    'src/App.tsx': 'export const App = () => <div>Clean</div>;\n',
    'src/styles/app.css': '.app-shell { color: #222; }\n',
  });

  const result = checkMantineBoundary({ rootDir, mode: 'all' });
  assert.equal(result.violations.length, 0);
  assert.equal(result.checkedSourceFiles, 1);
  assert.equal(result.checkedCssFiles, 1);
  assert.equal(result.checkedConfigs, 2);
});

test('checkMantineBoundary full-repo mode catches source imports, CSS tokens, package.json, and postcss.config.cjs', (t) => {
  const rootDir = makeFixtureRepo(t, {
    'package.json': JSON.stringify({
      dependencies: { '@mantine/core': '^8.3.5', 'postcss-preset-mantine': '^1.18.0' },
    }),
    'postcss.config.cjs': "module.exports = { plugins: { 'postcss-preset-mantine': {} } };\n",
    'src/components/Bad.tsx': "import { Button } from '@mantine/core';\nexport const Bad = Button;\n",
    'src/styles/bad.css': '.mantine-Button-root { gap: var(--mantine-spacing-sm); }\n',
  });

  const result = checkMantineBoundary({ rootDir, mode: 'all' });
  assert.deepEqual(
    result.violations.map(({ kind, file }) => `${kind}:${file}`),
    [
      'import:src/components/Bad.tsx',
      'css:src/styles/bad.css',
      'css:src/styles/bad.css',
      'package:package.json',
      'package:package.json',
      'postcss:postcss.config.cjs',
    ],
  );
});

test('checkMantineBoundary --files mode checks explicitly passed source, CSS, and config files', (t) => {
  const rootDir = makeFixtureRepo(t, {
    'package.json': JSON.stringify({ dependencies: { '@mantine/hooks': '^8.3.5' } }),
    'postcss.config.cjs': "module.exports = { plugins: { 'postcss-preset-mantine': {} } };\n",
    'src/clean.ts': 'export const ok = true;\n',
    'src/dirty.ts': "export { Modal } from '@mantine/core';\n",
  });

  const cleanResult = checkMantineBoundary({
    rootDir,
    mode: 'files',
    files: ['src/clean.ts'],
  });
  assert.equal(cleanResult.violations.length, 0);

  const configResult = checkMantineBoundary({
    rootDir,
    mode: 'files',
    files: ['package.json', 'postcss.config.cjs'],
  });
  assert.deepEqual(
    configResult.violations.map(({ kind, file }) => `${kind}:${file}`),
    ['package:package.json', 'postcss:postcss.config.cjs'],
  );
});

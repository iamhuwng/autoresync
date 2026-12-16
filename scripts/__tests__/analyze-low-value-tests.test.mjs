import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeRepository, BANNED_SIGNAL_IDS, findBannedSignalViolations, isHarnessErrorFailure, parseArgs } from '../analyze-low-value-tests.mjs';

function makeRepo(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'analyze-test-value-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return root;
}

test('flags CSS text-scraping, rule-fragment JSON echo, and it.fails placeholders as high-confidence purge', (t) => {
  const root = makeRepo(t, {
    'src/components/Demo.mobile-css.test.ts': `
      import { readFileSync } from 'node:fs';
      import { describe, expect, it } from 'vitest';
      const css = readFileSync('src/components/Demo.css', 'utf8');
      describe('css', () => {
        it('has min-width', () => { expect(css).toContain('min-width: 0'); });
      });
    `,
    'src/__tests__/security/demoRuleFragment.test.ts': `
      import { describe, expect, it } from 'vitest';
      import frag from '../../../cloudflare/src/upload-worker/book-rules/fragments/04.json';
      describe('Ticket 04 fragment', () => {
        it('matches json', () => { expect(frag.ticketId).toBe('04'); });
      });
    `,
    'cloudflare/src/upload-worker/book-rules/fragments/04.json': '{"ticketId":"04"}',
    'src/features/demo/futureGaps.test.ts': `
      import { describe, expect, it } from 'vitest';
      describe('PRD-0055 Task 8 future gaps', () => {
        ${'it'}.${'fails'}('not implemented', () => { expect.fail('RED'); });
      });
    `,
    'src/__tests__/security/fakeSecurityTheater.test.ts': `
      import { describe, expect, it } from 'vitest';
      describe('fake security spec', () => {
        it('allows', () => { const spec = { expected: 'ALLOW' }; expect(spec.expected).toBe('ALLOW'); });
      });
    `,
  });

  const report = analyzeRepository(root);
  const byFile = new Map(report.results.map((r) => [r.file, r]));

  assert.equal(byFile.get('src/components/Demo.mobile-css.test.ts')?.tier, 'PURGE_HIGH_CONFIDENCE');
  assert.equal(byFile.get('src/__tests__/security/demoRuleFragment.test.ts')?.tier, 'PURGE_HIGH_CONFIDENCE');
  assert.equal(byFile.get('src/features/demo/futureGaps.test.ts')?.tier, 'PURGE_HIGH_CONFIDENCE');
  assert.equal(byFile.get('src/__tests__/security/fakeSecurityTheater.test.ts')?.tier, 'PURGE_HIGH_CONFIDENCE');
  assert.equal(
    byFile.get('src/__tests__/security/fakeSecurityTheater.test.ts')?.signals.some((s) => s.id === 'zero-production-logic-tautology'),
    true,
  );
});

test('protects real Firebase rules tests, backup/restore tests, and pure scoring tests as KEEP', (t) => {
  const root = makeRepo(t, {
    'src/App.tsx': `import { scoreAnswer } from './utils/scoring'; export const App = () => scoreAnswer();`,
    'src/utils/scoring.ts': `export const scoreAnswer = () => 9;`,
    'src/utils/scoring.test.ts': `
      import { describe, expect, it } from 'vitest';
      import { scoreAnswer } from './scoring';
      describe('scoring', () => {
        it('scores', () => { expect(scoreAnswer()).toBe(9); });
      });
    `,
    'src/__tests__/security/realRules.emulator.test.ts': `
      import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
      import { describe, it } from 'vitest';
      describe('rules', () => {
        it('denies unauthenticated', async () => {
          await assertFails(Promise.reject(new Error('denied')));
          await assertSucceeds(Promise.resolve(true));
        });
      });
    `,
    'r2-backup-worker/src/restore/restore-execute.ts': `export const executeRestore = () => ({ restored: true });`,
    'r2-backup-worker/src/index.ts': `import { executeRestore } from './restore/restore-execute'; export { executeRestore };`,
    'r2-backup-worker/src/restore/restore-execute.test.ts': `
      import { describe, expect, it } from 'vitest';
      import { executeRestore } from './restore-execute';
      describe('restore', () => {
        it('restores safely', () => { expect(executeRestore().restored).toBe(true); });
      });
    `,
  });

  const report = analyzeRepository(root);
  const byFile = new Map(report.results.map((r) => [r.file, r]));

  assert.equal(byFile.get('src/utils/scoring.test.ts')?.tier, 'KEEP');
  assert.equal(byFile.get('src/__tests__/security/realRules.emulator.test.ts')?.tier, 'KEEP');
  assert.equal(byFile.get('r2-backup-worker/src/restore/restore-execute.test.ts')?.tier, 'KEEP');
  assert.equal(
    byFile.get('src/__tests__/security/realRules.emulator.test.ts')?.signals.some((s) => s.id === 'zero-assertions'),
    false,
  );
});

test('ingests Vitest JSON runtime telemetry for slow, failing, and flaky tests', (t) => {
  const root = makeRepo(t, {
    'src/App.tsx': `import { run } from './pages/SlowPage'; export const App = () => run();`,
    'src/pages/SlowPage.tsx': `export const run = () => null;`,
    'src/pages/SlowPage.test.tsx': `
      import { render } from '@testing-library/react';
      import { describe, expect, it } from 'vitest';
      import { run } from './SlowPage';
      describe('SlowPage', () => {
        it('renders', () => { render(run()); expect(true).toBe(true); });
      });
    `,
  });

  const testAbs = path.join(root, 'src/pages/SlowPage.test.tsx');
  const run1 = path.join(root, 'run1.json');
  const run2 = path.join(root, 'run2.json');
  fs.writeFileSync(
    run1,
    JSON.stringify({
      testResults: [
        {
          name: testAbs,
          status: 'failed',
          startTime: 1000,
          endTime: 7500,
          assertionResults: [{ status: 'failed', duration: 6500 }],
        },
      ],
    }),
  );
  fs.writeFileSync(
    run2,
    JSON.stringify({
      testResults: [
        {
          name: testAbs,
          status: 'passed',
          startTime: 1000,
          endTime: 7200,
          assertionResults: [{ status: 'passed', duration: 6200 }],
        },
      ],
    }),
  );

  const report = analyzeRepository(root, { vitestJson: [run1], repeatJson: [run2] });
  const entry = report.results[0];
  const ids = new Set(entry.signals.map((s) => s.id));
  assert.equal(ids.has('baseline-failing'), true);
  assert.equal(ids.has('very-slow-runtime'), true);
  assert.equal(ids.has('flaky-across-runs'), true);
  assert.equal(entry.tier, 'PURGE_HIGH_CONFIDENCE');
});

test('parseArgs parses repeatable telemetry flags and output options', () => {
  const opts = parseArgs([
    '--vitest-json', 'a.json',
    '--vitest-json', 'b.json',
    '--repeat-json', 'c.json',
    '--format', 'markdown',
    '--area', 'src',
    '--tier', 'PURGE_HIGH_CONFIDENCE,PURGE_CANDIDATE',
    '--min-score', '40',
    '--top', '25',
  ]);
  assert.deepEqual(opts.vitestJson, ['a.json', 'b.json']);
  assert.deepEqual(opts.repeatJson, ['c.json']);
  assert.equal(opts.format, 'markdown');
  assert.equal(opts.area, 'src');
  assert.equal(opts.tiers.has('PURGE_HIGH_CONFIDENCE'), true);
  assert.equal(opts.minScore, 40);
  assert.equal(opts.top, 25);
});

test('classifies missing Firebase web config and wrong-runner package crashes as harness errors rather than test-value failures', (t) => {
  assert.equal(
    isHarnessErrorFailure({
      status: 'failed',
      message: '[Firebase] Missing web config: apiKey, authDomain',
      assertionResults: [],
    }),
    true,
  );
  assert.equal(
    isHarnessErrorFailure({
      status: 'failed',
      message: "Cannot find package '@/constants/routes' imported from test",
      assertionResults: [],
    }),
    true,
  );
  assert.equal(
    isHarnessErrorFailure({
      status: 'failed',
      assertionResults: [{ status: 'failed', failureMessages: ['AssertionError: expected 1 to be 2'] }],
    }),
    false,
  );

  const root = makeRepo(t, {
    'src/App.tsx': `import { calc } from './services/domain'; export const App = () => calc();`,
    'src/services/domain.ts': `export const calc = () => 42;`,
    'src/services/domain.test.ts': `
      import { describe, expect, it } from 'vitest';
      import { calc } from './domain';
      describe('domain', () => {
        it('calculates', () => { expect(calc()).toBe(42); });
        it('stays stable', () => { expect(calc()).toBeGreaterThan(0); });
        it('handles identity', () => { expect(typeof calc()).toBe('number'); });
      });
    `,
  });
  const reportPath = path.join(root, 'env-crash.json');
  fs.writeFileSync(
    reportPath,
    JSON.stringify({
      testResults: [
        {
          name: path.join(root, 'src/services/domain.test.ts'),
          status: 'failed',
          message: '[Firebase] Missing web config: apiKey',
          startTime: 1000,
          endTime: 1010,
          assertionResults: [],
        },
      ],
    }),
  );

  const report = analyzeRepository(root, { vitestJson: [reportPath] });
  const entry = report.results[0];
  assert.equal(entry.runtimeStatus, 'harness_error');
  assert.equal(entry.signals.some((s) => s.id === 'baseline-failing'), false);
  assert.equal(entry.tier, 'KEEP');
  assert.equal(report.summary.harnessErrorFiles, 1);
});

test('findBannedSignalViolations enforces zero tolerance on banned anti-patterns and passes clean repos', (t) => {
  assert.equal(parseArgs(['--fail-on-banned']).failOnBanned, true);
  assert.equal(BANNED_SIGNAL_IDS.has('zero-production-logic-tautology'), true);

  const cleanRoot = makeRepo(t, {
    'src/App.tsx': `import { add } from './utils/math'; export const App = () => add(1, 2);`,
    'src/utils/math.ts': `export const add = (a: number, b: number) => a + b;`,
    'src/utils/math.test.ts': `
      import { describe, expect, it } from 'vitest';
      import { add } from './math';
      describe('math', () => {
        it('adds numbers', () => { expect(add(2, 3)).toBe(5); });
      });
    `,
  });
  assert.deepEqual(findBannedSignalViolations(analyzeRepository(cleanRoot)), []);

  const dirtyRoot = makeRepo(t, {
    'src/__tests__/security/theater.test.ts': `
      import { describe, expect, it } from 'vitest';
      describe('theater', () => {
        it('echoes literal', () => { expect('ALLOW').toBe('ALLOW'); });
      });
    `,
  });
  const violations = findBannedSignalViolations(analyzeRepository(dirtyRoot));
  assert.equal(violations.length, 1);
  assert.equal(violations[0].file, 'src/__tests__/security/theater.test.ts');
  assert.equal(violations[0].bannedSignals.some((s) => s.id === 'zero-production-logic-tautology'), true);
});

#!/usr/bin/env node

/**
 * Low-Value Test Analyzer
 *
 * Deterministically scores and classifies test files across the repository using
 * static structural signals plus optional Vitest JSON runtime telemetry.
 *
 * Usage:
 *   node scripts/analyze-low-value-tests.mjs [options]
 *
 * Options:
 *   --vitest-json <path>    Ingest Vitest JSON report (repeatable)
 *   --repeat-json <path>    Second Vitest JSON report to detect flaky status changes
 *   --format <table|json|markdown>  Output format (default: table)
 *   --out <path>            Write output to file instead of stdout
 *   --area <prefix>         Filter by top-level area (src, cloudflare, scripts, etc.)
 *   --tier <list>           Filter tiers (PURGE_HIGH_CONFIDENCE,PURGE_CANDIDATE,REVIEW,KEEP)
 *   --min-score <n>         Only include files with score >= n
 *   --top <n>               Limit detailed rows printed in table/markdown mode (default: 60)
 *   --fail-on-banned        CI ratchet mode: exit 1 if any test triggers a banned anti-pattern
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_FILE_RE = /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/;
const CODE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const IMPORT_RE = /(?:from\s+['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|require\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"])/g;

export const BANNED_SIGNAL_IDS = new Set([
  'zero-production-logic-tautology',
  'static-rule-fragment-echo',
  'css-source-regex',
  'deprecated-functions-dir',
  'unimplemented-placeholder-fails',
  'smoke-or-fixture-ceremony',
  'ui-library-stub-echo',
  'zero-assertions',
]);

export function parseArgs(argv) {
  const opts = {
    vitestJson: [],
    repeatJson: [],
    format: 'table',
    out: null,
    area: null,
    tiers: null,
    minScore: null,
    top: 60,
    failOnBanned: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--vitest-json' && argv[i + 1]) opts.vitestJson.push(argv[++i]);
    else if (arg === '--repeat-json' && argv[i + 1]) opts.repeatJson.push(argv[++i]);
    else if (arg === '--format' && argv[i + 1]) opts.format = argv[++i];
    else if (arg === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (arg === '--area' && argv[i + 1]) opts.area = argv[++i];
    else if (arg === '--tier' && argv[i + 1]) opts.tiers = new Set(argv[++i].split(',').map((s) => s.trim()));
    else if (arg === '--min-score' && argv[i + 1]) opts.minScore = Number(argv[++i]);
    else if (arg === '--top' && argv[i + 1]) opts.top = Number(argv[++i]);
    else if (arg === '--fail-on-banned') opts.failOnBanned = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
  }
  return opts;
}

export function findBannedSignalViolations(report) {
  const violations = [];
  for (const r of report.results || []) {
    const banned = (r.signals || []).filter((s) => BANNED_SIGNAL_IDS.has(s.id));
    if (banned.length > 0) {
      violations.push({
        file: r.file,
        score: r.score,
        tier: r.tier,
        bannedSignals: banned,
      });
    }
  }
  return violations;
}

function listRepoFiles(rootDir) {
  try {
    const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 32 * 1024 * 1024,
    });
    return [...new Set(output.trim().split(/\r?\n/).filter(Boolean))]
      .filter((rel) => fs.existsSync(path.join(rootDir, rel)));
  } catch {
    const found = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (['node_modules', '.git', 'dist', 'tmp', '.wrangler'].includes(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else found.push(path.relative(rootDir, full).replace(/\\/g, '/'));
      }
    };
    walk(rootDir);
    return found;
  }
}

function resolveRelativeImport(fromFile, spec, fileSet) {
  if (!spec) return null;
  const cleanSpec = spec.split('?')[0];
  let base;
  if (cleanSpec.startsWith('@/')) {
    base = path.posix.join('src', cleanSpec.slice(2));
  } else if (cleanSpec.startsWith('@components/')) {
    base = path.posix.join('src/components', cleanSpec.slice('@components/'.length));
  } else if (cleanSpec.startsWith('@pages/')) {
    base = path.posix.join('src/pages', cleanSpec.slice('@pages/'.length));
  } else if (cleanSpec.startsWith('@services/')) {
    base = path.posix.join('src/services', cleanSpec.slice('@services/'.length));
  } else if (cleanSpec.startsWith('@hooks/')) {
    base = path.posix.join('src/hooks', cleanSpec.slice('@hooks/'.length));
  } else if (cleanSpec.startsWith('.')) {
    base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), cleanSpec));
  } else {
    return null;
  }

  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}.cjs`,
    `${base}.json`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
    `${base}/index.jsx`,
  ];
  for (const c of candidates) {
    if (fileSet.has(c)) return c;
  }
  return null;
}

function extractImports(content) {
  const specs = [];
  IMPORT_RE.lastIndex = 0;
  let m;
  while ((m = IMPORT_RE.exec(content)) !== null) {
    const spec = m[1] || m[2] || m[3] || m[4];
    if (spec) specs.push(spec);
  }
  return specs;
}

function buildRepoContext(rootDir, allFiles) {
  const fileSet = new Set(allFiles);
  const testFiles = allFiles.filter((f) => TEST_FILE_RE.test(f));

  // Build reverse production-importer graph (barrel-aware)
  const nonTestCode = allFiles.filter(
    (f) => CODE_FILE_RE.test(f) && !TEST_FILE_RE.test(f) && !f.includes('/__tests__/') && !f.startsWith('e2e/'),
  );
  const prodImporters = new Map();
  const addEdge = (target, from) => {
    if (!prodImporters.has(target)) prodImporters.set(target, new Set());
    prodImporters.get(target).add(from);
  };
  for (const f of nonTestCode) {
    let txt;
    try {
      txt = fs.readFileSync(path.join(rootDir, f), 'utf8');
    } catch {
      continue;
    }
    for (const spec of extractImports(txt)) {
      const resolved = resolveRelativeImport(f, spec, fileSet);
      if (resolved) addEdge(resolved, f);
    }
  }

  // Detect CI/deploy/config/doc explicit pins
  const ciSources = allFiles.filter(
    (f) =>
      f.startsWith('.github/workflows/') ||
      f.endsWith('package.json') ||
      /vitest\.[^/]*config\.|playwright\.[^/]*config\./.test(f) ||
      (f.startsWith('scripts/') && !f.includes('__tests__')),
  );
  const ciPinnedBy = new Map();
  const configRefBy = new Map();
  for (const src of ciSources) {
    let txt;
    try {
      txt = fs.readFileSync(path.join(rootDir, src), 'utf8');
    } catch {
      continue;
    }
    const isCiOrDeploy =
      src.startsWith('.github/workflows/') ||
      src === 'scripts/run-security-tests.js' ||
      src === 'scripts/deploy-worker.mjs' ||
      src === 'scripts/deploy-firebase-rules.mjs' ||
      src === 'vitest.security-emulator.config.ts' ||
      src === 'cloudflare/vitest.notifications.config.mjs' ||
      src === 'cloudflare/vitest.student-agenda.config.mjs' ||
      src === 'cloudflare/vitest.thcs-gemma.config.mjs' ||
      src === 'cloudflare/vitest.external-notifications.config.mjs';
    for (const tf of testFiles) {
      const cfRel = tf.startsWith('cloudflare/') ? tf.slice('cloudflare/'.length) : null;
      const globMatch =
        (src === 'cloudflare/vitest.external-notifications.config.mjs' && /^cloudflare\/test\/external-notifications.*\.test\.ts$/.test(tf)) ||
        (src === 'cloudflare/vitest.thcs-gemma.config.mjs' && /^cloudflare\/test\/(?:thcs-gemma-worker|ai-gateway-.*|ai-quota-ledger.*)\.test\.ts$/.test(tf));
      if (globMatch || txt.includes(tf) || (cfRel && txt.includes(cfRel))) {
        if (isCiOrDeploy) {
          if (!ciPinnedBy.has(tf)) ciPinnedBy.set(tf, []);
          ciPinnedBy.get(tf).push(src);
        }
        if (!configRefBy.has(tf)) configRefBy.set(tf, []);
        configRefBy.get(tf).push(src);
      }
    }
  }

  // Detect Markdown documentation links to test files (enforced by check:doc-links)
  const docLinkedBy = new Map();
  for (const docFile of allFiles.filter((f) => f.startsWith('documentation/') && f.endsWith('.md'))) {
    let txt;
    try {
      txt = fs.readFileSync(path.join(rootDir, docFile), 'utf8');
    } catch {
      continue;
    }
    const linkRe = /\]\(([^)]+\.(?:test|spec)\.[^)#]+)\)/g;
    let m;
    while ((m = linkRe.exec(txt)) !== null) {
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(docFile), m[1]));
      if (fileSet.has(resolved)) {
        if (!docLinkedBy.has(resolved)) docLinkedBy.set(resolved, []);
        docLinkedBy.get(resolved).push(docFile);
      }
    }
  }

  // Group multi-file tests targeting same base subject in same directory
  const stemGroups = new Map();
  for (const tf of testFiles) {
    const dir = path.posix.dirname(tf);
    const base = path.posix.basename(tf).replace(/\.(?:emulator\.)?(?:test|spec)\.[^.]+$/, '');
    const stem = base.split('.')[0];
    const key = `${dir}/${stem}`;
    if (!stemGroups.has(key)) stemGroups.set(key, []);
    stemGroups.get(key).push(tf);
  }

  return { fileSet, testFiles, prodImporters, ciPinnedBy, configRefBy, docLinkedBy, stemGroups };
}

const HARNESS_ERROR_RE =
  /\[Firebase\] Missing web config|Cannot find package '@\/|no such file or directory, readAll '\/[A-Za-z]:/i;

export function isHarnessErrorFailure(testResult) {
  const topMsg = typeof testResult?.message === 'string' ? testResult.message : '';
  if (HARNESS_ERROR_RE.test(topMsg)) return true;
  const assertions = testResult?.assertionResults || [];
  const failedAssertions = assertions.filter((a) => a.status === 'failed');
  if (failedAssertions.length === 0) return false;
  return failedAssertions.every((a) =>
    (a.failureMessages || []).some((m) => HARNESS_ERROR_RE.test(String(m))),
  );
}

function loadVitestTelemetry(rootDir, jsonPaths, repeatPaths) {
  const telemetry = new Map();
  const normalizeFilePath = (raw) => {
    const rel = path.relative(rootDir, raw).replace(/\\/g, '/');
    return rel.startsWith('..') ? raw.replace(/\\/g, '/') : rel;
  };

  for (const jp of jsonPaths) {
    const data = JSON.parse(fs.readFileSync(jp, 'utf8'));
    for (const tr of data.testResults || []) {
      const key = normalizeFilePath(tr.name);
      const assertions = tr.assertionResults || [];
      const failed = assertions.filter((a) => a.status === 'failed').length;
      const skipped = assertions.filter((a) => a.status === 'pending' || a.status === 'skipped' || a.status === 'todo').length;
      const passed = assertions.filter((a) => a.status === 'passed').length;
      const harnessError = (tr.status === 'failed' || failed > 0) && isHarnessErrorFailure(tr);
      const durationMs =
        typeof tr.endTime === 'number' && typeof tr.startTime === 'number' && tr.endTime >= tr.startTime
          ? Math.round(tr.endTime - tr.startTime)
          : Math.round(assertions.reduce((sum, a) => sum + (a.duration || 0), 0));
      const existing = telemetry.get(key);
      // Do not let a wrong-config harness_error overwrite a clean pass from the dedicated config
      if (existing && existing.status === 'passed' && harnessError) continue;
      telemetry.set(key, {
        status: harnessError ? 'harness_error' : tr.status,
        harnessError,
        durationMs,
        passed,
        failed,
        skipped,
        total: assertions.length,
        flaky: false,
      });
    }
  }

  for (const rp of repeatPaths) {
    const data = JSON.parse(fs.readFileSync(rp, 'utf8'));
    for (const tr of data.testResults || []) {
      const key = normalizeFilePath(tr.name);
      const prev = telemetry.get(key);
      if (prev && !prev.harnessError && prev.status !== tr.status) {
        prev.flaky = true;
      }
    }
  }

  return telemetry;
}

function isMatchedByActiveRunner(file, configRefBy) {
  if (file.startsWith('src/') && /\.(test|spec)\.(ts|tsx|js|jsx)$/.test(file) && !/\.emulator\.test\./.test(file)) {
    return true;
  }
  if (
    (file.startsWith('cloudflare/__tests__/') && file.endsWith('.test.js')) ||
    (file.startsWith('cloudflare/src/upload-worker/') && file.endsWith('.test.ts')) ||
    (file.startsWith('cloudflare/test/') && file.endsWith('.test.ts') && !/\.emulator\.test\.ts$/.test(file))
  ) {
    return true;
  }
  if (file.startsWith('r2-backup-worker/src/') && /\.(test|spec)\.ts$/.test(file)) {
    return true;
  }
  if (file === 'functions/src/readingV2SubmitCore.test.ts') return true;
  if (file.startsWith('e2e/')) return true;
  return configRefBy.has(file);
}

export function scoreTestFile(file, content, ctx, runtime = null) {
  const signals = [];
  const protections = [];
  const addSignal = (id, weight, detail) => signals.push({ id, weight, detail });
  const addProtection = (id, weight, detail) => protections.push({ id, weight, detail });

  const lines = content.split(/\r?\n/).length;
  const baseName = path.posix.basename(file);
  const area = file.split('/')[0];
  const isEmulator = /\.emulator\.test\./.test(file);

  const itMatches = content.match(/\b(?:it|test)\s*(?:\.(?:only|skip|todo|each|concurrent|fails))?\s*\(/g) || [];
  const itCount = itMatches.length;
  const expectCount = (content.match(/\b(?:expect|assertSucceeds|assertFails)\s*\(|assert\./g) || []).length;
  const viMockCount = (content.match(/\b(?:vi|jest)\.mock\s*\(/g) || []).length;
  const viFnCount = (content.match(/\b(?:vi|jest)\.(?:fn|spyOn)\s*\(/g) || []).length;
  const mockAssertCount = (
    content.match(/\.(?:toHaveBeenCalled|toHaveBeenCalledWith|toHaveBeenCalledTimes|toHaveBeenCalledOnce|toHaveBeenLastCalledWith|toHaveBeenNthCalledWith)\b/g) || []
  ).length;
  const cssAssertCount = (
    content.match(/toHaveClass|toHaveStyle|\.className\b|getComputedStyle|\.style\.|(?:'|")(?:text|bg|border|px|py|rounded)-\[/g) || []
  ).length;
  const domRender = /\brender\s*\(/.test(content);
  const domInteract = /\b(?:fireEvent|userEvent)\./.test(content);
  const hasAsyncUiFlow = /\b(?:waitFor|findBy|mockResolvedValue|mockRejectedValue)\b/.test(content);
  const readsFs = /\b(?:readFileSync|readFile)\s*\(|\?raw['"]/.test(content);
  const usesRulesUnitTesting = /@firebase\/rules-unit-testing|initializeTestEnvironment/.test(content);
  const hasSkipOrTodo = /\b(?:it|test|describe)\.(?:skip|todo)\s*\(/.test(content);
  const hasPlaceholderFails = /\b(?:it|test)\.fails\s*\(/.test(content);
  const hasSetTimeout = /\bsetTimeout\s*\(/.test(content);

  // Extract local imported production targets & detect zero-production-logic tautologies
  const imports = extractImports(content);
  const mockedSpecs = new Set([...content.matchAll(/\b(?:vi|jest)\.mock\s*\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]));
  const usesCloudflareTestSelf = /from\s+['"]cloudflare:test['"]/.test(content);
  const localTargets = [];
  let unmockedRuntimeLocalCount = 0;
  let importsRuleFragmentJson = false;
  let importsCloudflareSrc = false;

  // Identify type-only import specs accurately (handling single-line and multiline imports)
  const typeOnlySpecs = new Set();
  for (const m of content.matchAll(/\bimport\s+type\s+[\s\S]*?\bfrom\s+['"]([^'"]+)['"]/g)) {
    typeOnlySpecs.add(m[1]);
  }
  const valueSpecs = new Set();
  for (const m of content.matchAll(/(?:^|[\n;])\s*import\s+(?!type\b)(?:[\s\S]*?\bfrom\s+)?['"]([^'"]+)['"]/g)) {
    valueSpecs.add(m[1]);
  }
  for (const m of content.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    valueSpecs.add(m[1]);
  }

  for (const spec of imports) {
    const resolved = resolveRelativeImport(file, spec, ctx.fileSet);
    if (!resolved) continue;
    if (/book-rules\/fragments\/[^/]+\.json$/.test(resolved)) importsRuleFragmentJson = true;
    if (resolved.startsWith('cloudflare/src/')) importsCloudflareSrc = true;
    if (!TEST_FILE_RE.test(resolved) && !resolved.includes('/__tests__/')) {
      localTargets.push(resolved);
    }
    const isValueImport = valueSpecs.has(spec) || !typeOnlySpecs.has(spec);
    if (
      isValueImport &&
      !mockedSpecs.has(spec) &&
      !spec.endsWith('.json') &&
      !spec.includes('?raw') &&
      !spec.includes('/setup') &&
      !/\.types(?:\.[cm]?[jt]sx?)?$/.test(spec) &&
      !resolved.endsWith('.json') &&
      !resolved.endsWith('.css')
    ) {
      unmockedRuntimeLocalCount += 1;
    }
  }
  const isZeroProductionTautology =
    !isEmulator &&
    !usesRulesUnitTesting &&
    !usesCloudflareTestSelf &&
    area !== 'scripts' &&
    area !== 'e2e' &&
    unmockedRuntimeLocalCount === 0 &&
    !readsFs &&
    !importsRuleFragmentJson;
  const readsRuleFragmentJson =
    importsRuleFragmentJson || /book-rules\/fragments\/[^'"`]+\.json/.test(content);
  const isPureFragmentSnapshotTest =
    readsRuleFragmentJson &&
    !usesRulesUnitTesting &&
    (/RuleFragment\.test\.|authority-fragment\.test\./i.test(baseName) ||
      (!/generated-book-rules-composer/i.test(baseName) &&
        localTargets.every((t) => t.endsWith('.json') || /book-rules\/fragments/.test(t))));

  // --- HIGH-VALUE PROTECTIONS ---
  if (usesRulesUnitTesting || (isEmulator && file.includes('security'))) {
    addProtection('firebase-rules-emulator', -80, 'Real Firebase security rules verification');
  }
  if (file.startsWith('r2-backup-worker/src/backup/') || file.startsWith('r2-backup-worker/src/restore/')) {
    addProtection('backup-restore-integrity', -65, 'Backup/restore data integrity invariant');
  }
  if (
    !readsRuleFragmentJson &&
    !isZeroProductionTautology &&
    /(?:^|\/)(?:firebase-verification|grant-authority|hardened-negative-contract|integrated-authority|path-authority|replay-ledger|upload-worker-security|securityMiddleware|roleHierarchy|routeAccess|ownership|multiRoleSwitch|sessionManagement|AuthContext|PrivateRoute|firebase-auth|student-auth-worker|external-audio|aiKeyAuthority|book-document-authorization|book-runtime-authorization|book-homework-authority|book-source-oci-s3-source-provider|book-assembly-publication-repository|student-book-homework-summary|spare-cors-policy)/.test(file)
  ) {
    addProtection('security-auth-authority', -60, 'Auth, RBAC, signing, or security boundary invariant');
  }
  if (
    !domRender &&
    viMockCount <= 3 &&
    !readsRuleFragmentJson &&
    /(?:Scoring|AnswerScoring|SubmitCore|AnswerVariants|Validation|sessionLifecycle|serverClock|sessionOwnerIndex|sessionQuery|processor-count|answerNormalization|autoMarking|thcsAutoMarking|thcsWritingGrading|ieltsWritingBandCalculator|scoring\.config|scoring\.test|answerAggregation|progressCalculations|thcsShuffle|writingCorrections|writingGradingReadiness|TextNormalization|Numbering|AnswerKey|reconcileTemplateEdit|activityDomain\.service|activityScoring|activitySchema|activityCanonical|sourceDisplayFilename|restoreGuard|recoveryEffectGuard|resultVisibility\.service|resultOwnershipResolver|homework-result-authority|course-enrollment-authority|listening-submit-worker|listening-delivery-worker|listening-v2-submit|ai-quota-ledger|student-agenda-object|teacher-schedule|thcsDocumentParser\.service|tableCompletionCanonicalizer|tableCompletionValidator|listeningV2ImportPipeline)/i.test(file)
  ) {
    addProtection('core-domain-algorithm', -55, 'Core scoring, grading, lifecycle, or validation domain logic');
  }
  if (
    file.startsWith('scripts/__tests__/') &&
    /(?:release-|deployment-safety|deploy-|integration-check|spare-sync|tooling-where|check-doc-links|check-assessment|check-prd0062|check-teacher-legacy|run-security-tests|acceptance-firebase|analyze-low-value-tests)/.test(file)
  ) {
    addProtection('release-guardrail-script', -45, 'Release safety or repo guardrail test');
  }
  const ciPins = ctx.ciPinnedBy.get(file) || [];
  if (ciPins.length > 0) {
    addProtection('ci-workflow-pinned', -25, `Explicitly referenced by ${ciPins.join(', ')}`);
  }
  const docLinks = ctx.docLinkedBy.get(file) || [];
  if (docLinks.length > 0) {
    addProtection('doc-link-referenced', -35, `Linked by documentation: ${docLinks.join(', ')}`);
  }

  // --- LOW-VALUE SIGNALS ---

  // 1. Deprecated package or unrun orphan
  if (file.startsWith('functions/') && file !== 'functions/src/readingV2SubmitCore.test.ts') {
    addSignal('deprecated-functions-dir', 70, 'Located in deprecated functions/ package with no active test runner');
  } else if (!isMatchedByActiveRunner(file, ctx.configRefBy) && !isEmulator) {
    addSignal('orphaned-unrun-test', 55, 'Not matched by any active vitest/playwright/node test config');
  }

  // 1b. Zero production runtime imports (self-testing / mock-echo theater)
  if (isZeroProductionTautology && !hasPlaceholderFails) {
    addSignal('zero-production-logic-tautology', 95, 'Imports zero unmocked runtime production modules (tests inline literals/helpers or mocks directly)');
  }

  // 2. Unimplemented placeholder / it.fails() matrix
  if (hasPlaceholderFails) {
    addSignal('unimplemented-placeholder-fails', 75, 'Contains it.fails()/expect.fail() unimplemented placeholder assertions');
  }

  // 3. CSS text-scraping regex test
  if (
    /CrossBrowserCss|mobile-css|ResponsiveCss/i.test(baseName) ||
    (area !== 'scripts' && readsFs && /\.css\b/.test(content) && !domRender)
  ) {
    addSignal('css-source-regex', 70, 'Reads raw CSS source text and asserts styles via regex/substring');
  }

  // 4. Static rule-fragment JSON snapshot echo (does not run Firebase rules engine)
  if (isPureFragmentSnapshotTest) {
    addSignal('static-rule-fragment-echo', 70, 'Asserts static JSON rule-fragment file content without running Firebase rules engine');
  }

  // 5. Static source-code grep / dependency-boundary test (non-script, non-emulator)
  if (
    readsFs &&
    !usesRulesUnitTesting &&
    !isEmulator &&
    area !== 'scripts' &&
    !readsRuleFragmentJson &&
    !/\.css\b/.test(content) &&
    (/\.(?:tsx?|jsx?)\b/.test(content) || /DependencyBoundary|BoundaryImports|notificationProducerInventory|r2-quarantine/i.test(baseName))
  ) {
    addSignal('source-text-grep', 55, 'Reads production source files as text and asserts string/import regexes');
  }

  // 6. Smoke pages, visual fixtures, static config/budget/taxonomy/manifest/registration tables
  if (/SmokePage|VisualFixtures|FixtureManifest|PerformanceBudgets|OperationalMatrix|GoldSamples/i.test(baseName)) {
    addSignal('smoke-or-fixture-ceremony', 65, 'Tests dev smoke page, visual mock fixture, or static budget/matrix table');
  }
  if (
    /\.(?:types|contract|config)\.test\.|(?:Taxonomy|Templates|Factories|Paths|Registry|Manifest|Registrations|MatrixConformance|InstructionsContent|Rollout|rolloutGate|OrphanInventory|TaskComponentContracts|NonMigrationGuards|EngineDiscriminator|MaterialMetadata|OperationalStates|Capabilities|LegacyResultDetailView|TeacherHeader|AdminMigrationPage|legacy-rate-limit|legacyTestMaterialSummary)\.test\./i.test(baseName) ||
    /void\s*\(\s*0\s+as\s+unknown\s+as/.test(content) ||
    /contributorTicket\s*===\s*['"]#/.test(content)
  ) {
    addSignal('type-or-constant-ceremony', 55, 'Tests static types, constants, registries, rollout flags, or legacy surfaces');
  }

  // 7. Ticket / PRD / milestone / slice / wave ceremony naming
  const hasTicketFilename = /(?:prd[-_]?0*\d+|ticket[-_]?\d+|slice[-_]?\d+|wave[-_]?\d+|m\d+[a-z0-9]*(?:[-.]|cutover|rules|worker|precutover)|a2-regressions|a2\.test|a3-copy-paste|inline-headings|inspera|task[67]|pass[a-z])/i.test(baseName);
  const hasTicketDescribe = /describe\s*\(\s*['"`](?:#\d+|\d+[A-Z]\b|M\d+[A-Za-z0-9-]*\b|PRD[- ]?0*\d+|Ticket\s*\d+|Slice\s*\d+|Wave\s*\d+|Phase\s*\d+)/i.test(content);
  if (hasTicketFilename || hasTicketDescribe) {
    addSignal('ticket-ceremony-scope', hasTicketFilename && hasTicketDescribe ? 35 : 25, 'Scoped to a historical ticket, PRD milestone, slice, or wave');
  }

  // 8. Cross-boundary worker code tested inside src/ jsdom
  if (
    area === 'src' &&
    !isEmulator &&
    importsCloudflareSrc &&
    !readsRuleFragmentJson &&
    !file.startsWith('src/services/test-creation/') &&
    !file.endsWith('formativeFeedback.service.test.ts') &&
    !file.endsWith('readingV2AutoImport.service.test.ts')
  ) {
    addSignal('cross-boundary-worker-in-jsdom', 35, 'Imports cloudflare/src/ worker code inside root jsdom test suite');
  }

  // 9. Mock-fetch or mock-service pass-through wrapper test
  const mocksFetch = /(?:fetchImpl\s*=\s*vi\.fn|globalThis\.fetch\s*=|vi\.spyOn\(\s*globalThis\s*,\s*['"]fetch['"]\s*\)|vi\.stubGlobal\(\s*['"]fetch['"])/.test(content);
  const mockAssertRatio = expectCount > 0 ? mockAssertCount / expectCount : 0;
  if (!domRender && mocksFetch && mockAssertCount >= 2 && itCount <= 15) {
    addSignal('mock-fetch-passthrough', 45, `Mocks fetch and asserts request wiring (${mockAssertCount}/${expectCount} mock-call assertions)`);
  }
  if (!domRender && viFnCount >= 3 && expectCount > 0 && mockAssertRatio >= 0.45) {
    addSignal('mock-echo-dominant', 45, `${Math.round(mockAssertRatio * 100)}% of assertions (${mockAssertCount}/${expectCount}) only verify mock calls`);
  } else if (!domRender && /\.(?:browser|worker|client|adapter|command|route|routes)\.test\./.test(baseName) && (viFnCount >= 2 || viMockCount >= 2)) {
    addSignal('thin-layer-mock-wrapper', 35, 'Thin client/worker/adapter layer test exercising mocked dependencies');
  }

  // 10. UI library stub echo (e.g. mocking Recharts to <div data-testid="line-chart" />)
  if (domRender && /vi\.mock\s*\(\s*['"]recharts['"]/.test(content)) {
    addSignal('ui-library-stub-echo', 55, 'Stubs chart/UI library with fake testid divs and asserts stubs render');
  }

  // 11. Heavily mocked UI/page tests
  if (domRender && viMockCount >= 12) {
    addSignal('massive-ui-mock-scaffolding', 55, `Mocks ${viMockCount} modules inside jsdom render test (tests mock universe, high churn/runtime)`);
  } else if (domRender && viMockCount >= 6) {
    addSignal('heavy-ui-mock-scaffolding', 40, `Mocks ${viMockCount} modules inside jsdom render test`);
  } else if (domRender && viMockCount >= 3) {
    addSignal('moderate-ui-mock-scaffolding', 30, `Mocks ${viMockCount} modules inside jsdom render test`);
  }

  // 12. Shallow presentational / prop-echo UI component tests
  if (domRender && !domInteract && itCount <= 8) {
    addSignal('render-only-shallow-ui', 50, `Renders UI without user interaction (${itCount} tests, static DOM/text checks)`);
  } else if (domRender && !hasAsyncUiFlow && viMockCount <= 1 && itCount <= 12 && lines <= 180) {
    const domStyleTextAsserts = (
      content.match(/toBeInTheDocument|toHaveTextContent|toHaveStyle|toHaveClass|toHaveAttribute|toBeTruthy|textContent|getAttribute|\.style\./g) || []
    ).length;
    if (expectCount > 0 && (domStyleTextAsserts + mockAssertCount) / expectCount >= 0.7) {
      addSignal('presentational-prop-echo-ui', 45, `Presentational component test (${itCount} tests, ${lines}L) checking DOM/style/callback prop forwarding`);
    }
  } else if (domRender && itCount <= 4 && lines <= 120 && expectCount > 0 && mockAssertRatio >= 0.35) {
    addSignal('trivial-ui-callback-wrapper', 40, `Small UI wrapper test (${itCount} tests, ${lines}L) mostly verifying callback forwarding`);
  }

  // 13. CSS/style-brittle assertions inside component tests
  if (cssAssertCount >= 4) {
    addSignal('css-style-brittle', 30, `${cssAssertCount} CSS class/inline-style assertions`);
  }

  // 14. Multi-file fragmentation for the same subject stem
  const dir = path.posix.dirname(file);
  const stem = baseName.replace(/\.(?:emulator\.)?(?:test|spec)\.[^.]+$/, '').split('.')[0];
  const siblings = ctx.stemGroups.get(`${dir}/${stem}`) || [file];
  if (siblings.length >= 3) {
    const isCanonicalMain = new RegExp(`^${stem}\\.(?:service\\.)?test\\.[^.]+$`).test(baseName);
    if (!isCanonicalMain) {
      addSignal('fragmented-multi-file-slice', 30, `1 of ${siblings.length} fragmented test files for ${stem}`);
    }
  }

  // 15. Over-tested book-* micro-layer sprawl (redundant across src + cloudflare)
  const isBookEcosystem = /(?:^|\/)(?:book-|class-book|course-book|public-book|Book[A-Z])/.test(file);
  const isCoreBookAuthorityOrAlgo =
    /(?:generated-book-rules-composer|book-activity-evaluation|book-activity-integrity|book-source-processor-count|book-historical-attempt-document-authorization|book-document-authorization|book-runtime-authorization|book-homework-authority|book-source-oci-s3-source-provider|book-assembly-publication-repository|student-book-homework-summary|bookDelivery\.service\.test|materialBooks\.service\.test|sourceUpload\.service\.test|sourceLifecycle\.service\.test|bookHomeworkProgress\.service\.test|bookHomeworkSchedule\.service\.test|bookScheduleWindow\.service\.test|book-delivery-worker\.test|book-homework-saga\.test|book-source-upload-worker\.test|book-source-backblaze-b2-source-provider\.test|book-source-backblaze-b2-exact-version-cleanup\.test|book-router\.test)/i.test(baseName);
  if (
    isBookEcosystem &&
    !isCoreBookAuthorityOrAlgo &&
    !usesRulesUnitTesting &&
    !file.startsWith('r2-backup-worker/') &&
    (
      /(?:\.(?:browser|worker|adapter|client|command|schema|types|contract|production|repository|rolloutGate|projection|browserWorkflow|rtdbRepository|recovery|entitlementLifecycle|builder|planner|property)\.test\.|route-integration|route-manifest|route-registry|route-registration|preview-worker|preview-route|production-composition|authority-fragment|capacity-probe|Projection\.service\.test\.|ImpactAdapter\.service\.test\.|provider-wiring|schedule-policy|saga-record|intent-parser|readiness-producer|capacity-edge|command-default|canonical-delivery|projection-diagnostics|homework-identity|runtime-command-schema|update-recovery-suppression|impact-discovery|integrity-report|removal-update|addition-update|redo-update|successor-worker|retired-byte-deletion|historical-attempt-document-route|canonical-composition|compatibility-repository|capacity-ledger|attachment-production|reference-fork-worker|authority-reader|projection-concurrency|reference-fork-token|homework-composition|placement-repository|preview-approval-repository|unit-activity-binding-repository|update-recovery-repository|public-book-production|runtime-recovery-repository|placement-worker|production-authority|mappingRevision|reconciliation|sourceStrategy|componentPdf|sourceSet|bookStructureImport|replacementSourceSetDelta|pageGroup|manifestCandidate|sourcePageAuthority|unitPrompt|unitPreview|publicationTransaction|canonicalActivityVersion|activityCandidate|activityDiff|activityStorage|ResponseCodec|choiceTextEntry|HostIntegration|sourceCapacity|sourceVersion|replacementPlan|materialBookSourceAttachment|bookHomeworkStudentList|bookHomeworkManifest|bookHomeworkPreview|bookHomeworkAssignmentIntent|bookAdditionDeadline|bookDocumentDelivery|bookImpactClassification|bookContextAdapterRegistry|classBookPlacement|courseBookPlacement|bookUpdate\.recovery|bookEditor\.service|bookSuccessor\.service|publicBookReferenceFork|publicBookCatalogReadiness|bookActivityBookIntegration)/i.test(baseName) ||
      (domRender && /^src\/components\/(?:books|book-runtime)\//.test(file))
    )
  ) {
    addSignal('book-micro-layer-sprawl', 40, 'Redundant micro-layer or UI test inside over-fragmented book-* subsystem');
  }

  // 16. Zero production callers (checked against direct + barrel re-export graph)
  const nonJsonTargets = localTargets.filter((t) => !t.endsWith('.json') && !/main\.(?:jsx|tsx)|App\.(?:jsx|tsx)/.test(t));
  if (nonJsonTargets.length > 0 && !file.startsWith('scripts/') && !isEmulator) {
    const isReachableFromProd = (target) => {
      if ((ctx.prodImporters.get(target)?.size || 0) > 0) return true;
      const barrelCandidates = ['index.ts', 'index.tsx', 'index.js', 'index.jsx'].map((idx) =>
        path.posix.join(path.posix.dirname(target), idx),
      );
      return barrelCandidates.some(
        (b) =>
          ctx.prodImporters.get(target)?.has(b) ||
          ((ctx.prodImporters.get(b)?.size || 0) > 0 &&
            ctx.fileSet.has(b) &&
            fs.readFileSync(path.join(ctx.rootDir, b), 'utf8').includes(path.posix.basename(target).replace(/\.[^.]+$/, ''))),
      );
    };
    const deadTargets = nonJsonTargets.filter((t) => !isReachableFromProd(t));
    if (deadTargets.length === nonJsonTargets.length) {
      addSignal('zero-prod-callers', 45, `Tested module(s) have 0 production importers: ${deadTargets.join(', ')}`);
    }
  }

  // 17. Tiny / assertionless / skipped tests
  if (expectCount === 0 && !hasPlaceholderFails) {
    addSignal('zero-assertions', 60, 'Contains no expect() or assert.* calls');
  } else if (itCount <= 2 && lines <= 70 && !isEmulator) {
    addSignal('micro-test-file', 20, `Very small test file (${itCount} tests, ${lines} lines) paying full runner overhead`);
  }
  if (hasSkipOrTodo) {
    addSignal('has-skipped-or-todo', 30, 'Contains skipped or todo test blocks');
  }
  if (hasSetTimeout && !/useFakeTimers/.test(content)) {
    addSignal('real-timer-sleep', 20, 'Uses real setTimeout without fake timers (flakiness/slowness risk)');
  }

  // --- RUNTIME TELEMETRY SIGNALS ---
  if (runtime) {
    if (!runtime.harnessError && (runtime.status === 'failed' || runtime.failed > 0)) {
      addSignal('baseline-failing', 45, `Failing in baseline run (${runtime.failed} failed / ${runtime.total} total)`);
    }
    if (runtime.flaky) {
      addSignal('flaky-across-runs', 50, 'Status changed across repeated runs (flaky)');
    }
    if (runtime.durationMs >= 4000) {
      addSignal('very-slow-runtime', 35, `Slow test file (${runtime.durationMs}ms)`);
      if (domRender) {
        addSignal('slow-jsdom-ui-churn', 25, `Slow jsdom UI render suite (${runtime.durationMs}ms; logic belongs in unit tests or E2E)`);
      }
    } else if (runtime.durationMs >= 1500) {
      addSignal('slow-runtime', 20, `Elevated runtime (${runtime.durationMs}ms)`);
      if (domRender) {
        addSignal('slow-jsdom-ui-churn', 20, `Elevated jsdom UI render runtime (${runtime.durationMs}ms)`);
      }
    }
  }

  const rawPenalty = signals.reduce((sum, s) => sum + s.weight, 0);
  const rawProtection = protections.reduce((sum, p) => sum + p.weight, 0);
  const score = rawPenalty + rawProtection;

  let tier = 'KEEP';
  if (score >= 65) tier = 'PURGE_HIGH_CONFIDENCE';
  else if (score >= 40) tier = 'PURGE_CANDIDATE';
  else if (score >= 20) tier = 'REVIEW';

  return {
    file,
    area,
    lines,
    itCount: runtime?.total ?? itCount,
    expectCount,
    viMockCount,
    durationMs: runtime?.durationMs ?? null,
    runtimeStatus: runtime?.status ?? null,
    ciPinned: ciPins.length > 0,
    docLinked: docLinks.length > 0,
    score,
    rawPenalty,
    rawProtection,
    tier,
    signals,
    protections,
  };
}

export function analyzeRepository(rootDir, opts = {}) {
  const allFiles = listRepoFiles(rootDir);
  const ctx = { ...buildRepoContext(rootDir, allFiles), rootDir };
  const telemetry = loadVitestTelemetry(rootDir, opts.vitestJson || [], opts.repeatJson || []);

  const results = [];
  for (const tf of ctx.testFiles) {
    if (opts.area && !tf.startsWith(`${opts.area}/`)) continue;
    const content = fs.readFileSync(path.join(rootDir, tf), 'utf8');
    const scored = scoreTestFile(tf, content, ctx, telemetry.get(tf) || null);
    if (opts.tiers && !opts.tiers.has(scored.tier)) continue;
    if (typeof opts.minScore === 'number' && !Number.isNaN(opts.minScore) && scored.score < opts.minScore) continue;
    results.push(scored);
  }

  results.sort((a, b) => b.score - a.score || (b.durationMs ?? 0) - (a.durationMs ?? 0) || a.file.localeCompare(b.file));

  const tierCounts = { PURGE_HIGH_CONFIDENCE: 0, PURGE_CANDIDATE: 0, REVIEW: 0, KEEP: 0 };
  const signalCounts = {};
  const areaBreakdown = {};
  let totalTests = 0;
  let totalLines = 0;
  let totalDurationMs = 0;
  let purgeFiles = 0;
  let purgeTests = 0;
  let purgeLines = 0;
  let purgeDurationMs = 0;
  let harnessErrorFiles = 0;

  for (const r of results) {
    tierCounts[r.tier] = (tierCounts[r.tier] || 0) + 1;
    if (r.runtimeStatus === 'harness_error') harnessErrorFiles += 1;
    totalTests += r.itCount;
    totalLines += r.lines;
    totalDurationMs += r.durationMs ?? 0;
    if (!areaBreakdown[r.area]) {
      areaBreakdown[r.area] = { total: 0, purgeHigh: 0, purgeCandidate: 0, review: 0, keep: 0 };
    }
    areaBreakdown[r.area].total += 1;
    if (r.tier === 'PURGE_HIGH_CONFIDENCE') areaBreakdown[r.area].purgeHigh += 1;
    else if (r.tier === 'PURGE_CANDIDATE') areaBreakdown[r.area].purgeCandidate += 1;
    else if (r.tier === 'REVIEW') areaBreakdown[r.area].review += 1;
    else areaBreakdown[r.area].keep += 1;

    if (r.tier === 'PURGE_HIGH_CONFIDENCE' || r.tier === 'PURGE_CANDIDATE') {
      purgeFiles += 1;
      purgeTests += r.itCount;
      purgeLines += r.lines;
      purgeDurationMs += r.durationMs ?? 0;
    }
    for (const s of r.signals) {
      signalCounts[s.id] = (signalCounts[s.id] || 0) + 1;
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    summary: {
      totalFiles: results.length,
      totalTests,
      totalLines,
      totalDurationMs,
      tierCounts,
      flaggedPurgeFiles: purgeFiles,
      flaggedPurgePct: results.length ? Number(((purgeFiles / results.length) * 100).toFixed(1)) : 0,
      flaggedPurgeTests: purgeTests,
      flaggedPurgeLines: purgeLines,
      flaggedPurgeDurationMs: purgeDurationMs,
      harnessErrorFiles,
      areaBreakdown,
      signalCounts,
    },
    results,
  };
}

function formatTable(report, top) {
  const s = report.summary;
  const out = [];
  out.push('=== LOW-VALUE TEST AUDIT SUMMARY ===');
  out.push(`Total files analyzed : ${s.totalFiles} (${s.totalTests} tests, ${s.totalLines.toLocaleString()} lines)`);
  out.push(`PURGE_HIGH_CONFIDENCE: ${s.tierCounts.PURGE_HIGH_CONFIDENCE}`);
  out.push(`PURGE_CANDIDATE      : ${s.tierCounts.PURGE_CANDIDATE}`);
  out.push(`REVIEW               : ${s.tierCounts.REVIEW}`);
  out.push(`KEEP                 : ${s.tierCounts.KEEP}`);
  out.push(`Total Purge Flagged  : ${s.flaggedPurgeFiles} files (${s.flaggedPurgePct}%), ${s.flaggedPurgeTests} tests, ${s.flaggedPurgeLines.toLocaleString()} lines`);
  if (s.totalDurationMs > 0) {
    out.push(`Telemetry runtime    : ${(s.totalDurationMs / 1000).toFixed(1)}s total, ${(s.flaggedPurgeDurationMs / 1000).toFixed(1)}s in flagged purge files`);
  }
  if (s.harnessErrorFiles > 0) {
    out.push(`Harness/env crashes  : ${s.harnessErrorFiles} files (excluded from baseline-failing penalty)`);
  }

  out.push('\n--- BY AREA ---');
  for (const [area, a] of Object.entries(s.areaBreakdown).sort((x, y) => y[1].total - x[1].total)) {
    const flagged = a.purgeHigh + a.purgeCandidate;
    out.push(`  ${area.padEnd(18)} total=${String(a.total).padStart(4)} | high=${String(a.purgeHigh).padStart(3)} cand=${String(a.purgeCandidate).padStart(3)} rev=${String(a.review).padStart(3)} keep=${String(a.keep).padStart(3)} (${((flagged / a.total) * 100).toFixed(0)}% purge)`);
  }

  out.push('\n--- TOP SIGNALS ---');
  for (const [sig, count] of Object.entries(s.signalCounts).sort((a, b) => b[1] - a[1])) {
    out.push(`  ${String(count).padStart(4)}  ${sig}`);
  }

  out.push(`\n--- TOP ${Math.min(top, report.results.length)} HIGHEST LOW-VALUE SCORE FILES ---`);
  for (const r of report.results.slice(0, top)) {
    const sigs = r.signals.map((x) => x.id).join(', ');
    const dur = r.durationMs !== null ? ` ${r.durationMs}ms` : '';
    const fail = r.runtimeStatus === 'failed' ? ' [FAIL]' : r.runtimeStatus === 'harness_error' ? ' [ENV]' : '';
    const pin = r.ciPinned ? ' [CI]' : '';
    const doc = r.docLinked ? ' [DOC]' : '';
    out.push(`  [${String(r.score).padStart(3)}] ${r.tier.padEnd(21)} ${String(r.itCount).padStart(3)}t${dur}${fail}${pin}${doc}  ${r.file}`);
    out.push(`        signals: ${sigs}`);
  }
  return out.join('\n');
}

function formatMarkdown(report, top) {
  const s = report.summary;
  const out = [];
  out.push('# Low-Value Test Audit Report\n');
  out.push(`- **Files analyzed:** ${s.totalFiles} (${s.totalTests} tests, ${s.totalLines.toLocaleString()} lines)`);
  out.push(`- **PURGE_HIGH_CONFIDENCE:** ${s.tierCounts.PURGE_HIGH_CONFIDENCE}`);
  out.push(`- **PURGE_CANDIDATE:** ${s.tierCounts.PURGE_CANDIDATE}`);
  out.push(`- **REVIEW:** ${s.tierCounts.REVIEW}`);
  out.push(`- **KEEP:** ${s.tierCounts.KEEP}`);
  out.push(`- **Combined Purge Flagged:** ${s.flaggedPurgeFiles} files (${s.flaggedPurgePct}%)\n`);
  out.push('| Score | Tier | Tests | Runtime | File | Signals |');
  out.push('|------:|------|------:|--------:|------|---------|');
  for (const r of report.results.slice(0, top)) {
    const dur = r.durationMs !== null ? `${r.durationMs}ms` : '-';
    const sigs = r.signals.map((x) => `\`${x.id}\``).join(', ');
    out.push(`| ${r.score} | ${r.tier} | ${r.itCount} | ${dur} | \`${r.file}\` | ${sigs} |`);
  }
  return out.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/analyze-low-value-tests.mjs [--vitest-json <file>] [--repeat-json <file>] [--format table|json|markdown] [--out <file>] [--area <area>] [--tier <tiers>] [--min-score <n>] [--top <n>] [--fail-on-banned]');
    process.exit(0);
  }
  const report = analyzeRepository(process.cwd(), opts);
  if (opts.failOnBanned) {
    const violations = findBannedSignalViolations(report);
    if (violations.length > 0) {
      console.error(`Test value ratchet FAILED: ${violations.length} file(s) contain banned low-value test anti-patterns:`);
      for (const v of violations) {
        const sigs = v.bannedSignals.map((s) => `${s.id} (${s.detail})`).join('; ');
        console.error(`  - ${v.file}: ${sigs}`);
      }
      process.exitCode = 1;
    } else {
      console.log(`Test value ratchet: PASS (${report.summary.totalFiles} test files, 0 banned low-value anti-patterns).`);
    }
  } else {
    let output;
    if (opts.format === 'json') output = JSON.stringify(report, null, 2);
    else if (opts.format === 'markdown') output = formatMarkdown(report, opts.top);
    else output = formatTable(report, opts.top);

    if (opts.out) {
      fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
      fs.writeFileSync(opts.out, `${output}\n`, 'utf8');
      console.log(`Wrote audit report to ${opts.out}`);
    } else {
      console.log(output);
    }
  }
}

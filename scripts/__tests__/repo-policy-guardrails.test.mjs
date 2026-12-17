import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

test('every production route in ROUTES has a matching policy in ROUTE_SECURITY_CONFIG', () => {
  const routesSource = read('src/constants/routes.ts');
  const routesBlock = routesSource.match(/export const ROUTES = \{([\s\S]*?)\} as const;/)?.[1] ?? '';
  const routeEntries = [...routesBlock.matchAll(/^\s*([A-Z0-9_]+):\s*'([^']+)'/gm)]
    .map((m) => ({ name: m[1], path: m[2] }));

  assert.ok(routeEntries.length > 40, 'expected ROUTES entries');

  const securitySource = read('src/config/routeSecurity.ts');
  const securityKeys = new Set(
    [...securitySource.matchAll(/^\s*'(\/[^']*)'\s*:/gm)].map((m) => m[1]),
  );

  // Dev/test-only smoke routes intentionally do not declare production role policies.
  const smokeOnly = new Set([
    '/__smoke/book-runtime',
    '/__smoke/book-homework-completion',
    '/__smoke/book-activity-evaluation',
  ]);

  const missing = routeEntries
    .filter((entry) => !smokeOnly.has(entry.path) && !securityKeys.has(entry.path))
    .map((entry) => `${entry.name} (${entry.path})`);

  assert.deepEqual(missing, [], `ROUTES missing from ROUTE_SECURITY_CONFIG: ${missing.join(', ')}`);
});

test('FEATURE_IDS and FEATURE_REGISTRY stay synchronized with unique IDs', () => {
  const src = read('src/config/featureRegistry.ts');
  const idsBlock = src.match(/export const FEATURE_IDS = \{([\s\S]*?)\} as const;/)?.[1] ?? '';
  const declaredIds = [...idsBlock.matchAll(/^\s*([a-zA-Z0-9_]+):\s*'([^']+)'/gm)].map((m) => m[2]);
  assert.ok(declaredIds.length >= 20);
  assert.equal(new Set(declaredIds).size, declaredIds.length, 'duplicate FEATURE_IDS values');

  const registeredIds = [...src.matchAll(/id:\s*FEATURE_IDS\.([a-zA-Z0-9_]+)/g)].map((m) => m[1]);
  assert.equal(new Set(registeredIds).size, registeredIds.length, 'duplicate FEATURE_REGISTRY entries');

  const missing = declaredIds.filter((id) => !registeredIds.includes(id));
  assert.deepEqual(missing, [], `FEATURE_IDS missing from FEATURE_REGISTRY: ${missing.join(', ')}`);
});

test('admin feature routes are explicit and governance covers every FeatureId', () => {
  const featureSource = read('src/config/featureRegistry.ts');
  assert.doesNotMatch(featureSource, /['"]\/admin\/\*['"]/);
  const idsSource = featureSource.match(/export const FEATURE_IDS = \{([\s\S]*?)\} as const;/)?.[1] ?? '';
  const ids = [...idsSource.matchAll(/^\s*([a-zA-Z0-9_]+):\s*'([^']+)'/gm)].map((m) => m[1]);
  const governance = read('src/config/adminCapabilityRegistry.ts');
  for (const key of ids) assert.match(governance, new RegExp(`^\\s*${key}:`, 'm'), `Missing admin governance for ${key}`);
});

test('admin navigation canonical paths and aliases are super_admin-only', () => {
  const navSource = read('src/config/adminCapabilityRegistry.ts');
  const securitySource = read('src/config/routeSecurity.ts');
  const routesSource = read('src/constants/routes.ts');
  const routeValues = new Map([...routesSource.matchAll(/^\s*([A-Z0-9_]+):\s*'([^']+)'/gm)].map((m) => [m[1], m[2]]));
  const routeNames = [...navSource.matchAll(/routeName:\s*'([A-Z0-9_]+)'/g)].map((m) => m[1]);
  const aliases = [...navSource.matchAll(/aliases:\s*\[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  for (const path of [...routeNames.map((name) => routeValues.get(name)), ...aliases]) {
    assert.ok(path, 'admin nav route must resolve to a ROUTES entry');
    const entry = securitySource.match(new RegExp(`['"]${String(path).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]\\s*:\\s*\\{([\\s\\S]*?)\\n\\s*\\}`));
    assert.ok(entry, `missing route security policy for ${path}`);
    assert.match(entry[1], /allowedRoles:\s*\['super_admin'\]/);
  }
});

test('RTDB security rules and backup coverage enforce student_agenda, teacher_student_done, and reading_v2 audit invariants', () => {
  const rules = JSON.parse(read('database.rules.json'));
  const backupSrc = read('r2-backup-worker/src/backup/data-backup.ts');
  const restoreSrc = read('r2-backup-worker/src/restore/restore-execute.ts');

  // 1. student_agenda is browser read-only mirror and backed up
  assert.equal(String(rules.rules.student_agenda?.$studentId?.['.write']), 'false');
  assert.match(String(rules.rules.student_agenda?.$studentId?.['.read'] ?? ''), /auth\.uid === \$studentId/);
  assert.match(backupSrc, /['"]student_agenda['"]/);

  // 2. teacher_student_done is teacher-private, denied under users/$uid, and backed up + restored
  assert.ok(rules.rules.teacher_student_done?.$teacherId, 'teacher_student_done rule node missing');
  assert.match(JSON.stringify(rules.rules.users?.$uid ?? {}), /teacherStudentDone/);
  assert.match(backupSrc, /['"]teacher_student_done['"]/);
  assert.match(restoreSrc, /['"]teacher_student_done['"]/);

  // 3. reading_v2/audit_events is append-only (no update/delete)
  const auditNode = rules.rules.reading_v2?.audit_events?.$eventId;
  assert.ok(auditNode, 'reading_v2/audit_events/$eventId rule missing');
  assert.match(String(auditNode['.write'] ?? ''), /!data\.exists\(\)/);
});

test('ESLint legacy ratchet lists contain only existing production files (downward-only ratchet)', () => {
  const ratchet = JSON.parse(read('config/eslint-legacy-ratchet.json'));
  const missing = [];
  for (const [ruleId, files] of Object.entries(ratchet)) {
    if (!Array.isArray(files)) continue;
    for (const rel of files) {
      if (!fs.existsSync(path.join(REPO_ROOT, rel))) {
        missing.push(`${ruleId}: ${rel}`);
      }
    }
  }
  assert.deepEqual(missing, [], `Stale entries in config/eslint-legacy-ratchet.json must be removed: ${missing.join(', ')}`);
});

test('package.json contains zero @mantine/* dependencies (Rule 15 permanent retirement)', () => {
  const pkg = JSON.parse(read('package.json'));
  const allDeps = [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ];
  const mantineDeps = allDeps.filter((dep) => dep.startsWith('@mantine/'));
  assert.deepEqual(mantineDeps, [], `Retired @mantine/* packages must not be installed: ${mantineDeps.join(', ')}`);
});

test('studentWorkspace.css enforces global prefers-reduced-motion across .student-view-root', () => {
  const css = read('src/styles/studentWorkspace.css');
  assert.match(
    css,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.student-view-root\s+\*/u,
    'src/styles/studentWorkspace.css must enforce prefers-reduced-motion globally across .student-view-root',
  );
});

test('CSS input-mode policy bans spoofable hover/pointer media queries across src/**/*.css', () => {
  const cssFiles = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && full.endsWith('.css')) cssFiles.push(full);
    }
  };
  walk(path.join(REPO_ROOT, 'src'));
  const offenders = cssFiles
    .filter((file) =>
      /@media[^{}]*\(\s*(?:any-hover|any-pointer|hover|pointer)\s*:/u.test(fs.readFileSync(file, 'utf8')),
    )
    .map((file) => path.relative(REPO_ROOT, file));
  assert.deepEqual(
    offenders,
    [],
    'Use @media (max-width: ...) and :where(:root[data-input-mode=\'touch\']) / :where(:root:not([data-input-mode=\'touch\'])) driven by useDocumentInputMode instead of spoofable hover/pointer media queries',
  );
});

test('every production route in ROUTES maps to a registered FeatureId (including /lobby, zero unregistered)', () => {
  const routesSource = read('src/constants/routes.ts');
  const routesBlock = routesSource.match(/export const ROUTES = \{([\s\S]*?)\} as const;/)?.[1] ?? '';
  const routeEntries = [...routesBlock.matchAll(/^\s*([A-Z0-9_]+):\s*'([^']+)'/gm)]
    .map((m) => ({ name: m[1], path: m[2] }));
  const routeValueByName = new Map(routeEntries.map((entry) => [entry.name, entry.path]));

  const registrySource = read('src/config/featureRegistry.ts');
  const idsBlock = registrySource.match(/export const FEATURE_IDS = \{([\s\S]*?)\} as const;/)?.[1] ?? '';
  const declaredFeatureIds = new Set(
    [...idsBlock.matchAll(/^\s*([a-zA-Z0-9_]+):\s*'([^']+)'/gm)].map((m) => m[2]),
  );

  // Extract each feature's id and routes array from FEATURE_REGISTRY
  const featureRouteRules = [];
  const featureEntryPattern = /id:\s*FEATURE_IDS\.([a-zA-Z0-9_]+),[\s\S]*?routes:\s*\[([\s\S]*?)\],/g;
  for (const match of registrySource.matchAll(featureEntryPattern)) {
    const featureId = match[1];
    const routesListBody = match[2];
    const patterns = [];

    for (const token of routesListBody.matchAll(/'([^']+)'|ROUTES\.([A-Z0-9_]+)/g)) {
      if (token[1]) {
        patterns.push(token[1]);
      } else if (token[2] && routeValueByName.has(token[2])) {
        patterns.push(routeValueByName.get(token[2]));
      }
    }
    featureRouteRules.push({ featureId, patterns });
  }

  assert.ok(featureRouteRules.length >= 20, 'expected FEATURE_REGISTRY route rules');

  const resolveFeature = (rawPath) => {
    // Substitute sample values for :param placeholders in ROUTES definitions
    const concretePath = rawPath.replace(/:[^/]+/g, 'sample-id');
    for (const { featureId, patterns } of featureRouteRules) {
      for (const pattern of patterns) {
        if (pattern === '/admin/*') {
          if (concretePath.startsWith('/admin/')) return featureId;
          continue;
        }
        const regex = new RegExp('^' + pattern.replace(/:[^/]+/g, '[^/]+') + '$');
        if (regex.test(concretePath)) {
          return featureId;
        }
      }
    }
    return null;
  };

  // Same dev/test-only smoke routes excluded from production route policy checks
  const smokeOnly = new Set([
    '/__smoke/book-runtime',
    '/__smoke/book-homework-completion',
    '/__smoke/book-activity-evaluation',
  ]);

  const lobbyFeature = resolveFeature('/lobby');
  assert.ok(
    lobbyFeature && lobbyFeature !== 'unregistered' && declaredFeatureIds.has(lobbyFeature),
    `expected /lobby to resolve to a valid registered FeatureId, got: ${String(lobbyFeature)}`,
  );

  const unmapped = routeEntries
    .filter((entry) => !smokeOnly.has(entry.path))
    .filter((entry) => {
      const resolved = resolveFeature(entry.path);
      return !resolved || resolved === 'unregistered' || !declaredFeatureIds.has(resolved);
    })
    .map((entry) => `${entry.name} (${entry.path})`);

  assert.deepEqual(
    unmapped,
    [],
    `Production ROUTES missing from FEATURE_REGISTRY: ${unmapped.join(', ')}`,
  );
});

test('CRITICAL_JOURNEY_ACTION_CATALOG covers all 7 journeys with <= 30 unique canonical actions', () => {
  const registrySource = read('src/config/featureRegistry.ts');
  const catalogMatch = registrySource.match(
    /export const CRITICAL_JOURNEY_ACTION_CATALOG[\s\S]*?=\s*\{([\s\S]*?)\}\s*as const;/,
  );
  assert.ok(catalogMatch, 'CRITICAL_JOURNEY_ACTION_CATALOG export missing in src/config/featureRegistry.ts');

  const expectedJourneys = [
    'shell_bootstrap',
    'auth_login',
    'test_launch',
    'answer_save',
    'attempt_submit',
    'result_readback',
    'notification_dispatch',
  ];

  const catalogBody = catalogMatch[1];
  const journeyEntries = [...catalogBody.matchAll(/^\s*([a-z_]+):\s*\[([\s\S]*?)\],/gm)];
  const journeyMap = new Map();

  for (const [, journeyId, listBody] of journeyEntries) {
    const actions = [...listBody.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    journeyMap.set(journeyId, actions);
  }

  for (const journey of expectedJourneys) {
    assert.ok(journeyMap.has(journey), `Missing critical journey in catalog: ${journey}`);
    assert.ok(
      journeyMap.get(journey).length >= 1,
      `Critical journey ${journey} must declare at least 1 canonical action`,
    );
  }

  const allActions = [...journeyMap.values()].flat();
  const uniqueActions = new Set(allActions);

  assert.equal(uniqueActions.size, allActions.length, 'Duplicate actions found in CRITICAL_JOURNEY_ACTION_CATALOG');
  assert.ok(
    uniqueActions.size > 0 && uniqueActions.size <= 30,
    `Expected between 1 and 30 unique critical-journey actions, found ${uniqueActions.size}`,
  );
});

test('CANONICAL_TELEMETRY_ACTIONS in telemetryAdapter.ts stays <= 30 unique actions covering all 7 journeys', () => {
  const adapterSource = read('src/services/telemetryAdapter.ts');
  const actionsMatch = adapterSource.match(
    /export const CANONICAL_TELEMETRY_ACTIONS\s*=\s*\[([\s\S]*?)\]\s*as const;/,
  );
  assert.ok(actionsMatch, 'CANONICAL_TELEMETRY_ACTIONS export missing in src/services/telemetryAdapter.ts');

  const actions = [...actionsMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const uniqueActions = new Set(actions);

  assert.equal(
    uniqueActions.size,
    actions.length,
    'Duplicate action names found in CANONICAL_TELEMETRY_ACTIONS',
  );
  assert.ok(
    actions.length > 0 && actions.length <= 30,
    `Expected between 1 and 30 canonical telemetry actions, found ${actions.length}`,
  );

  const requiredJourneys = [
    'shell_bootstrap',
    'auth_login',
    'test_launch',
    'answer_save',
    'attempt_submit',
    'result_readback',
    'notification_dispatch',
  ];
  for (const journey of requiredJourneys) {
    assert.ok(
      uniqueActions.has(journey),
      `CANONICAL_TELEMETRY_ACTIONS missing core journey action: ${journey}`,
    );
  }
});

test('no non-exempt src/ production file calls reportingService.reportError or reportingService.reportNotificationFailure', () => {
  const srcRoot = path.join(REPO_ROOT, 'src');
  const exemptFiles = new Set([
    'src/services/reportingService.ts',
    'src/main.jsx',
  ]);
  const testFilePattern = /\.(test|spec)\.[cm]?[jt]sx?$/u;
  const codeFilePattern = /\.[cm]?[jt]sx?$/u;
  const legacyCallPattern = /\breportingService\.(?:reportError|reportNotificationFailure)\s*\(/u;

  const violations = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
        walk(fullPath);
        continue;
      }
      if (!codeFilePattern.test(entry.name) || testFilePattern.test(entry.name)) {
        continue;
      }
      const rel = path.relative(REPO_ROOT, fullPath).replace(/\\/g, '/');
      if (exemptFiles.has(rel)) {
        continue;
      }
      const content = fs.readFileSync(fullPath, 'utf8');
      if (legacyCallPattern.test(content)) {
        violations.push(rel);
      }
    }
  };

  walk(srcRoot);
  assert.deepEqual(
    violations,
    [],
    `Legacy /reports/errors browser callers must migrate to telemetryAdapter: ${violations.join(', ')}`,
  );
});

test('Playwright tests and scripts ban networkidle waits (persistent Vite HMR / RTDB WebSockets hang)', () => {
  const selfPath = path.resolve(fileURLToPath(import.meta.url));
  const scanDirs = ['e2e', 'scripts']
    .map((dir) => path.join(REPO_ROOT, dir))
    .filter((dir) => fs.existsSync(dir));
  const codeFilePattern = /\.[cm]?[jt]sx?$/u;
  const offenders = [];

  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue;
        walk(fullPath);
        continue;
      }
      if (!codeFilePattern.test(entry.name) || path.resolve(fullPath) === selfPath) {
        continue;
      }
      const content = fs.readFileSync(fullPath, 'utf8');
      if (/['"]networkidle['"]/u.test(content)) {
        offenders.push(path.relative(REPO_ROOT, fullPath).replace(/\\/g, '/'));
      }
    }
  };

  for (const dir of scanDirs) walk(dir);
  assert.deepEqual(
    offenders,
    [],
    `Do not use Playwright 'networkidle' waits (hangs on Vite HMR / Firebase RTDB WebSockets); use 'domcontentloaded' + explicit element waits: ${offenders.join(', ')}`,
  );
});

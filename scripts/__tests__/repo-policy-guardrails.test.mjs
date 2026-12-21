import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { COMPAT_ROUTE_PATHS, ROUTES } from '../../src/constants/routes.ts';
import { parseJsonc } from '../release-evidence.mjs';
import { ROUTE_MANIFEST } from '../../src/constants/routeManifest.ts';
import { ROUTE_SECURITY_CONFIG } from '../../src/config/routeSecurity.ts';
import {
  CRITICAL_JOURNEY_ACTION_CATALOG,
  FEATURE_IDS,
  FEATURE_REGISTRY,
  resolveFeatureFromRoute,
} from '../../src/config/featureRegistry.ts';
import {
  ADMIN_DOMAIN_CAPABILITY_REGISTRY,
  ADMIN_NAV_GROUPS,
} from '../../src/config/adminCapabilityRegistry.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

test('every production route in ROUTES and COMPAT_ROUTE_PATHS has a matching policy in ROUTE_SECURITY_CONFIG', () => {
  const routeEntries = Object.entries(ROUTES).map(([name, routePath]) => ({
    name,
    path: routePath,
    roleScope: ROUTE_MANIFEST[name]?.roleScope,
  }));

  assert.ok(routeEntries.length > 40, 'expected ROUTES entries');

  const missing = routeEntries
    .filter((entry) => entry.roleScope !== 'smoke' && !entry.path.startsWith('/__smoke/'))
    .filter((entry) => {
      const policy = ROUTE_SECURITY_CONFIG[entry.path];
      return !policy || policy.path !== entry.path || !Array.isArray(policy.allowedRoles) || policy.allowedRoles.length === 0;
    })
    .map((entry) => `${entry.name} (${entry.path})`);

  assert.deepEqual(missing, [], `ROUTES missing from ROUTE_SECURITY_CONFIG: ${missing.join(', ')}`);

  const missingCompat = COMPAT_ROUTE_PATHS.filter((compatPath) => {
    const policy = ROUTE_SECURITY_CONFIG[compatPath];
    return !policy || policy.path !== compatPath || policy.allowedRoles.length === 0;
  });
  assert.deepEqual(missingCompat, [], `COMPAT_ROUTE_PATHS missing from ROUTE_SECURITY_CONFIG: ${missingCompat.join(', ')}`);
});

test('FEATURE_IDS and FEATURE_REGISTRY stay synchronized with unique IDs', () => {
  const declaredIds = Object.values(FEATURE_IDS);
  assert.ok(declaredIds.length >= 20, 'expected >= 20 declared FEATURE_IDS');
  assert.equal(new Set(declaredIds).size, declaredIds.length, 'duplicate FEATURE_IDS values');

  const registeredIds = FEATURE_REGISTRY.map((entry) => entry.id);
  assert.equal(new Set(registeredIds).size, registeredIds.length, 'duplicate FEATURE_REGISTRY entries');

  const missing = declaredIds.filter((id) => !registeredIds.includes(id));
  assert.deepEqual(missing, [], `FEATURE_IDS missing from FEATURE_REGISTRY: ${missing.join(', ')}`);
});

test('admin feature routes are explicit and governance covers every FeatureId', () => {
  const wildcardAdminRoutes = FEATURE_REGISTRY.flatMap((entry) =>
    entry.routes.filter((routePath) => routePath === '/admin/*'),
  );
  assert.deepEqual(wildcardAdminRoutes, [], 'FEATURE_REGISTRY must not use wildcard /admin/*');

  for (const featureId of Object.values(FEATURE_IDS)) {
    const entry = ADMIN_DOMAIN_CAPABILITY_REGISTRY[featureId];
    assert.ok(entry, `Missing admin governance for ${featureId}`);
    assert.ok(typeof entry.posture === 'string' && entry.posture.length > 0, `Missing posture for ${featureId}`);
    assert.ok(typeof entry.summary === 'string' && entry.summary.length > 0, `Missing summary for ${featureId}`);
  }
});

test('admin navigation canonical paths and aliases are super_admin-only', () => {
  assert.ok(ADMIN_NAV_GROUPS.length > 0, 'expected ADMIN_NAV_GROUPS');
  for (const group of ADMIN_NAV_GROUPS) {
    for (const item of group.items) {
      const canonicalPath = ROUTES[item.routeName];
      assert.ok(canonicalPath, `admin nav routeName ${item.routeName} must resolve to a ROUTES entry`);
      assert.equal(item.path, canonicalPath, `admin nav item ${item.id} path must equal ROUTES.${item.routeName}`);
      for (const routePath of [canonicalPath, ...item.aliases]) {
        const policy = ROUTE_SECURITY_CONFIG[routePath];
        assert.ok(policy, `missing route security policy for ${routePath}`);
        assert.deepEqual(
          policy.allowedRoles,
          ['super_admin'],
          `admin nav path ${routePath} must be restricted strictly to ['super_admin']`,
        );
      }
    }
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
  const declaredFeatureIds = new Set(Object.values(FEATURE_IDS));
  assert.ok(FEATURE_REGISTRY.length >= 20, 'expected FEATURE_REGISTRY route rules');

  const lobbyFeature = resolveFeatureFromRoute('/lobby');
  assert.ok(
    lobbyFeature && declaredFeatureIds.has(lobbyFeature),
    `expected /lobby to resolve to a valid registered FeatureId, got: ${String(lobbyFeature)}`,
  );

  const unmapped = Object.entries(ROUTES)
    .filter(([name, routePath]) => ROUTE_MANIFEST[name]?.roleScope !== 'smoke' && !routePath.startsWith('/__smoke/'))
    .filter(([, routePath]) => {
      const concretePath = routePath.replace(/:[^/]+/g, 'sample-id');
      const resolved = resolveFeatureFromRoute(concretePath);
      return !resolved || !declaredFeatureIds.has(resolved);
    })
    .map(([name, routePath]) => `${name} (${routePath})`);

  assert.deepEqual(
    unmapped,
    [],
    `Production ROUTES missing from FEATURE_REGISTRY: ${unmapped.join(', ')}`,
  );

  const unmappedCompat = COMPAT_ROUTE_PATHS.filter((compatPath) => {
    const concretePath = compatPath.replace(/:[^/]+/g, 'sample-id');
    const resolved = resolveFeatureFromRoute(concretePath);
    return !resolved || !declaredFeatureIds.has(resolved);
  });
  assert.deepEqual(
    unmappedCompat,
    [],
    `Compat routes missing from FEATURE_REGISTRY: ${unmappedCompat.join(', ')}`,
  );
});

test('CRITICAL_JOURNEY_ACTION_CATALOG covers all 7 journeys with <= 30 unique canonical actions', () => {
  const expectedJourneys = [
    'shell_bootstrap',
    'auth_login',
    'test_launch',
    'answer_save',
    'attempt_submit',
    'result_readback',
    'notification_dispatch',
  ];

  for (const journey of expectedJourneys) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(CRITICAL_JOURNEY_ACTION_CATALOG, journey),
      `Missing critical journey in catalog: ${journey}`,
    );
    assert.ok(
      CRITICAL_JOURNEY_ACTION_CATALOG[journey].length >= 1,
      `Critical journey ${journey} must declare at least 1 canonical action`,
    );
  }

  const allActions = Object.values(CRITICAL_JOURNEY_ACTION_CATALOG).flat();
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

function parseTomlSections(source) {
  const sections = { '': [] };
  let current = '';
  for (const rawLine of source.split(/\r?\n/u)) {
    const line = rawLine.replace(/#.*$/u, '').trim();
    if (!line) continue;
    const sectionMatch = line.match(/^\[([^\]]+)\]$/u);
    if (sectionMatch) {
      current = sectionMatch[1].trim();
      sections[current] ??= [];
      continue;
    }
    const kvMatch = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/u);
    if (kvMatch) {
      sections[current] ??= [];
      sections[current].push([kvMatch[1].trim(), kvMatch[2].trim()]);
    }
  }
  return sections;
}

test('Cloudflare Wrangler configs obey Workers Free $0 limits (<=64 vars+secrets, no paid CPU override) and disable invocation logs on sensitive Workers', () => {
  const cfDir = path.join(REPO_ROOT, 'cloudflare');
  const wranglerFiles = fs.readdirSync(cfDir).filter((name) => /^wrangler.*\.jsonc$/u.test(name)).sort();
  assert.ok(wranglerFiles.length >= 10, 'expected cloudflare/wrangler*.jsonc files');

  const sensitiveNoInvocationLogs = new Set([
    'wrangler.jsonc',
    'wrangler.book-pdf.jsonc',
    'wrangler.qualification.jsonc',
    'wrangler.thcs-gemma.jsonc',
    'wrangler.thcs-gemma-spare.jsonc',
  ]);

  const checkConfigBlock = (label, cfg, inherited, requirePrivateLogs) => {
    const varCount = Object.keys(cfg.vars ?? {}).length;
    const secretCount = Array.isArray(cfg.secrets?.required) ? cfg.secrets.required.length : 0;
    assert.ok(
      varCount + secretCount <= 64,
      `${label} exceeds Cloudflare Workers Free 64 vars+secrets cap (${varCount} vars + ${secretCount} secrets = ${varCount + secretCount})`,
    );
    const effectiveLimits = cfg.limits ?? inherited?.limits;
    const cpuMs = effectiveLimits?.cpu_ms;
    assert.ok(
      cpuMs === undefined || cpuMs <= 10,
      `${label} sets paid limits.cpu_ms=${cpuMs} (>10ms Workers Free limit)`,
    );
    if (requirePrivateLogs) {
      const effectiveObs = cfg.observability ?? inherited?.observability;
      assert.equal(effectiveObs?.logs?.invocation_logs, false, `${label} must set observability.logs.invocation_logs = false`);
      assert.equal(effectiveObs?.traces?.enabled, false, `${label} must set observability.traces.enabled = false`);
    }
  };

  for (const file of wranglerFiles) {
    const cfg = parseJsonc(fs.readFileSync(path.join(cfDir, file), 'utf8'));
    const isSensitive = sensitiveNoInvocationLogs.has(file);
    checkConfigBlock(`cloudflare/${file}`, cfg, null, isSensitive);
    for (const [envName, envCfg] of Object.entries(cfg.env ?? {})) {
      if (envCfg && typeof envCfg === 'object') {
        checkConfigBlock(`cloudflare/${file}#env.${envName}`, envCfg, cfg, isSensitive);
      }
    }
  }

  const backupSections = parseTomlSections(read('r2-backup-worker/wrangler.toml'));
  const backupVarsCount = (backupSections.vars ?? []).length;
  assert.ok(backupVarsCount <= 64, `r2-backup-worker/wrangler.toml [vars] exceeds 64 Free cap (${backupVarsCount})`);
  for (const [sectionName, entries] of Object.entries(backupSections)) {
    if (sectionName === 'limits' || sectionName.endsWith('.limits')) {
      for (const [key, value] of entries) {
        if (key === 'cpu_ms') {
          const parsed = Number(value);
          assert.ok(Number.isFinite(parsed) && parsed <= 10, `r2-backup-worker/wrangler.toml sets paid cpu_ms=${value}`);
        }
      }
    }
  }
  const logEntries = new Map(backupSections['observability.logs'] ?? []);
  const traceEntries = new Map(backupSections['observability.traces'] ?? []);
  assert.equal(logEntries.get('invocation_logs'), 'false', 'r2-backup-worker/wrangler.toml must set invocation_logs = false');
  assert.equal(traceEntries.get('enabled'), 'false', 'r2-backup-worker/wrangler.toml must set [observability.traces] enabled = false');
});

test('committed public/ static assets stay within Cloudflare Workers Static Assets Free 25 MiB per-file limit', () => {
  const maxBytes = 25 * 1024 * 1024;
  const oversized = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && fs.lstatSync(full).size > maxBytes) oversized.push(path.relative(REPO_ROOT, full));
    }
  };
  walk(path.join(REPO_ROOT, 'public'));
  assert.deepEqual(oversized, [], `Files in public/ exceed Cloudflare Free 25 MiB cap: ${oversized.join(', ')}`);
});

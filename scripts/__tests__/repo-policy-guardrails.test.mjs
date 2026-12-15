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

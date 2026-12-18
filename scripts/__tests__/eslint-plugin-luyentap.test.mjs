import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import luyentapPlugin from '../eslint-plugin-luyentap.mjs';

const LEGACY_RATCHET = JSON.parse(
  fs.readFileSync(path.resolve('config/eslint-legacy-ratchet.json'), 'utf8'),
);

function lint(code, ruleName, filename = 'src/pages/NewFeaturePage.tsx', ruleConfig = 'error') {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.{ts,tsx,js,jsx}'],
        languageOptions: {
          ecmaVersion: 'latest',
          sourceType: 'module',
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        plugins: { luyentap: luyentapPlugin },
        rules: { [`luyentap/${ruleName}`]: ruleConfig },
      },
    ],
    { filename },
  );
}

test('no-dangerously-set-inner-html bans raw HTML outside RichContent.tsx', () => {
  const jsx = 'export const View = () => <div dangerouslySetInnerHTML={{ __html: "hi" }} />;';
  assert.equal(lint(jsx, 'no-dangerously-set-inner-html', 'src/pages/NewPage.tsx').length, 1);
  assert.equal(lint(jsx, 'no-dangerously-set-inner-html', 'src/core/components/RichContent.tsx').length, 0);
});

test('no-direct-notifications-rtdb-write blocks direct RTDB writes to notifications/', () => {
  assert.equal(lint("set(ref(db, 'notifications/u1/n1'), payload);", 'no-direct-notifications-rtdb-write').length, 1);
  assert.equal(lint('push(ref(db, `notifications/${uid}`), payload);', 'no-direct-notifications-rtdb-write').length, 1);
  assert.equal(lint('notifyCommittedEvent({ kind: "homework.assigned", id });', 'no-direct-notifications-rtdb-write').length, 0);
});

test('prefer-with-restore-guard blocks manual isRestoreInProgress usage in new files', () => {
  assert.equal(lint("import { isRestoreInProgress } from './restoreGuard';", 'prefer-with-restore-guard', 'src/services/newWriteHelper.ts').length, 1);
  assert.equal(lint('export async function f() { if (await isRestoreInProgress()) return; }', 'prefer-with-restore-guard', 'src/services/newWriteHelper.ts').length, 1);
  assert.equal(lint("import { withRestoreGuard } from './restoreGuard';", 'prefer-with-restore-guard', 'src/services/newWriteHelper.ts').length, 0);
  assert.equal(lint('export async function f() { return isRestoreInProgress(); }', 'prefer-with-restore-guard', 'src/services/restoreGuard.ts').length, 0);
});

test('no-aliased-import-meta blocks aliasing/destructuring/passing bare import.meta while allowing direct property access', () => {
  assert.equal(lint('const meta = import.meta; export const e = meta.env;', 'no-aliased-import-meta').length, 1);
  assert.equal(lint('const meta = import.meta as ImportMeta & { env?: Record<string, string> }; export const e = meta.env;', 'no-aliased-import-meta').length, 1);
  assert.equal(lint('const { env } = import.meta; export { env };', 'no-aliased-import-meta').length, 1);
  assert.equal(lint('export const read = () => inspect(import.meta);', 'no-aliased-import-meta').length, 1);

  assert.equal(lint('export const dsn = import.meta.env.VITE_SENTRY_DSN;', 'no-aliased-import-meta').length, 0);
  assert.equal(lint('export const url = new URL("./worker.js", import.meta.url);', 'no-aliased-import-meta').length, 0);
  assert.equal(lint('export const v = (import.meta as { env?: Record<string, string> }).env?.VITE_FOO;', 'no-aliased-import-meta').length, 0);
});

test('no-hardcoded-route-path flags hardcoded internal route strings across navigation sinks, expressions, and aliases', () => {
  const invalidCases = [
    "navigate('/teacher/home');",
    "navigate('/teacher/home' + suffix);",
    "navigate(prefix + '/teacher/home');",
    'navigate(`/teacher-lobby/${code}`);',
    'navigate(`${origin}/teacher/home`);',
    "navigate(ok ? '/student' : '/lobby');",
    "navigate(a ?? '/login');",
    "navigate({ pathname: '/profile' });",
    "import { Link as RouterLink } from 'react-router-dom'; export const V = () => <RouterLink to={ok ? '/a' : '/teacher/home'} />;",
    "import { useNavigate as useNav } from 'react-router-dom'; export function C() { const go = useNav(); go('/admin/overview'); }",
    "globalThis.location.href = '/';",
    "window.location.assign('/student/dashboard');",
  ];

  for (const snippet of invalidCases) {
    const violations = lint(snippet, 'no-hardcoded-route-path');
    assert.ok(violations.length >= 1, `Expected violation for: ${snippet}`);
  }
});

test('no-hardcoded-route-path allows ROUTES.*, buildRoute(), navigate(-1), external/API/static paths, and exempt files', () => {
  const validCases = [
    'navigate(ROUTES.TEACHER_HOME);',
    "navigate(buildRoute('TEACHER_LOBBY', { sessionCode }));",
    "navigate({ pathname: ROUTES.LOGIN_PAGE, search: '?invite=ABC' });",
    'navigate(-1);',
    "navigate(base + '/');",
    'navigate(`${a}/${b}`);',
    'export const V = () => <Link to={ROUTES.LOGIN_PAGE} />;',
    "window.open('https://hocthem.net/result/123');",
    "window.location.assign('/api/v1/health');",
    "window.open('/assets/guide.pdf');",
    "window.open('/fonts/inter.woff2');",
    "navigate('/__smoke/book-runtime');",
  ];

  for (const snippet of validCases) {
    const violations = lint(snippet, 'no-hardcoded-route-path');
    assert.deepEqual(violations, [], `Unexpected violation for: ${snippet}`);
  }

  // Exempt files
  const exemptFiles = [
    'src/constants/routeManifest.ts',
    'src/constants/routes.ts',
    'src/constants/routes.typecheck.ts',
    'src/components/navigation/navigation.typecheck.tsx',
    'src/config/routeSecurity.ts',
    'src/config/featureRegistry.ts',
    'src/services/telemetryRedaction.ts',
    'src/config/adminCapabilityRegistry.ts',
    'src/routes/teacherRoutes.tsx',
    'src/test/routerHelper.tsx',
    'src/pages/__tests__/Navigation.tsx',
    'src/pages/LoginPage.test.tsx',
  ];
  for (const file of exemptFiles) {
    assert.equal(lint("navigate('/teacher/home');", 'no-hardcoded-route-path', file).length, 0, `Expected exempt: ${file}`);
  }
});

test('no-hardcoded-route-path catches hardcoded paths, ROUTES.*, and buildRoute(...) passed to AppLink and useAppNavigate', () => {
  const invalidCases = [
    "import { AppLink } from '../components/navigation/AppLink'; export const V = () => <AppLink to='/login'>Sign in</AppLink>;",
    "import { AppLink as SafeLink } from '@/components/navigation/AppLink.tsx'; import { ROUTES } from '../constants/routes'; export const V = () => <SafeLink to={ROUTES.LOGIN_PAGE}>Sign in</SafeLink>;",
    "import AppLink from '../components/navigation/AppLink'; import { buildRoute } from '../constants/routes'; export const V = () => <AppLink to={buildRoute('MATERIAL_PROFILE', { materialId: 'm1' })}>Open</AppLink>;",
    "import { useAppNavigate } from '../hooks/useAppNavigate'; export function C() { const { navigateTo, goBack } = useAppNavigate(); navigateTo('/teacher/home'); goBack('/student/dashboard'); }",
    "import { useAppNavigate as useNav } from '@/hooks/useAppNavigate.ts'; import { ROUTES as R } from '../constants/routes'; export function C() { const { navigateTo: go } = useNav(); go(R.LOGIN_PAGE); }",
    "import useAppNavigate from '../hooks/useAppNavigate'; import { buildRoute as makeRoute } from '../constants/routes'; export function C() { const nav = useAppNavigate(); nav.navigateTo(makeRoute('STUDENT_DASHBOARD')); nav.goBack('/login'); }",
  ];

  for (const snippet of invalidCases) {
    const violations = lint(snippet, 'no-hardcoded-route-path');
    assert.ok(violations.length >= 1, `Expected AppLink/useAppNavigate violation for: ${snippet}`);
  }

  const validCases = [
    "import { AppLink } from '../components/navigation/AppLink'; export const V = () => <AppLink to='LOGIN_PAGE'>Sign in</AppLink>;",
    "import { AppLink } from '../components/navigation/AppLink'; export const V = () => <AppLink to='MATERIAL_PROFILE' params={{ materialId: 'm1' }}>Open</AppLink>;",
    "import { useAppNavigate } from '../hooks/useAppNavigate'; export function C() { const { navigateTo, goBack } = useAppNavigate(); navigateTo('TEACHER_HOME'); goBack('STUDENT_DASHBOARD'); }",
    "import useAppNavigate from '../hooks/useAppNavigate'; export function C() { const nav = useAppNavigate(); nav.navigateTo('LOGIN_PAGE'); nav.goBack('TEACHER_HOME'); }",
  ];

  for (const snippet of validCases) {
    const violations = lint(snippet, 'no-hardcoded-route-path');
    assert.deepEqual(violations, [], `Unexpected violation for: ${snippet}`);
  }
});

test('no-legacy-use-navigation flags all legacy import/re-export/require forms in non-ratcheted files', () => {
  const invalidCases = [
    ["import { useNavigation } from '../hooks/useNavigation';", 'src/pages/NewFeaturePage.tsx'],
    ["import { useNavigation } from './useNavigation';", 'src/hooks/useNewHook.ts'],
    ["import { useNavigation } from '../useNavigation';", 'src/hooks/monitor/useNew.ts'],
    ["import { useNavigation } from '@/hooks/useNavigation';", 'src/pages/NewFeaturePage.tsx'],
    ["import { useNavigation } from '@hooks/useNavigation';", 'src/pages/NewFeaturePage.tsx'],
    ["import { navigationService } from '@services/navigation.service';", 'src/pages/NewFeaturePage.tsx'],
    ["import { useNavigation } from 'src/hooks/useNavigation';", 'src/pages/NewFeaturePage.tsx'],
    ["import { navigationService } from '/src/services/navigation.service';", 'src/pages/NewFeaturePage.tsx'],
    ["import { useNavigation } from '../hooks/useNavigation?t=1';", 'src/pages/NewFeaturePage.tsx'],
    ["import { useNavigation } from '../hooks/useNavigation.ts';", 'src/pages/NewFeaturePage.tsx'],
    ["import type { UseNavigationReturn } from '../hooks/useNavigation';", 'src/pages/NewFeaturePage.tsx'],
    ["export { useNavigation } from '../hooks/useNavigation';", 'src/pages/NewFeaturePage.tsx'],
    ["export * from '../services/navigation.service';", 'src/pages/NewFeaturePage.tsx'],
    ["export const load = () => import('../hooks/useNavigation');", 'src/pages/NewFeaturePage.tsx'],
    ['export const load = () => import(`../hooks/useNavigation`);', 'src/pages/NewFeaturePage.tsx'],
    ["export type NavMod = typeof import('../hooks/useNavigation');", 'src/pages/NewFeaturePage.tsx'],
    ["import nav = require('../services/navigation.service'); export { nav };", 'src/pages/NewFeaturePage.tsx'],
    ["const nav = require('../services/navigation.service'); export { nav };", 'src/pages/NewFeaturePage.tsx'],
    ["export const load = () => import('../hooks/useNavigation' as string);", 'src/pages/NewFeaturePage.tsx'],
  ];

  for (const [snippet, filename] of invalidCases) {
    const violations = lint(snippet, 'no-legacy-use-navigation', filename);
    assert.equal(violations.length, 1, `Expected violation in ${filename} for: ${snippet}`);
    assert.match(violations[0].message, /useAppNavigate\(\)|<AppLink>/);
  }
});

test('no-legacy-use-navigation safely allows dynamic specifiers, modern navigation modules, self-exempt, test, and ratcheted files', () => {
  const sampleRatchetedFile = LEGACY_RATCHET['no-legacy-use-navigation'][0];
  assert.ok(sampleRatchetedFile, 'Expected at least one ratcheted file in config/eslint-legacy-ratchet.json');

  const validCases = [
    ['export const load = (pathVar: string) => import(pathVar);', 'src/pages/NewFeaturePage.tsx'],
    ['export const load = (modVar: string) => require(modVar);', 'src/pages/NewFeaturePage.tsx'],
    ['export const load = (name: string) => import(`../hooks/${name}`);', 'src/pages/NewFeaturePage.tsx'],
    ["import { navigationService } from '../services/navigation.service';", 'src/hooks/useNavigation.ts'],
    ["import { useNavigation } from '../hooks/useNavigation';", 'src/services/navigation.service.ts'],
    ["import { useNavigation } from '../hooks/useNavigation';", 'src/pages/NewFeaturePage.test.tsx'],
    ["import { useNavigation } from '../hooks/useNavigation';", 'src/components/navigation/navigation.typecheck.tsx'],
    ["import { useNavigation } from '../hooks/useNavigation';", 'src/test/routerHelper.tsx'],
    ["import { useNavigation } from '../hooks/useNavigation';", 'src/pages/__tests__/helper.ts'],
    ["import { useAppNavigate } from '../hooks/useAppNavigate';", 'src/pages/NewFeaturePage.tsx'],
    ["import { useNavigationContext } from '../context/NavigationContext';", 'src/pages/NewFeaturePage.tsx'],
    ["import type { NavigationOptions } from '../types/navigation.types';", 'src/pages/NewFeaturePage.tsx'],
    ["import { useNavigation } from '@/hooks/useNavigation';", sampleRatchetedFile],
  ];

  for (const [snippet, filename] of validCases) {
    const violations = lint(snippet, 'no-legacy-use-navigation', filename);
    assert.deepEqual(violations, [], `Unexpected violation in ${filename} for: ${snippet}`);
  }

  // ignoreRatchet: true still flags ratcheted files (used by CI freshness guard)
  const forcedViolations = lint(
    "import { useNavigation } from '@/hooks/useNavigation';",
    'no-legacy-use-navigation',
    sampleRatchetedFile,
    ['error', { ignoreRatchet: true }],
  );
  assert.equal(forcedViolations.length, 1);
});

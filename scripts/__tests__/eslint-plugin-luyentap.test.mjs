import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import luyentapPlugin from '../eslint-plugin-luyentap.mjs';

function lint(code, ruleName, filename = 'src/pages/NewFeaturePage.tsx') {
  const linter = new Linter({ configType: 'flat' });
  const messages = linter.verify(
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
        rules: { [`luyentap/${ruleName}`]: 'error' },
      },
    ],
    { filename },
  );
  return messages;
}

test('no-mantine-imports rejects @mantine/* in new files and allows native primitives', () => {
  assert.equal(lint("import { Button } from '@mantine/core';", 'no-mantine-imports').length, 1);
  assert.equal(lint("const m = require('@mantine/hooks');", 'no-mantine-imports').length, 1);
  assert.equal(lint("import { IconCheck } from '@tabler/icons-react';", 'no-mantine-imports').length, 0);
});

test('no-dangerously-set-inner-html bans raw HTML outside RichContent.tsx', () => {
  const jsx = 'export const View = () => <div dangerouslySetInnerHTML={{ __html: "hi" }} />;';
  assert.equal(lint(jsx, 'no-dangerously-set-inner-html', 'src/pages/NewPage.tsx').length, 1);
  assert.equal(lint(jsx, 'no-dangerously-set-inner-html', 'src/core/components/RichContent.tsx').length, 0);
});

test('no-duplicate-toast-container bans ToastContainer outside src/App.jsx', () => {
  const jsx = 'export const View = () => <ToastContainer />;';
  assert.equal(lint(jsx, 'no-duplicate-toast-container', 'src/pages/NewPage.tsx').length, 1);
  assert.equal(lint(jsx, 'no-duplicate-toast-container', 'src/App.jsx').length, 0);
});

test('no-browser-dialogs bans alert/confirm/prompt', () => {
  assert.equal(lint('alert("saved");', 'no-browser-dialogs').length, 1);
  assert.equal(lint('window.confirm("delete?");', 'no-browser-dialogs').length, 1);
  assert.equal(lint('toast.success("Saved");', 'no-browser-dialogs').length, 0);
});

test('no-direct-browser-storage bans localStorage/sessionStorage outside src/core/platform/', () => {
  assert.equal(lint('localStorage.setItem("k", "v");', 'no-direct-browser-storage').length, 1);
  assert.equal(lint('sessionStorage.getItem("k");', 'no-direct-browser-storage').length, 1);
  assert.equal(lint('localStorage.setItem("k", "v");', 'no-direct-browser-storage', 'src/core/platform/storage.ts').length, 0);
  assert.equal(lint('await storage.set("k", "v");', 'no-direct-browser-storage').length, 0);
});

test('no-direct-use-navigate bans useNavigate from react-router-dom outside navigation layer', () => {
  assert.equal(lint("import { useNavigate } from 'react-router-dom';", 'no-direct-use-navigate').length, 1);
  assert.equal(lint("import { useNavigate } from 'react-router-dom';", 'no-direct-use-navigate', 'src/hooks/useNavigation.ts').length, 0);
  assert.equal(lint("import { useLocation } from 'react-router-dom';", 'no-direct-use-navigate').length, 0);
});

test('no-direct-window-size bans window.innerWidth/matchMedia in pages/components', () => {
  assert.equal(lint('const m = window.innerWidth < 768;', 'no-direct-window-size', 'src/pages/NewPage.tsx').length, 1);
  assert.equal(lint('const q = window.matchMedia("(max-width: 768px)");', 'no-direct-window-size', 'src/components/NewCard.tsx').length, 1);
  assert.equal(lint('const m = window.innerWidth < 768;', 'no-direct-window-size', 'src/core/platform/hooks/useScreenSize.ts').length, 0);
});

test('no-hardcoded-feature-id requires FEATURE_IDS constants in useFeatureTracking', () => {
  assert.equal(lint("useFeatureTracking('results');", 'no-hardcoded-feature-id').length, 1);
  assert.equal(lint('useFeatureTracking(`results`);', 'no-hardcoded-feature-id').length, 1);
  assert.equal(lint('useFeatureTracking(FEATURE_IDS.results);', 'no-hardcoded-feature-id').length, 0);
});

test('no-direct-notifications-rtdb-write blocks direct RTDB writes to notifications/', () => {
  assert.equal(lint("set(ref(db, 'notifications/u1/n1'), payload);", 'no-direct-notifications-rtdb-write').length, 1);
  assert.equal(lint('push(ref(db, `notifications/${uid}`), payload);', 'no-direct-notifications-rtdb-write').length, 1);
  assert.equal(lint('notifyCommittedEvent({ kind: "homework.assigned", id });', 'no-direct-notifications-rtdb-write').length, 0);
});

test('no-raw-student-session-route blocks /student/join and raw /student-test/ strings', () => {
  assert.equal(lint("const link = '/student/join?code=ABC';", 'no-raw-student-session-route').length, 1);
  assert.equal(lint('navigate(`/student-test/${code}`);', 'no-raw-student-session-route').length, 1);
  assert.equal(lint("buildRoute('STUDENT_TEST', { sessionCode: code });", 'no-raw-student-session-route').length, 0);
});

test('no-users-teacher-student-done blocks legacy teacherStudentDone under users/', () => {
  assert.equal(lint("ref(db, `users/${uid}/teacherStudentDone`);", 'no-users-teacher-student-done').length, 1);
  assert.equal(lint("ref(db, `teacher_student_done/${uid}/${sid}`);", 'no-users-teacher-student-done').length, 0);
});

test('no-tailwind-import bans tailwindcss imports', () => {
  assert.equal(lint("import 'tailwindcss';", 'no-tailwind-import').length, 1);
  assert.equal(lint("import './styles.css';", 'no-tailwind-import').length, 0);
});

test('no-legacy-student-shell-imports blocks retired student shell modules', () => {
  assert.equal(lint("import { S } from '../styles/studentLayoutStyles';", 'no-legacy-student-shell-imports').length, 1);
  assert.equal(lint("import { StudentRightRail } from './StudentRightRail';", 'no-legacy-student-shell-imports').length, 1);
  assert.equal(lint("import { StudentLayout } from '../components/layout/StudentLayout';", 'no-legacy-student-shell-imports').length, 0);
});

test('prefer-with-restore-guard blocks manual isRestoreInProgress usage in new files', () => {
  assert.equal(lint("import { isRestoreInProgress } from './restoreGuard';", 'prefer-with-restore-guard', 'src/services/newWriteHelper.ts').length, 1);
  assert.equal(lint('export async function f() { if (await isRestoreInProgress()) return; }', 'prefer-with-restore-guard', 'src/services/newWriteHelper.ts').length, 1);
  assert.equal(lint("import { withRestoreGuard } from './restoreGuard';", 'prefer-with-restore-guard', 'src/services/newWriteHelper.ts').length, 0);
  assert.equal(lint('export async function f() { return isRestoreInProgress(); }', 'prefer-with-restore-guard', 'src/services/restoreGuard.ts').length, 0);
});

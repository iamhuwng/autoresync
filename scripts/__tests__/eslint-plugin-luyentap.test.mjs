import assert from 'node:assert/strict';
import test from 'node:test';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import luyentapPlugin from '../eslint-plugin-luyentap.mjs';

function lint(code, ruleName, filename = 'src/pages/NewFeaturePage.tsx') {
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
        rules: { [`luyentap/${ruleName}`]: 'error' },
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

test('no-users-teacher-student-done blocks legacy teacherStudentDone under users/', () => {
  assert.equal(lint("ref(db, `users/${uid}/teacherStudentDone`);", 'no-users-teacher-student-done').length, 1);
  assert.equal(lint("ref(db, `teacher_student_done/${uid}/${sid}`);", 'no-users-teacher-student-done').length, 0);
});

test('no-raw-student-session-route blocks /student/join and raw /student-test/ strings', () => {
  assert.equal(lint("const link = '/student/join?code=ABC';", 'no-raw-student-session-route').length, 1);
  assert.equal(lint('navigate(`/student-test/${code}`);', 'no-raw-student-session-route').length, 1);
  assert.equal(lint("buildRoute('STUDENT_TEST', { sessionCode: code });", 'no-raw-student-session-route').length, 0);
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('qualification health command is read-only and fail-closed for missing Worker bindings', async () => {
  const source = await readFile(new URL('../qualification-foundation-health.mjs', import.meta.url), 'utf8');
  assert.match(source, /read-only command failed/u);
  assert.match(source, /no non-production Worker endpoint bindings configured/u);
  assert.match(source, /identitytoolkit.googleapis.com/u);
  assert.doesNotMatch(source, /firebase deploy|database:set|database:remove|hosting:deploy/u);
});

test('qualification Worker config is isolated from production resources', async () => {
  const source = await readFile(new URL('../../cloudflare/wrangler.qualification.jsonc', import.meta.url), 'utf8');
  assert.match(source, /luyentap-qualification-upload-signer/u);
  assert.match(source, /luyentap-qualification-media/u);
  assert.match(source, /luyentap-qualification-listening-audio/u);
  assert.match(source, /luyentap-pdf-qa-20261021/u);
  assert.match(source, /https:\/\/next\.hocthem\.net/u);
  assert.doesNotMatch(source, /kahoot-media|luyentap-listening-audio-private|name": "r2-upload-signer"|media\.hocthem\.net|https:\/\/hocthem\.net|https:\/\/kahut1\.web\.app/u);

  const studentAgendaSpare = await readFile(new URL('../../cloudflare/wrangler.student-agenda-spare.jsonc', import.meta.url), 'utf8');
  assert.match(studentAgendaSpare, /https:\/\/next\.hocthem\.net/u);
  assert.doesNotMatch(studentAgendaSpare, /https:\/\/hocthem\.net|https:\/\/kahut1\.web\.app/u);

  const teacherScheduleSpare = await readFile(new URL('../../cloudflare/wrangler.teacher-schedule-spare.jsonc', import.meta.url), 'utf8');
  assert.match(teacherScheduleSpare, /https:\/\/next\.hocthem\.net/u);
  assert.doesNotMatch(teacherScheduleSpare, /https:\/\/hocthem\.net|https:\/\/kahut1\.web\.app/u);

  const thcsGemma = JSON.parse(await readFile(new URL('../../cloudflare/wrangler.thcs-gemma.jsonc', import.meta.url), 'utf8'));
  assert.equal(thcsGemma.vars.FIREBASE_PROJECT_ID, 'temp-a1437');
  assert.equal(thcsGemma.vars.SPARE_ALLOWED_LOCALHOST_PORTS, undefined);
  assert.equal(thcsGemma.env.qualification.vars.FIREBASE_PROJECT_ID, 'luyentap-pdf-qa-20261021');
  assert.equal(thcsGemma.env.qualification.vars.AI_LISTENING_ONLY, 'true');
  assert.equal(thcsGemma.env.qualification.vars.SPARE_ALLOWED_LOCALHOST_PORTS, undefined);

  for (const prodConfig of [
    '../../cloudflare/wrangler.jsonc',
    '../../cloudflare/wrangler.book-pdf.jsonc',
    '../../cloudflare/wrangler.student-agenda.jsonc',
    '../../cloudflare/wrangler.teacher-schedule.jsonc',
  ]) {
    const prodSource = await readFile(new URL(prodConfig, import.meta.url), 'utf8');
    assert.doesNotMatch(prodSource, /next\.hocthem\.net|luyentap-pdf-qa-20261021/u, `${prodConfig} must never reference spare origins or projects`);
  }
});

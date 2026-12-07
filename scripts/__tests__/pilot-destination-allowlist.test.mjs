import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertPilotDestinationAllowed,
  isPilotEmailAllowed,
  isPilotZaloGroupAllowed,
  isPilotZaloUserAllowed,
  PILOT_DESTINATION_ALLOWLIST,
  validatePilotDestinationAllowlist,
} from '../pilot-destination-allowlist.mjs';
import { PILOT_STUDENT_ACCOUNTS } from '../dev-account-fixtures.mjs';
import { zaloDisposableFirebaseProject } from '../zalo-disposable-config.mjs';

test('pilot allowlist is explicit, disposable-spare-only, and deny-by-default', () => {
  const config = validatePilotDestinationAllowlist();
  assert.equal(config.environment, 'disposable-spare');
  assert.equal(config.project, zaloDisposableFirebaseProject);
  assert.equal(config.policy, 'deny-by-default');
  assert.deepEqual(config.emailAllowlist, []);
  assert.deepEqual(config.zaloUserIdAllowlist, []);
  assert.deepEqual(config.zaloGroupIdAllowlist, []);
  assert.equal(isPilotEmailAllowed('student@test.com'), false);
  assert.equal(isPilotEmailAllowed('live.student@example.com'), false);
  assert.equal(isPilotZaloUserAllowed('unconfigured-user'), false);
  assert.equal(isPilotZaloGroupAllowed('unconfigured-group'), false);
});

test('pilot fixtures cover the three required student scenarios', () => {
  assert.deepEqual(PILOT_STUDENT_ACCOUNTS.map(account => account.pilotScenario), [
    'zalo-linked-early-submitter',
    'zalo-linked-unsubmitted',
    'email-only-controlled-inbox',
  ]);
  assert.equal(PILOT_STUDENT_ACCOUNTS.filter(account => account.pilotDestinationType === 'zalo').length, 2);
  assert.deepEqual(PILOT_STUDENT_ACCOUNTS.map(account => account.email), [
    'sky4@hocthem.net',
    'sky5@hocthem.net',
    'sky6@hocthem.net',
  ]);
});

test('pilot allowlist rejects invalid, production, or shared-spare configuration', () => {
  assert.throws(() => validatePilotDestinationAllowlist({
    ...PILOT_DESTINATION_ALLOWLIST,
    project: 'temp-a1437',
  }), /refuses forbidden project temp-a1437/u);
  assert.throws(() => validatePilotDestinationAllowlist({
    ...PILOT_DESTINATION_ALLOWLIST,
    project: 'luyentap-pdf-qa-20261021',
  }), /refuses forbidden project luyentap-pdf-qa-20261021/u);
  assert.throws(() => validatePilotDestinationAllowlist({
    ...PILOT_DESTINATION_ALLOWLIST,
    environment: 'spare',
  }), /must target disposable spare project/u);
  assert.throws(() => validatePilotDestinationAllowlist({
    ...PILOT_DESTINATION_ALLOWLIST,
    emailAllowlist: ['student@test.com'],
  }), /blocked or invalid/u);
});

test('pilot destination assertions fail closed', () => {
  const fixture = { ...PILOT_DESTINATION_ALLOWLIST, emailAllowlist: ['pilot@example.net'] };
  assert.doesNotThrow(() => assertPilotDestinationAllowed('email', 'pilot@example.net', fixture));
  assert.throws(() => assertPilotDestinationAllowed('email', 'pilot@example.net'), /denied by the allowlist/u);
  assert.throws(() => assertPilotDestinationAllowed('email', 'student@test.com'), /denied by the allowlist/u);
  assert.throws(() => assertPilotDestinationAllowed('zalo-group', 'group-not-configured'), /denied by the allowlist/u);
});

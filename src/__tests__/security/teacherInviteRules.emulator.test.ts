import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

let env: RulesTestEnvironment;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const CODE = 'ABC123';
const CODE_HASH = sha256(CODE);

const buildRedeemClaims = (
  uid: string,
  overrides: Record<string, unknown> = {},
) => ({
  ti_op: 'redeem',
  ti_code: CODE,
  ti_hash: CODE_HASH,
  ti_epoch: 0,
  ti_audit: `invite_redeem_${CODE_HASH.slice(0, 24)}_${uid}`,
  ti_until: Date.now() + 60_000,
  ...overrides,
});

const buildAtomicRedeemPatch = (
  uid: string,
  nowMs = Date.now(),
  overrides: Record<string, unknown> = {},
) => {
  const auditId = `invite_redeem_${CODE_HASH.slice(0, 24)}_${uid}`;
  return {
    [`invitations/${CODE}/status`]: 'redeemed',
    [`invitations/${CODE}/redeemedBy`]: uid,
    [`invitations/${CODE}/redeemedAt`]: nowMs,
    [`users/${uid}/role`]: 'teacher',
    [`users/${uid}/invitedBy`]: 'admin-1',
    [`users/${uid}/upgradedAt`]: nowMs,
    [`users/${uid}/upgradedFromInvite`]: true,
    [`users/${uid}/upgradedFromInviteHash`]: CODE_HASH,
    [`users/${uid}/roleUpdatedAt`]: nowMs,
    [`audit_logs/${auditId}`]: {
      action: 'TEACHER_INVITE_REDEEMED',
      userId: uid,
      userRole: 'teacher',
      target: 'invitation',
      targetId: CODE_HASH.slice(0, 16),
      timestamp: new Date(nowMs).toISOString(),
      serverTime: nowMs,
      details: {
        previousRole: 'student',
        newRole: 'teacher',
        codeSha256Prefix: CODE_HASH.slice(0, 16),
      },
    },
    ...overrides,
  };
};

beforeAll(async () => {
  if (!process.env.FIREBASE_DATABASE_EMULATOR_HOST) {
    throw new Error('FIREBASE_DATABASE_EMULATOR_HOST is required for teacher invite RTDB rules tests.');
  }

  env = await initializeTestEnvironment({
    projectId: 'demo-teacher-invite-rules-20261219',
    database: { rules: readFileSync('database.rules.json', 'utf8') },
  });
});

beforeEach(async () => {
  await env.clearDatabase();
  const nowMs = Date.now();
  await env.withSecurityRulesDisabled(async (context) => {
    await context.database().ref().set({
      users: {
        'student-1': { uid: 'student-1', role: 'student', status: 'active' },
        'student-2': { uid: 'student-2', role: 'student', status: 'active' },
        'student-blocked': { uid: 'student-blocked', role: 'student', status: 'blocked' },
        'student-reauth': { uid: 'student-reauth', role: 'student', status: 'active', forceReauth: true },
        'teacher-1': { uid: 'teacher-1', role: 'teacher', status: 'active' },
        'admin-1': { uid: 'admin-1', role: 'super_admin', status: 'active' },
      },
      invitations: {
        [CODE]: {
          code: CODE,
          createdBy: 'admin-1',
          createdAt: nowMs - 10_000,
          expiresAt: nowMs + 7 * 24 * 60 * 60 * 1000,
          status: 'active',
        },
      },
    });
  });
});

afterAll(async () => {
  await env?.cleanup();
});

describe('RTDB /invitations security rules and atomic teacher-invite redemption', () => {
  it('denies unauthenticated reads and writes on /invitations and /invitations/$code', async () => {
    const db = env.unauthenticatedContext().database();

    await assertFails(db.ref('invitations').get());
    await assertFails(db.ref(`invitations/${CODE}`).get());
    await assertFails(
      db.ref('invitations/NEW999').set({
        code: 'NEW999',
        createdBy: 'anon',
        status: 'active',
      }),
    );
    await assertFails(db.ref(`invitations/${CODE}`).update({ status: 'redeemed' }));
  });

  it('denies student reads and writes on /invitations and /invitations/$code', async () => {
    const db = env.authenticatedContext('student-1').database();

    await assertFails(db.ref('invitations').get());
    await assertFails(db.ref(`invitations/${CODE}`).get());
    await assertFails(
      db.ref('invitations/NEW999').set({
        code: 'NEW999',
        createdBy: 'student-1',
        status: 'active',
      }),
    );
    await assertFails(
      db.ref(`invitations/${CODE}`).update({
        status: 'redeemed',
        redeemedBy: 'student-1',
      }),
    );
  });

  it('denies teacher reads and writes on /invitations and /invitations/$code', async () => {
    const db = env.authenticatedContext('teacher-1').database();

    await assertFails(db.ref('invitations').get());
    await assertFails(db.ref(`invitations/${CODE}`).get());
    await assertFails(
      db.ref('invitations/NEW999').set({
        code: 'NEW999',
        createdBy: 'teacher-1',
        status: 'active',
      }),
    );
    await assertFails(db.ref(`invitations/${CODE}`).update({ status: 'revoked' }));
  });

  it('allows super_admin reads and writes on /invitations and /invitations/$code', async () => {
    const db = env.authenticatedContext('admin-1').database();

    const listSnap = await assertSucceeds(db.ref('invitations').get());
    expect(listSnap.val()?.[CODE]?.status).toBe('active');

    const itemSnap = await assertSucceeds(db.ref(`invitations/${CODE}`).get());
    expect(itemSnap.val()?.code).toBe(CODE);

    await assertSucceeds(
      db.ref('invitations/NEW999').set({
        code: 'NEW999',
        createdBy: 'admin-1',
        createdAt: Date.now(),
        expiresAt: Date.now() + 86_400_000,
        status: 'active',
      }),
    );

    await assertSucceeds(
      db.ref(`invitations/${CODE}`).update({
        status: 'revoked',
        revokedAt: Date.now(),
      }),
    );
  });

  it('keeps users/$uid/role and upgrade provenance fields client-unwritable for normal students', async () => {
    const db = env.authenticatedContext('student-1').database();

    await assertFails(db.ref('users/student-1/role').set('teacher'));
    await assertFails(db.ref('users/student-1').update({ role: 'teacher' }));
    await assertFails(db.ref('users/student-1').update({ role: 'teacher', displayName: 'Tampered' }));
    await assertFails(db.ref('users/student-1/upgradedFromInviteHash').set(CODE_HASH));
    await assertFails(db.ref().update(buildAtomicRedeemPatch('student-1')));
    await assertSucceeds(db.ref('users/student-1/displayName').set('Normal Update'));
  });

  it('commits coupled invitation + user role + PII-free audit atomically with valid ti_op claims and blocks any second redemption', async () => {
    const student1Db = env.authenticatedContext('student-1', buildRedeemClaims('student-1')).database();
    await assertSucceeds(student1Db.ref().update(buildAtomicRedeemPatch('student-1')));

    // Verify committed state via super_admin readback.
    const adminDb = env.authenticatedContext('admin-1').database();
    const inviteSnap = await adminDb.ref(`invitations/${CODE}`).get();
    expect(inviteSnap.val()).toMatchObject({ status: 'redeemed', redeemedBy: 'student-1' });
    const userSnap = await adminDb.ref('users/student-1').get();
    expect(userSnap.val()).toMatchObject({
      role: 'teacher',
      invitedBy: 'admin-1',
      upgradedFromInvite: true,
      upgradedFromInviteHash: CODE_HASH,
    });

    // Second student attempting redemption with valid token is rejected atomically (zero double-redemption!).
    const student2Db = env.authenticatedContext('student-2', buildRedeemClaims('student-2')).database();
    await assertFails(student2Db.ref().update(buildAtomicRedeemPatch('student-2')));
    const student2Snap = await adminDb.ref('users/student-2').get();
    expect(student2Snap.val()?.role).toBe('student');
  });

  it('rejects partial/uncoupled writes even with valid ti_op claims', async () => {
    const db = env.authenticatedContext('student-1', buildRedeemClaims('student-1')).database();

    // Missing invitation update
    const withoutInvite = buildAtomicRedeemPatch('student-1');
    delete (withoutInvite as Record<string, unknown>)[`invitations/${CODE}/status`];
    delete (withoutInvite as Record<string, unknown>)[`invitations/${CODE}/redeemedBy`];
    delete (withoutInvite as Record<string, unknown>)[`invitations/${CODE}/redeemedAt`];
    await assertFails(db.ref().update(withoutInvite));

    // Missing user role upgrade
    const withoutUser = buildAtomicRedeemPatch('student-1');
    delete (withoutUser as Record<string, unknown>)['users/student-1/role'];
    await assertFails(db.ref().update(withoutUser));

    // Missing audit log
    const withoutAudit = buildAtomicRedeemPatch('student-1');
    delete (withoutAudit as Record<string, unknown>)[`audit_logs/invite_redeem_${CODE_HASH.slice(0, 24)}_student-1`];
    await assertFails(db.ref().update(withoutAudit));

    // Spoofed invitedBy
    const spoofedInvitedBy = buildAtomicRedeemPatch('student-1', Date.now(), {
      'users/student-1/invitedBy': 'evil-admin',
    });
    await assertFails(db.ref().update(spoofedInvitedBy));

    // PII in audit log rejected by audit_logs/.validate
    const piiAudit = buildAtomicRedeemPatch('student-1');
    (piiAudit[`audit_logs/invite_redeem_${CODE_HASH.slice(0, 24)}_student-1`] as Record<string, unknown>).email = 'leak@example.com';
    await assertFails(db.ref().update(piiAudit));
  });

  it('prevents normal authenticated users from pre-seeding audit_logs/invite_redeem_* keys while preserving ordinary audit logs', async () => {
    const attackerDb = env.authenticatedContext('student-2').database();
    const victimAuditId = `invite_redeem_${CODE_HASH.slice(0, 24)}_student-1`;

    // Attacker cannot pre-seed the deterministic invite_redeem_ audit ID for victim or themselves!
    await assertFails(
      attackerDb.ref(`audit_logs/${victimAuditId}`).set({
        action: 'FAKE_BLOCK',
        userId: 'student-2',
        userRole: 'student',
        target: 'invitation',
        timestamp: new Date().toISOString(),
      }),
    );
    await assertFails(
      attackerDb.ref(`audit_logs/invite_redeem_${CODE_HASH.slice(0, 24)}_student-2`).set({
        action: 'TEACHER_INVITE_REDEEMED',
        userId: 'student-2',
        userRole: 'teacher',
        target: 'invitation',
        timestamp: new Date().toISOString(),
      }),
    );

    // Ordinary non-reserved audit log keys continue working normally.
    await assertSucceeds(
      attackerDb.ref('audit_logs/regular_event_1').set({
        action: 'PROFILE_UPDATED',
        userId: 'student-2',
        userRole: 'student',
        target: 'user',
        timestamp: new Date().toISOString(),
      }),
    );

    // Victim can still redeem cleanly afterward.
    const victimDb = env.authenticatedContext('student-1', buildRedeemClaims('student-1')).database();
    await assertSucceeds(victimDb.ref().update(buildAtomicRedeemPatch('student-1')));
  });

  it('enforces atomic restore_in_progress and restore_epoch fencing inside the RTDB transaction', async () => {
    const db = env.authenticatedContext('student-1', buildRedeemClaims('student-1', { ti_epoch: 3 })).database();

    // Mismatched restore_epoch (DB has 4, token pinned to 3) -> DENIED atomically!
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('system_flags/restore_epoch').set(4);
    });
    await assertFails(db.ref().update(buildAtomicRedeemPatch('student-1')));

    // Matching epoch (3), but restore_in_progress active in all shapes -> DENIED atomically!
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('system_flags/restore_epoch').set(3);
    });
    for (const activeShape of [true, { active: true }, { inProgress: true }, 'yes']) {
      await env.withSecurityRulesDisabled(async (ctx) => {
        await ctx.database().ref('system_flags/restore_in_progress').set(activeShape);
      });
      await assertFails(db.ref().update(buildAtomicRedeemPatch('student-1')));
    }

    // Clear restore_in_progress -> matching epoch 3 succeeds cleanly!
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('system_flags/restore_in_progress').set(null);
    });
    await assertSucceeds(db.ref().update(buildAtomicRedeemPatch('student-1')));
  });

  it('rejects expired invites, revoked invites, expired custom tokens, and ineligible users atomically', async () => {
    // Expired custom token
    const expiredTokenDb = env.authenticatedContext(
      'student-1',
      buildRedeemClaims('student-1', { ti_until: Date.now() - 1000 }),
    ).database();
    await assertFails(expiredTokenDb.ref().update(buildAtomicRedeemPatch('student-1')));

    // Blocked / forceReauth / teacher callers
    const blockedDb = env.authenticatedContext('student-blocked', buildRedeemClaims('student-blocked')).database();
    await assertFails(blockedDb.ref().update(buildAtomicRedeemPatch('student-blocked')));

    const reauthDb = env.authenticatedContext('student-reauth', buildRedeemClaims('student-reauth')).database();
    await assertFails(reauthDb.ref().update(buildAtomicRedeemPatch('student-reauth')));

    const teacherDb = env.authenticatedContext('teacher-1', buildRedeemClaims('teacher-1')).database();
    await assertFails(teacherDb.ref().update(buildAtomicRedeemPatch('teacher-1')));

    // Expired invite
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref(`invitations/${CODE}/expiresAt`).set(Date.now() - 5000);
    });
    const studentDb = env.authenticatedContext('student-1', buildRedeemClaims('student-1')).database();
    await assertFails(studentDb.ref().update(buildAtomicRedeemPatch('student-1')));

    // Revoked invite
    await env.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref(`invitations/${CODE}`).update({
        expiresAt: Date.now() + 86_400_000,
        status: 'revoked',
      });
    });
    await assertFails(studentDb.ref().update(buildAtomicRedeemPatch('student-1')));
  });
});

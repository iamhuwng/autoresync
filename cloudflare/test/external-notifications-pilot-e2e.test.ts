import { it, expect, vi, beforeEach } from 'vitest';
import {
  createExternalNotificationClient,
  resolveNotificationPlan,
  type ClientDispatchResponse,
  type ClientEvaluateRemindersRequest,
} from '../../src/services/externalNotifications';
import {
  createExternalNotificationHttpHandler,
  createExternalNotificationService,
  createPilotEmailAdapter,
  type AuthenticatedCaller,
} from '../external-notifications/index';
import {
  createMemoryCredentialStore,
  createMemoryStore,
  seedActiveTeacherBot,
  SUPER_ADMIN,
  TEACHER,
  TEST_ALLOWLIST,
  TEST_WEBHOOK_BASE_URL,
} from './external-notifications.testHelpers';

const STU_EARLY: AuthenticatedCaller = { uid: 'stu-1', role: 'student' };
const STU_UNSUB: AuthenticatedCaller = { uid: 'stu-2', role: 'student' };
const STU_EMAIL: AuthenticatedCaller = { uid: 'stu-3', role: 'student' };

function createPilotHarness(options?: { now?: number; zaloFetch?: typeof fetch }) {
  const now = options?.now ?? Date.UTC(2026, 11, 7, 10, 0, 0);
  const hwIds = [
    'hw-std', 'hw-thcs', 'hw-book', 'hw-grp', 'hw-grp-detached',
    'hw-indiv', 'hw-both', 'hw-skip', 'hw-runtime-fb', 'hw-retry', 'hw-reminder',
  ];
  const mem = createMemoryStore({
    entityOwners: { class_cls1: TEACHER.uid, saved_group_grp1: TEACHER.uid },
    homeworkOwners: Object.fromEntries(hwIds.map((id) => [id, TEACHER.uid])),
    homeworkTargets: {
      'hw-std': { type: 'class', classId: 'cls1' },
      'hw-thcs': { type: 'class', classId: 'cls1' },
      'hw-book': { type: 'class', classId: 'cls1' },
      'hw-grp': { type: 'group', groupId: 'grp1', studentIds: [STU_EARLY.uid, STU_UNSUB.uid] },
      'hw-grp-detached': { type: 'students', studentIds: [STU_EARLY.uid] },
      'hw-indiv': { type: 'students', studentIds: [STU_EARLY.uid, STU_UNSUB.uid, STU_EMAIL.uid] },
      'hw-both': { type: 'class', classId: 'cls1' },
      'hw-skip': { type: 'students', studentIds: [STU_EMAIL.uid] },
      'hw-runtime-fb': { type: 'students', studentIds: [STU_UNSUB.uid] },
      'hw-retry': { type: 'students', studentIds: [STU_EARLY.uid, STU_UNSUB.uid, STU_EMAIL.uid] },
      'hw-reminder': { type: 'class', classId: 'cls1' },
    },
    homeworkTimes: {
      'hw-reminder': { assignedAt: now - 48 * 60 * 60 * 1000, dueAt: now + 24 * 60 * 60 * 1000 },
    },
    classStudents: { cls1: [STU_EARLY.uid, STU_UNSUB.uid, STU_EMAIL.uid] },
    savedGroupStudents: { grp1: [STU_EARLY.uid, STU_UNSUB.uid] },
    users: {
      [STU_EARLY.uid]: { displayName: 'Early', verifiedEmail: 'sky4@hocthem.net' },
      [STU_UNSUB.uid]: { displayName: 'Unsub', verifiedEmail: 'sky5@hocthem.net' },
      [STU_EMAIL.uid]: { displayName: 'EmailOnly', verifiedEmail: 'sky4@hocthem.net' },
    },
  });
  const credStore = createMemoryCredentialStore();
  const zaloFetch =
    options?.zaloFetch ??
    vi.fn<typeof fetch>(async () => Response.json({ ok: true, result: { message_id: `msg-${Math.random()}` } }));
  const service = createExternalNotificationService({
    store: mem.store,
    credentialStore: credStore,
    webhookBaseUrl: TEST_WEBHOOK_BASE_URL,
    runtimeMode: 'disposable-spare',
    allowlist: TEST_ALLOWLIST,
    fetchImpl: zaloFetch,
    emailAdapter: createPilotEmailAdapter({ allowlist: TEST_ALLOWLIST, writeOutbox: mem.store.writePilotEmailOutbox }),
    now: () => now,
  });
  const callers: Record<string, AuthenticatedCaller> = {
    'tok-teacher': TEACHER,
    'tok-admin': SUPER_ADMIN,
    'tok-stu-1': STU_EARLY,
    'tok-stu-2': STU_UNSUB,
    'tok-stu-3': STU_EMAIL,
  };
  const handler = createExternalNotificationHttpHandler({
    service,
    authenticate: async (req) => callers[(req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')] ?? null,
  });
  const clientFor = (token: string) =>
    createExternalNotificationClient({
      enabled: true,
      workerUrl: 'http://localhost:8791',
      getIdToken: async () => token,
      checkRestoreInProgress: async () => false,
      fetchImpl: async (input, init) => handler(new Request(input, init)),
    });
  return { now, mem, credStore, zaloFetch, handler, clientFor };
}

async function seedPilotConnections(harness: ReturnType<typeof createPilotHarness>) {
  const bot = await seedActiveTeacherBot(harness.credStore, { teacherId: TEACHER.uid, now: harness.now });
  await harness.mem.store.saveGroupConnection(bot.connectionId, 'class', 'cls1', {
    entityKind: 'class', entityId: 'cls1', ownerTeacherId: TEACHER.uid,
    teacherBotConnectionId: bot.connectionId, destinationRevision: 1,
    destinationId: 'zgr-class-1', displayName: 'Pilot Class 1', status: 'verified',
    verifiedAt: harness.now, updatedAt: harness.now, updatedBy: TEACHER.uid,
  });
  await harness.mem.store.saveGroupConnection(bot.connectionId, 'saved_group', 'grp1', {
    entityKind: 'saved_group', entityId: 'grp1', ownerTeacherId: TEACHER.uid,
    teacherBotConnectionId: bot.connectionId, destinationRevision: 1,
    destinationId: 'zgr-class-1', displayName: 'Pilot Saved Group', status: 'verified',
    verifiedMemberIds: [STU_EARLY.uid, STU_UNSUB.uid],
    verifiedAt: harness.now, updatedAt: harness.now, updatedBy: TEACHER.uid,
  });
  await harness.mem.store.saveStudentConnection(bot.connectionId, STU_EARLY.uid, {
    studentId: STU_EARLY.uid, teacherId: TEACHER.uid, teacherBotConnectionId: bot.connectionId,
    destinationRevision: 1, destinationId: 'zalo-stu-1', status: 'verified',
    confirmedByStudentAt: harness.now, updatedAt: harness.now, updatedBy: STU_EARLY.uid,
  });
  await harness.mem.store.saveStudentConnection(bot.connectionId, STU_UNSUB.uid, {
    studentId: STU_UNSUB.uid, teacherId: TEACHER.uid, teacherBotConnectionId: bot.connectionId,
    destinationRevision: 1, destinationId: 'zalo-stu-2', status: 'verified',
    confirmedByStudentAt: harness.now, updatedAt: harness.now, updatedBy: STU_UNSUB.uid,
  });
}

type PilotHarness = ReturnType<typeof createPilotHarness>;

function dispatchPilot(
  harness: PilotHarness,
  entityId: string,
  input: Omit<Parameters<typeof resolveNotificationPlan>[0], 'eventKind' | 'now'>,
  mode: 'assignment' | 'reminder' = 'assignment',
) {
  const eventKind = mode === 'reminder' ? 'homework_deadline_reminder' : 'homework_assigned';
  return harness.clientFor('tok-teacher').dispatch({
    eventId: `${mode}_${entityId}_${input.overrides?.deliveryMode}`,
    eventKind, entityId, homeworkTitle: 'Pilot homework', homeworkFlow: input.homeworkFlow,
    plan: resolveNotificationPlan({ ...input, eventKind, now: harness.now }),
    recipients: [], requestedAt: harness.now,
  });
}

function chatIdForCall([, init]: Parameters<typeof fetch>): string {
  return JSON.parse(String(init?.body ?? '{}')).chat_id;
}

async function runEvaluatedReminder(harness: PilotHarness, request: ClientEvaluateRemindersRequest) {
  const result = await harness.clientFor('tok-teacher').evaluateReminders(request);
  if (!('evaluation' in result)) throw new Error(result.error);
  const { evaluation } = result;
  // Act on the evaluator output through the existing dispatch contract for each delivery scope.
  const runs: ClientDispatchResponse[] = [];
  if (evaluation.shouldSendGroup) {
    runs.push(await dispatchPilot(harness, request.homeworkId, {
      audience: request.audience, dueAt: request.dueAt, overrides: { deliveryMode: 'group' },
    }, 'reminder'));
  }
  const studentIds = evaluation.individualActions
    .filter(({ action }) => action === 'zalo_private' || action === 'email_fallback')
    .map(({ studentId }) => studentId);
  if (studentIds.length > 0) {
    runs.push(await dispatchPilot(harness, request.homeworkId, {
      audience: { kind: 'students', studentIds }, dueAt: request.dueAt, overrides: { deliveryMode: 'individual' },
    }, 'reminder'));
  }
  return { evaluation, runs };
}

beforeEach(() => vi.restoreAllMocks());

it('covers class group delivery across Standard, THCS, and Book Homework (finalDueAt)', async () => {
  const harness = createPilotHarness();
  await seedPilotConnections(harness);
  const dueAt = harness.now + 72 * 60 * 60 * 1000;

  for (const [hwId, flow] of [['hw-std', 'standard'], ['hw-thcs', 'thcs'], ['hw-book', 'book']] as const) {
    const res = await dispatchPilot(harness, hwId, {
      audience: { kind: 'class', classId: 'cls1', className: 'Pilot Class 1', studentIds: [] },
      homeworkFlow: flow,
      dueAt: flow === 'book' ? undefined : dueAt,
      finalDueAt: flow === 'book' ? dueAt : undefined,
      overrides: { deliveryMode: 'group' },
    });
    expect(res.summary.status).toBe('completed');
    expect(res.outcomes).toEqual([expect.objectContaining({ destinationKind: 'zalo_group', status: 'accepted' })]);
  }
  expect(harness.zaloFetch).toHaveBeenCalledTimes(3);
});

it('covers saved student group delivery and automatic detachment when membership is edited', async () => {
  const harness = createPilotHarness();
  await seedPilotConnections(harness);
  const teacher = harness.clientFor('tok-teacher');

  const intactPlan = resolveNotificationPlan({
    eventKind: 'homework_assigned',
    audience: {
      kind: 'saved_group', groupId: 'grp1', groupName: 'Pilot Saved Group',
      persistedStudentIds: [STU_EARLY.uid, STU_UNSUB.uid],
      selectedStudentIds: [STU_EARLY.uid, STU_UNSUB.uid],
    },
    overrides: { deliveryMode: 'group' },
    now: harness.now,
  });
  const intactRes = await teacher.dispatch({
    eventId: 'hw-assign_hw-grp', eventKind: 'homework_assigned', entityId: 'hw-grp',
    plan: intactPlan, recipients: [], requestedAt: harness.now,
  });
  expect(intactRes.outcomes).toEqual([expect.objectContaining({ destinationKind: 'zalo_group', status: 'accepted' })]);

  const detachedPlan = resolveNotificationPlan({
    eventKind: 'homework_assigned',
    audience: {
      kind: 'saved_group', groupId: 'grp1', groupName: 'Pilot Saved Group',
      persistedStudentIds: [STU_EARLY.uid, STU_UNSUB.uid],
      selectedStudentIds: [STU_EARLY.uid],
    },
    overrides: { deliveryMode: 'group' },
    now: harness.now,
  });
  expect(detachedPlan.savedGroupDetached).toBe(true);
  expect(detachedPlan.effectiveDeliveryMode).toBe('individual');

  const detachedRes = await teacher.dispatch({
    eventId: 'hw-assign_hw-grp-detached', eventKind: 'homework_assigned', entityId: 'hw-grp-detached',
    plan: detachedPlan, recipients: [], requestedAt: harness.now,
  });
  expect(detachedRes.outcomes).toEqual([
    expect.objectContaining({ destinationKind: 'zalo_private', studentId: STU_EARLY.uid, status: 'accepted' }),
  ]);
});

it('covers 3-student individual delivery, Both dual-send, pre-send + runtime email fallback, and deliberate skip', async () => {
  let failStu2Runtime = false;
  const zaloFetch = vi.fn<typeof fetch>(async (_input, init) => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as { chat_id?: string };
    if (payload.chat_id === 'zalo-stu-2' && failStu2Runtime) {
      return Response.json({ ok: false, description: 'Runtime Zalo outage' }, { status: 502 });
    }
    return Response.json({ ok: true, result: { message_id: `msg-${payload.chat_id}` } });
  });
  const harness = createPilotHarness({ zaloFetch });
  await seedPilotConnections(harness);

  // 1. Individual across 3 students (2 Zalo + 1 pre-send email fallback)
  const indivRes = await dispatchPilot(harness, 'hw-indiv', {
    audience: { kind: 'students', studentIds: [STU_EARLY.uid, STU_UNSUB.uid, STU_EMAIL.uid] },
    overrides: { deliveryMode: 'individual', emailFallbackEnabled: true },
  });
  expect(indivRes.summary.status).toBe('completed');
  expect(indivRes.outcomes).toEqual(expect.arrayContaining([
    expect.objectContaining({ studentId: STU_EARLY.uid, status: 'accepted' }),
    expect.objectContaining({ studentId: STU_UNSUB.uid, status: 'accepted' }),
    expect.objectContaining({ studentId: STU_EMAIL.uid, status: 'fallback_email' }),
  ]));

  // 2. Runtime Zalo failure -> automatic email fallback for stu-2
  failStu2Runtime = true;
  const runtimeFbRes = await dispatchPilot(harness, 'hw-runtime-fb', {
    audience: { kind: 'students', studentIds: [STU_UNSUB.uid] },
    overrides: { deliveryMode: 'individual', emailFallbackEnabled: true },
  });
  expect(runtimeFbRes.outcomes).toEqual([
    expect.objectContaining({ studentId: STU_UNSUB.uid, status: 'fallback_email' }),
  ]);
  failStu2Runtime = false;

  // 3. Intentional dual-send ("Both") -> 1 group + 3 individual targets
  const bothRes = await dispatchPilot(harness, 'hw-both', {
    audience: { kind: 'class', classId: 'cls1', studentIds: [] },
    overrides: { deliveryMode: 'both', emailFallbackEnabled: true },
  });
  expect(bothRes.outcomes).toHaveLength(4);
  expect(bothRes.outcomes).toEqual(expect.arrayContaining([
    expect.objectContaining({ destinationKind: 'zalo_group', status: 'accepted' }),
    expect.objectContaining({ studentId: STU_EMAIL.uid, status: 'fallback_email' }),
  ]));

  // 4. Deliberate skip (`none`) -> zero email fallback
  const outboxBeforeSkip = harness.mem.emailOutbox.length;
  const skipRes = await dispatchPilot(harness, 'hw-skip', {
    audience: { kind: 'students', studentIds: [STU_EMAIL.uid] },
    overrides: { deliveryMode: 'none' },
  });
  expect(skipRes.summary.status).toBe('skipped');
  expect(harness.mem.emailOutbox.length).toBe(outboxBeforeSkip);
});

it('respects opt-out and retries only the failed student alongside an accepted student', async () => {
  let failFirstZalo = true;
  const zaloFetch = vi.fn<typeof fetch>(async (_input, init) => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as { chat_id?: string };
    if (payload.chat_id === 'zalo-stu-2' && failFirstZalo) {
      failFirstZalo = false;
      return Response.json({ ok: false, description: 'Temporary Zalo failure' }, { status: 502 });
    }
    return Response.json({ ok: true, result: { message_id: `msg-${payload.chat_id}` } });
  });

  const harness = createPilotHarness({ zaloFetch });
  await seedPilotConnections(harness);
  const teacher = harness.clientFor('tok-teacher');
  expect(
    (await harness.clientFor('tok-stu-3').saveStudentPreference({
      zaloOptOut: true, emailOptOut: true, mutedUntil: harness.now + 86_400_000,
    }, STU_EMAIL.uid)).ok,
  ).toBe(true);

  const firstDispatch = await dispatchPilot(harness, 'hw-retry', {
    audience: { kind: 'students', studentIds: [STU_EARLY.uid, STU_UNSUB.uid, STU_EMAIL.uid] },
    overrides: { deliveryMode: 'individual', emailFallbackEnabled: false },
  });
  expect(firstDispatch.outcomes).toEqual(expect.arrayContaining([
    expect.objectContaining({ studentId: STU_EARLY.uid, status: 'accepted' }),
    expect.objectContaining({ studentId: STU_UNSUB.uid, status: 'failed' }),
    expect.objectContaining({ studentId: STU_EMAIL.uid, status: 'opted_out' }),
  ]));
  expect(firstDispatch.summary.hasRetryableTargets).toBe(true);

  const callsBeforeRetry = zaloFetch.mock.calls.length;
  const retryRes = await teacher.retryRun('hw-retry', firstDispatch.runId!);
  expect(retryRes.summary.status).toBe('completed');
  expect(zaloFetch.mock.calls.slice(callsBeforeRetry).map(chatIdForCall)).toEqual(['zalo-stu-2']);
  expect(zaloFetch.mock.calls.map(chatIdForCall)).toEqual(['zalo-stu-1', 'zalo-stu-2', 'zalo-stu-2']);
  expect(harness.mem.emailOutbox).toHaveLength(0);
  const runs = await teacher.getDeliveries('hw-retry');
  expect(runs).toHaveLength(1);
  expect(runs[0].runId).toBe(firstDispatch.runId);
  expect(runs[0].outcomes).toHaveLength(4);
  expect(runs[0].outcomes).toEqual(expect.arrayContaining([
    expect.objectContaining({ studentId: STU_EARLY.uid, status: 'accepted', attemptNumber: 1 }),
    expect.objectContaining({ studentId: STU_UNSUB.uid, status: 'failed', attemptNumber: 1 }),
    expect.objectContaining({ studentId: STU_UNSUB.uid, status: 'accepted', attemptNumber: 2 }),
    expect.objectContaining({ studentId: STU_EMAIL.uid, status: 'opted_out', attemptNumber: 1 }),
  ]));
});

it('sends the 24h reminder to the group and the unsubmitted student only, then skips when all submitted', async () => {
  const zaloFetch = vi.fn<typeof fetch>(async () => Response.json({ ok: true, result: { message_id: 'reminder' } }));
  const harness = createPilotHarness({ zaloFetch });
  await seedPilotConnections(harness);
  const request: ClientEvaluateRemindersRequest = {
    eventKind: 'homework_deadline_reminder',
    homeworkId: 'hw-reminder',
    homeworkTitle: 'Reminder Test',
    audience: { kind: 'class', classId: 'cls1', studentIds: [] },
    overrides: { deliveryMode: 'both' },
    dueAt: harness.now + 24 * 60 * 60 * 1000,
    homeworkLifecycle: { status: 'active' },
    students: [
      { studentId: STU_EARLY.uid, submissionStatus: 'submitted', membershipStatus: 'active' },
      { studentId: STU_UNSUB.uid, submissionStatus: 'not_started', membershipStatus: 'active' },
    ],
  };
  const partial = await runEvaluatedReminder(harness, request);
  expect(partial.evaluation.shouldSendGroup).toBe(true);
  expect(partial.evaluation.eligibleUnsubmittedStudentIds).toEqual([STU_UNSUB.uid]);
  expect(partial.evaluation.individualActions).toEqual([
    expect.objectContaining({ studentId: STU_UNSUB.uid, action: 'zalo_private' }),
  ]);
  expect(partial.runs.map(({ summary }) => summary.status)).toEqual(['completed', 'completed']);
  expect(zaloFetch.mock.calls.map(chatIdForCall)).toEqual(['zgr-class-1', 'zalo-stu-2']);

  const allDone = await runEvaluatedReminder(harness, {
    ...request,
    students: request.students.map((student) => ({ ...student, submissionStatus: 'submitted' })),
  });
  expect(allDone.evaluation.shouldSendGroup).toBe(false);
  expect(allDone.evaluation.groupSkipReason).toBe('all_eligible_submitted');
  expect(allDone.runs).toEqual([]);
  expect(zaloFetch).toHaveBeenCalledTimes(2);
});

it('enforces super_admin governance and records the owning teacher bell notice', async () => {
  const harness = createPilotHarness();
  await seedPilotConnections(harness);
  const admin = harness.clientFor('tok-admin');
  const bypassRes = await admin.issueLinkCode({
    targetType: 'student_dm', teacherId: TEACHER.uid,
  });
  expect(bypassRes.ok).toBe(false);
  if (!bypassRes.ok) expect(bypassRes.code).toBe('FORBIDDEN_STUDENT_CONSENT_BYPASS');

  const revokeRes = await admin.disconnectConnection({
    targetKind: 'class', entityId: 'cls1', status: 'revoked',
  });
  expect(revokeRes).toMatchObject({ ok: true, teacherNoticeStatus: 'recorded' });
  const audit = harness.mem.audits.find((a) => a.action === 'admin_group_connection_revoked');
  expect(audit?.ownerTeacherId).toBe(TEACHER.uid);
  expect(Array.from(harness.mem.alerts.values()).some((n) => n.kind === 'admin_connection_change_notice' && n.teacherId === TEACHER.uid)).toBe(true);
  expect(harness.mem.teacherBellNotifications.get(`${TEACHER.uid}:${audit?.auditId}`)).toMatchObject({
    id: audit?.auditId, type: 'warning', read: false, link: '/profile', createdAt: harness.now,
  });
});

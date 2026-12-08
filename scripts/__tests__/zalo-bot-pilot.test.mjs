import assert from 'node:assert/strict';
import test from 'node:test';
import { PILOT_DESTINATION_ALLOWLIST } from '../pilot-destination-allowlist.mjs';
import {
  configurePilotWebhook,
  createZaloBotClient,
  deletePilotWebhook,
  listenForChats,
  main,
  parseArgs,
  resolveBotToken,
  sendPilotMessage,
  summarizeUpdate,
} from '../zalo-bot-pilot.mjs';

const TOKEN = 'secret-token-123';
const allowlist = { ...PILOT_DESTINATION_ALLOWLIST, zaloUserIdAllowlist: ['user-1'], zaloGroupIdAllowlist: ['group-1'] };

const jsonResponse = (payload, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => payload });

const recordingFetch = (responses) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, fetchImpl };
};

test('token resolves from env or file and fails closed when absent', () => {
  assert.equal(resolveBotToken({ ZALO_BOT_TOKEN: ` ${TOKEN} ` }), TOKEN);
  assert.equal(resolveBotToken({ ZALO_BOT_TOKEN_FILE: 'tok.txt' }, () => `${TOKEN}\n`), TOKEN);
  assert.throws(() => resolveBotToken({}), /ZALO_BOT_TOKEN/u);
});

test('client posts JSON to the documented bot endpoint', async () => {
  const { calls, fetchImpl } = recordingFetch([jsonResponse({ ok: true, result: { message_id: 'm1', date: 1 } })]);
  const client = createZaloBotClient({ token: TOKEN, fetchImpl });
  const result = await client.sendMessage('user-1', 'Hello');
  assert.equal(calls[0].url, `https://bot-api.zaloplatforms.com/bot${TOKEN}/sendMessage`);
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(calls[0].body, { chat_id: 'user-1', text: 'Hello' });
  assert.equal(result.message_id, 'm1');
});

test('client rejections and network errors never expose the token', async () => {
  const rejected = createZaloBotClient({ token: TOKEN, fetchImpl: recordingFetch([jsonResponse({ ok: false, error_code: 422, description: `bad ${TOKEN}` }, 200)]).fetchImpl });
  await assert.rejects(rejected.sendMessage('x', 'y'), (error) => {
    assert.equal(error.errorCode, 422);
    assert.doesNotMatch(error.message, new RegExp(TOKEN, 'u'));
    return true;
  });
  const offline = createZaloBotClient({ token: TOKEN, fetchImpl: recordingFetch([new Error(`fetch failed for /bot${TOKEN}/getMe`)]).fetchImpl });
  await assert.rejects(offline.getMe(), (error) => !error.message.includes(TOKEN));
});

test('update summary keeps identifiers and drops message text', () => {
  const [chat] = summarizeUpdate({
    event_name: 'message.text.received',
    message: { message_type: 'CHAT_TEXT', date: 5, text: 'private words', from: { id: 'u', display_name: 'Ted', is_bot: false }, chat: { id: 'g', chat_type: 'GROUP' } },
  });
  assert.equal(chat.chatId, 'g');
  assert.equal(chat.chatType, 'GROUP');
  assert.equal(chat.fromId, 'u');
  assert.equal(chat.messageId, null);
  assert.equal(JSON.stringify(chat).includes('private words'), false);
  assert.deepEqual(summarizeUpdate(null), []);
});

test('webhook helpers check existing URL, verify readback, guard delete, and redact secrets', async () => {
  const secret = 'WebhookSecret123456';
  const targetUrl = 'https://notifications.hocthem.net/zalo/webhook/test-1';

  // Refuses to overwrite foreign webhook without --force-replace
  const foreignClient = createZaloBotClient({
    token: TOKEN,
    fetchImpl: recordingFetch([
      jsonResponse({ ok: true, result: { url: 'https://other.example/hook' } }),
    ]).fetchImpl,
  });
  await assert.rejects(
    configurePilotWebhook({ client: foreignClient, url: targetUrl, secretToken: secret, confirm: true }),
    /different webhook/u,
  );

  // Confirmed setWebhook runs readback verification
  const { calls, fetchImpl } = recordingFetch([
    jsonResponse({ ok: true, result: { url: '' } }),
    jsonResponse({ ok: true, result: { url: targetUrl } }),
    jsonResponse({ ok: true, result: { url: targetUrl } }),
  ]);
  const res = await configurePilotWebhook({
    client: createZaloBotClient({ token: TOKEN, fetchImpl }),
    url: targetUrl,
    secretToken: secret,
    confirm: true,
  });
  assert.equal(res.status, 'VERIFIED');
  assert.deepEqual(calls[1].body, { url: targetUrl, secret_token: secret });

  // Secret is redacted if setWebhook rejects
  const failClient = createZaloBotClient({
    token: TOKEN,
    fetchImpl: recordingFetch([
      jsonResponse({ ok: true, result: { url: '' } }),
      jsonResponse({ ok: false, error_code: 422, description: `rejected ${TOKEN} ${secret}` }, 200),
    ]).fetchImpl,
  });
  await assert.rejects(
    configurePilotWebhook({ client: failClient, url: targetUrl, secretToken: secret, confirm: true }),
    (error) => !error.message.includes(TOKEN) && !error.message.includes(secret),
  );

  // deletePilotWebhook guards against deleting unexpected webhook URL
  const delGuardClient = createZaloBotClient({
    token: TOKEN,
    fetchImpl: recordingFetch([
      jsonResponse({ ok: true, result: { url: 'https://other.example/hook' } }),
    ]).fetchImpl,
  });
  await assert.rejects(
    deletePilotWebhook({ client: delGuardClient, expectedUrl: targetUrl, confirm: true }),
    /refusing to delete/u,
  );

  const delOkClient = createZaloBotClient({
    token: TOKEN,
    fetchImpl: recordingFetch([
      jsonResponse({ ok: true, result: { url: targetUrl } }),
      jsonResponse({ ok: true, result: {} }),
      jsonResponse({ ok: true, result: { url: '' } }),
    ]).fetchImpl,
  });
  const delRes = await deletePilotWebhook({ client: delOkClient, expectedUrl: targetUrl, confirm: true });
  assert.equal(delRes.status, 'DELETED');
});

test('listen deduplicates chats and tolerates empty long-poll windows', async () => {
  const update = { event_name: 'message.text.received', message: { from: { id: 'u' }, chat: { id: 'u', chat_type: 'PRIVATE' } } };
  const { fetchImpl } = recordingFetch([
    jsonResponse({ ok: true, result: update }),
    jsonResponse({ ok: false, error_code: 408 }, 200),
    jsonResponse({ ok: true, result: update }),
  ]);
  const observed = [];
  const chats = await listenForChats({ client: createZaloBotClient({ token: TOKEN, fetchImpl }), rounds: 3, timeoutSeconds: 1, onChat: (c) => observed.push(c) });
  assert.equal(chats.length, 1);
  assert.equal(observed.length, 1);
});

test('send is denied for destinations missing from the allowlist', async () => {
  const { calls, fetchImpl } = recordingFetch([]);
  const client = createZaloBotClient({ token: TOKEN, fetchImpl });
  await assert.rejects(sendPilotMessage({ client, kind: 'zalo-user', chatId: 'stranger', text: 'Hi', confirm: true, allowlist }), /denied/u);
  await assert.rejects(sendPilotMessage({ client, kind: 'zalo-group', chatId: 'user-1', text: 'Hi', confirm: true, allowlist }), /denied/u);
  await assert.rejects(sendPilotMessage({ client, kind: 'zalo-user', chatId: 'user-1', text: 'Hi', confirm: true }), /denied/u);
  assert.equal(calls.length, 0);
});

test('send validates kind and text length before any request', async () => {
  const client = createZaloBotClient({ token: TOKEN, fetchImpl: recordingFetch([]).fetchImpl });
  await assert.rejects(sendPilotMessage({ client, kind: 'email', chatId: 'user-1', text: 'Hi', allowlist }), /--kind/u);
  await assert.rejects(sendPilotMessage({ client, kind: 'zalo-user', chatId: 'user-1', text: '', allowlist }), /--text/u);
  await assert.rejects(sendPilotMessage({ client, kind: 'zalo-user', chatId: 'user-1', text: 'x'.repeat(2001), allowlist }), /--text/u);
});

test('allowlisted send is a dry run unless confirmed, and reports acceptance only', async () => {
  const { calls, fetchImpl } = recordingFetch([jsonResponse({ ok: true, result: { message_id: 'm9', date: 7 } })]);
  const client = createZaloBotClient({ token: TOKEN, fetchImpl });
  const dry = await sendPilotMessage({ client, kind: 'zalo-group', chatId: 'group-1', text: 'Homework posted', allowlist });
  assert.equal(dry.status, 'DRY_RUN');
  assert.equal(calls.length, 0);
  const sent = await sendPilotMessage({ client, kind: 'zalo-group', chatId: 'group-1', text: 'Homework posted', confirm: true, allowlist });
  assert.deepEqual(sent, { status: 'ACCEPTED', kind: 'zalo-group', chatId: 'group-1', messageId: 'm9', acceptedAt: 7 });
});

test('cli parses flags and prints usage without requiring a token', async () => {
  assert.deepEqual(parseArgs(['send', '--kind', 'zalo-user', '--chat-id', 'u', '--confirm']), { command: 'send', options: { kind: 'zalo-user', 'chat-id': 'u', confirm: true } });
  const lines = [];
  await main([], { env: {}, log: (line) => lines.push(line) });
  assert.match(lines[0], /Usage/u);
  await assert.rejects(main(['whoami'], { env: {}, log: () => {} }), /ZALO_BOT_TOKEN/u);
});

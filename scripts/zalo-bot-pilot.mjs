import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { assertPilotDestinationAllowed, PILOT_DESTINATION_ALLOWLIST } from './pilot-destination-allowlist.mjs';

// Local account-validation harness for the Zalo Bot Basic pilot.
// It is a development tool, not the product notification path. It never reads
// production data and every send is gated by the deny-by-default allowlist.

export const ZALO_BOT_API_BASE = 'https://bot-api.zaloplatforms.com';
export const MAX_TEXT_LENGTH = 2000;
const SEND_KINDS = new Set(['zalo-user', 'zalo-group']);

export function resolveBotToken(env = process.env, readFile = (file) => readFileSync(file, 'utf8')) {
  const direct = String(env.ZALO_BOT_TOKEN ?? '').trim();
  if (direct) return direct;
  const file = String(env.ZALO_BOT_TOKEN_FILE ?? '').trim();
  if (file) {
    const fromFile = String(readFile(file) ?? '').trim();
    if (fromFile) return fromFile;
  }
  throw new Error('Set ZALO_BOT_TOKEN or ZALO_BOT_TOKEN_FILE. The token stays local and is never printed.');
}

export const redactToken = (value, token) => (token ? String(value ?? '').split(token).join('<redacted>') : String(value ?? ''));

export function createZaloBotClient({ token, fetchImpl = fetch, base = ZALO_BOT_API_BASE }) {
  if (!token) throw new Error('A Zalo Bot token is required.');
  const call = async (method, body = {}) => {
    let response;
    try {
      response = await fetchImpl(`${base}/bot${token}/${method}`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw new Error(`Zalo Bot ${method} request failed: ${redactToken(error instanceof Error ? error.message : error, token)}`);
    }
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok || payload?.ok !== true) {
      const detail = payload ? JSON.stringify(payload) : `HTTP ${response.status}`;
      const error = new Error(`Zalo Bot ${method} rejected: ${redactToken(detail, token)}`);
      error.httpStatus = response.status;
      error.errorCode = payload?.error_code ?? null;
      throw error;
    }
    return payload.result;
  };
  return {
    getMe: () => call('getMe'),
    getUpdates: (timeoutSeconds = 30) => call('getUpdates', { timeout: String(timeoutSeconds) }),
    getWebhookInfo: () => call('getWebhookInfo'),
    sendMessage: (chatId, text) => call('sendMessage', { chat_id: chatId, text }),
  };
}

// Reduce an update to the identifiers the pilot needs. Message text is omitted
// so that observation logs never retain student-authored content.
export function summarizeUpdate(update) {
  const items = Array.isArray(update) ? update : update ? [update] : [];
  return items.map((item) => ({
    eventName: item?.event_name ?? null,
    chatId: item?.message?.chat?.id ?? null,
    chatType: item?.message?.chat?.chat_type ?? null,
    fromId: item?.message?.from?.id ?? null,
    fromDisplayName: item?.message?.from?.display_name ?? null,
    fromIsBot: item?.message?.from?.is_bot ?? null,
    messageType: item?.message?.message_type ?? null,
    date: item?.message?.date ?? null,
  })).filter((entry) => entry.chatId);
}

export function validateSendRequest({ kind, chatId, text }) {
  if (!SEND_KINDS.has(kind)) throw new Error('--kind must be zalo-user or zalo-group.');
  if (!String(chatId ?? '').trim()) throw new Error('--chat-id is required.');
  const length = String(text ?? '').length;
  if (length < 1 || length > MAX_TEXT_LENGTH) throw new Error(`--text must be 1-${MAX_TEXT_LENGTH} characters.`);
}

export async function sendPilotMessage({ client, kind, chatId, text, confirm = false, allowlist = PILOT_DESTINATION_ALLOWLIST }) {
  validateSendRequest({ kind, chatId, text });
  assertPilotDestinationAllowed(kind, chatId, allowlist);
  if (!confirm) return { status: 'DRY_RUN', kind, chatId, length: text.length };
  const result = await client.sendMessage(String(chatId).trim(), text);
  // Acceptance by the Bot API is not proof of recipient delivery.
  return { status: 'ACCEPTED', kind, chatId, messageId: result?.message_id ?? null, acceptedAt: result?.date ?? null };
}

export async function listenForChats({ client, rounds = 1, timeoutSeconds = 30, onChat = () => {} }) {
  const seen = new Map();
  for (let round = 0; round < rounds; round += 1) {
    let result;
    try {
      result = await client.getUpdates(timeoutSeconds);
    } catch (error) {
      // An empty long-poll window can surface as a rejection; keep listening.
      if (error.httpStatus === 408 || error.errorCode === 408) continue;
      throw error;
    }
    for (const chat of summarizeUpdate(result)) {
      if (!seen.has(chat.chatId)) {
        seen.set(chat.chatId, chat);
        onChat(chat);
      }
    }
  }
  return [...seen.values()];
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    if (key === 'confirm') options.confirm = true;
    else options[key] = rest[++index];
  }
  return { command, options };
}

const USAGE = `Usage (spare/local pilot only):
  node scripts/zalo-bot-pilot.mjs whoami
  node scripts/zalo-bot-pilot.mjs listen [--rounds 10] [--timeout 30]
  node scripts/zalo-bot-pilot.mjs send --kind zalo-user|zalo-group --chat-id <id> --text "<message>" [--confirm]

Token: ZALO_BOT_TOKEN or ZALO_BOT_TOKEN_FILE. Sends require the chat id in
config/pilot-destination-allowlist.json and run as a dry run without --confirm.`;

export async function main(argv = process.argv.slice(2), { env = process.env, fetchImpl = fetch, log = console.log } = {}) {
  const { command, options } = parseArgs(argv);
  if (!command || command === 'help') {
    log(USAGE);
    return;
  }
  const token = resolveBotToken(env);
  const client = createZaloBotClient({ token, fetchImpl });
  if (command === 'whoami') {
    const me = await client.getMe();
    log(JSON.stringify({ status: 'BOT_REACHABLE', bot: me }, null, 2));
    return;
  }
  if (command === 'listen') {
    const chats = await listenForChats({
      client,
      rounds: Number(options.rounds ?? 10),
      timeoutSeconds: Number(options.timeout ?? 30),
      onChat: (chat) => log(JSON.stringify({ observedChat: chat })),
    });
    log(JSON.stringify({ status: 'LISTEN_COMPLETE', chatCount: chats.length, chats }, null, 2));
    return;
  }
  if (command === 'send') {
    const result = await sendPilotMessage({ client, kind: options.kind, chatId: options['chat-id'], text: options.text ?? '', confirm: options.confirm === true });
    log(JSON.stringify(result, null, 2));
    return;
  }
  throw new Error(`Unknown command: ${command}\n${USAGE}`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}

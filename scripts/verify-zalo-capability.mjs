import { pathToFileURL } from 'node:url';

export const ZALO_CAPABILITY_SOURCES = Object.freeze([
  Object.freeze({
    capability: 'bot-basic-plan',
    url: 'https://bot.zapps.me/',
    requiredEvidence: '50',
  }),
  Object.freeze({
    capability: 'bot-group-chat',
    url: 'https://bot.zapps.me/docs/build-bot-interaction-with-group/',
    requiredEvidence: 'chat.id',
  }),
  Object.freeze({
    capability: 'bot-send-message',
    url: 'https://docs.zaloplatforms.com/docs/BOT/apis/sendMessage',
    requiredEvidence: 'chat_id',
  }),
]);

const decodeHtml = (value) => String(value ?? '')
  .replaceAll('&quot;', '"')
  .replaceAll('&#39;', "'")
  .replaceAll('&amp;', '&')
  .replaceAll('&lt;', '<')
  .replaceAll('&gt;', '>');

const extractVisibleText = (html) => String(html ?? '')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, ' ')
  .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, ' ')
  .replace(/<[^>]*>/gu, ' ')
  .replace(/\s+/gu, ' ')
  .trim();

export function extractCapabilityEvidence(html) {
  const source = String(html ?? '');
  const title = decodeHtml(source.match(/<title[^>]*>(.*?)<\/title>/isu)?.[1] ?? '').trim();
  const description = decodeHtml(source.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["']/isu)?.[1] ?? '').trim();
  const visibleText = decodeHtml(extractVisibleText(source));
  return { title, description, text: `${title} ${description} ${visibleText}`.trim() };
}

export async function runZaloCapabilitySpike(fetchImpl = fetch, sources = ZALO_CAPABILITY_SOURCES) {
  const results = [];
  for (const source of sources) {
    try {
      const response = await fetchImpl(source.url, { redirect: 'error' });
      const html = await response.text();
      const evidence = extractCapabilityEvidence(html);
      const hasEvidence = response.ok && evidence.text.toLocaleLowerCase().includes(source.requiredEvidence.toLocaleLowerCase());
      results.push({
        ...source,
        httpStatus: response.status,
        hasEvidence,
        title: evidence.title,
        description: evidence.description,
      });
    } catch (error) {
      results.push({ ...source, httpStatus: null, hasEvidence: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return {
    checkedAt: new Date().toISOString(),
    status: results.every((result) => result.hasEvidence) ? 'PUBLIC_DOCS_VERIFIED' : 'PUBLIC_DOCS_INCOMPLETE',
    results,
    accountValidationRequired: true,
    accountValidationItems: [
      'Create a Zalo Bot Basic bot through Zalo Bot Manager and retain its token in backend-only secret storage.',
      'Invite the bot to a teacher-controlled ordinary Zalo group, complete the owner confirmation, and confirm that a group interaction exposes chat.id.',
      'Confirm that a student-initiated private bot interaction produces a usable chat identity and test whether scheduled proactive sends are accepted.',
      'Confirm the Basic plan limits for the pilot group size, private users, groups, and monthly messages.',
    ],
  };
}

export async function main() {
  const result = await runZaloCapabilitySpike();
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'PUBLIC_DOCS_VERIFIED') process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();

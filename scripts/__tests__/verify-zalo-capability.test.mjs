import assert from 'node:assert/strict';
import test from 'node:test';
import { extractCapabilityEvidence, runZaloCapabilitySpike } from '../verify-zalo-capability.mjs';

test('capability evidence extracts official page metadata', () => {
  const evidence = extractCapabilityEvidence('<title>Zalo Bot Platform</title><meta property="og:description" content="Basic plan"><main>50 users and group chat support</main>');
  assert.equal(evidence.title, 'Zalo Bot Platform');
  assert.match(evidence.text, /50 users/u);
  assert.match(evidence.text, /group chat support/u);
});

test('capability spike reports public documentation and keeps account validation separate', async () => {
  const pages = new Map([
    ['bot', '<title>Bot</title><meta property="og:description" content="Basic supports 50 users">'],
    ['group', '<title>Group</title><meta property="og:description" content="The group event includes chat.id">'],
    ['send', '<title>sendMessage</title><meta property="og:description" content="Send with chat_id">'],
  ]);
  const result = await runZaloCapabilitySpike(async (url) => ({
    ok: true,
    status: 200,
    text: async () => pages.get(url),
  }), [
    { capability: 'bot', url: 'bot', requiredEvidence: '50' },
    { capability: 'group', url: 'group', requiredEvidence: 'chat.id' },
    { capability: 'send', url: 'send', requiredEvidence: 'chat_id' },
  ]);
  assert.equal(result.status, 'PUBLIC_DOCS_VERIFIED');
  assert.equal(result.accountValidationRequired, true);
  assert.equal(result.results.length, 3);
  assert.equal(result.results.every((entry) => entry.hasEvidence), true);
});

test('capability spike fails closed when a source cannot be fetched', async () => {
  const result = await runZaloCapabilitySpike(async () => { throw new Error('network unavailable'); }, [
    { capability: 'bot', url: 'bot', requiredEvidence: '50' },
  ]);
  assert.equal(result.status, 'PUBLIC_DOCS_INCOMPLETE');
  assert.equal(result.results[0].hasEvidence, false);
  assert.match(result.results[0].error, /network unavailable/u);
});

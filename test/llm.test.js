// The Gemini fallback with a stubbed network: timeouts, 429, bad JSON and unexpected values.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { config } from '../src/config.js';
import { classify } from '../src/llm.js';

const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });
config.geminiKey = 'test';

const usage = () => ({ calls: 0, inputTokens: 0, outputTokens: 0 });
const answer = (text) => async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));

for (const [name, stub] of [
  ['timeout', async () => { throw new DOMException('timed out', 'TimeoutError'); }],
  ['429', async () => new Response('{}', { status: 429 })],
  ['bad JSON', answer('not json')],
  ['unknown intent', answer('{"intent":"refund"}')],
]) {
  test(`${name} falls back to asking again`, async () => {
    globalThis.fetch = stub;
    assert.equal(await classify('hmm', { today: '2026-12-21' }, usage()), null);
  });
}

test('odd values from the model are dropped', async () => {
  globalThis.fetch = answer('{"intent":"reattempt","day_offset":"soon","slot":"night"}');
  assert.deepEqual(await classify('hmm', { today: '2026-12-21' }, usage()), { intent: 'reattempt', day_offset: null, slot: null });
});

test('messages that look like addresses are never sent', async () => {
  let sent = 0;
  globalThis.fetch = async () => { sent += 1; return new Response('{}'); };
  await classify('Shanti Villa, Koregaon Park', { today: '2026-12-21' }, usage());
  assert.equal(sent, 0);
});

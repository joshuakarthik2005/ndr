// Restarts, lost API keys and interrupted writes.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Agent } from '../src/agent.js';
import { setup } from './helpers.js';

let t;
before(async () => { t = await setup(); });
after(() => t.close());

const writesFor = (awb) => t.mock.writes.filter((w) => w.awb === awb);
const restart = () => new Agent(t.store, { baseUrl: t.baseUrl, clock: t.agent.clock, tmsOptions: { rpm: 1000, backoffMs: 1 } });

async function hookConversation(key) {
  const { ndr } = await t.start(); // puts an NDR in the mock
  const other = { ...ndr, ndr_id: `${ndr.ndr_id}-h`, awb: `${ndr.awb}-h` };
  t.mock.addNdr(other);
  const { conversation } = await t.agent.start(other, key);
  await t.agent.receive(conversation.id, 'tomorrow evening');
  return conversation;
}

test('after a restart a test-hook chat is never written with another key', async () => {
  const c = await hookConversation('tenant-key');
  await restart().receive(c.id, 'yes');
  assert.equal(writesFor(c.awb).length, 0);
  assert.equal(c.status, 'handoff');
  assert.doesNotMatch(JSON.stringify(c), /tenant-key/);
});

test('a write interrupted by a restart is finished once', async () => {
  const { c, say } = await t.start();
  await say('tomorrow evening');
  c.writing = true; // the state saved just before the TMS call
  await restart().sweep();
  await restart().sweep();
  assert.equal(writesFor(c.awb).length, 1);
  assert.equal(c.status, 'resolved');
});

test('a human takeover stops scheduled retries', async () => {
  const { c, say } = await t.start();
  await say('tomorrow evening');
  Object.assign(c, { writing: true, human: true });
  await t.agent.sweep();
  assert.equal(writesFor(c.awb).length, 0);
});

test('two chats for one shipment cannot book twice', async () => {
  const { c, say, ndr } = await t.start();
  const { conversation: second } = await t.agent.start(ndr);
  await say('tomorrow evening');
  await t.agent.receive(second.id, 'day after tomorrow morning');
  await Promise.all([say('yes'), t.agent.receive(second.id, 'yes')]);
  assert.equal(writesFor(c.awb).length, 1);
});

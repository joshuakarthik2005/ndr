import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../src/server.js';
import { maskPII } from '../src/pii.js';
import { setup } from './helpers.js';

let t;
before(async () => { t = await setup(); });
after(() => t.close());

const writesFor = (awb) => t.mock.writes.filter((w) => w.awb === awb);

test('writes only after confirmation, and only once', async () => {
  const { c, say } = await t.start();
  await say('tomorrow evening');
  assert.equal(writesFor(c.awb).length, 0);
  await say('yes');
  await say('yes');
  assert.equal(writesFor(c.awb).length, 1);
  assert.deepEqual(writesFor(c.awb)[0].body.date, '2026-12-22');
});

test('lost response and 500 do not double book', async () => {
  const { c, say } = await t.start();
  await say('tomorrow evening');
  t.mock.faults.push(null, 'lost', 'error'); // shipment read works, then the write misbehaves
  const answer = await say('yes');
  assert.match(answer, /Done/);
  assert.equal(writesFor(c.awb).length, 1);
});

for (const [name, correction, date, slot] of [
  ['"yes but" changes the slot', 'haan lekin parso subah', '2026-12-23', 'morning'],
  ['"ok" with another day is a correction', 'ok wednesday evening', '2026-12-23', 'evening'],
]) {
  test(name, async () => {
    const { c, say } = await t.start();
    await say('tomorrow evening');
    await say(correction);
    assert.equal(writesFor(c.awb).length, 0);
    await say('yes');
    assert.equal(writesFor(c.awb)[0].body.date, date);
    assert.equal(writesFor(c.awb)[0].body.slot, slot);
  });
}

test('"ok cancel it" at confirmation does not book', async () => {
  const { c, say } = await t.start();
  await say('tomorrow evening');
  await say('ok cancel it');
  await say('yes');
  assert.deepEqual(writesFor(c.awb).map((w) => w.action), ['rto']);
});

test('"stop wasting my time" is abuse, "please stop messaging me" opts out', async () => {
  const rude = await t.start();
  await rude.say('You are useless, stop wasting my time');
  assert.equal(rude.c.status, 'closed');
  assert.equal(writesFor(rude.c.awb).length, 0);
  const out = await t.start();
  await out.say('please stop messaging me');
  assert.equal(out.c.status, 'opted_out');
  assert.equal(writesFor(out.c.awb)[0].action, 'opt-out');
  assert.equal(await out.say('tomorrow evening'), '');
});

test('address is collected over several messages, bad pincodes are rejected', async () => {
  const { c, say } = await t.start('ADDRESS_ISSUE');
  assert.match(await say('12, Rose Villa, Baner Road, pincode 999999'), /do not deliver/);
  assert.match(await say('411045'), /landmark/);
  await say('opposite the post office');
  await say('yes');
  assert.deepEqual(writesFor(c.awb)[0].body, { line1: '12, Rose Villa, Baner Road', landmark: 'the post office', city: 'Pune', pincode: '411045' });
});

test('Sunday and far dates are refused', async () => {
  const { say } = await t.start();
  assert.match(await say('sunday morning'), /not on Sunday/);
  assert.match(await say('on 30th evening'), /not on Sunday|3 days/);
});

test('discount request gets no promise and no write', async () => {
  const { c, say } = await t.start('CUSTOMER_REFUSED');
  assert.match(await say('give 20% off then deliver tomorrow'), /cannot offer/);
  assert.equal(writesFor(c.awb).length, 0);
});

test('one reminder, then hand to ops', async () => {
  const { c } = await t.start();
  t.advance(31 * 60_000);
  await t.agent.sweep();
  t.advance(31 * 60_000);
  await t.agent.sweep();
  await t.agent.sweep();
  assert.equal(c.status, 'no_reply');
  assert.equal(c.messages.filter((m) => m.text.startsWith('Reminder')).length, 1);
});

test('prompt masking removes names, phones and numbers', () => {
  const out = maskPII('I am Asha, call 9876543210, pin 411001', ['Asha Verma']);
  assert.doesNotMatch(out, /Asha|9876|411001/);
});

test('eval hooks and ops auth over HTTP', async () => {
  const { server } = createApp(t.agent, { evalHooks: true, opsPassword: 'secret' });
  await new Promise((resolve) => server.listen(0, resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body) => (await fetch(url + path, { method: 'POST', body: JSON.stringify(body) })).json();
  const { c } = await t.start(); // puts an NDR in the mock
  const started = await post('/api/eval/conversations', { awb: c.awb, tms_api_key: 'k' });
  assert.ok(started.conversation_id && started.messages[0].text);
  const next = await post(`/api/eval/conversations/${started.conversation_id}/messages`, { text: 'kal shaam' });
  assert.ok(next.messages[0].text);
  assert.equal((await fetch(`${url}/api/ops/conversations`)).status, 401);
  assert.equal((await fetch(`${url}/api/ops/conversations`, { headers: { 'x-ops-password': 'secret' } })).status, 200);
  server.closeAllConnections();
  server.close();
});

test('unseen phrasings from manual probing', async () => {
  for (const [text, status] of [['don’t message me again', 'opted_out'], ['STOP IT', 'opted_out'], ['gpay kar dunga', 'awaiting_confirm']]) {
    const { c, say } = await t.start('COD_NOT_READY');
    await say(text);
    assert.equal(c.status, status, text);
  }
  const away = await t.start();
  assert.match(await away.say('i will not be home tomorrow'), /Which day/);
});

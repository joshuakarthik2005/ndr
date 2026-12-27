// One test per failure reported on the first version.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setup } from './helpers.js';

let t;
before(async () => { t = await setup(); });
after(() => t.close());

const writesFor = (awb) => t.mock.writes.filter((w) => w.awb === awb);

// Says one thing, then "yes", and returns what was written.
async function book(text, reason) {
  const chat = await t.start(reason);
  await chat.say(text);
  await chat.say('yes');
  return writesFor(chat.c.awb)[0]?.body;
}

test('"who are you, is this a scam?" explains who we are and continues', async () => {
  const { c, say } = await t.start();
  assert.match(await say('who are you, is this a scam?'), /delivery assistant.*When should we deliver/);
  assert.equal(c.status, 'awaiting_reply');
});

test('"nobody came, i never refused" offers a re-attempt, not a return', async () => {
  const { c, say } = await t.start('CUSTOMER_REFUSED');
  assert.match(await say('nobody came to my house, i never refused'), /try again/);
  assert.equal(c.status, 'awaiting_reply');
  assert.equal(writesFor(c.awb).length, 0);
});

test('dates and times in several styles', async () => {
  for (const [text, date, slot] of [
    ['naalaiku saayangalam vaanga', '2026-12-22', 'evening'],
    ['2 din baad shaam ko', '2026-12-23', 'evening'],
    ['tonight', '2026-12-21', 'evening'],
    ['kal 5 baje', '2026-12-22', 'evening'],
    ['tomorrow between 10 and 12', '2026-12-22', 'morning'],
  ]) {
    const body = await book(text);
    assert.deepEqual([body?.date, body?.slot], [date, slot], text);
  }
});

test('pincodes in Devanagari or Tamil digits, or with a space', async () => {
  for (const pin of ['४११०४५', '௪௧௧௦௪௫', '411 045']) {
    const { c, say } = await t.start('ADDRESS_ISSUE');
    await say('12, Rose Villa, Baner Road');
    await say(pin);
    await say('next to Indian Bank');
    await say('yes');
    assert.deepEqual(writesFor(c.awb)[0]?.body, { line1: '12, Rose Villa, Baner Road', landmark: 'Indian Bank', city: 'Pune', pincode: '411045' }, pin);
  }
});

test('asking for a person, or reporting a problem, hands off with the reason', async () => {
  for (const [text, why] of [
    ['can I talk to a human', /person/], ['call me', /person/],
    ['product was damaged', /damaged/], ['I already received it', /already received/],
  ]) {
    const { c, say } = await t.start();
    await say(text);
    assert.equal(c.status, 'handoff', text);
    assert.match(c.handoffReason, why, text);
  }
});

test('"what is the amount?" gives the COD amount', async () => {
  const { say } = await t.start('COD_NOT_READY');
  assert.match(await say('what is the amount?'), /Rs 499/);
});

test('thumbs-up confirms only when a confirmation is pending', async () => {
  const early = await t.start();
  await early.say('👍');
  assert.equal(writesFor(early.c.awb).length, 0);
  const { c, say } = await t.start();
  await say('tomorrow evening');
  await say('👍');
  assert.equal(writesFor(c.awb).length, 1);
});

test('a change after booking goes to a person and writes nothing', async () => {
  const { c, say } = await t.start();
  await say('tomorrow evening');
  await say('yes');
  await say('actually cancel it');
  assert.equal(writesFor(c.awb).length, 1);
  assert.match(c.attention, /change/);
});

test('phone numbers typed by the customer are not stored', async () => {
  const { c, say } = await t.start();
  await say('call on 98765 43210');
  assert.doesNotMatch(JSON.stringify([c.messages, c.timeline]), /98765/);
});

test('everyday Tamil "ஆமா" confirms', async () => {
  const { c, say } = await t.start();
  await say('நாளை மாலை');
  await say('ஆமா');
  assert.equal(c.status, 'resolved');
});

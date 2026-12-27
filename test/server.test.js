// Console API, public route limits, security headers, polling and personal data in logs.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { log } from '../src/pii.js';
import { RateLimiter } from '../src/tms.js';
import { createApp } from '../src/server.js';
import { setup } from './helpers.js';

let t;
let url;
let app;
const ops = { 'x-ops-password': 'secret' };
before(async () => {
  t = await setup();
  app = createApp(t.agent, { opsPassword: 'secret', tmsApiKey: 'k', autoStartLimit: 3, chatLimit: 2 });
  await new Promise((resolve) => app.server.listen(0, resolve));
  url = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => {
  app.server.closeAllConnections();
  app.server.close();
  t.close();
});

test('pages and API send security headers', async () => {
  for (const path of ['/', '/health', '/nope']) {
    const res = await fetch(url + path);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/, path);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('the chat route is rate limited', async () => {
  const { c } = await t.start();
  const send = () => fetch(`${url}/api/chat/${c.id}`, { method: 'POST', body: '{"text":"hello there"}' });
  assert.deepEqual([(await send()).status, (await send()).status, (await send()).status], [200, 200, 429]);
});

test('one timeline merges our events with the TMS shipment', async () => {
  const { c, say } = await t.start();
  await say('tomorrow evening');
  await say('yes');
  t.mock.shipments.get(c.awb).timeline.push({ at: '2026-12-21T03:00:00Z', event: 'DELIVERY_FAILED', detail: 'x' });
  const body = await (await fetch(`${url}/api/ops/conversations/${c.id}/timeline`, { headers: ops })).json();
  assert.equal(body.events[0].source, 'TMS');
  assert.ok(body.events.some((e) => e.source === 'agent' && e.type === 'tms_write'));
});

test('console data carries no phone hash, account or full phone number', async () => {
  const { c } = await t.start();
  const detail = await (await fetch(`${url}/api/ops/conversations/${c.id}`, { headers: ops })).text();
  assert.doesNotMatch(detail, /phoneHash|"account"|900000000\d/);
});

test('polling reads every page, starts the newest first and respects the cap', async () => {
  for (let i = 0; i < 60; i++) {
    t.mock.addNdr({
      ndr_id: `P${i}`, awb: `POLL${i}`, brand: 'Plum', reason_code: 'ADDRESS_ISSUE', courier_remark: '',
      attempted_at: new Date(Date.UTC(2030, 0, 1, 0, i)).toISOString(), cod_amount: 1,
      customer: { name: 'A B', phone: '9111111111' }, address: { line1: '1 Road', city: 'Pune', pincode: '411001' },
    });
  }
  await app.poll();
  await app.poll();
  const auto = t.store.all().filter((c) => c.auto).map((c) => c.awb).sort();
  assert.deepEqual(auto, ['POLL57', 'POLL58', 'POLL59']);
});

test('logs mask phone numbers, pincodes and email addresses', () => {
  const lines = [];
  const real = console.log;
  console.log = (line) => lines.push(line);
  log('x', { reason: 'call 9876543210 or +91 98765 43210, pin 411045, a@b.co' });
  console.log = real;
  assert.doesNotMatch(lines[0], /98765|411045|a@b/);
});

test('background reads leave room for live chats', async () => {
  const limiter = new RateLimiter(10, 500);
  await limiter.take(true);
  await limiter.take(true);
  const blocked = await Promise.race([limiter.take(true).then(() => false), new Promise((r) => setTimeout(r, 50, true))]);
  assert.equal(blocked, true);
  await limiter.take(); // a live request still goes through
});

test('a HEAD health check from an uptime monitor succeeds', async () => {
  const res = await fetch(`${url}/health`, { method: 'HEAD' });
  assert.equal(res.status, 200);
});

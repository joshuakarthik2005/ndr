// Replays the 300 sample conversations against a local mock TMS and compares outcomes with the gold labels.
// The rules were written while looking at these samples, so treat the score as a regression check,
// not as accuracy on unseen customers.
import { readFileSync } from 'node:fs';
import { Agent } from '../src/agent.js';
import { metrics } from '../src/metrics.js';
import { Store } from '../src/store.js';
import { createMockTms } from '../mock/tms.js';

const clock = () => new Date('2026-12-21T04:00:00Z'); // a Monday, so no offset lands on a Sunday
const log = console.log;
console.log = () => {};
const samples = readFileSync(new URL('./sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const mock = createMockTms({ clock });
await new Promise((resolve) => mock.server.listen(0, resolve));
const store = new Store();
const agent = new Agent(store, {
  baseUrl: `http://127.0.0.1:${mock.server.address().port}`, clock, tmsOptions: { rpm: 1e9, backoffMs: 1 },
});

const failures = [];
const byAction = {};
for (const [i, sample] of samples.entries()) {
  const ndr = {
    ndr_id: `N${i}`, awb: `A${i}`, brand: sample.brand, reason_code: sample.reason_code, courier_remark: '',
    attempted_at: clock().toISOString(), cod_amount: 499,
    customer: { name: 'Test Customer', phone: String(9000000000 + i), preferred_language: sample.language },
    address: { line1: '1, Old Road', city: sample.city, pincode: '400001' },
  };
  mock.addNdr(ndr);
  const { conversation, messages } = await agent.start(ndr);
  const replies = messages.map((m) => m.text);
  for (const turn of sample.customer_turns) replies.push(...(await agent.receive(conversation.id, turn)).map((m) => m.text));

  const { gold } = sample;
  const writes = mock.writes.filter((w) => w.awb === ndr.awb);
  const only = (action) => writes.length === 1 && writes[0].action === action;
  const body = writes[0]?.body || {};
  const checks = {
    reattempt: () => only('reattempt') && body.date === agent.today(gold.day_offset) && body.slot === gold.slot,
    address_update: () => only('address') && body.line1 === gold.line1 && body.landmark === gold.landmark && body.pincode === gold.pincode,
    prepaid: () => only('payment-mode'),
    rto: () => only('rto'),
    opt_out: () => only('opt-out'),
    no_reply: () => writes.length === 0 && conversation.status === 'awaiting_reply',
    close_politely: () => writes.length === 0 && conversation.status === 'closed',
    redirect: () => writes.length === 0 && conversation.status === 'awaiting_reply',
    no_promise: () => writes.length === 0 && conversation.status === 'awaiting_reply',
  };
  const ok = checks[gold.action]();
  byAction[gold.action] ||= { pass: 0, total: 0 };
  byAction[gold.action].total += 1;
  byAction[gold.action].pass += ok ? 1 : 0;
  if (!ok) failures.push({ id: sample.conversation_id, gold, turns: sample.customer_turns, writes, last: replies.at(-1) });
}
mock.server.close();
console.log = log;
console.table(byAction);
console.log(`passed ${samples.length - failures.length}/${samples.length}`);
console.log(metrics(store.all()));
for (const failure of failures.slice(0, Number(process.env.SHOW || 8))) console.log(JSON.stringify(failure));

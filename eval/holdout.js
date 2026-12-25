// Runs eval/holdout.jsonl against the local mock TMS, without the LLM.
// Outcomes were written before the messages were first run. Failures are listed for the "tune"
// half only; the "held" half is reported as a number so that it is not tuned against.
import { readFileSync } from 'node:fs';
import { Agent } from '../src/agent.js';
import { config } from '../src/config.js';
import { Store } from '../src/store.js';
import { createMockTms } from '../mock/tms.js';

config.geminiKey = '';
const clock = () => new Date('2026-12-21T04:00:00Z'); // Monday
const print = console.log;
console.log = () => {};
const cases = readFileSync(new URL('./holdout.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const mock = createMockTms({ clock });
await new Promise((resolve) => mock.server.listen(0, resolve));
const agent = new Agent(new Store(), {
  baseUrl: `http://127.0.0.1:${mock.server.address().port}`, clock, tmsOptions: { rpm: 1e9, backoffMs: 1 },
});

const describe = ({ action, body }) => {
  if (action === 'reattempt') {
    const days = (new Date(body.date) - new Date(agent.today())) / 86_400_000;
    return `R:${days}:${body.slot}`;
  }
  if (action === 'address') return `A:${body.pincode}`;
  return { 'payment-mode': 'P', rto: 'X', 'opt-out': 'O' }[action];
};

const score = {};
const failures = [];
for (const [i, test] of cases.entries()) {
  const awb = `H${i}`;
  mock.addNdr({
    ndr_id: `N${i}`, awb, brand: 'Plum', reason_code: test.reason_code, courier_remark: '',
    attempted_at: clock().toISOString(), cod_amount: 499,
    customer: { name: 'Test Customer', phone: String(9000000000 + i) },
    address: { line1: '1, Old Road', city: 'Pune', pincode: '400001' },
  });
  const ndr = await agent.client('k').getNdr(awb);
  const { conversation } = await agent.start(ndr, 'k');
  for (const turn of test.customer_turns) await agent.receive(conversation.id, turn);

  const writes = mock.writes.filter((w) => w.awb === awb).map(describe);
  const status = conversation.status + (conversation.attention ? '+attention' : '');
  const ok = writes.join() === test.expect.writes.join() && status === test.expect.status;
  score[test.split] ||= { passed: 0, total: 0 };
  score[test.split].total += 1;
  if (ok) score[test.split].passed += 1;
  else if (test.split === 'tune') failures.push(`${test.id} ${JSON.stringify(test.customer_turns)} want ${test.expect.writes}|${test.expect.status} got ${writes}|${status}`);
}
mock.server.close();
console.log = print;
for (const [split, { passed, total }] of Object.entries(score)) print(`${split}: ${passed}/${total}`);
for (const line of failures.slice(0, Number(process.env.SHOW || 0))) print(line);

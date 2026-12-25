// End-to-end run against the real sandbox through the HTTP test hooks. Writes docs/sandbox-evidence.md.
// Uses a new sandbox tenant each time. API keys are never written out.
import { writeFileSync } from 'node:fs';
import { Agent } from '../src/agent.js';
import { config } from '../src/config.js';
import { createApp } from '../src/server.js';
import { Store } from '../src/store.js';

const realFetch = globalThis.fetch;
const base = config.tmsBaseUrl;
const print = console.log;
console.log = () => {}; // keep structured logs out of the report
config.geminiKey = '';

// Every TMS request is recorded. `fault` lets a scenario break one write on the way.
let records = [];
let fault = null;
globalThis.fetch = async (url, init = {}) => {
  if (!String(url).startsWith(base)) return realFetch(url, init);
  const path = String(url).slice(base.length);
  const entry = { method: init.method || 'GET', path, key: init.headers?.['idempotency-key'], body: init.body };
  records.push(entry);
  const active = entry.method === 'POST' && /shipments/.test(path) ? fault : null;
  if (active) fault = active.times > 1 ? { ...active, times: active.times - 1 } : null;
  if (active?.kind === 'fail') {
    entry.status = 'injected 500 (not sent)';
    return new Response('{"error":{"code":"INJECTED"}}', { status: 500 });
  }
  const response = await realFetch(url, init);
  entry.status = response.status;
  if (response.status === 429) entry.status = `429, retry-after ${response.headers.get('retry-after')}s`;
  if (active?.kind === 'lost') {
    entry.status = `${response.status}, response thrown away`;
    throw new Error('injected: response lost');
  }
  return response;
};

async function tenant() {
  const res = await realFetch(`${base}/v1/sandbox/tenants`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'evidence-run' }),
  });
  return (await res.json()).api_key;
}

const agent = new Agent(new Store());
const { server } = createApp(agent, { evalHooks: true });
await new Promise((resolve) => server.listen(0, resolve));
const app = `http://127.0.0.1:${server.address().port}`;
const post = async (path, body) => {
  const started = Date.now();
  const res = await realFetch(app + path, { method: 'POST', body: JSON.stringify(body) });
  return { ...(await res.json()), ms: Date.now() - started, status: res.status };
};

const out = ['# Sandbox evidence', '', `Run on ${new Date().toISOString()} with \`node eval/sandbox-run.js\` against ${base}.`,
  'Requests are the ones the app actually sent. "Injected" faults are added on our side, because the sandbox\'s own failures cannot be triggered on demand.', ''];
const block = (lines) => ['```', ...lines, '```', ''];
const requestLines = () => records.map((r) => `${r.method} ${r.path} -> ${r.status}${r.key ? `\n    Idempotency-Key: ${r.key}` : ''}${r.body ? `\n    ${r.body}` : ''}`);

const key = await tenant();
const client = agent.client(key);

async function scenario(title, reason, turns, faults = {}) {
  const ndr = await client.request('POST', '/v1/sandbox/ndr', { body: { reason_code: reason, language: 'en', customer_name: 'Evidence Customer' } });
  records = [];
  const started = await post('/api/eval/conversations', { awb: ndr.awb, tms_api_key: key });
  const chat = [`agent: ${started.messages[0].text}`];
  for (const [i, text] of turns.entries()) {
    if (faults[i]) fault = faults[i];
    const reply = await post(`/api/eval/conversations/${started.conversation_id}/messages`, { text });
    chat.push(`customer: ${text}`, ...reply.messages.map((m) => `agent: ${m.text}`));
  }
  const conversation = agent.store.get(started.conversation_id);
  const requests = requestLines();
  const shipment = await client.getShipment(ndr.awb);
  out.push(`## ${title}`, '', `AWB ${ndr.awb}. Final chat status: \`${conversation.status}\`.`, '', '**Chat**', ...block(chat),
    '**TMS requests**', ...block(requests), '**Shipment afterwards**',
    ...block([`status=${shipment.status} payment_mode=${shipment.payment_mode} opted_out=${shipment.opted_out}`,
      `next_attempt=${JSON.stringify(shipment.next_attempt)}`, ...shipment.timeline.map((e) => `${e.at} ${e.event} ${e.detail}`)]));
  print(title, '->', conversation.status);
}

await scenario('1. Reschedule', 'CUSTOMER_NOT_REACHABLE', ['tomorrow evening', 'yes']);
await scenario('2. Address change with an unserviceable pincode first', 'ADDRESS_ISSUE',
  ['12, Rose Villa, Baner Road, near SBI ATM, pincode 999999', '411045', 'yes']);
await scenario('3. Prepaid', 'COD_NOT_READY', ['pay online', 'yes']);
await scenario('4. Return to seller', 'CUSTOMER_REFUSED', ['cancel it', 'yes']);
await scenario('5. Lost response: the write lands but the reply never arrives', 'CUSTOMER_NOT_REACHABLE',
  ['tomorrow morning', 'yes'], { 1: { kind: 'lost', times: 1 } });
await scenario('6. Two failed writes (500), then success', 'CUSTOMER_NOT_REACHABLE',
  ['tomorrow morning', 'yes'], { 1: { kind: 'fail', times: 2 } });
// Last, because every sandbox test order shares one phone number: after STOP they are all silent.
await scenario('7. Opt-out', 'CUSTOMER_NOT_REACHABLE', ['STOP']);

// 429: spend a second tenant's budget, then let the client recover.
const limited = await tenant();
records = [];
for (let i = 0; i < 31; i++) await fetch(`${base}/v1/pincodes/411045`, { headers: { authorization: `Bearer ${limited}` } });
const burst = records.filter((r) => String(r.status).startsWith('429')).length;
records = [];
const before = Date.now();
await agent.client(limited).checkPincode('411045');
out.push('## 8. Rate limit (429)', '', `31 raw requests on a fresh key drew ${burst} 429 response(s). The client's next call waited and succeeded after ${Math.round((Date.now() - before) / 1000)} s:`, '', ...block(requestLines()));
print('429 ->', burst);

// Response time of the test hooks with 20 conversations at once, on a fresh key.
const load = await tenant();
const listed = await (await realFetch(`${base}/v1/ndr?status=open&per_page=50`, { headers: { authorization: `Bearer ${load}` } })).json();
const events = listed.data.slice(0, 20);
records = [];
const stats = (name, list) => {
  const sorted = list.map((r) => r.ms).sort((a, b) => a - b);
  return `| ${name} | ${sorted.length} | ${(sorted[0] / 1000).toFixed(1)} | ${(sorted[Math.floor(sorted.length / 2)] / 1000).toFixed(1)} | ${(sorted.at(-1) / 1000).toFixed(1)} | ${list.filter((r) => r.status !== 200).length} |`;
};
const starts = await Promise.all(events.map((e) => post('/api/eval/conversations', { awb: e.awb, tms_api_key: load })));
const say = (text) => Promise.all(starts.map((s) => post(`/api/eval/conversations/${s.conversation_id}/messages`, { text })));
const first = await say('tomorrow evening');
const confirm = await say('yes');
const statuses = {};
for (const s of starts) {
  const { status } = agent.store.get(s.conversation_id);
  statuses[status] = (statuses[status] || 0) + 1;
}
out.push('## 9. Test hook response time, 20 conversations in parallel', '',
  `One API key, client limited to ${config.tmsRpm} TMS requests a minute. All 20 send each step at the same moment.`, '',
  '| Step | Requests | Fastest s | Median s | Slowest s | Errors |', '|---|---|---|---|---|---|',
  stats('start', starts), stats('message (no write)', first), stats('confirm (write)', confirm), '',
  `Final chat statuses: \`${JSON.stringify(statuses)}\`. TMS requests sent: ${records.length}.`, '');
print('load', statuses, records.length);

server.close();
writeFileSync(new URL('../docs/sandbox-evidence.md', import.meta.url), `${out.join('\n')}\n`);
process.exit(0);

import { Agent } from '../src/agent.js';
import { Store } from '../src/store.js';
import { createMockTms } from '../mock/tms.js';

export const MONDAY = new Date('2026-12-21T04:00:00Z'); // 09:30 IST

export async function setup() {
  let now = MONDAY.getTime();
  const clock = () => new Date(now);
  const mock = createMockTms({ clock });
  await new Promise((resolve) => mock.server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${mock.server.address().port}`;
  const store = new Store();
  const agent = new Agent(store, { baseUrl, clock, tmsOptions: { rpm: 1000, backoffMs: 1 } });
  let count = 0;

  async function start(reason = 'CUSTOMER_NOT_REACHABLE', language = null) {
    count += 1;
    const ndr = {
      ndr_id: `N${count}`, awb: `AWB${count}`, brand: 'Plum', reason_code: reason, courier_remark: 'test',
      attempted_at: clock().toISOString(), cod_amount: 499,
      customer: { name: 'Asha Verma', phone: `900000000${count}`, preferred_language: language },
      address: { line1: '1, Old Road', city: 'Pune', pincode: '411001' },
    };
    mock.addNdr(ndr);
    const { conversation } = await agent.start(ndr);
    const say = async (text) => (await agent.receive(conversation.id, text)).map((m) => m.text).join(' ');
    return { c: conversation, say, ndr };
  }

  return {
    agent, store, mock, baseUrl, start,
    advance: (ms) => { now += ms; },
    close: () => { mock.server.closeAllConnections(); mock.server.close(); },
  };
}

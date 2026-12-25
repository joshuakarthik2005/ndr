// Local stand-in for the sandbox, copying the response shapes observed on 24 Dec 2026.
// Faults can be injected: a 500, or a write that succeeds but whose response is lost.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

export function createMockTms({ clock = () => new Date(), failRate = 0 } = {}) {
  const ndrs = new Map();
  const shipments = new Map();
  const seen = new Map(); // idempotency key -> stored response
  const faults = []; // queued: 'error' | 'lost'
  const writes = [];

  function addNdr(ndr) {
    ndrs.set(ndr.awb, { ...ndr, status: 'open' });
    shipments.set(ndr.awb, {
      awb: ndr.awb, brand: ndr.brand, status: 'NDR', payment_mode: 'COD', address: ndr.address,
      next_attempt: null, payment_link: null, opted_out: false, timeline: [],
    });
  }

  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const url = new URL(req.url, 'http://mock');
    const json = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const fail = (status, code) => json(status, { error: { code, message: code } });
    const fault = faults.shift() || (Math.random() < failRate ? (Math.random() < 0.5 ? 'error' : 'lost') : null);
    if (fault === 'error') return fail(500, 'RANDOM');

    const [, , resource, id, action] = url.pathname.split('/');
    if (resource === 'pincodes') {
      const valid = /^\d{6}$/.test(id);
      return json(200, { pincode: id, valid, serviceable: valid && id !== '999999' });
    }
    if (resource === 'ndr') {
      const awb = url.searchParams.get('awb');
      if (awb) return json(200, { data: ndrs.has(awb) ? [ndrs.get(awb)] : [], next_page: null });
      const page = Number(url.searchParams.get('page') || 1);
      const size = Number(url.searchParams.get('per_page') || 50);
      const open = [...ndrs.values()].filter((n) => n.status === (url.searchParams.get('status') || 'open'));
      return json(200, { data: open.slice((page - 1) * size, page * size), page, next_page: page * size < open.length ? page + 1 : null });
    }
    const shipment = shipments.get(id);
    if (!shipment) return fail(404, 'NOT_FOUND');
    if (req.method === 'GET') return json(200, shipment);

    const key = req.headers['idempotency-key'];
    let response = key && seen.get(key);
    if (!response) {
      if (action === 'reattempt') {
        const ist = (days) => new Date(clock().getTime() + (330 + days * 1440) * 60_000).toISOString().slice(0, 10);
        if (shipment.opted_out) return fail(409, 'OPTED_OUT');
        if (body.date < ist(0) || body.date > ist(3) || new Date(body.date).getUTCDay() === 0) return fail(422, 'BAD_DATE');
        shipment.status = 'REATTEMPT_SCHEDULED';
        shipment.next_attempt = { date: body.date, slot: body.slot };
      } else if (action === 'address') {
        if (body.pincode === '999999') return fail(422, 'NOT_SERVICEABLE');
        shipment.address = body;
      } else if (action === 'payment-mode') {
        shipment.payment_mode = 'PREPAID_PENDING';
        shipment.payment_link = `https://pay.dellivery.example/${id}`;
      } else if (action === 'rto') shipment.status = 'RTO_CONFIRMED';
      else if (action === 'opt-out') shipment.opted_out = true;
      writes.push({ awb: id, action, body });
      response = structuredClone(shipment);
      if (key) seen.set(key, response);
    }
    if (fault === 'lost') return req.socket.destroy(); // applied, but the caller never hears back
    json(200, response);
  });

  return { server, addNdr, faults, writes, shipments };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mock = createMockTms({ failRate: 0.1 });
  mock.addNdr({
    ndr_id: 'NDRDEMO1', awb: 'DLVDEMO1', brand: 'Plum', reason_code: 'CUSTOMER_NOT_REACHABLE', courier_remark: 'no answer',
    attempted_at: new Date().toISOString(), cod_amount: 499, customer: { name: 'Demo Customer', phone: '9000000000' },
    address: { line1: '1, Demo Road', city: 'Pune', pincode: '411001' },
  });
  mock.server.listen(4000, () => console.log('mock TMS on http://localhost:4000'));
}

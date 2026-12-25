import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { Agent } from './agent.js';
import { config } from './config.js';
import { metrics } from './metrics.js';
import { log } from './pii.js';
import { Store } from './store.js';

const digest = (value) => createHash('sha256').update(String(value)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw Object.assign(new Error('body too large'), { status: 413 });
  }
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw Object.assign(new Error('invalid JSON'), { status: 400 });
  }
}

const page = (name) => readFile(new URL(`../public/${name}`, import.meta.url));
const publicView = (c) => {
  const { phoneHash, draft, pending, ...rest } = c;
  return rest;
};

export function createApp(agent, options = config) {
  const { store } = agent;
  const startedNdrs = () => new Set(store.all().map((c) => c.ndrId));

  async function startForNdr(ndr) {
    if (!ndr || startedNdrs().has(ndr.ndr_id)) return null;
    return agent.start(ndr);
  }

  async function poll() {
    if (!options.tmsApiKey) return;
    const room = options.autoStartLimit - store.all().filter((c) => c.auto).length;
    if (room <= 0) return;
    const events = await agent.client(options.tmsApiKey).listNdr({ maxPages: 2 });
    events.sort((a, b) => b.attempted_at.localeCompare(a.attempted_at));
    const known = startedNdrs();
    for (const ndr of events.filter((e) => !known.has(e.ndr_id)).slice(0, room)) {
      const { conversation } = await agent.start(ndr);
      conversation.auto = true;
      await store.save(conversation);
    }
  }

  const routes = [
    ['GET', /^\/health$/, async () => [200, { ok: true }]],

    // Test hooks used by the automated evaluation.
    ['POST', /^\/api\/eval\/conversations$/, async (req) => {
      if (!options.evalHooks) return [404, { error: 'not found' }];
      const { awb, tms_api_key: key } = await readJson(req);
      if (!awb || !key) return [400, { error: 'awb and tms_api_key are required' }];
      const ndr = await agent.client(key).getNdr(awb);
      if (!ndr) return [404, { error: 'no NDR for this AWB' }];
      const { conversation, messages } = await agent.start(ndr, key);
      return [200, { conversation_id: conversation.id, messages }];
    }],
    ['POST', /^\/api\/eval\/conversations\/([\w-]+)\/messages$/, async (req, id) => {
      if (!options.evalHooks) return [404, { error: 'not found' }];
      const { text } = await readJson(req);
      if (typeof text !== 'string') return [400, { error: 'text is required' }];
      const messages = await agent.receive(id, text.slice(0, 1000));
      return messages ? [200, { messages }] : [404, { error: 'no such conversation' }];
    }],

    // Customer chat: the random conversation id in the link is the credential.
    ['GET', /^\/api\/chat\/([\w-]+)$/, async (req, id) => {
      const c = store.get(id);
      return c ? [200, { brand: c.brand, awb: c.awb, messages: c.messages }] : [404, { error: 'not found' }];
    }],
    ['POST', /^\/api\/chat\/([\w-]+)$/, async (req, id) => {
      const { text } = await readJson(req);
      if (typeof text !== 'string' || !text.trim()) return [400, { error: 'text is required' }];
      const messages = await agent.receive(id, text.slice(0, 1000));
      return messages ? [200, { messages }] : [404, { error: 'not found' }];
    }],

    // TMS webhook. The body is only a hint: we re-read the NDR from the TMS with our own key.
    ['POST', /^\/api\/webhooks\/tms$/, async (req) => {
      const body = await readJson(req);
      const awb = body.awb || body.data?.awb || body.ndr?.awb;
      if (awb && options.tmsApiKey) {
        agent.client(options.tmsApiKey).getNdr(awb).then(startForNdr)
          .catch((error) => log('webhook.failed', { reason: error.message }));
      }
      return [202, { accepted: true }];
    }],

    // Ops console (password protected).
    ['GET', /^\/api\/ops\/conversations$/, async () => [200, {
      metrics: metrics(store.all()),
      conversations: store.all()
        .map(({ id, awb, brand, reason, status, language, human, createdAt }) =>
          ({ id, awb, brand, reason, status, language, human, createdAt }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    }], true],
    ['GET', /^\/api\/ops\/conversations\/([\w-]+)$/, async (req, id) => {
      const c = store.get(id);
      return c ? [200, publicView(c)] : [404, { error: 'not found' }];
    }, true],
    ['POST', /^\/api\/ops\/conversations\/([\w-]+)\/(takeover|release|message)$/, async (req, id, action) => {
      const c = store.get(id);
      if (!c) return [404, { error: 'not found' }];
      const { text } = await readJson(req);
      return agent.locked(id, async () => {
        if (action === 'message') {
          if (c.status === 'opted_out') return [409, { error: 'customer opted out' }];
          if (!c.human) return [409, { error: 'take over first' }];
          if (!text?.trim()) return [400, { error: 'text is required' }];
          c.messages.push({ from: 'ops', text, at: agent.clock().toISOString() });
          agent.event(c, 'ops_message', text);
        } else {
          c.human = action === 'takeover';
          agent.event(c, action, 'ops console');
        }
        await store.save(c);
        return [200, { ok: true }];
      });
    }, true],
    ['POST', /^\/api\/ops\/start$/, async (req) => {
      const { reason, language } = await readJson(req);
      if (!options.tmsApiKey) return [409, { error: 'TMS_API_KEY is not set' }];
      const tms = agent.client(options.tmsApiKey);
      const ndr = await tms.request('POST', '/v1/sandbox/ndr', {
        body: { reason_code: reason, language, customer_name: 'Demo Customer' },
      });
      const { conversation } = await agent.start(ndr);
      return [200, { id: conversation.id }];
    }, true],
    ['POST', /^\/api\/ops\/sweep$/, async () => {
      await agent.sweep();
      return [200, { ok: true }];
    }, true],
  ];

  const server = createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && (pathname === '/' || pathname === '/console')) return send(res, 200, await page('console.html'), 'text/html');
      if (req.method === 'GET' && pathname.startsWith('/chat/')) return send(res, 200, await page('chat.html'), 'text/html');
      for (const [method, pattern, handler, needsOps] of routes) {
        const match = req.method === method && pathname.match(pattern);
        if (!match) continue;
        if (needsOps && !(options.opsPassword && same(req.headers['x-ops-password'] || '', options.opsPassword))) {
          return send(res, 401, { error: 'wrong password' });
        }
        const [status, body] = await handler(req, ...match.slice(1));
        return send(res, status, body);
      }
      send(res, 404, { error: 'not found' });
    } catch (error) {
      log('request.failed', { path: req.url.split('?')[0], reason: error.message });
      send(res, error.status >= 400 && error.status < 500 ? error.status : 502, { error: 'request failed' });
    }
  });

  return { server, poll };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const store = await new Store({
    databaseUrl: config.databaseUrl,
    file: new URL('../data/state.json', import.meta.url),
  }).init();
  const agent = new Agent(store);
  const { server, poll } = createApp(agent);
  server.listen(config.port, () => log('server.started', { port: String(config.port) }));
  const safely = (name, task) => () => task().catch((error) => log(`${name}.failed`, { reason: error.message }));
  setInterval(safely('sweep', () => agent.sweep()), 30_000);
  if (config.pollMs) {
    setInterval(safely('poll', poll), config.pollMs);
    safely('poll', poll)();
  }
  if (config.publicUrl && config.tmsApiKey) {
    safely('webhook', () => agent.client(config.tmsApiKey).registerWebhook(`${config.publicUrl}/api/webhooks/tms`))();
  }
}

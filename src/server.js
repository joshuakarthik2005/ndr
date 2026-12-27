import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { Agent } from './agent.js';
import { allBrands, config } from './config.js';
import { createLimiter } from './limit.js';
import { metrics } from './metrics.js';
import { log } from './pii.js';
import { Store } from './store.js';

const digest = (value) => createHash('sha256').update(String(value)).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
};
const ASSETS = { 'app.css': 'text/css', 'console.js': 'text/javascript', 'chat.js': 'text/javascript' };

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 100_000) throw Object.assign(new Error('body too large'), { status: 413 });
  }
  try {
    const body = raw ? JSON.parse(raw) : {};
    return body && typeof body === 'object' ? body : {};
  } catch {
    throw Object.assign(new Error('invalid JSON'), { status: 400 });
  }
}

const page = (name) => readFile(new URL(`../public/${name}`, import.meta.url));
const publicView = (c) => {
  const { phoneHash, account, draft, pending, ...rest } = c;
  return { ...rest, attentionReason: attentionReason(c) };
};

// Why a person should look at this chat, or null.
function attentionReason(c) {
  if (c.handled) return null;
  if (c.retryWrite || c.retryOptOut) return 'TMS write failed, retrying';
  if (c.attention) return c.attention;
  if (c.status === 'handoff') return c.handoffReason || 'handed to the desk';
  if (c.status === 'no_reply') return 'no reply after the reminder';
  return null;
}

const listRow = (c) => ({
  id: c.id, awb: c.awb, brand: c.brand, reason: c.reason, status: c.status, language: c.language,
  human: c.human, createdAt: c.createdAt, attentionReason: attentionReason(c),
  lastMessage: c.messages.at(-1)?.text.slice(0, 80) || '',
  lastMessageAt: c.messages.at(-1)?.at || c.createdAt,
  waiting: ['handoff', 'no_reply'].includes(c.status) || Boolean(attentionReason(c)),
});

// Render (and most proxies) append the real client address to this header.
const clientIp = (req) => req.headers['x-forwarded-for']?.split(',').at(-1).trim() || req.socket.remoteAddress;

export function createApp(agent, options = config) {
  const { store } = agent;
  const startedNdrs = () => new Set(store.all().map((c) => c.ndrId));
  const chatLimit = createLimiter(options.chatLimit || 30);
  const webhookLimit = createLimiter(options.webhookLimit || 60);
  const loginLimit = createLimiter(10);
  const tooMany = [429, { error: 'too many requests, try again in a minute' }];
  let polling = false;

  async function startForNdr(ndr) {
    if (!ndr || startedNdrs().has(ndr.ndr_id)) return null;
    return agent.start(ndr);
  }

  // Reads every open failure and starts the newest ones first, up to the configured cap.
  async function poll() {
    const room = () => options.autoStartLimit - store.all().filter((c) => c.auto).length;
    if (!options.tmsApiKey || polling || room() <= 0) return;
    polling = true;
    try {
      const events = await agent.client(options.tmsApiKey).listNdr({ background: true });
      events.sort((a, b) => b.attempted_at.localeCompare(a.attempted_at));
      for (const ndr of events) {
        if (room() <= 0) break;
        const started = await startForNdr(ndr);
        if (!started) continue;
        started.conversation.auto = true;
        await store.save(started.conversation);
      }
    } finally {
      polling = false;
    }
  }

  const routes = [
    ['GET', /^\/health$/, async () => [200, { ok: true, storage: store.db ? 'postgres' : 'file' }]],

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
      if (!c) return [404, { error: 'not found' }];
      const { brand, awb, language, status, human, messages } = c;
      return [200, { brand, awb, language, status, human, messages }];
    }],
    ['POST', /^\/api\/chat\/([\w-]+)$/, async (req, id) => {
      if (!chatLimit(id) || !chatLimit(clientIp(req))) return tooMany;
      const { text } = await readJson(req);
      if (typeof text !== 'string' || !text.trim()) return [400, { error: 'text is required' }];
      const messages = await agent.receive(id, text.slice(0, 1000));
      return messages ? [200, { messages }] : [404, { error: 'not found' }];
    }],

    // TMS webhook. The body is only a hint: we re-read the NDR from the TMS with our own key.
    ['POST', /^\/api\/webhooks\/tms$/, async (req) => {
      if (!webhookLimit('all')) return tooMany;
      const body = await readJson(req);
      const awb = body.awb || body.data?.awb || body.ndr?.awb;
      if (typeof awb === 'string' && awb.length <= 40 && options.tmsApiKey) {
        agent.client(options.tmsApiKey).getNdr(awb, { background: true }).then(startForNdr)
          .catch((error) => log('webhook.failed', { reason: error.message }));
      }
      return [202, { accepted: true }];
    }],

    // Ops console (password protected).
    ['GET', /^\/api\/ops\/conversations$/, async () => [200, {
      metrics: metrics(store.all()),
      conversations: store.all().map(listRow).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    }], true],
    ['GET', /^\/api\/ops\/brands$/, async () => [200, { brands: allBrands() }], true],
    // One timeline per shipment: our events from every chat about it, plus the TMS's own.
    ['GET', /^\/api\/ops\/conversations\/([\w-]+)\/timeline$/, async (req, id) => {
      const c = store.get(id);
      if (!c) return [404, { error: 'not found' }];
      const events = store.all()
        .filter((other) => other.awb === c.awb && other.account === c.account)
        .flatMap((other) => other.timeline.map((e) => ({ at: e.at, source: 'agent', type: e.type, detail: e.detail })));
      let tmsError = null;
      try {
        const shipment = await agent.tms(c).getShipment(c.awb);
        events.push(...(shipment.timeline || []).map((e) => ({ at: e.at, source: 'TMS', type: e.event, detail: e.detail })));
      } catch (error) {
        tmsError = 'TMS timeline is not available right now';
        log('timeline.failed', { awb: c.awb, reason: error.message });
      }
      return [200, { events: events.sort((a, b) => a.at.localeCompare(b.at)), tmsError }];
    }, true],
    ['GET', /^\/api\/ops\/conversations\/([\w-]+)$/, async (req, id) => {
      const c = store.get(id);
      return c ? [200, publicView(c)] : [404, { error: 'not found' }];
    }, true],
    ['POST', /^\/api\/ops\/conversations\/([\w-]+)\/(takeover|release|message|handled)$/, async (req, id, action) => {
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
        } else if (action === 'handled') {
          c.handled = true;
          c.attention = null;
          agent.event(c, 'handled', 'marked as handled in the ops console');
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
      const { conversation, messages } = await agent.start(ndr);
      conversation.demo = true;
      await store.save(conversation);
      return [200, { id: conversation.id, optedOut: messages.length === 0 }];
    }, true],
    // Every sandbox test order has the same phone number, so one STOP would silence all later test NDRs.
    // This works only for chats created by the test button above, never for a real customer.
    ['POST', /^\/api\/ops\/conversations\/([\w-]+)\/reset-test-customer$/, async (req, id) => {
      const c = store.get(id);
      if (!c?.demo) return [409, { error: 'only for test chats' }];
      await store.removeOptOut(c.phoneHash);
      agent.event(c, 'test_opt_out_reset', 'ops console reset the sandbox test customer');
      await store.save(c);
      return [200, { ok: true }];
    }, true],
    ['POST', /^\/api\/ops\/sweep$/, async () => {
      await agent.sweep();
      return [200, { ok: true }];
    }, true],
  ];

  const server = createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      const asset = req.method === 'GET' && ASSETS[pathname.slice(1)];
      if (asset) return send(res, 200, await page(pathname.slice(1)), asset);
      if (req.method === 'GET' && (pathname === '/' || pathname === '/console')) return send(res, 200, await page('console.html'), 'text/html');
      if (req.method === 'GET' && pathname.startsWith('/chat/')) return send(res, 200, await page('chat.html'), 'text/html');
      // Uptime monitors send HEAD. Answer it like GET; Node leaves out the body.
      const verb = req.method === 'HEAD' ? 'GET' : req.method;
      for (const [method, pattern, handler, needsOps] of routes) {
        const match = verb === method && pathname.match(pattern);
        if (!match) continue;
        if (needsOps && !(options.opsPassword && same(req.headers['x-ops-password'] || '', options.opsPassword))) {
          // Only wrong guesses count against the limit.
          if (!loginLimit(clientIp(req))) return send(res, ...tooMany);
          return send(res, 401, { error: 'wrong password' });
        }
        const [status, body] = await handler(req, ...match.slice(1));
        return send(res, status, body);
      }
      send(res, 404, { error: 'not found' });
    } catch (error) {
      // Chat ids are credentials, so they are kept out of the logs.
      log('request.failed', { path: req.url.split('?')[0].replace(/[0-9a-f-]{36}/g, ':id'), reason: error.message });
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
  // Free hosting sleeps without traffic, which would stop reminders and polling.
  if (config.publicUrl) setInterval(safely('keepawake', () => fetch(`${config.publicUrl}/health`)), 10 * 60_000);
  if (config.publicUrl && config.tmsApiKey) {
    safely('webhook', () => agent.client(config.tmsApiKey).registerWebhook(`${config.publicUrl}/api/webhooks/tms`))();
  }
}

// TMS client: rate limit, retries with backoff, pagination and idempotent writes.
import { createHash } from 'node:crypto';
import { log } from './pii.js';

export class TmsError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status; // 0 means the response never arrived
    this.code = code;
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Sliding window: at most `limit` requests in any `windowMs`.
export class RateLimiter {
  constructor(limit, windowMs = 60_000) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.sent = [];
  }

  async take() {
    for (;;) {
      const now = Date.now();
      this.sent = this.sent.filter((t) => now - t < this.windowMs);
      if (this.sent.length < this.limit) {
        this.sent.push(now);
        return;
      }
      await wait(this.sent[0] + this.windowMs - now + 5);
    }
  }
}

// The same intent always produces the same key, so a retry after a lost response is deduplicated.
// The payload is part of the key: the sandbox replays the first response for a reused key,
// even when the body is different.
export function idempotencyKey(awb, ndrId, action, payload) {
  const hash = createHash('sha256').update(JSON.stringify([ndrId, payload])).digest('hex').slice(0, 20);
  return `${awb}-${action}-${hash}`;
}

const PATHS = { reattempt: 'reattempt', address_update: 'address', prepaid: 'payment-mode', rto: 'rto', opt_out: 'opt-out' };

export class TmsClient {
  constructor({ baseUrl, apiKey, rpm = 28, attempts = 6, backoffMs = 300, timeoutMs = 10_000 }) {
    Object.assign(this, { baseUrl: baseUrl.replace(/\/$/, ''), apiKey, attempts, backoffMs, timeoutMs });
    this.limiter = new RateLimiter(rpm);
  }

  async request(method, path, { body, key } = {}) {
    let lastError;
    for (let attempt = 0; attempt < this.attempts; attempt++) {
      await this.limiter.take();
      let delay = Math.min(this.backoffMs * 2 ** attempt, 5000) * (0.5 + Math.random() / 2);
      try {
        const response = await fetch(this.baseUrl + path, {
          method,
          headers: {
            authorization: `Bearer ${this.apiKey}`,
            ...(body && { 'content-type': 'application/json' }),
            ...(key && { 'idempotency-key': key }),
          },
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const data = await response.json().catch(() => null);
        if (response.ok && data) return data;
        const error = new TmsError(response.status, data?.error?.code, data?.error?.message || `TMS ${response.status}`);
        if (response.status === 429) delay = Number(response.headers.get('retry-after') || 2) * 1000;
        else if (response.status < 500 && !response.ok) throw error; // our mistake: retrying will not help
        lastError = error;
      } catch (error) {
        if (error instanceof TmsError) throw error;
        lastError = new TmsError(0, 'NETWORK', error.message);
      }
      log('tms.retry', { method, path, attempt: attempt + 1, reason: lastError.message });
      if (attempt < this.attempts - 1) await wait(delay);
    }
    throw lastError;
  }

  async listNdr({ status = 'open', maxPages = 100, perPage = 50 } = {}) {
    const events = [];
    for (let page = 1, count = 0; page && count < maxPages; count++) {
      const result = await this.request('GET', `/v1/ndr?status=${status}&page=${page}&per_page=${perPage}`);
      events.push(...result.data);
      page = result.next_page;
    }
    return events;
  }

  async getNdr(awb) {
    const result = await this.request('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    return result.data[0] || null;
  }

  getShipment(awb) {
    return this.request('GET', `/v1/shipments/${encodeURIComponent(awb)}`);
  }

  checkPincode(pincode) {
    return this.request('GET', `/v1/pincodes/${pincode}`);
  }

  write(awb, ndrId, action, payload) {
    return this.request('POST', `/v1/shipments/${encodeURIComponent(awb)}/${PATHS[action]}`, {
      body: payload,
      key: idempotencyKey(awb, ndrId, action, payload),
    });
  }

  registerWebhook(url) {
    return this.request('POST', '/v1/webhooks', { body: { url } });
  }
}

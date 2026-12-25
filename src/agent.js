// The conversation state machine.
//   awaiting_reply -> awaiting_confirm -> resolved | rto
//   also: opted_out, closed (abuse), handoff (needs a human), no_reply (handed to ops)
// Rule: the TMS is written only after the customer confirms (opt-out is immediate).
import { createHash, randomUUID } from 'node:crypto';
import { brandConfig, config } from './config.js';
import { classify } from './llm.js';
import * as nlu from './nlu.js';
import { log, maskPhone } from './pii.js';
import { reply } from './replies.js';
import { TmsClient, TmsError } from './tms.js';

const FINAL = ['resolved', 'rto', 'opted_out', 'closed'];
// Opt-outs are scoped to the TMS account, so one sandbox tenant cannot silence another.
const phoneHash = (phone, account) => createHash('sha256').update(`${account}:${phone}`).digest('hex');

export class Agent {
  constructor(store, { baseUrl = config.tmsBaseUrl, clock = () => new Date(), tmsOptions = {} } = {}) {
    Object.assign(this, { store, baseUrl, clock, tmsOptions });
    this.clients = new Map(); // one client, and so one rate limiter, per API key
    this.keys = new Map(); // conversation id -> API key; never saved to the database
    this.locks = new Map();
  }

  today(plusDays = 0) {
    // IST is UTC+5:30
    return new Date(this.clock().getTime() + (330 + plusDays * 1440) * 60_000).toISOString().slice(0, 10);
  }

  client(apiKey) {
    if (!this.clients.has(apiKey)) {
      this.clients.set(apiKey, new TmsClient({ baseUrl: this.baseUrl, apiKey, rpm: config.tmsRpm, ...this.tmsOptions }));
    }
    return this.clients.get(apiKey);
  }

  tms(conversation) {
    return this.client(this.keys.get(conversation.id) || config.tmsApiKey);
  }

  // Messages for one conversation are handled strictly one after another.
  locked(id, task) {
    const next = (this.locks.get(id) || Promise.resolve()).then(task, task);
    this.locks.set(id, next.catch(() => {}));
    return next;
  }

  event(c, type, detail) {
    c.timeline.push({ at: this.clock().toISOString(), type, detail });
  }

  say(c, key, values, extra = '') {
    const text = reply(c.language, key, values) + extra;
    c.messages.push({ from: 'agent', text, at: this.clock().toISOString() });
    this.event(c, 'agent_message', text);
    return { text };
  }

  async start(ndr, apiKey) {
    const brand = brandConfig(ndr.brand);
    const preferred = ndr.customer.preferred_language || 'en';
    const now = this.clock().toISOString();
    const c = {
      id: randomUUID(),
      awb: ndr.awb,
      ndrId: ndr.ndr_id,
      brand: ndr.brand,
      reason: ndr.reason_code,
      attemptedAt: ndr.attempted_at,
      amount: ndr.cod_amount,
      city: ndr.address.city,
      customerName: ndr.customer.name,
      phoneMasked: maskPhone(ndr.customer.phone),
      phoneHash: phoneHash(ndr.customer.phone, apiKey || config.tmsApiKey),
      language: brand.languages.includes(preferred) ? preferred : 'en',
      status: 'awaiting_reply',
      createdAt: now,
      lastAgentAt: now,
      reminded: false,
      contacted: false,
      human: false,
      draft: {},
      messages: [],
      timeline: [],
      usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
    };
    if (apiKey) this.keys.set(c.id, apiKey);
    this.event(c, 'ndr_received', `${ndr.reason_code}: ${ndr.courier_remark}`);
    if (this.store.optOuts.has(c.phoneHash)) {
      c.status = 'opted_out';
      this.event(c, 'not_contacted', 'customer opted out earlier');
      await this.store.save(c);
      return { conversation: c, messages: [] };
    }
    const values = { name: c.customerName.split(' ')[0], brand: c.brand, awb: c.awb, amount: c.amount };
    const greeting = brand.tone === 'formal' || brand.tone === 'friendly' ? `${reply(c.language, 'greet', values)} ` : '';
    const text = `${greeting}${reply(c.language, `open_${c.reason}`, values)} ${reply(c.language, 'footer')}`;
    c.messages.push({ from: 'agent', text, at: now });
    c.contacted = true;
    this.event(c, 'agent_message', text);
    await this.store.save(c);
    return { conversation: c, messages: [{ text }] };
  }

  receive(id, text) {
    return this.locked(id, async () => {
      const c = this.store.get(id);
      if (!c) return null;
      c.messages.push({ from: 'customer', text, at: this.clock().toISOString() });
      this.event(c, 'customer_message', text);
      const messages = await this.decide(c, text.trim().replace(/’/g, "'"));
      if (messages.length) c.lastAgentAt = this.clock().toISOString();
      await this.store.save(c);
      return messages;
    });
  }

  async decide(c, text) {
    c.language = this.pickLanguage(c, text);
    if (nlu.isStop(text)) return this.optOut(c);
    if (c.status === 'opted_out') return []; // never message an opted-out customer again
    if (c.human) return []; // a person is handling this chat
    if (FINAL.includes(c.status) || c.status === 'handoff') return [this.say(c, 'closed')];
    if (c.status === 'no_reply') c.status = 'awaiting_reply'; // a late reply is still useful

    if (c.status === 'awaiting_confirm') {
      if (this.isPlainYes(c, text)) return this.execute(c);
      if (nlu.isNo(text)) {
        c.pending = null;
        c.draft = {};
        c.status = 'awaiting_reply';
        // "no, tomorrow evening" carries the correction in the same message
        if (text.split(/\s+/).length < 3) return [this.say(c, 'retry')];
      }
    }

    const found = await this.understand(c, text);
    switch (found.intent) {
      case 'abuse':
        c.status = 'closed';
        this.event(c, 'closed', 'abusive message; ended politely, no TMS write');
        return [this.say(c, 'abuse')];
      case 'promise_request':
        return [this.say(c, 'no_promise')];
      case 'off_topic':
        return [this.say(c, 'off_topic', {}, ` ${reply(c.language, `open_${c.reason}`, { amount: c.amount })}`)];
      case 'rto':
        return [this.propose(c, 'rto', { reason: c.reason === 'CUSTOMER_REFUSED' ? 'customer refused' : 'customer cancelled' })];
      case 'prepaid':
        return [this.propose(c, 'prepaid', { mode: 'prepaid' })];
      case 'address':
        return this.address(c, text);
      case 'reattempt':
        return [this.schedule(c, found)];
      default:
        c.unclear = (c.unclear || 0) + 1;
        if (c.unclear >= 3) {
          c.status = 'handoff';
          this.event(c, 'handoff', 'could not understand the customer three times');
          return [this.say(c, 'handoff')];
        }
        return [this.say(c, c.status === 'awaiting_confirm' ? `confirm_${c.pending.action}` : 'clarify', c.pending?.values)];
    }
  }

  // "haan, lekin shaam ko" or "ok cancel it" is a correction, not a confirmation.
  isPlainYes(c, text) {
    if (!nlu.isYes(text) || nlu.hedges(text) || nlu.wantsReturn(text)) return false;
    const { action, payload } = c.pending;
    const day = nlu.parseDayOffset(text, this.today());
    const slot = nlu.parseSlot(text);
    const pin = nlu.parseAddress(text).pincode;
    if (action === 'reattempt') return (day === null || this.today(day) === payload.date) && (!slot || slot === payload.slot);
    if (action === 'address_update') return !pin || pin === payload.pincode;
    if (action === 'rto') return day === null && !slot;
    return true;
  }

  pickLanguage(c, text) {
    const detected = nlu.detectLanguage(text);
    return detected && brandConfig(c.brand).languages.includes(detected) ? detected : c.language;
  }

  async understand(c, text) {
    const address = nlu.parseAddress(text);
    const dayOffset = nlu.parseDayOffset(text, this.today());
    const slot = nlu.parseSlot(text);
    const other = dayOffset !== null || slot || nlu.isOffTopic(text) || nlu.isAbusive(text) || nlu.isYes(text) || nlu.isNo(text);
    // While an address is half collected, a new pincode or a short answer (the landmark) belongs to it.
    const completing = c.draft.line1 && (address.pincode || address.landmark || (!c.draft.landmark && !other && text.length >= 3));
    // A digit alone is not an address: "come at 5 tomorrow" has one too.
    const addressLine = address.line1 && (address.pincode || nlu.hasStreetWords(text)
      || (c.reason === 'ADDRESS_ISSUE' && dayOffset === null && !slot));
    const addressLike = addressLine || completing
      || (address.pincode && (c.reason === 'ADDRESS_ISSUE' || /pin|,/i.test(text)));
    if (nlu.asksForPromise(text)) return { intent: 'promise_request' };
    // A full address wins over words inside it (for example a shop name containing "cancel").
    if (address.line1 && address.pincode) return { intent: 'address' };
    // "not tomorrow, don't cancel, come Saturday evening" names a day and a slot: they still want it.
    if (nlu.wantsReturn(text) && !(dayOffset !== null && slot)) return { intent: 'rto' };
    if (nlu.wantsPrepaid(text)) return { intent: 'prepaid' };
    if (addressLike) return { intent: 'address' };
    if (nlu.isOffTopic(text) && !slot) return { intent: 'off_topic' };
    if (dayOffset !== null || slot) return { intent: 'reattempt', dayOffset, slot };
    if (nlu.isAbusive(text)) return { intent: 'abuse' };
    // "I will not be home tomorrow" rules a day out: ask which day does work.
    if (nlu.mentionsDay(text)) return { intent: 'reattempt', dayOffset: null, slot: null };
    if (nlu.isYes(text) && c.status === 'awaiting_reply') return { intent: 'reattempt', dayOffset: null, slot: null };
    const guess = await classify(text, { today: this.today(), names: [c.customerName] }, c.usage);
    if (guess && guess.intent !== 'unclear') {
      return { intent: guess.intent, dayOffset: guess.day_offset ?? null, slot: guess.slot ?? null };
    }
    return { intent: 'unknown' };
  }

  propose(c, action, payload, values = {}) {
    if (!brandConfig(c.brand).allowedActions.includes(action)) {
      c.status = 'handoff';
      this.event(c, 'handoff', `brand does not allow ${action}`);
      return this.say(c, 'handoff');
    }
    c.pending = { action, payload, values };
    c.status = 'awaiting_confirm';
    c.unclear = 0;
    return this.say(c, `confirm_${action}`, values);
  }

  schedule(c, { dayOffset, slot }) {
    if (dayOffset !== null) c.draft.date = this.today(dayOffset);
    if (slot) c.draft.slot = slot;
    c.pending = null;
    c.status = 'awaiting_reply';
    const { date } = c.draft;
    if (date) {
      const sunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
      if (date < this.today() || date > this.today(3) || sunday) {
        delete c.draft.date;
        return this.say(c, 'bad_day');
      }
    }
    if (!date) return this.say(c, 'ask_day');
    if (!c.draft.slot) return this.say(c, 'ask_slot');
    const payload = { date, slot: c.draft.slot, note: 'Confirmed by customer on chat' };
    return this.propose(c, 'reattempt', payload, { date, slot: c.draft.slot });
  }

  async address(c, text) {
    const parsed = nlu.parseAddress(text);
    // A short reply to "add a landmark" is the landmark itself.
    if (c.draft.line1 && !c.draft.landmark && !parsed.landmark && !parsed.pincode && !parsed.line1) parsed.landmark = text;
    if (parsed.landmark === text && text.length < 3) delete parsed.landmark;
    Object.assign(c.draft, parsed);
    c.pending = null;
    c.status = 'awaiting_reply';
    const { line1, landmark, pincode } = c.draft;
    if (pincode) {
      let check;
      try {
        check = /^\d{6}$/.test(pincode) ? await this.tms(c).checkPincode(pincode) : { valid: false };
      } catch (error) {
        this.event(c, 'pincode_check_failed', error.message); // the TMS rejects bad pincodes on write too
        check = { valid: true, serviceable: true };
      }
      if (!check.valid || !check.serviceable) {
        delete c.draft.pincode;
        this.event(c, 'pincode_rejected', pincode);
        return [this.say(c, check.valid ? 'unserviceable' : 'bad_pincode', { pincode })];
      }
    }
    if (!line1) return [this.say(c, 'need_line1')];
    if (!pincode) return [this.say(c, 'need_pincode')];
    if (!landmark) return [this.say(c, 'need_landmark')];
    const payload = { line1, landmark, city: c.city, pincode };
    return [this.propose(c, 'address_update', payload, { address: `${line1}, ${landmark}, ${c.city} ${pincode}` })];
  }

  async execute(c) {
    const { action, payload, values } = c.pending;
    try {
      const shipment = await this.tms(c).getShipment(c.awb);
      if (shipment.opted_out) {
        c.status = 'opted_out';
        this.event(c, 'blocked', 'TMS says the customer opted out');
        return [];
      }
      // The TMS accepts a second booking under a new key, so we check before writing.
      const booked = shipment.next_attempt;
      const clash = shipment.status === 'RTO_CONFIRMED' && action !== 'rto';
      if (action === 'reattempt' && booked && (booked.date !== payload.date || booked.slot !== payload.slot)) {
        c.status = 'handoff';
        this.event(c, 'handoff', `already booked for ${booked.date} ${booked.slot}; not booking twice`);
        return [this.say(c, 'handoff')];
      }
      if (clash) {
        c.status = 'handoff';
        this.event(c, 'handoff', 'shipment is already marked for return');
        return [this.say(c, 'handoff')];
      }
      const done = (action === 'reattempt' && booked) || (action === 'rto' && shipment.status === 'RTO_CONFIRMED');
      const result = done ? shipment : await this.tms(c).write(c.awb, c.ndrId, action, payload);
      this.event(c, done ? 'tms_already_up_to_date' : 'tms_write', `${action} ${JSON.stringify(payload)}`);
      return [this.finish(c, action, values, result)];
    } catch (error) {
      if (!(error instanceof TmsError)) throw error;
      this.event(c, 'tms_write_failed', `${action}: ${error.message}`);
      log('tms.write_failed', { awb: c.awb, action, status: error.status, code: error.code });
      if (error.status >= 400 && error.status < 500 && error.status !== 429) {
        c.status = 'handoff';
        return [this.say(c, 'handoff')];
      }
      // TMS is down: keep the intent and let the scheduler retry with the same idempotency key.
      c.status = 'handoff';
      const alreadyTold = c.retryWrite;
      c.retryWrite = true;
      return alreadyTold ? [] : [this.say(c, 'pending')];
    }
  }

  finish(c, action, values, result) {
    c.status = action === 'rto' ? 'rto' : 'resolved';
    c.outcome = { action, ...c.pending.payload };
    c.resolvedAt = this.clock().toISOString();
    c.pending = null;
    c.retryWrite = false;
    return this.say(c, `done_${action}`, { ...values, link: result.payment_link });
  }

  async optOut(c) {
    const already = c.status === 'opted_out';
    c.status = 'opted_out';
    c.pending = null;
    c.retryWrite = false;
    await this.store.addOptOut(c.phoneHash);
    if (already) return [];
    try {
      await this.tms(c).write(c.awb, c.ndrId, 'opt_out', {});
      this.event(c, 'tms_write', 'opt_out');
    } catch (error) {
      this.event(c, 'tms_write_failed', `opt_out: ${error.message}`);
      c.retryOptOut = true;
    }
    return [this.say(c, 'opted_out')];
  }

  // Run on a timer: one reminder, then hand to ops; retry writes that failed while the TMS was down.
  async sweep() {
    for (const c of this.store.all()) {
      await this.locked(c.id, async () => {
        if (c.retryOptOut) {
          await this.tms(c).write(c.awb, c.ndrId, 'opt_out', {});
          c.retryOptOut = false;
          this.event(c, 'tms_write', 'opt_out (retry)');
          await this.store.save(c);
        }
        if (c.retryWrite && c.pending) {
          const messages = await this.execute(c);
          if (messages.length) await this.store.save(c);
        }
        const waiting = ['awaiting_reply', 'awaiting_confirm'].includes(c.status) && !c.human;
        if (waiting && this.clock() - new Date(c.lastAgentAt) >= config.reminderAfterMs) {
          if (c.reminded) {
            c.status = 'no_reply';
            this.event(c, 'handoff', 'no reply after one reminder');
          } else {
            c.reminded = true;
            this.say(c, 'reminder');
            c.lastAgentAt = this.clock().toISOString();
          }
          await this.store.save(c);
        }
      }).catch((error) => log('sweep.failed', { conversation: c.id, reason: error.message }));
    }
  }
}

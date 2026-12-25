# Architecture

```mermaid
flowchart LR
  TMS[(Dellivery TMS)] -- webhook + polling --> S[server.js]
  S --> A[agent.js<br/>state machine]
  A <--> C[Customer web chat]
  A --> N[nlu.js rules] -. unclear, non-address .-> L[llm.js Gemini]
  A -- tms.js: limit, retry, idempotency --> TMS
  A <--> D[(store.js<br/>Postgres or file)]
  O[Ops console] <--> S
```

| File | Job |
|---|---|
| `src/server.js` | HTTP routes, eval hooks, console API, poller |
| `src/agent.js` | Conversation states, confirmation, write-back, reminders |
| `src/nlu.js` | Intent, date, slot and address extraction |
| `src/replies.js` | All customer-facing text in four languages |
| `src/tms.js` | Rate limit, retries, pagination, idempotency keys |
| `src/llm.js` | Optional classifier; never writes replies |
| `src/store.js` | Conversations and opt-outs |

## States
`awaiting_reply` → `awaiting_confirm` → `resolved` or `rto`. Side exits: `opted_out`, `closed` (abuse), `handoff` (needs a person), `no_reply` (after one reminder).

## Data model
One document per conversation: `id, awb, ndrId, brand, reason, language, status, human, draft, pending, outcome, messages[], timeline[], usage, phoneMasked, phoneHash`. Opt-outs are stored as `sha256(account:phone)`. Raw phone numbers and API keys from the eval hook are never persisted.

## Write safety
1. Write only after an unambiguous yes. "Yes, but evening" is treated as a correction.
2. Messages of one conversation are processed one at a time.
3. Read the shipment first: skip if already booked as requested; hand off if booked differently or marked RTO.
4. Idempotency key = AWB + action + hash(NDR id, payload). The same intent always gets the same key.
5. Retry 5xx, network errors and 429 (honouring `Retry-After`). Other 4xx are not retried.

## Trade-offs
- **Single process.** Locks and rate limiter live in memory. Two instances would need a shared lock and limiter.
- **No framework.** Node's own HTTP server, one dependency (`pg`). Easy to read, less built-in validation.
- **Documents, not tables.** Simple for a pilot; reporting across many shipments would want real columns.
- **Rules first.** Predictable and cheap; weaker on free-form text.
- **Customer chat link is the credential.** The link holds a random UUID. A real channel would identify the phone number instead.
- **Webhook is unauthenticated** (the sandbox sends no signature), so only the AWB is taken from it and the NDR is re-read from the TMS.

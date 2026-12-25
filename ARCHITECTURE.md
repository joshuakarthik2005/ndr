# Architecture

```mermaid
flowchart LR
  TMS[(Dellivery TMS)] -- webhook + polling --> S[server.js]
  S --> A[agent.js<br/>state machine]
  C[Customer web chat] <--> S
  O[Ops console] <--> S
  A --> N[nlu.js rules]
  N -. not understood, no address .-> L[llm.js Gemini]
  A -- tms.js: rate limit, retry, idempotency --> TMS
  A <--> D[(store.js<br/>Postgres or file)]
```

| File | Job |
|---|---|
| `src/server.js` | HTTP routes, test hooks, console API, poller, security headers |
| `src/agent.js` | Conversation states, confirmation, write-back, reminders, recovery |
| `src/nlu.js` | Language, intent, date, slot and address rules |
| `src/replies.js` | All customer-facing text in four languages |
| `src/tms.js` | Rate limit, retries, pagination, idempotency keys |
| `src/llm.js` | Optional classifier; never writes replies |
| `src/store.js` | Conversations and opt-outs |
| `src/pii.js`, `src/limit.js`, `src/metrics.js`, `src/config.js` | Masking, public route limits, console numbers, settings |
| `public/` | Console and customer chat (plain HTML, CSS, JavaScript; no build step) |

## States
`awaiting_reply` → `awaiting_confirm` → `resolved` or `rto`. Side exits: `opted_out`, `closed` (abuse), `handoff` (needs a person), `no_reply` (after one reminder). A change requested after the end does not reopen the chat; it sets `attention` for the desk.

## Data model
One JSON document per conversation: `id, awb, ndrId, brand, reason, language, status, account, phoneHash, phoneMasked, customerName, city, amount, draft, pending, outcome, writing, retryWrite, retryOptOut, handoffReason, attention, handled, human, demo, messages[], timeline[], usage`. Opt-outs are `sha256(account:phone)`. Phone numbers typed into chat are redacted before storing. Addresses the customer types are stored (the write needs them). API keys are never stored; `account` is a fingerprint of the key.

## Write safety
1. Write only after an unambiguous yes. "Yes, but evening" is a correction.
2. One message at a time per conversation; one write at a time per shipment.
3. Read the shipment first: skip if already booked as asked; hand off if booked differently or marked RTO.
4. Idempotency key = AWB + action + hash(NDR id, payload).
5. Retry 5xx, network errors and 429 (`Retry-After`). Other 4xx go to a person.
6. The intent is saved before the write. After a restart the sweep finishes it (read first, same key).
7. After a restart, a test-hook account's key is gone: its chats are handed off rather than written with another key.

## Trade-offs
- **Single process.** Locks, rate limiter and API keys are in memory. Two instances would need shared versions.
- **Forgetting keys on restart** keeps secrets out of the database, at the cost of handing off in-progress test-hook chats. The alternative is encrypting keys at rest.
- **No framework.** Node's HTTP server and one dependency (`pg`).
- **Documents, not tables.** Fine for a pilot; reporting at scale wants columns.
- **Rules first.** Predictable and free; weaker on free-form text.
- **Chat link is the credential** (random UUID). A real channel would identify the phone number.
- **Webhook is unauthenticated** (no signature from the sandbox): only the AWB is used, the NDR is re-read, and the route is rate limited.
- **Full poll every 10 minutes** because the list is not sorted by time. It runs at low priority.

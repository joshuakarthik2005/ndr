# Walkthrough: study notes

Read each section with the file open beside it. It goes block by block in file order.

## Follow one message first
1. `server.js` receives `POST /api/chat/:id`, checks the rate limit, calls `agent.receive`.
2. `receive` takes the conversation's lock, normalises digits, redacts phones, stores the message, calls `decide`.
3. `decide` checks STOP, finished states and pending confirmations, then `understand`.
4. `understand` asks the rules in `nlu.js`, and only then `llm.js`.
5. The result is a question (`propose`) or, after "yes", a write (`execute` → `writeBack` → `tms.js`).
6. The reply comes from `replies.js`; the conversation is saved by `store.js`.

## src/config.js
- `env`, `num`: read environment variables; `num` falls back when a value is empty.
- `config`: one object with every setting. Change behaviour here, not in code.
- `brands`, `brandConfig`: default brand settings overlaid with the brand's own (`{...default, ...brand}`).
- `allBrands`: the list the console shows.

## src/pii.js
- `PHONE`, `redactPhones`: removes Indian mobile numbers from typed messages before storing.
- `maskPII`: for LLM prompts. Replaces the customer's name, emails, phones, then every run of digits with `#`.
- `ADDRESS_HINT`, `looksLikeAddress`: if a message smells like an address it never goes to the LLM.
- `maskPhone`: keeps the last four digits for the console.
- `log`: one JSON line per event, with emails, phones and pincodes masked again as a second defence.

## src/nlu.js
- `normalize`: Hindi and Tamil digits become 0-9 (subtracting the code of each script's zero); curly apostrophes become straight.
- `HINGLISH`, `TANGLISH`, `detectLanguage`: script first (Tamil, Devanagari), then tell-tale Latin words. One-word messages return null so the language does not flip on "ok".
- `isStop`: exact stop words, or "stop messaging" phrases. "Stop wasting my time" is deliberately not a stop.
- Pattern constants: one regular expression per intent. `KEEP` cancels `RTO` for "don't cancel". `DISPUTE` is removed before looking for a return, because "I never refused" contains "refuse".
- `YES`, `NO`, `isThumbsUp`, `hedges`: confirmation reading. `hedges` catches "yes but".
- `DAY_WORDS`, `parseDayOffset`: "N days later" first; then day-after, tomorrow, today, skipping negated ones ("not tomorrow"); then weekday names; then "23rd". Returns days ahead or null.
- `parseSlot`: slot words first; then clock times. `daytime` reads a bare "5" as 5 pm because deliveries run in the day.
- `parseAddress`: finds the pincode (or a wrong-length one), the landmark ("near", "ke paas", "அருகில்"), and what remains is the street line, accepted only if it has a number and a word.

## src/replies.js
- `SLOTS`: slot names per language.
- `T`: every sentence, per language, as small functions so values can be slotted in. This is why the agent cannot promise a refund: no such sentence exists, and the LLM writes nothing.
- `reply`: picks language (falls back to English) and translates the slot.

## src/llm.js
- Returns null without a key or for address-like text.
- The prompt asks only for a label, day and slot; the message is masked and JSON-quoted.
- 8-second timeout. Any error, bad JSON or unknown intent gives null and the agent asks again.
- Day and slot are validated: model output is untrusted input.

## src/tms.js
- `TmsError`: status 0 means no response arrived.
- `RateLimiter.take`: sliding one-minute window. Background calls may use 8 fewer slots.
- `idempotencyKey`: AWB, action, and a hash of NDR id plus payload. Same intent gives the same key; a different slot gives a different key.
- `request`: up to 6 attempts, exponential backoff with jitter, `Retry-After` on 429, no retry on other 4xx.
- `listNdr` (all pages), `getNdr`, `getShipment`, `checkPincode`, `write`, `registerWebhook`.

## src/store.js
- Two maps in memory: conversations and opt-out hashes.
- `init`: loads from Postgres (one `docs` table) or a file. The pool error listener stops an idle disconnect crashing the app.
- `put`, `write`: file writes are queued and done as write-then-rename, so a crash cannot corrupt the file.
- `removeOptOut`: used only by the sandbox test-customer reset.

## src/agent.js
- `FINAL`, `sha`, `phoneHash`, `fingerprint`: opt-outs and accounts are stored as hashes.
- `today`: IST date, optionally plus days.
- `client`: one TMS client, so one rate limiter, per API key.
- `tms`: picks the key matching the conversation's account, else throws. It never borrows another key.
- `locked`: chains promises per id so tasks run one after another.
- `start`: builds the conversation, honours an earlier opt-out, sends greeting plus the reason's opening question.
- `receive`: see "Follow one message".
- `decide`: order matters. STOP first; silent if opted out or a person has taken over; finished chats go to `afterClose`; a pending confirmation is checked for yes or no; otherwise act on the intent. Three failures to understand hand off.
- `handoff`, `resume`, `afterClose`: hand to the desk; repeat the open question; flag late changes without writing.
- `isPlainYes`: a yes that also names another day, slot or pincode is a correction.
- `pickLanguage`: switch only to a language the brand allows.
- `understand`: identity, promise, full address, problem, human, return, prepaid, address, amount, dispute, off-topic, day/slot, abuse, then LLM.
- `propose`: checks the brand allows the action, then asks for confirmation.
- `schedule`: collects date and slot, refuses Sunday and dates beyond 3 days.
- `address`: collects street, landmark, pincode over several messages; checks serviceability.
- `execute`, `writeBack`: per-shipment lock; save `writing` first; read shipment; skip, hand off or write; on TMS outage keep the intent for the sweep.
- `finish`: mark resolved or RTO and confirm to the customer.
- `optOut`: record locally first, then tell the TMS; retried if it fails.
- `sweep`: every 30 s: retry opt-outs, finish interrupted writes, one reminder, then `no_reply`.

## src/metrics.js, src/limit.js
- `percent` returns null with no data so the console says "No data" instead of 0%.
- `outcomes`, `breakdown`, `metrics`: counts, medians, 30-minute reach, estimated cost.
- `createLimiter`: hit counter per key, cleared each window.

## src/server.js
- `digest`, `same`: constant-time password comparison.
- `SECURITY_HEADERS`, `send`: CSP and friends on every response.
- `readJson`: 100 KB cap, bad JSON is a 400.
- `publicView`, `attentionReason`, `listRow`: what the console may see; no hashes or account.
- `startForNdr`, `poll`: never two chats for one NDR event from polling or webhook; poll reads all pages, newest first, up to the cap.
- `routes`: test hooks, chat, webhook, console. The last element `true` means password required.
- `createServer`: static files, route match, auth, errors without chat ids in logs.
- Main block: load store, start timers (sweep, poll, self-ping), register the webhook.

## public/
- `app.css`: colour variables for two themes; `.glass` blur with solid fallbacks; three layouts by width.
- `console.js`: `api` handles login failure; `renderList` filters; `loadDetail` updates in place so typing is not lost; timeline is fetched only when opened.
- `chat.js`: polls every 3 s; quick replies send words the rules understand in that language.

## Tests and evaluation
- `mock/tms.js`: fake TMS with injectable 500s and lost responses.
- `test/`: agent behaviour, reported failures, recovery, LLM failures, server.
- `eval/run.js`, `eval/holdout.js`: replay conversations and compare TMS writes with expected ones.
- `eval/sandbox-run.js`: the same against the real sandbox, recording requests.

## Likely questions
**Why not let the LLM run the conversation?** Cost, predictability, and legal: it cannot promise anything or see addresses.
**How do you prevent double booking?** Read before write, payload-based key, per-shipment lock, no automatic re-book.
**What if the response is lost?** Retry with the same key; the sandbox replays the first result. Shown in evidence scenario 5.
**What if the server dies mid-write?** `writing` was saved; the sweep reads the shipment and finishes. Test: `recovery.test.js`.
**What if it restarts during a hidden test?** Those chats hand off, because the tester's key was only in memory.
**Why does a confirmation take a minute under load?** 30 requests a minute per key, and each write needs a read first.
**Is 300/300 your accuracy?** No. See README "Eval". Real accuracy is unknown until unseen customers are measured.
**What did you not build?** WhatsApp, voice, delivery-outcome tracking, multiple instances.

## Scoping trade-offs
Built: the path from failure to confirmed fix, safely. Left out: anything needing approvals or money (WhatsApp, telephony), and anything that needs real traffic to tune (fraud scoring, LLM dialogue).

## Week-1 rollout measurements
1. Share of NDRs messaged within 30 minutes.
2. Reply rate, by reason and language.
3. Share of chats that end in a confirmed write.
4. Handoff and "not understood" rate; read every one daily and add rules.
5. Wrong bookings and double bookings (target 0), from TMS timelines.
6. Re-attempt delivery success against the desk's current rate, with a control group.
7. Complaints and opt-outs.

## Role-play: "Why was this shipment rescheduled wrongly?"
**Ops head:** A customer says they asked for Wednesday and the courier came Tuesday.
**You:** Let me open that shipment's timeline; it holds every message and every TMS write. (Open it and read it. Do not guess the cause first.)
- If the chat shows we proposed Tuesday and they said yes: "We misread the message as Tuesday, and the confirmation showed only a date, which they accepted. That is our fault in the rules. Today I will add that phrase to the tests and fix it; I also propose showing the weekday next to the date."
- If we proposed Wednesday and the TMS shows Wednesday: "Our write was Wednesday. The courier's visit did not follow it; I will raise it with the courier team with these timestamps."
- If it was changed after booking: "They asked for a change later. The agent does not re-book; it flagged the desk at this time. We need an owner and a response time for that queue."
Close with: how many other chats had the same pattern, what you changed, and when you will report back. Never claim zero risk.

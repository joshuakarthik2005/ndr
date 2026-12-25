# NDR Rescue

An agent that reaches customers after a failed delivery, fixes the problem on a chat in English, Hinglish, Hindi or Tamil (including Tamil in Latin letters), and writes the result back to the transport system (TMS).

## Run locally
Needs Node 22 or later.
```
npm ci
cp .env.example .env          # set TMS_API_KEY and OPS_PASSWORD
node --env-file=.env src/server.js
```
Get a sandbox key: `POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants {"name":"you"}`.
Open `http://localhost:3000`, sign in, press **New test NDR**, then **Open customer chat**.

```
npm test                  # behaviour, recovery, safety and server tests (local mock TMS)
npm run eval              # the 300 sample conversations
npm run holdout           # 210 extra messages, tune and held halves
node eval/sandbox-run.js  # real sandbox; rewrites docs/sandbox-evidence.md
```

## Deploy (Render)
1. Create a free Postgres at neon.tech and copy its connection string.
2. Push this repository to GitHub.
3. dashboard.render.com > **New** > **Blueprint** > pick the repository > **Apply**.
4. Enter `TMS_API_KEY`, `OPS_PASSWORD`, `DATABASE_URL` (from step 1) and optionally `GEMINI_API_KEY`.
5. When it is live, open `<url>/health`. It must show `"storage":"postgres"`.
6. Keep it awake: the app pings itself every 10 minutes. Add an external monitor too (uptimerobot.com > **New monitor** > HTTP(s) > `<url>/health`, 5 minutes), which also wakes it after a crash.

`PUBLIC_URL` is not needed on Render (`RENDER_EXTERNAL_URL` is used). Without `DATABASE_URL`, chats and opt-outs are lost on every restart.

## Reviewer login
Live link: _not deployed yet_
Ops password: _set at deployment; write it here before submitting_ (a shared demo password, not a secret you use elsewhere).

## Test hooks
Enabled with `ENABLE_EVAL_HOOKS=1`:
`POST /api/eval/conversations {"awb","tms_api_key"}` and `POST /api/eval/conversations/{id}/messages {"text"}`.

## Feature status
| Item | Status |
|---|---|
| M1 Discovery note | Done (`docs/discovery.md`) |
| M2 TMS client | Done; run on the real sandbox (`docs/sandbox-evidence.md`) |
| M3 Conversation agent | Done; see Eval for what the scores do and do not show |
| M4 Write-back and timeline | Done; console merges our events with the TMS timeline |
| M5 Ops console | Done; checked in Chromium at 1440, 1024 and 390 px, both themes |
| M6 Safety | Done |
| G1 Eval and cost | Done |
| G2 Brand config | Done (`config/brands.json`; read-only view in the console) |
| Bonus: pincode serviceability check | Done. Try an address problem with pincode 999999 |
| Bonus: Hindi and Tamil script replies | Done. Pick the language under Test tools |
| Bonus: voice call | Not built |
| Live deployment | **Not done** |
| Gemini fallback with a real key | **Not tested** (stubbed tests only; `eval/llm-check.js`) |

## Eval
- `npm run eval`: 300/300. The rules were written while looking at these samples, so it is a regression check.
- `npm run holdout`: before the fixes, tune 67/105 and held 69/105; after, 105/105 and 105/105. Expected outcomes were written before the first run and only tune-half failures were listed. **This is not a blind test**: the same author (an AI assistant) wrote both the messages and the rules. Expect new phrasings to fail.

## Measured response time
20 test-hook conversations in parallel on one key (28 TMS requests a minute): start under 1 s; confirmations that write took 59 to 119 s because of the sandbox rate limit. One conversation at a time is not delayed this way.

## Cost per rescued shipment
About INR 0.25 on the sample set: an assumed INR 0.15 per chat conversation and zero LLM calls. LLM prices in `src/metrics.js` (USD 0.25 input, 1.50 output per million tokens, INR 90 per USD) are assumptions; check current pricing.

## Known limits
- One server instance only.
- The poller and webhook open at most `AUTO_START_LIMIT` (20) conversations: a demo cap. Meeting the 30-minute target for a real rollout needs it raised and a higher TMS rate limit.
- After a restart, unfinished test-hook chats are handed to the desk (their API key is not stored).
- A change after booking is handed to the desk.
- While an address is being collected nothing goes to the LLM; elsewhere names, phones and numbers are masked, but another person's name or an unusual address without digits could reach it.
- Hindi and Tamil templates need review by a native speaker.

## AI usage log
| Date | Tool | Use |
|---|---|---|
| 24 Dec | Claude | Explored the sandbox; wrote the first version of the code, tests and documents |
| 25 Dec | Claude Code (Sonnet 5.6) | Fixed conversation failures; wrote the holdout set and runner; restart and write recovery; polling, rate limits, security headers; redesigned console and chat; real-sandbox evidence run; updated documents and wrote the walkthrough |

Keep this table up to date with your own changes.

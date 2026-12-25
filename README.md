# NDR Rescue

An agent that reaches customers after a failed delivery, fixes the problem on a chat in English, Hinglish, Hindi or Tamil, and writes the result back to the transport system (TMS).

## Run locally
Needs Node 22 or later.
```
npm install
cp .env.example .env          # set TMS_API_KEY and OPS_PASSWORD
node --env-file=.env src/server.js
```
Get a sandbox key: `POST /v1/sandbox/tenants {"name":"you"}`.
Open `http://localhost:3000` for the console, press **New test NDR**, then **Open customer chat**.

```
npm test      # agent behaviour and TMS failure handling, against mock/tms.js
npm run eval  # the 300 sample conversations
```

## Deploy (Render)
1. New > Blueprint, pick this repository (`render.yaml`).
2. Set `TMS_API_KEY`, `OPS_PASSWORD`, optionally `GEMINI_API_KEY` and `DATABASE_URL` (a free Postgres, for example Neon). Without `DATABASE_URL`, state is lost on each restart.
3. Free instances sleep when idle, which stops reminders and polling. Ping `/health` every 10 minutes or use a paid instance.

## Test logins
Ops console: the password is the deployment's `OPS_PASSWORD`. **TODO before submitting: write the reviewer password here.**

## Test hooks
Enabled with `ENABLE_EVAL_HOOKS=1`:
`POST /api/eval/conversations {"awb","tms_api_key"}` and `POST /api/eval/conversations/{id}/messages {"text"}`.

## Feature status
| Item | Status |
|---|---|
| M1 Discovery note | Done (`docs/discovery.md`) |
| M2 TMS client | Done; response formats checked against the sandbox |
| M3 Conversation agent | Done |
| M4 Write-back and timeline | Done |
| M5 Ops console | Done |
| M6 Safety | Done |
| G1 Eval and cost | Done |
| G2 Brand config | Done (`config/brands.json`; `casual` tone skips the greeting) |
| Bonus: pincode check, Hindi and Tamil script | Done |
| Bonus: voice call | Not built |
| Live deployment, end-to-end run on the real sandbox | **Not yet done** |

## Eval
`npm run eval` passes 300/300 against the local mock. The rules were written while looking at these samples, so this is a regression check, not accuracy on unseen customers. Manual probing with new phrasings found several failures that were then fixed and added as tests; expect more.

## Cost per rescued shipment
About INR 0.25 on the sample set: an assumed INR 0.15 per chat conversation and zero LLM calls. LLM prices in `src/metrics.js` (USD 0.25 input, 1.50 output per million tokens, INR 90 per USD) are assumptions; check current pricing.

## Known limits
- One server instance only.
- The poller and webhook auto-start at most `AUTO_START_LIMIT` (20) conversations, a demo cap. A real rollout needs it removed to meet the 30-minute target.
- A customer who wants to change a slot already booked is handed to the desk.
- Masking covers names on the order, phones and numbers; another person's name typed by the customer can reach the LLM.
- Hindi and Tamil templates need review by a native speaker.

## AI usage log
| Date | Tool | Use |
|---|---|---|
| 24 Dec | Claude | Explored the sandbox; wrote the first version of the code, tests and documents |

Keep this table up to date with your own changes.

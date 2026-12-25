# Discovery note: NDR rescue pilot

Sources: client brief, kick-off transcript, 2,000 NDR events (reason counts re-checked against the sandbox on 25 Dec 2026), 300 sample conversations, sandbox behaviour.

## Users
| User | Need |
|---|---|
| COD customer | Fix a failed delivery quickly, in their own language, without a phone call |
| NDR desk agent (lead: Fatima) | See what the agent is doing, step in on hard cases |
| Ops head (Ritu) | Fewer returns, no double bookings, cost per rescue |
| Brand | No unapproved promises, its own tone |

## Current process
A 40-person desk in Gurugram calls from a spreadsheet, reaches about 35% of customers, usually after the courier has marked the parcel for return. About 18% of COD shipments fail the first attempt. Each return costs INR 150 to 200.

## Data findings (2,000 events)
| Reason | Events | Share |
|---|---|---|
| Customer not reachable | 757 | 38% |
| Address issue | 462 | 23% |
| Future delivery requested | 270 | 14% |
| Customer refused | 266 | 13% |
| COD not ready | 245 | 12% |

87% of events (all except refusals) have a direct fix: a new slot, a corrected address or online payment.

## Success metrics (4 weeks)
| Metric | Baseline | Target | How measured |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | TMS final status |
| Re-attempt success | unknown | above 70% | TMS delivery status after re-attempt |
| Median time to resolve | unknown | under 2 h | NDR time to TMS write |
| Reached within 30 min | unknown | 95% | NDR time to first message (console) |
| Double bookings | n/a | 0 | TMS timeline audit |
| Cost per rescued shipment | n/a | under INR 10 | LLM plus channel cost |

"Rescued" in the console means a fix was written to the TMS, not that the parcel was delivered. Delivery outcome needs a TMS status we have not seen.

## In scope
Chat outreach for the five reason codes; English, Hinglish, Hindi and Tamil; confirm-then-write; one reminder; opt-out; human takeover; per-brand tone and allowed actions.

## Out of scope
Real WhatsApp Business onboarding (web chat stands in), voice calls, payment collection (the TMS sends the link), refunds or discounts, courier-side changes, fraud scoring of "never ordered" claims.

## Decisions and trade-offs
- **Rules first, LLM second.** Free, testable, keeps addresses in-house. Cost: unusual phrasing falls to the LLM or a person.
- **Templates only.** The agent cannot invent a promise. Cost: stiffer conversation.
- **Confirm before every write** (opt-out excepted). One extra message, fewer wrong bookings.
- **Never re-book.** A change after booking goes to a person.

## Risks
| Risk | Mitigation |
|---|---|
| TMS accepts a duplicate booking under a new key (observed) | Payload-based keys and a read before each write |
| TMS accepts a re-attempt after RTO (observed) | Read before write; hand to desk |
| TMS 500s or lost responses | Retry with the same key; finish after restart |
| 30 requests a minute per key | 20 simultaneous confirmations take up to 2 minutes (measured); ask for a higher limit before rollout |
| Rules tuned on known phrasing | Review unclear and handoff chats daily in week 1 |
| Personal data leaking | No LLM calls during address collection; digits and names masked; logs masked |
| "Never ordered" may be a family member's order | Confirm before RTO |

## Open questions for the client
Which channel and templates will Legal approve? Should the desk be able to change a booked slot? Who owns unanswered chats after the reminder, and by when?

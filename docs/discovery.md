# Discovery note: NDR rescue pilot

Sources: client brief, kick-off transcript, 2,000 NDR events, 300 sample conversations, sandbox behaviour observed on 24 Dec 2026.

## Users
| User | Need |
|---|---|
| COD customer | Fix a failed delivery quickly, in their own language, without a phone call |
| NDR desk agent (lead: Fatima) | See what the agent is doing, step in on hard cases |
| Ops head (Ritu) | Fewer returns, no double bookings, cost per rescue |
| Brand | No unapproved promises, its own tone |

## Today's process
A 40-person desk in Gurugram calls from a spreadsheet, reaches about 35% of customers, usually after the courier has marked the parcel for return. About 18% of COD shipments fail the first attempt. Each return costs INR 150 to 200.

## Data findings (2,000 events)
| Reason | Events | Share |
|---|---|---|
| Customer not reachable | 757 | 38% |
| Address issue | 462 | 23% |
| Future delivery requested | 270 | 14% |
| Customer refused | 266 | 13% |
| COD not ready | 245 | 12% |

At least 87% of events (all except refusals) have a direct fix: a new slot, a corrected address or online payment.

## Success metrics (4 weeks)
| Metric | Baseline | Target | How measured |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | TMS final status |
| Re-attempt success | unknown | above 70% | TMS delivery status after re-attempt |
| Median time to resolve | unknown | under 2 h | NDR time to TMS write |
| Reached within 30 min | unknown | 95% | NDR time to first message |
| Double bookings | n/a | 0 | TMS timeline audit |
| Cost per rescued shipment | n/a | under INR 10 | LLM plus channel cost |

The console reports contacted, resolved, rescued % and time to resolve. "Rescued" means a fix was written to the TMS, not that the parcel was delivered. Delivery outcome needs a TMS field we have not seen.

## In scope
Chat outreach for the five reason codes; four languages; confirm-then-write to the TMS; one reminder; opt-out; human takeover; per-brand tone and allowed actions.

## Out of scope
Real WhatsApp Business onboarding (web chat stands in), voice calls, payment collection (the TMS sends the link), refunds or discounts, courier-side changes, fraud scoring of "never ordered" claims.

## Decisions and trade-offs
- **Rules first, LLM second.** Rules are free, testable and keep addresses in-house. Cost: unusual phrasing falls to the LLM or a human.
- **Templates only for replies.** The agent cannot invent a promise. Cost: stiffer conversation.
- **Confirm before every write** (opt-out excepted). One extra message for no wrong bookings from misreadings.
- **Never re-book.** If a slot already exists and differs, a person decides.

## Risks
| Risk | Mitigation |
|---|---|
| TMS accepts duplicate bookings under a new key (observed) | Stable idempotency keys and a read before each write |
| TMS accepts a re-attempt after RTO (observed) | Read before write; hand to desk |
| TMS 500s or lost responses | Retries with the same key; scheduled re-try; customer is not told "done" |
| Rules tuned on sample phrasing | Review unclear and handoff chats daily in week 1 |
| Personal data leaking | No addresses to the LLM; digits and names masked; logs masked |
| "Never ordered" may be a family member's order | Confirm before RTO |

## Open questions for the client
Which channel and templates will Legal approve? What happens to a customer who wants to change a slot already booked? Who owns unanswered chats after the reminder, and by when?

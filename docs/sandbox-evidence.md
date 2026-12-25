# Sandbox evidence

Run on 2026-12-25T17:05:52.714Z with `node eval/sandbox-run.js` against https://d2fx6o52qv8n2b.cloudfront.net.
Requests are the ones the app actually sent. "Injected" faults are added on our side, because the sandbox's own failures cannot be triggered on demand.

## 1. Reschedule

AWB DLVS7408CAA8. Final chat status: `resolved`.

**Chat**
```
agent: Hi Evidence, this is the delivery assistant for your Wakefit order (DLVS7408CAA8). Our courier could not reach you. Which day (today to 3 days ahead, not Sunday) and slot (morning, afternoon, evening) should we try again? Reply STOP to stop these messages.
customer: tomorrow evening
agent: Re-attempt on 2026-12-26, evening. Is this correct? (yes / no)
customer: yes
agent: Done. Re-attempt booked for 2026-12-26, evening.
```

**TMS requests**
```
GET /v1/ndr?awb=DLVS7408CAA8 -> 500
GET /v1/ndr?awb=DLVS7408CAA8 -> 200
GET /v1/shipments/DLVS7408CAA8 -> 200
POST /v1/shipments/DLVS7408CAA8/reattempt -> 200
    Idempotency-Key: DLVS7408CAA8-reattempt-6e217f8a8929c095bc83
    {"date":"2026-12-26","slot":"evening","note":"Confirmed by customer on chat"}
```

**Shipment afterwards**
```
status=REATTEMPT_SCHEDULED payment_mode=COD opted_out=false
next_attempt={"date":"2026-12-26","slot":"evening"}
2026-12-25T17:05:52.584Z DELIVERY_FAILED CUSTOMER_NOT_REACHABLE
2026-12-25T17:05:53.160Z REATTEMPT_SCHEDULED 2026-12-26 evening: Confirmed by customer on chat
```

## 2. Address change with an unserviceable pincode first

AWB DLVSAE9ADD96. Final chat status: `resolved`.

**Chat**
```
agent: Hi Evidence, this is the delivery assistant for your Wakefit order (DLVSAE9ADD96). Our courier could not find your address. Please send the house number and street, a landmark, and the 6-digit pincode. Reply STOP to stop these messages.
customer: 12, Rose Villa, Baner Road, near SBI ATM, pincode 999999
agent: Sorry, we do not deliver to pincode 999999. Please send another pincode.
customer: 411045
agent: New address: 12, Rose Villa, Baner Road, SBI ATM, Mumbai 411045. Is this correct? (yes / no)
customer: yes
agent: Done. Your address is updated.
```

**TMS requests**
```
GET /v1/ndr?awb=DLVSAE9ADD96 -> 200
GET /v1/pincodes/999999 -> 200
GET /v1/pincodes/411045 -> 200
GET /v1/shipments/DLVSAE9ADD96 -> 200
POST /v1/shipments/DLVSAE9ADD96/address -> 200
    Idempotency-Key: DLVSAE9ADD96-address_update-cb28e68b6077ca1cf5af
    {"line1":"12, Rose Villa, Baner Road","landmark":"SBI ATM","city":"Mumbai","pincode":"411045"}
```

**Shipment afterwards**
```
status=NDR payment_mode=COD opted_out=false
next_attempt=null
2026-12-25T17:05:53.270Z DELIVERY_FAILED ADDRESS_ISSUE
2026-12-25T17:05:53.555Z ADDRESS_UPDATED 12, Rose Villa, Baner Road, 411045
```

## 3. Prepaid

AWB DLVS83F27591. Final chat status: `resolved`.

**Chat**
```
agent: Hi Evidence, this is the delivery assistant for your Wakefit order (DLVS83F27591). Cash of Rs 399 was not ready. You can pay online (reply "pay online") or tell us a day and slot to try again. Reply STOP to stop these messages.
customer: pay online
agent: We will switch this order to online payment and send you a payment link. Is that correct? (yes / no)
customer: yes
agent: Done. Please pay here: https://pay.dellivery.example/DLVS83F27591
```

**TMS requests**
```
GET /v1/ndr?awb=DLVS83F27591 -> 200
GET /v1/shipments/DLVS83F27591 -> 200
POST /v1/shipments/DLVS83F27591/payment-mode -> 200
    Idempotency-Key: DLVS83F27591-prepaid-7a0129404cd242c2e0d4
    {"mode":"prepaid"}
```

**Shipment afterwards**
```
status=NDR payment_mode=PREPAID_PENDING opted_out=false
next_attempt=null
2026-12-25T17:05:53.665Z DELIVERY_FAILED COD_NOT_READY
2026-12-25T17:05:53.858Z PAYMENT_LINK_SENT https://pay.dellivery.example/DLVS83F27591
```

## 4. Return to seller

AWB DLVSAAEE3F13. Final chat status: `rto`.

**Chat**
```
agent: Hi Evidence, this is the delivery assistant for your Wakefit order (DLVSAAEE3F13). The courier noted that the parcel was not accepted. Do you still want it? Tell us a day and slot, or say cancel. Reply STOP to stop these messages.
customer: cancel it
agent: We will return this order to the seller and not deliver it. Is that correct? (yes / no)
customer: yes
agent: Done. The order will be returned. Thank you.
```

**TMS requests**
```
GET /v1/ndr?awb=DLVSAAEE3F13 -> 200
GET /v1/shipments/DLVSAAEE3F13 -> 200
POST /v1/shipments/DLVSAAEE3F13/rto -> 200
    Idempotency-Key: DLVSAAEE3F13-rto-9686343aa0b6c0025b1f
    {"reason":"customer refused"}
```

**Shipment afterwards**
```
status=RTO_CONFIRMED payment_mode=COD opted_out=false
next_attempt=null
2026-12-25T17:05:53.987Z DELIVERY_FAILED CUSTOMER_REFUSED
2026-12-25T17:05:54.174Z RTO_CONFIRMED customer refused
```

## 5. Lost response: the write lands but the reply never arrives

AWB DLVS1BCB3543. Final chat status: `resolved`.

**Chat**
```
agent: Hi Evidence, this is the delivery assistant for your Wakefit order (DLVS1BCB3543). Our courier could not reach you. Which day (today to 3 days ahead, not Sunday) and slot (morning, afternoon, evening) should we try again? Reply STOP to stop these messages.
customer: tomorrow morning
agent: Re-attempt on 2026-12-26, morning. Is this correct? (yes / no)
customer: yes
agent: Done. Re-attempt booked for 2026-12-26, morning.
```

**TMS requests**
```
GET /v1/ndr?awb=DLVS1BCB3543 -> 200
GET /v1/shipments/DLVS1BCB3543 -> 200
POST /v1/shipments/DLVS1BCB3543/reattempt -> 200, response thrown away
    Idempotency-Key: DLVS1BCB3543-reattempt-948fa9482b09ffc0b553
    {"date":"2026-12-26","slot":"morning","note":"Confirmed by customer on chat"}
POST /v1/shipments/DLVS1BCB3543/reattempt -> 200
    Idempotency-Key: DLVS1BCB3543-reattempt-948fa9482b09ffc0b553
    {"date":"2026-12-26","slot":"morning","note":"Confirmed by customer on chat"}
```

**Shipment afterwards**
```
status=REATTEMPT_SCHEDULED payment_mode=COD opted_out=false
next_attempt={"date":"2026-12-26","slot":"morning"}
2026-12-25T17:05:54.281Z DELIVERY_FAILED CUSTOMER_NOT_REACHABLE
2026-12-25T17:05:54.445Z REATTEMPT_SCHEDULED 2026-12-26 morning: Confirmed by customer on chat
```

## 6. Two failed writes (500), then success

AWB DLVSD70A23F7. Final chat status: `resolved`.

**Chat**
```
agent: Hi Evidence, this is the delivery assistant for your Wakefit order (DLVSD70A23F7). Our courier could not reach you. Which day (today to 3 days ahead, not Sunday) and slot (morning, afternoon, evening) should we try again? Reply STOP to stop these messages.
customer: tomorrow morning
agent: Re-attempt on 2026-12-26, morning. Is this correct? (yes / no)
customer: yes
agent: Done. Re-attempt booked for 2026-12-26, morning.
```

**TMS requests**
```
GET /v1/ndr?awb=DLVSD70A23F7 -> 200
GET /v1/shipments/DLVSD70A23F7 -> 200
POST /v1/shipments/DLVSD70A23F7/reattempt -> injected 500 (not sent)
    Idempotency-Key: DLVSD70A23F7-reattempt-46325c390aba9368fba1
    {"date":"2026-12-26","slot":"morning","note":"Confirmed by customer on chat"}
POST /v1/shipments/DLVSD70A23F7/reattempt -> injected 500 (not sent)
    Idempotency-Key: DLVSD70A23F7-reattempt-46325c390aba9368fba1
    {"date":"2026-12-26","slot":"morning","note":"Confirmed by customer on chat"}
POST /v1/shipments/DLVSD70A23F7/reattempt -> 200
    Idempotency-Key: DLVSD70A23F7-reattempt-46325c390aba9368fba1
    {"date":"2026-12-26","slot":"morning","note":"Confirmed by customer on chat"}
```

**Shipment afterwards**
```
status=REATTEMPT_SCHEDULED payment_mode=COD opted_out=false
next_attempt={"date":"2026-12-26","slot":"morning"}
2026-12-25T17:06:52.815Z DELIVERY_FAILED CUSTOMER_NOT_REACHABLE
2026-12-25T17:06:54.147Z REATTEMPT_SCHEDULED 2026-12-26 morning: Confirmed by customer on chat
```

## 7. Opt-out

AWB DLVS3315D8AD. Final chat status: `opted_out`.

**Chat**
```
agent: Hi Evidence, this is the delivery assistant for your Wakefit order (DLVS3315D8AD). Our courier could not reach you. Which day (today to 3 days ahead, not Sunday) and slot (morning, afternoon, evening) should we try again? Reply STOP to stop these messages.
customer: STOP
agent: You will not receive any more messages from us.
```

**TMS requests**
```
GET /v1/ndr?awb=DLVS3315D8AD -> 200
POST /v1/shipments/DLVS3315D8AD/opt-out -> 200
    Idempotency-Key: DLVS3315D8AD-opt_out-f0d9687310a3aa8020f9
    {}
```

**Shipment afterwards**
```
status=NDR payment_mode=COD opted_out=true
next_attempt=null
2026-12-25T17:06:54.261Z DELIVERY_FAILED CUSTOMER_NOT_REACHABLE
2026-12-25T17:06:54.402Z CUSTOMER_OPTED_OUT 
```

## 8. Rate limit (429)

31 raw requests on a fresh key drew 1 429 response(s). The client's next call waited and succeeded after 4 s:

```
GET /v1/pincodes/411045 -> 429, retry-after 4s
GET /v1/pincodes/411045 -> 200
```

## 9. Test hook response time, 20 conversations in parallel

One API key, client limited to 28 TMS requests a minute. All 20 send each step at the same moment.

| Step | Requests | Fastest s | Median s | Slowest s | Errors |
|---|---|---|---|---|---|
| start | 20 | 0.1 | 0.2 | 0.9 | 0 |
| message (no write) | 20 | 0.0 | 0.0 | 0.1 | 0 |
| confirm (write) | 20 | 59.3 | 60.1 | 119.3 | 0 |

Final chat statuses: `{"resolved":20}`. TMS requests sent: 67.


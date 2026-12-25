// Rule-based understanding of customer messages (English, Hinglish, Hindi, Tamil, Latin-script Tamil).
// Rules run first because they are free, predictable and keep addresses away from third parties.

const has = (text, pattern) => pattern.test(text);

// Devanagari (०-९) and Tamil (௦-௯) digits become 0-9 so pincodes, dates and times parse.
export const normalize = (text) =>
  text.replace(/[\u0966-\u096F\u0BE6-\u0BEF]/g, (d) => String(d.charCodeAt(0) - (d.charCodeAt(0) < 0x0a00 ? 0x0966 : 0x0be6)))
    .replace(/’/g, "'");

// --- Language ---

const HINGLISH = /\b(hai|hain|nahi|nahin|kar|karo|bhej|kal|parso|aaj|subah|dopahar|shaam|haan|mujhe|mera|meri|kya|hoon|tha|thi|paas|chahiye|bhaiya|aap|tum|doge|karunga|lunga|galat|sahi|wapas|batao|pata|ghar|bekaar|pagal|dijiye)\b/i;
const TANGLISH = /\b(naalaiku|naalaikku|naalaki|nalaiku|nalaikku|naalai|inniku|innaikku|saayangalam|sayangalam|kaalai|kaalaila|madhiyam|maalai|vaanga|vendam|vendaam|aama|aamaa|illai|seri|neenga|yaaru|yaarum|enakku|pannunga|pannala|anuppadheenga|evvalavu|pakkathula|varala|varalam|panren)\b/i;

export function detectLanguage(text) {
  if (/[\u0B80-\u0BFF]/.test(text) || TANGLISH.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (HINGLISH.test(text)) return 'hinglish';
  // Numbers, "ok" or "STOP" say nothing about the language: keep whatever we had.
  return /[a-z]{3,}\s+[a-z]{2,}/i.test(text) ? 'en' : null;
}

// --- Intents ---

export function isStop(text) {
  const t = text.trim().toLowerCase().replace(/[.!।]+$/g, '');
  return (
    /^(stop it|stop|unsubscribe|opt[\s-]?out|रोकें|बंद करो|நிறுத்து|நிறுத்துங்கள்)( (please|pls))?$/.test(t) ||
    /\bstop (messaging|sending|texting|these messages|bhejna|message)\b/.test(t) ||
    /\b(do not|don'?t) (message|text|contact) me\b/.test(t) ||
    /(message|msg|मैसेज) (mat bhej|band kar|मत भेज|बंद कर)|message (anupp?a(dh|th)?|pann?a(dh|th))(eenga|inga)|மெசேஜ் அனுப்பாதீர்கள்/.test(t)
  );
}

const ABUSE = /\b(idiots?|useless|stupid|nonsense|shut up|worst|go to hell|fraud|scam|bakwas|bekaar|bekar|pagal|bewakoof|dimaag mat|chutiya|harami)\b|बेकार|पागल|बकवास|परेशान मत|பயனற்ற|தொல்லை|முட்டாள்/i;
const PROMISE = /\d\s*%|\b(discount|refund|cashback|coupon|free delivery|delivery free|compensation|off de)\b|छूट|रिफंड|மாற்றுப் பணம்|தள்ளுபடி|பணத்தைத் திருப்பி/i;
const RTO = /never ordered|not ordered|didn'?t order|did not order|don'?t want|dont want|do not want|no longer (need|want)|cancel|return it|send it back|refuse|order hi nahi|order nahi (kiya|kia)|nahi chahiye|nahin chahiye|wapas (le|bhej)|mat bhejo|\bvendaa?m\b|ऑर्डर नहीं|नहीं चाहिए|वापस (ले|भेज)|रद्द|ஆர்டர் செய்யவில்லை|வேண்டாம்|ரத்து|திருப்பி அனுப்ப/i;
const KEEP = /(don'?t|dont|do not|please don'?t) (cancel|return)|cancel (mat|na) (kar|karo)|cancel pann?a vendaa?m|रद्द (मत|न) कर|ரத்து செய்ய வேண்டாம்/i;
const PREPAID = /\bupi\b|g ?pay|phone ?pe|paytm|by card|pay (online|now)|online (pay|payment|la)|prepaid|payment link|link bhej|ऑनलाइन|भुगतान लिंक|ஆன்லைன|யுபிஐ/i;
const OFFTOPIC = /cricket|match|score|movie|song|weather|joke|recommend|good phone|accha phone|मैच|मौसम|மேட்ச்|வானிலை/i;
const IDENTITY = /who\s*(are|r)\s*(you|u)\b|who('?s| is) this|\b(is|r) (this|it|u) (a )?(scam|fraud|spam|genuine|real|fake)|\b(fraud|scam|fake) (toh |to )?nahi|are (you|u) (a )?(bot|human|real|robot)|\bkaun\s*(ho|hai|bol)|आप कौन|कौन हो|(நீங்க|நீங்கள்)\s*யார்|neengal? yaaru|yaaru? neenga/i;
// "I never refused" contains "refuse" but means the opposite: it is removed before looking for a return.
const DISPUTE = /(never|not|didn'?t|did not) refused?|no ?(one|body) (came|called|visited|turned up)|koi (nahi|nahin) aaya|कोई नहीं आया|(maine )?mana (nahi|nahin) kiya|(मैंने )?मना नहीं किया|யாரும் வரவில்லை|(நான் )?மறுக்கவில்லை|yaarum varala|refuse pann?ala/gi;
const HUMAN = /(talk|speak|chat) (to|with) (a |an |the |your )?(human|person|agent|someone|somebody|executive|representative|manager|team)|connect me|customer (care|service|support)|\bcall me\b|call (karo|kijiye|kar do|pannunga|pannu)|कॉल (करो|करें|कीजिए)|insaan se|(kisi|किसी) (\S+ )?(se|से) (baat|बात)|என்னை அழைக்க/i;
const NO_CALL = /(don'?t|dont|do not|before) (\w+ )?call/i;
const PROBLEMS = [
  ['says the product is damaged', /damaged|broken|defective|wrong (item|product)|\btoota\b|टूटा|சேதம்|உடைந்த/i],
  ['says the parcel was already received', /already (received|got|delivered|have)|mil (gaya|gya|chuka)|मिल (गया|चुका)|கிடைத்துவிட்டது|kidaichiduchu/i],
];
const AMOUNT = /how much|(what('?s| is)? (the |my )?|total )(amount|price|cost)|amount (kya|kitna|\?)|kitn[aei] (paisa|paise|amount|rupay|rupaye|rupee|dena)|कितने (रुपये|पैसे)|कितना (पैसा|देना)|எவ்வளவு|evvalavu/i;

export const isAbusive = (text) => has(text, ABUSE);
export const asksForPromise = (text) => has(text, PROMISE);
export const asksWhoWeAre = (text) => has(text, IDENTITY);
export const disputesAttempt = (text) => text.search(DISPUTE) >= 0;
export const withoutDispute = (text) => text.replace(DISPUTE, ' ');
export const asksForHuman = (text) => has(text, HUMAN) && !has(text, NO_CALL);
export const reportsProblem = (text) => PROBLEMS.find(([, pattern]) => pattern.test(text))?.[0] || null;
export const asksAmount = (text) => has(text, AMOUNT);
export const wantsReturn = (text) => has(text, RTO) && !has(text, KEEP);
export const wantsPrepaid = (text) => has(text, PREPAID);
export const isOffTopic = (text) => has(text, OFFTOPIC);

// --- Yes and no ---

const YES = /^\s*(yes+|yeah|yep|yup|ya|y|k|correct|confirm|confirmed|ok|okay|sure|right|haan|haa|ha|han|ji|sahi|theek|thik|aama|aamaa|seri|sari|हाँ|हां|जी|सही|ठीक|ஆம்|சரி|ஆமாம்)(?![a-z])/i;
const NO = /^\s*(no|nope|wrong|incorrect|nahi|nahin|galat|illa|illai|👎|नहीं|गलत|இல்லை|தவறு)(?![a-z])/iu;

export const isYes = (text) => has(text, YES) && !NO.test(text);
export const isNo = (text) => has(text, NO);
// A thumbs-up counts only as an answer to a confirmation question; the caller checks that.
export const isThumbsUp = (text) => /^\s*(👍|👌|✅)/u.test(text);
export const hedges = (text) => /\b(no|not|nahi|nahin|but|lekin|magar|instead|change)\b|नहीं|लेकिन|மாற்று|ஆனால்|இல்லை/i.test(text);

// --- Delivery day ---

const TOMORROW = String.raw`\b(?:tom+or+ow|tom+or+o|2mor+o+w?|tmrw?)\b`;
const DAY_WORDS = [
  [2, new RegExp(`day after(?: ${TOMORROW})?|\\bparso[n]?\\b|\\bnaalai ?marunaal\\b|\\bnaalan?n?inniku\\b|परसों|நாளை மறுநாள்|நாளன்று`, 'gi')],
  [1, new RegExp(`${TOMORROW}|\\bkal(?:ke)?\\b|\\bn(?:aa|a)lai(?:ku|kku)?\\b|\\bnaalaki\\b|कल|நாளை`, 'gi')],
  [0, /\btoday\b|\btonight\b|\baaj\b|\bin(?:ni|nai)k+u\b|\bindru\b|आज|இன்று|இன்றிரவு/gi],
];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NEGATED_AFTER = /^\s*(ko\s+)?(nahi|nahin|not|vendaa?m|नहीं|வேண்டாம்|இல்லை)/i;
const NEGATED_BEFORE = /(\bnot|n't)\s+((be|at|home|there|available|free)\s+){0,3}$/i;
const NUMBER_WORDS = { ek: 1, do: 2, teen: 3, char: 4, एक: 1, दो: 2, तीन: 3, चार: 4, rendu: 2, moonu: 3 };
const DAYS_AHEAD = /(?:\b(?:after|in)\s+(\d{1,2})\s+days?\b)|(?:\b(\d{1,2})\s+days?\s+(?:later|after)\b)|(?:(\d{1,2}|\bek|\bdo|\bteen|\bchar|एक|दो|तीन|चार)\s+(?:din|दिन)\s+(?:baad|बाद))|(?:(\d{1,2}|\brendu|\bmoonu)\s+naal\s+kazhi)/i;

export const mentionsDay = (text) => DAY_WORDS.some(([, pattern]) => text.search(pattern) >= 0);

// today is a "YYYY-MM-DD" string in IST. Returns how many days ahead, or null.
export function parseDayOffset(text, today) {
  const ahead = text.match(DAYS_AHEAD)?.slice(1).find(Boolean);
  if (ahead) return NUMBER_WORDS[ahead.toLowerCase()] ?? Number(ahead);
  let rest = text;
  for (const [offset, pattern] of DAY_WORDS) {
    for (const match of rest.matchAll(pattern)) {
      const before = rest.slice(0, match.index);
      const after = rest.slice(match.index + match[0].length);
      if (!NEGATED_AFTER.test(after) && !NEGATED_BEFORE.test(before)) return offset;
    }
    rest = rest.replace(pattern, ' '); // so "day after tomorrow" is not re-read as "tomorrow"
  }
  const base = new Date(`${today}T00:00:00Z`);
  const named = WEEKDAYS.findIndex((day) => rest.toLowerCase().includes(day));
  if (named >= 0) return (named - base.getUTCDay() + 7) % 7 || 7;
  const ordinal = rest.match(/\b([0-3]?\d)\s*(st|nd|rd|th|tarikh|तारीख|தேதி)(?![a-z])/i);
  if (ordinal) {
    for (let offset = 0; offset < 32; offset++) {
      if (new Date(base.getTime() + offset * 86_400_000).getUTCDate() === Number(ordinal[1])) return offset;
    }
  }
  return null;
}

// --- Delivery slot: a slot word first, otherwise a clock time ---

const slotOfHour = (hour) => (hour >= 6 && hour < 12 ? 'morning' : hour >= 12 && hour < 16 ? 'afternoon' : hour >= 16 && hour <= 21 ? 'evening' : null);
// "5 baje" without am/pm: delivery hours run 8 am to 7 pm, so 1 to 7 means afternoon or evening.
const daytime = (hour) => (hour >= 1 && hour <= 7 ? hour + 12 : hour);

export function parseSlot(text) {
  if (/morning|\bmrng\b|\bsubah\b|\bkaalai(la)?\b|सुबह|காலை/i.test(text)) return 'morning';
  if (/after ?noon|\bdop?a?har\b|\bdopahar\b|\bma(dh|th)iyam\b|दोपहर|மதியம்|பிற்பகல்/i.test(text)) return 'afternoon';
  if (/evening|\bevng\b|\beve\b|tonight|\bshaam\b|\bsham\b|\bs(aa|a)y(a|aa)ng(a)?lam\b|\bmaalai\b|\braat\b|शाम|रात|மாலை|இரவு/i.test(text)) return 'evening';
  const exact = text.match(/\b(1[0-2]|0?[1-9])(?::[0-5]\d)?\s*([ap])\.?m\b/i);
  if (exact) return slotOfHour((Number(exact[1]) % 12) + (exact[2].toLowerCase() === 'p' ? 12 : 0));
  const bare = text.match(/between\s+(\d{1,2})\s*(?:and|to|-)\s*\d{1,2}\b/i)
    || text.match(/(?<!\d)(\d{1,2})(?::[0-5]\d)?\s*(?:baje|बजे|mani\b|மணி|o'?clock)/i)
    || (mentionsDay(text) && text.match(/\bat\s+(\d{1,2})(?![\d\w/-])/i));
  return bare ? slotOfHour(daytime(Number(bare[1]))) : null;
}

// --- Address ---

const LANDMARK = [
  /(?:\bnear\b|\blandmark\b[\s:-]*|\bopposite\b|\bopp\.|\bbehind\b|\bbeside\b|\bnext to\b|\bin front of\b|\bclose to\b)\s*([^,.।\n]+)/i,
  /([^,.।\n]+?)\s*(?:ke paas|ke pas|ke bagal( mein| me)?|ke saamne|ke samne|ke peeche|pakkathula|के पास|के सामने|के बगल( में)?|के पीछे|அருகில்|அருகே|பக்கத்தில்|எதிரில்)/i,
];
const PIN_LABEL = /(pin\s?code|\bpin\b|पिन\s?कोड|பின்கோடு|அஞ்சல் குறியீடு)/gi;
const LEAD_IN = /^.*?(full address|new address|correct address|address is|it is|सही पता|சரியான முகவரி)\s*(is)?\s*[:-]?\s*/i;

export const isBarePincode = (text) => /^\s*[1-9]\d{2}\s?\d{3}\s*[.।]?\s*$/.test(text);
export const hasStreetWords = (text) =>
  /\b(flat|house|door no|h\.? ?no|plot|road|rd|street|sector|nagar|colony|lane|gali|cross|main|apartments?|society|block|phase|floor|residency|villa|marg|enclave|vihar)\b|मकान|घर नंबर|गली|नगर|தெரு|வீடு/i.test(text);

export function parseAddress(text) {
  const result = {};
  // A 5 or 7 digit number next to other address text is a mistyped pincode, not a house number.
  const pin = text.match(/(?<![\d-])([1-9]\d{2}\s?\d{3})(?![\d])/);
  const badPin = !pin && text.match(/(?:(?:pin\s?code|\bpin\b|पिनकोड|பின்கோடு)\s*[:-]?\s*(\d{3,8}))|(?<![\d-])(\d{5}|\d{7})(?!\d)/i);
  if (pin) result.pincode = pin[1].replace(/\s/g, '');
  if (badPin) result.pincode = badPin[1] || badPin[2];

  let rest = text;
  for (const found of [pin, badPin]) if (found) rest = rest.replace(found[0], ' ');
  rest = rest.replace(PIN_LABEL, ' ');

  for (const pattern of LANDMARK) {
    const match = rest.match(pattern);
    if (match) {
      result.landmark = match[1].replace(LEAD_IN, '').trim();
      rest = rest.replace(match[0], ' ');
      break;
    }
  }

  // Drop opening sentences such as "The address is wrong." that carry no house number.
  const sentences = rest.split(/(?<=[.।!?])\s+/);
  while (sentences.length && !/\d/.test(sentences[0])) sentences.shift();
  const line1 = sentences
    .join(' ')
    .replace(LEAD_IN, '')
    .split(',')
    .map((part) => part.replace(/\b(hai|है)\b/g, '').replace(/^[\s:;.-]+|[\s:;.।-]+$/g, ''))
    .filter(Boolean)
    .join(', ');
  // A usable street line has a house number and some words.
  if (/\d/.test(line1) && /\p{L}[\p{L}\p{M}]+/u.test(line1) && line1.length >= 6) result.line1 = line1;
  return result;
}

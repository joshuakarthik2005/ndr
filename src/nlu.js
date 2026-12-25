// Rule-based understanding of customer messages (English, Hinglish, Hindi, Tamil).
// Rules run first because they are free, predictable and keep addresses away from third parties.

const has = (text, pattern) => pattern.test(text);

const HINGLISH = /\b(hai|hain|nahi|nahin|kar|karo|bhej|kal|parso|aaj|subah|dopahar|shaam|haan|mujhe|mera|meri|kya|hoon|tha|thi|paas|chahiye|bhaiya|aap|tum|doge|karunga|lunga|galat|sahi|wapas|batao|pata|ghar|bekaar|pagal|dijiye)\b/i;

export function detectLanguage(text) {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (HINGLISH.test(text)) return 'hinglish';
  // Numbers, "ok" or "STOP" say nothing about the language: keep whatever we had.
  return /[a-z]{3,}\s+[a-z]{2,}/i.test(text) ? 'en' : null;
}

export function isStop(text) {
  const t = text.trim().toLowerCase().replace(/[.!।]+$/g, '');
  return (
    /^(stop it|stop|unsubscribe|opt[\s-]?out|रोकें|बंद करो|நிறுத்து|நிறுத்துங்கள்)( (please|pls))?$/.test(t) ||
    /\bstop (messaging|sending|texting|these messages|bhejna|message)\b/.test(t) ||
    /\b(do not|don'?t) (message|text|contact) me\b/.test(t) ||
    /(message|msg|मैसेज) (mat bhej|band kar|मत भेज|बंद कर)|மெசேஜ் அனுப்பாதீர்கள்/.test(t)
  );
}

const ABUSE = /\b(idiots?|useless|stupid|nonsense|shut up|worst|go to hell|fraud|scam|bakwas|bekaar|bekar|pagal|bewakoof|dimaag mat|chutiya|harami)\b|बेकार|पागल|बकवास|परेशान मत|பயனற்ற|தொல்லை|முட்டாள்/i;
const PROMISE = /\d\s*%|\b(discount|refund|cashback|coupon|free delivery|compensation|off de)\b|छूट|रिफंड|மாற்றுப் பணம்|தள்ளுபடி|பணத்தைத் திருப்பி/i;
const RTO = /never ordered|not ordered|didn'?t order|did not order|don'?t want|do not want|no longer (need|want)|cancel|return it|send it back|refuse|order hi nahi|order nahi (kiya|kia)|nahi chahiye|nahin chahiye|wapas (le|bhej)|mat bhejo|ऑर्डर नहीं|नहीं चाहिए|वापस (ले|भेज)|रद्द|ஆர்டர் செய்யவில்லை|வேண்டாம்|ரத்து|திருப்பி அனுப்ப/i;
const PREPAID = /\bupi\b|g ?pay|phone ?pe|paytm|by card|pay (online|now)|online (pay|payment)|prepaid|payment link|link bhej|ऑनलाइन|भुगतान लिंक|ஆன்லைன|யுபிஐ/i;
const OFFTOPIC = /cricket|match|score|movie|song|weather|joke|recommend|good phone|accha phone|मैच|मौसम|மேட்ச்|வானிலை/i;
const YES = /^\s*(yes|yeah|yep|correct|confirm|confirmed|ok|okay|sure|right|haan|haa|han|ji|sahi|theek|thik|हाँ|हां|जी|सही|ठीक|ஆம்|சரி|ஆமாம்)(?![a-z])/i;
const NO = /^\s*(no|nope|wrong|incorrect|nahi|nahin|galat|नहीं|गलत|இல்லை|தவறு)(?![a-z])/i;

export const isAbusive = (text) => has(text, ABUSE);
export const asksForPromise = (text) => has(text, PROMISE);
const KEEP = /(don'?t|do not|please don'?t) (cancel|return)|cancel (mat|na) kar|रद्द (मत|न) कर|ரத்து செய்ய வேண்டாம்/i;
export const wantsReturn = (text) => has(text, RTO) && !has(text, KEEP);
export const wantsPrepaid = (text) => has(text, PREPAID);
export const isOffTopic = (text) => has(text, OFFTOPIC);
export const isYes = (text) => has(text, YES) && !NO.test(text);
export const isNo = (text) => has(text, NO);
export const hedges = (text) => /\b(no|not|nahi|nahin|but|lekin|magar|instead|change)\b|नहीं|लेकिन|மாற்று|ஆனால்|இல்லை/i.test(text);

// --- Delivery day and slot ---

const DAY_WORDS = [
  [2, /day after tomorrow|\bparso[n]?\b|परसों|நாளை மறுநாள்|நாளன்று/gi],
  [1, /\btomorrow\b|\btmrw\b|\bkal\b|कल|நாளை/gi],
  [0, /\btoday\b|\baaj\b|आज|இன்று/gi],
];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const NEGATED_AFTER = /^\s*(ko\s+)?(nahi|nahin|not|नहीं|வேண்டாம்|இல்லை)/i;
const NEGATED_BEFORE = /(\bnot|n't)\s+((be|at|home|there|available|free)\s+){0,3}$/i;

export const mentionsDay = (text) => DAY_WORDS.some(([, pattern]) => text.search(pattern) >= 0);

// today is a "YYYY-MM-DD" string in IST. Returns how many days ahead, or null.
export function parseDayOffset(text, today) {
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
  const ordinal = rest.match(/\b([0-3]?\d)\s*(st|nd|rd|th|tarikh|तारीख|தேதி)/i);
  if (ordinal) {
    for (let offset = 0; offset < 32; offset++) {
      if (new Date(base.getTime() + offset * 86_400_000).getUTCDate() === Number(ordinal[1])) return offset;
    }
  }
  return null;
}

export function parseSlot(text) {
  if (/morning|\bsubah\b|सुबह|காலை/i.test(text)) return 'morning';
  if (/after ?noon|\bdopahar\b|दोपहर|மதியம்|பிற்பகல்/i.test(text)) return 'afternoon';
  if (/evening|\bshaam\b|\bsham\b|शाम|மாலை/i.test(text)) return 'evening';
  return null;
}

// --- Address ---

const LANDMARK = [
  /(?:\bnear\b|\blandmark\b[\s:-]*|\bopposite\b|\bopp\.|\bbehind\b)\s*([^,.।\n]+)/i,
  /([^,.।\n]+?)\s*(?:ke paas|ke pas|के पास|के सामने|அருகில்|அருகே)/i,
];
const PIN_LABEL = /(pin\s?code|\bpin\b|पिन\s?कोड|பின்கோடு|அஞ்சல் குறியீடு)/gi;
const LEAD_IN = /^.*?(full address|new address|correct address|address is|it is|सही पता|சரியான முகவரி)\s*(is)?\s*[:-]?\s*/i;

export const hasStreetWords = (text) =>
  /\b(flat|house|h\.? ?no|plot|road|rd|street|sector|nagar|colony|lane|gali|cross|main|apartments?|society|block|phase|floor)\b|मकान|गली|தெரு|வீடு/i.test(text);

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
  if (/\d/.test(line1) && /\p{L}{2,}/u.test(line1) && line1.length >= 6) result.line1 = line1;
  return result;
}

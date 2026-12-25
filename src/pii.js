// Masking for anything that leaves our system (LLM prompts) or is written to logs.

const PHONE = /(?<!\d)(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
// Phone numbers typed into the chat are removed before the message is stored or parsed.
export const redactPhones = (text) => String(text).replace(PHONE, '[PHONE]');

export function maskPII(text, names = []) {
  let out = String(text ?? '');
  for (const name of names.flatMap((n) => String(n || '').split(/\s+/)).filter((n) => n.length > 2)) {
    out = out.replace(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[NAME]');
  }
  return out
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[EMAIL]')
    .replace(/(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/g, '[PHONE]')
    .replace(/\d+/g, '#');
}

// Addresses cannot be reliably masked word by word, so such messages are never sent to the LLM.
const ADDRESS_HINT = /\d|flat|house|plot|road|street|sector|nagar|colony|lane|cross|apartment|near|landmark|pincode|villa|park|layout|marg|chowk|enclave|vihar|puram|palya|tower|residency|bazaar|temple|school|society|behind|beside|opposite|next to|address|पता|गली|मकान|के पास|முகவரி|தெரு|அருகில்|ke paas|gali|makaan|\bpata\b/i;
export const looksLikeAddress = (text) => ADDRESS_HINT.test(text);

export const maskPhone = (phone) => (phone ? `******${String(phone).slice(-4)}` : '');

// Log details never include message text or addresses; this is a second line of defence.
export function log(event, details = {}) {
  const safe = JSON.stringify(details)
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[EMAIL]')
    .replace(/(?<![\w])(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![\w])/g, '[PHONE]')
    .replace(/(?<![\w])\d{6}(?![\w])/g, '[PINCODE]');
  console.log(JSON.stringify({ at: new Date().toISOString(), event, details: JSON.parse(safe) }));
}

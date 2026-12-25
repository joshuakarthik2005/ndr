// Customer chat. Messages are only ever placed with textContent, never as HTML.
const $ = (id) => document.getElementById(id);
const id = location.pathname.split('/').pop();

// Each button sends words the agent reads in that language: [yes, no] and [days, slots, pay online].
const QUICK = {
  en: { confirm: ['yes', 'no'], ask: ['today', 'tomorrow', 'day after tomorrow', 'morning', 'afternoon', 'evening', 'pay online'] },
  hinglish: { confirm: ['haan', 'nahi'], ask: ['aaj', 'kal', 'parso', 'subah', 'dopahar', 'shaam', 'online payment karna hai'] },
  hi: { confirm: ['हाँ', 'नहीं'], ask: ['आज', 'कल', 'परसों', 'सुबह', 'दोपहर', 'शाम', 'ऑनलाइन'] },
  ta: { confirm: ['ஆம்', 'இல்லை'], ask: ['இன்று', 'நாளை', 'நாளை மறுநாள்', 'காலை', 'மதியம்', 'மாலை', 'ஆன்லைன்'] },
};

let shown = -1;
let busy = false;

const el = (tag, text, props = {}) => Object.assign(document.createElement(tag), { textContent: text ?? '', ...props });
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function fail(message) {
  $('error').textContent = message || '';
  $('error').hidden = !message;
}

function bubble(from, text, at) {
  const node = el('div', text, { className: `bubble ${from === 'customer' ? 'customer' : from}` });
  if (at) node.append(el('time', clock(at)));
  return node;
}

function renderQuick(data) {
  const set = QUICK[data.language] || QUICK.en;
  let words = [];
  if (!data.human && data.status === 'awaiting_confirm') words = set.confirm;
  if (!data.human && ['awaiting_reply', 'no_reply'].includes(data.status)) words = set.ask;
  if (data.status !== 'opted_out') words = [...words, 'STOP'];
  $('quick').replaceChildren(...words.map((word) => {
    const button = el('button', word, { type: 'button', disabled: busy });
    button.onclick = () => send(word);
    return button;
  }));
}

async function refresh() {
  if (busy) return;
  const res = await fetch(`/api/chat/${id}`);
  if (res.status === 404) {
    $('log').replaceChildren(el('p', 'This chat link is not valid.', { className: 'empty' }));
    $('form').hidden = true;
    return;
  }
  if (!res.ok) throw new Error('Could not load the chat.');
  const data = await res.json();
  $('brand').textContent = `${data.brand} delivery`;
  $('avatar').textContent = data.brand[0];
  $('awb').textContent = `Shipment ${data.awb}`;
  document.title = `${data.brand} delivery chat`;
  if (data.messages.length === shown) return;
  shown = data.messages.length;
  $('log').replaceChildren(...data.messages.map((m) => bubble(m.from, m.text, m.at)));
  $('log').scrollTop = $('log').scrollHeight;
  renderQuick(data);
}

function setBusy(value) {
  busy = value;
  $('send').disabled = value;
  for (const button of $('quick').children) button.disabled = value;
}

async function send(text) {
  if (busy || !text.trim()) return;
  setBusy(true);
  fail('');
  const typing = el('div', '', { className: 'bubble typing' });
  $('log').append(bubble('customer', text), typing);
  $('log').scrollTop = $('log').scrollHeight;
  try {
    const res = await fetch(`/api/chat/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    if (!res.ok) throw new Error(res.status === 429 ? 'Too many messages. Please wait a minute.' : 'Message not sent. Please try again.');
    $('text').value = '';
  } catch (error) {
    fail(error.message);
  }
  typing.remove();
  setBusy(false);
  shown = -1;
  await refresh().catch((error) => fail(error.message));
}

$('form').onsubmit = (event) => {
  event.preventDefault();
  send($('text').value.trim());
};
$('theme').onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('theme', next);
};
document.documentElement.dataset.theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

const poll = () => refresh().catch(() => fail('Connection problem. Retrying…'));
poll();
setInterval(poll, 3000);

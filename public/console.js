// Ops console. Customer text is only ever placed with textContent, never as HTML.
const $ = (id) => document.getElementById(id);
const REASONS = {
  CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address problem',
  FUTURE_DELIVERY_REQUESTED: 'Wants it later', CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash not ready',
};
const STATUSES = {
  awaiting_reply: ['Waiting for customer', ''], awaiting_confirm: ['Waiting for yes/no', ''],
  resolved: ['Rescued', 'ok'], rto: ['Returning to seller', 'warn'], handoff: ['Needs a person', 'bad'],
  no_reply: ['No reply', 'warn'], closed: ['Closed (abuse)', 'warn'], opted_out: ['Opted out', 'warn'],
};
const LANGUAGES = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };

let password = sessionStorage.getItem('ops') || '';
let conversations = [];
let selected = null;
let attentionOnly = true;
let tab = 'chat';

const el = (tag, text, props = {}) => Object.assign(document.createElement(tag), { textContent: text ?? '', ...props });
const time = (at) => new Date(at).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const ago = (at) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(at)) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  return minutes < 1440 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.floor(minutes / 1440)} d`;
};
const badge = (status, human) => {
  const [label, tone] = STATUSES[status] || [status, ''];
  return el('span', human ? `${label} · you` : label, { className: `badge ${tone}` });
};

function fail(message) {
  $('error').textContent = message || '';
  $('error').hidden = !message;
}

function showLogin(message) {
  password = '';
  sessionStorage.removeItem('ops');
  $('app').hidden = true;
  $('login').hidden = false;
  $('loginError').textContent = message || '';
  $('loginError').hidden = !message;
}

async function api(path, body) {
  const res = await fetch(`/api/ops/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-ops-password': password, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (res.status === 401) {
    showLogin('Wrong password.');
    throw new Error('Signed out');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// Runs a button action and shows what went wrong, if anything.
const act = (task) => async (event) => {
  event?.preventDefault();
  try {
    fail('');
    await task();
  } catch (error) {
    fail(error.message);
  }
};

function renderMetrics(m) {
  const show = (value, suffix = '') => (value === null || value === undefined ? 'No data' : `${value}${suffix}`);
  const cards = [
    ['Contacted', m.contacted], ['Resolved', m.resolved], ['Rescued', show(m.rescuedPercent, '%')],
    ['Median time to resolve', show(m.medianMinutesToResolve, ' min')], ['Reached within 30 min', show(m.reachedIn30Percent, '%')],
    ['Cost per rescue (est.)', m.costPerRescuedInr === null ? 'No data' : `₹${m.costPerRescuedInr}`],
  ];
  $('metrics').replaceChildren(...cards.map(([label, value]) => {
    const card = el('div', '', { className: 'card solid' });
    card.append(el('span', label, { className: 'muted small' }), el('b', value));
    return card;
  }));
  const table = (title, rows, names) => {
    const node = el('table', '', { className: 'solid' });
    const head = node.createTHead().insertRow();
    head.append(...[title, 'Contacted', 'Resolved', 'Rescued %'].map((t) => el('th', t)));
    const body = node.createTBody();
    for (const row of rows) body.insertRow().append(...[names[row.name] || row.name, row.contacted, row.resolved, show(row.rescuedPercent)].map((v) => el('td', v)));
    return node;
  };
  $('breakdown').replaceChildren(table('Reason', m.byReason, REASONS), table('Language', m.byLanguage, LANGUAGES));
}

function renderList() {
  const search = $('search').value.trim().toLowerCase();
  const rows = conversations.filter((c) =>
    (!attentionOnly || c.waiting) && (!search || c.awb.toLowerCase().includes(search))
    && ['status', 'reason', 'brand', 'language'].every((key) => !$(key).value || c[key] === $(key).value));
  if (attentionOnly) rows.sort((a, b) => a.lastMessageAt.localeCompare(b.lastMessageAt)); // longest waiting first
  $('empty').hidden = rows.length > 0;
  $('empty').textContent = attentionOnly ? 'Nothing needs attention. See “All chats”.' : 'No chats match these filters.';
  const focused = document.activeElement?.dataset?.id;
  $('rows').replaceChildren(...rows.map((c) => {
    const tr = el('tr', '', { className: c.id === selected ? 'selected' : '' });
    const open = el('button', c.awb, { className: 'link' });
    open.dataset.id = c.id;
    const first = el('td');
    first.append(open, el('div', `${c.brand} · ${REASONS[c.reason] || c.reason} · ${LANGUAGES[c.language]}`, { className: 'small' }));
    const status = el('td');
    status.append(badge(c.status, c.human));
    if (c.attentionReason) status.append(el('div', c.attentionReason, { className: 'small' }));
    const done = ['resolved', 'rto', 'opted_out', 'closed'].includes(c.status) && !c.attentionReason;
    tr.append(first, status, el('td', done ? '–' : ago(c.lastMessageAt)), el('td', c.lastMessage, { className: 'last' }));
    tr.onclick = act(() => select(c.id));
    return tr;
  }));
  if (focused) $('rows').querySelector(`[data-id="${focused}"]`)?.focus();
}

async function loadList() {
  const data = await api('conversations');
  conversations = data.conversations;
  renderMetrics(data.metrics);
  renderList();
}

async function loadDetail() {
  if (!selected) return;
  const id = selected;
  const c = await api(`conversations/${id}`);
  if (id !== selected) return; // another chat was picked meanwhile
  $('placeholder').hidden = true;
  $('chat').hidden = false;
  $('title').textContent = c.awb;
  const fresh = badge(c.status, c.human);
  Object.assign($('badge'), { textContent: fresh.textContent, className: fresh.className });
  $('sub').textContent = `${c.customerName} ${c.phoneMasked} · ${c.brand} · ${REASONS[c.reason] || c.reason} · ₹${c.amount} · ${c.city}`;
  $('why').hidden = !c.attentionReason;
  $('why').textContent = `Needs attention: ${c.attentionReason}`;
  $('takeover').hidden = !c.human;
  $('handled').hidden = !c.attentionReason;
  $('reset').hidden = !(c.demo && c.status === 'opted_out');
  $('reset').onclick = act(async () => {
    await api(`conversations/${id}/reset-test-customer`, {});
    await refresh();
    fail('Test customer reset. Create a new test NDR.');
  });
  $('toggle').textContent = c.human ? 'Release to agent' : 'Take over';
  $('toggle').onclick = act(async () => { await api(`conversations/${id}/${c.human ? 'release' : 'takeover'}`, {}); await refresh(); });
  $('open').href = `/chat/${id}`;
  $('replyForm').hidden = !c.human || tab !== 'chat';
  const box = $('messages');
  if (box.dataset.key !== `${id}:${c.messages.length}`) {
    box.dataset.key = `${id}:${c.messages.length}`;
    box.replaceChildren(...c.messages.map((m) => {
      const bubble = el('div', m.text, { className: `bubble ${m.from}` });
      bubble.append(el('time', `${m.from} · ${time(m.at)}`));
      return bubble;
    }));
    box.lastElementChild?.scrollIntoView({ block: 'nearest' });
  }
}

// Fetched only when its tab is opened: it costs one TMS request.
async function loadTimeline() {
  $('timeline').replaceChildren(el('p', 'Loading timeline…', { className: 'empty' }));
  const data = await api(`conversations/${selected}/timeline`);
  const list = el('ul', '', { className: 'events' });
  list.append(...data.events.map((e) => {
    const item = el('li');
    item.append(el('strong', `${e.source} · ${e.type.replaceAll('_', ' ').toLowerCase()}`), el('div', e.detail), el('div', time(e.at), { className: 'muted small' }));
    return item;
  }));
  $('timeline').replaceChildren(...(data.tmsError ? [el('p', data.tmsError, { className: 'notice' })] : []), list);
}

async function setTab(name) {
  tab = name;
  $('tabChat').setAttribute('aria-selected', name === 'chat');
  $('tabTimeline').setAttribute('aria-selected', name === 'timeline');
  $('messages').hidden = name !== 'chat';
  $('timeline').hidden = name !== 'timeline';
  await loadDetail();
  if (name === 'timeline') await loadTimeline();
}

async function select(id) {
  selected = id;
  $('detail').classList.add('open');
  renderList();
  await setTab('chat');
}

async function refresh() {
  await loadList();
  await loadDetail();
}

async function start() {
  await loadList(); // fails, and returns to the login screen, if the password is wrong
  sessionStorage.setItem('ops', password);
  $('login').hidden = true;
  $('app').hidden = false;
}

function view(name) {
  $('queue').hidden = name !== 'queue';
  $('brands').hidden = name !== 'brands';
  $('viewQueue').setAttribute('aria-pressed', name === 'queue');
  $('viewBrands').setAttribute('aria-pressed', name === 'brands');
}

const options = (id, entries, all) => $(id).append(...(all ? [new Option(all, '')] : []), ...entries.map(([value, label]) => new Option(label, value)));
options('status', Object.entries(STATUSES).map(([k, v]) => [k, v[0]]), 'Any status');
options('reason', Object.entries(REASONS), 'Any reason');
options('language', Object.entries(LANGUAGES), 'Any language');
options('brand', ['Plum', 'boAt', 'Wakefit', 'Mamaearth', 'Bewakoof'].map((b) => [b, b]), 'Any brand');
options('demoReason', Object.entries(REASONS));
options('demoLanguage', Object.entries(LANGUAGES));

$('loginForm').onsubmit = act(async () => {
  password = $('password').value;
  $('password').value = '';
  await start();
});
$('logout').onclick = () => showLogin();
$('viewQueue').onclick = () => view('queue');
$('viewBrands').onclick = act(async () => {
  view('brands');
  const { brands } = await api('brands');
  $('brandRows').replaceChildren(...brands.map((b) => {
    const tr = el('tr');
    tr.append(...[b.brand === 'default' ? 'All other brands' : b.brand, b.tone, b.allowedActions.join(', ').replaceAll('_', ' '), b.languages.map((l) => LANGUAGES[l]).join(', ')].map((v) => el('td', v)));
    return tr;
  }));
});
for (const [button, only] of [['showAttention', true], ['showAll', false]]) {
  $(button).onclick = () => {
    attentionOnly = only;
    $('showAttention').setAttribute('aria-pressed', only);
    $('showAll').setAttribute('aria-pressed', !only);
    renderList();
  };
}
for (const id of ['search', 'status', 'reason', 'brand', 'language']) $(id).oninput = renderList;
$('tabChat').onclick = act(() => setTab('chat'));
$('tabTimeline').onclick = act(() => setTab('timeline'));
$('close').onclick = () => $('detail').classList.remove('open');
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('detail').classList.remove('open'); });
$('handled').onclick = act(async () => { await api(`conversations/${selected}/handled`, {}); await refresh(); });
$('replyForm').onsubmit = act(async () => {
  await api(`conversations/${selected}/message`, { text: $('replyText').value });
  $('replyText').value = '';
  await loadDetail();
});
$('demo').onclick = act(async () => {
  $('demo').disabled = true;
  try {
    const { id, optedOut } = await api('start', { reason: $('demoReason').value, language: $('demoLanguage').value });
    await loadList();
    await select(id);
    if (optedOut) fail('No message sent: the sandbox test customer replied STOP earlier. Press “Reset test customer” to test again.');
  } finally {
    $('demo').disabled = false;
  }
});
$('sweep').onclick = act(async () => { await api('sweep', {}); await refresh(); });
$('theme').onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('theme', next);
};
document.documentElement.dataset.theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

if (password) start().catch((error) => showLogin(error.message)); else showLogin();
setInterval(() => { if (!$('app').hidden) refresh().catch((error) => fail(`${error.message}. Retrying…`)); }, 5000);

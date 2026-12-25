// Console numbers. Prices are assumptions for the cost estimate and are listed in the README.
const USD_INR = 90;
const USD_PER_MILLION = { input: 0.25, output: 1.5 };
const CHAT_INR_PER_CONVERSATION = 0.15; // assumed WhatsApp utility message price
const REACH_TARGET_MIN = 30;

const minutesBetween = (from, to) => (new Date(to) - new Date(from)) / 60_000;
// null means "no data": the console must not show 0% for something never measured.
const percent = (part, whole) => (whole ? Math.round((1000 * part) / whole) / 10 : null);

function outcomes(conversations) {
  const contacted = conversations.filter((c) => c.contacted);
  return {
    total: conversations.length,
    contacted: contacted.length,
    resolved: contacted.filter((c) => ['resolved', 'rto'].includes(c.status)).length,
    rescued: contacted.filter((c) => c.status === 'resolved').length,
  };
}

function breakdown(conversations, field) {
  const groups = {};
  for (const c of conversations) (groups[c[field]] ||= []).push(c);
  return Object.entries(groups).map(([name, group]) => {
    const counts = outcomes(group);
    return { name, ...counts, rescuedPercent: percent(counts.rescued, counts.contacted) };
  });
}

export function metrics(conversations) {
  const counts = outcomes(conversations);
  const minutes = conversations
    .filter((c) => c.contacted && c.resolvedAt)
    .map((c) => minutesBetween(c.createdAt, c.resolvedAt))
    .sort((a, b) => a - b);
  // Time from the failed attempt to our first message.
  const timed = conversations.filter((c) => c.contacted && c.attemptedAt);
  const reached = timed.filter((c) => minutesBetween(c.attemptedAt, c.createdAt) <= REACH_TARGET_MIN);
  const llmInr = conversations.reduce(
    (sum, c) => sum + (c.usage.inputTokens * USD_PER_MILLION.input + c.usage.outputTokens * USD_PER_MILLION.output) / 1e6,
    0,
  ) * USD_INR;
  const totalInr = llmInr + counts.contacted * CHAT_INR_PER_CONVERSATION;
  return {
    ...counts,
    rescuedPercent: percent(counts.rescued, counts.contacted),
    reachedIn30Percent: percent(reached.length, timed.length),
    medianMinutesToResolve: minutes.length ? Math.round(minutes[Math.floor(minutes.length / 2)] * 10) / 10 : null,
    llmCalls: conversations.reduce((sum, c) => sum + c.usage.calls, 0),
    costPerRescuedInr: counts.rescued ? Math.round((100 * totalInr) / counts.rescued) / 100 : null,
    byReason: breakdown(conversations, 'reason'),
    byLanguage: breakdown(conversations, 'language'),
  };
}

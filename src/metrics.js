// Console numbers. Prices are assumptions for the cost estimate and are listed in the README.
const USD_INR = 90;
const USD_PER_MILLION = { input: 0.25, output: 1.5 };
const CHAT_INR_PER_CONVERSATION = 0.15; // assumed WhatsApp utility message price

export function metrics(conversations) {
  const contacted = conversations.filter((c) => c.contacted);
  const resolved = contacted.filter((c) => ['resolved', 'rto'].includes(c.status));
  const rescued = contacted.filter((c) => c.status === 'resolved');
  const minutes = resolved.map((c) => (new Date(c.resolvedAt) - new Date(c.createdAt)) / 60_000).sort((a, b) => a - b);
  const llmInr = conversations.reduce(
    (sum, c) => sum + (c.usage.inputTokens * USD_PER_MILLION.input + c.usage.outputTokens * USD_PER_MILLION.output) / 1e6,
    0,
  ) * USD_INR;
  const totalInr = llmInr + contacted.length * CHAT_INR_PER_CONVERSATION;
  return {
    total: conversations.length,
    contacted: contacted.length,
    resolved: resolved.length,
    rescued: rescued.length,
    rescuedPercent: contacted.length ? Math.round((1000 * rescued.length) / contacted.length) / 10 : 0,
    medianMinutesToResolve: minutes.length ? Math.round(minutes[Math.floor(minutes.length / 2)] * 10) / 10 : null,
    llmCalls: conversations.reduce((sum, c) => sum + c.usage.calls, 0),
    costPerRescuedInr: rescued.length ? Math.round((100 * totalInr) / rescued.length) / 100 : null,
  };
}

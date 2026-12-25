// Calls the real Gemini model with a few messages the rules cannot read. Needs GEMINI_API_KEY.
//   node --env-file=.env eval/llm-check.js
import { config } from '../src/config.js';
import { classify } from '../src/llm.js';

if (!config.geminiKey) {
  console.log('GEMINI_API_KEY is not set');
  process.exit(1);
}
const usage = { calls: 0, inputTokens: 0, outputTokens: 0 };
for (const text of [
  'whenever the sun goes down the next day',
  'i will settle it from my phone itself',
  'give it back to the shop only',
  'what a pathetic experience',
  'do you sell mattresses',
]) {
  console.log(JSON.stringify({ text, result: await classify(text, { today: '2026-12-21' }, usage) }));
}
console.log(usage);

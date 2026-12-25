import { readFileSync } from 'node:fs';

const env = process.env;
const num = (value, fallback) => (value === undefined || value === '' ? fallback : Number(value));

export const config = {
  tmsBaseUrl: env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net',
  tmsApiKey: env.TMS_API_KEY || '',
  tmsRpm: num(env.TMS_RPM, 28),
  geminiKey: env.GEMINI_API_KEY || '',
  geminiModel: env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
  reminderAfterMs: num(env.REMINDER_AFTER_MIN, 30) * 60_000,
  pollMs: num(env.POLL_SECONDS, 600) * 1000,
  autoStartLimit: num(env.AUTO_START_LIMIT, 20),
  port: num(env.PORT, 3000),
  publicUrl: env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '',
  opsPassword: env.OPS_PASSWORD || '',
  evalHooks: env.ENABLE_EVAL_HOOKS === '1',
  databaseUrl: env.DATABASE_URL || '',
};

const brands = JSON.parse(readFileSync(new URL('../config/brands.json', import.meta.url), 'utf8'));
export const brandConfig = (brand) => ({ ...brands.default, ...brands[brand] });
export const allBrands = () => Object.keys(brands).map((brand) => ({ brand, ...brandConfig(brand) }));

import { z } from 'zod';
import type { Config } from './types.js';
import { SafeDiagnosticError, configFields, type ConfigField } from './diagnostics.js';

const userId = z.string().regex(/^U[0-9a-f]{32}$/);
const httpsUrl = z.string().url().refine(value => new URL(value).protocol === 'https:');
const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  LINE_CHANNEL_SECRET: z.string().min(1), LINE_CHANNEL_ACCESS_TOKEN: z.string().min(1),
  OWNER_LINE_USER_ID: userId,
  TEST_LINE_USER_IDS: z.string().default(''), BOT_MODE: z.enum(['test', 'live']).default('test'),
  RESPONSE_MODE: z.enum(['fixed', 'ai']).default('fixed'),
  SALON_AI_API_KEY: z.preprocess(v => v === '' ? undefined : v, z.string().min(1).optional()),
  AI_MODEL: z.preprocess(v => v === '' ? undefined : v, z.string().min(1).optional()),
  KNOWLEDGE_PATH: z.string().default('knowledge/salon.md'),
  BOOKING_URL: httpsUrl.default('https://harrishair.tw'),
  PUBLIC_SITE_URL: httpsUrl.default('https://harrishair.tw/'),
  // Relay mode: customer events are forwarded to an external drafting service
  // (Grok Bot routine webhook) and never auto-replied. Unset = legacy behavior.
  CUSTOMER_REPLY_MODE: z.enum(['auto', 'relay', 'hybrid']).default('auto'),
  // hybrid: fixed reply-token answers for matched simple questions, everything else relayed.
  QUICK_REPLY_PRICES: z.enum(['true', 'false']).default('false'), // Harris 11/27: 問價一律轉交
  RELAY_SKIP_STICKERS: z.enum(['true', 'false']).default('true'),
  // Skip relay and auto-reply for stickers, emoji/punctuation-only, and pure thanks.
  // Unset and empty stay off, so deploying this code alone does not change traffic.
  RELAY_SKIP_LOW_VALUE: z.preprocess(v => v === undefined || v === '' ? 'false' : v, z.enum(['true', 'false'])),
  RELAY_URL: z.preprocess(v => v === '' ? undefined : v, httpsUrl.optional()),
  RELAY_SECRET_HEADER: z.string().regex(/^[A-Za-z0-9-]{1,64}$/).default('x-relay-secret'),
  RELAY_SECRET: z.preprocess(v => v === '' ? undefined : v, z.string().min(16).optional()),
  // Bearer secret for POST /send (outbound push requested by the drafting service).
  SEND_API_SECRET: z.preprocess(v => v === '' ? undefined : v, z.string().min(32).optional()),
  OWNER_LINE_NOTIFY: z.enum(['true', 'false']).default('true'),
  // Receipt (收到) and analysis (分析) pushes to the owner account. Default off
  // so a customer message does not spend two LINE push-quota units. Unset and
  // empty stay off. POST /send, owner command replies, and the Grok webhook do not use this flag.
  OWNER_NOTIFY_ENABLED: z.preprocess(v => v === undefined || v === '' ? 'false' : v, z.enum(['true', 'false'])),
  POLL_IDLE_MS: z.coerce.number().int().min(100).max(60000).default(2000),
});
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map(x => x.path[0]).filter((field): field is ConfigField => typeof field === 'string' && (configFields as readonly string[]).includes(field)))];
    throw new SafeDiagnosticError(fields.every(field => env[field] === undefined || env[field] === '') ? 'CONFIG_MISSING' : 'CONFIG_INVALID', fields);
  }
  const d = result.data;
  const testIds = d.TEST_LINE_USER_IDS.split(',').map(x => x.trim()).filter(Boolean);
  if (testIds.some(id => !userId.safeParse(id).success || id === d.OWNER_LINE_USER_ID)) throw new SafeDiagnosticError('CONFIG_INVALID', ['TEST_LINE_USER_IDS']);
  if (d.CUSTOMER_REPLY_MODE !== 'auto' && (!d.RELAY_URL || !d.RELAY_SECRET)) throw new SafeDiagnosticError('CONFIG_MISSING', [!d.RELAY_URL ? 'RELAY_URL' : undefined, !d.RELAY_SECRET ? 'RELAY_SECRET' : undefined].filter((field): field is ConfigField => field !== undefined));
  if (d.RESPONSE_MODE === 'ai' && (!d.SALON_AI_API_KEY || !d.AI_MODEL)) throw new SafeDiagnosticError('CONFIG_MISSING', [!d.SALON_AI_API_KEY ? 'SALON_AI_API_KEY' : undefined, !d.AI_MODEL ? 'AI_MODEL' : undefined].filter((field): field is ConfigField => field !== undefined));
  return { port: d.PORT, databaseUrl: d.DATABASE_URL, mode: d.BOT_MODE, responseMode: d.RESPONSE_MODE,
    lineSecret: d.LINE_CHANNEL_SECRET, lineToken: d.LINE_CHANNEL_ACCESS_TOKEN, ownerId: d.OWNER_LINE_USER_ID,
    testUserIds: testIds, aiKey: d.SALON_AI_API_KEY, aiModel: d.AI_MODEL, knowledgePath: d.KNOWLEDGE_PATH,
    bookingUrl: d.BOOKING_URL, publicSiteUrl: d.PUBLIC_SITE_URL,
    customerReplyMode: d.CUSTOMER_REPLY_MODE, relayUrl: d.RELAY_URL, relaySecretHeader: d.RELAY_SECRET_HEADER, relaySecret: d.RELAY_SECRET,
    sendApiSecret: d.SEND_API_SECRET,
    // hybrid never pushes owner notices (11/5–11/7 quota incident).
    ownerLineNotify: d.CUSTOMER_REPLY_MODE === 'hybrid' ? false : d.OWNER_LINE_NOTIFY === 'true',
    ownerNotifyEnabled: d.CUSTOMER_REPLY_MODE === 'hybrid' ? false : d.OWNER_NOTIFY_ENABLED === 'true',
    quickReplyPrices: d.QUICK_REPLY_PRICES === 'true', relaySkipStickers: d.RELAY_SKIP_STICKERS === 'true',
    relaySkipLowValue: d.RELAY_SKIP_LOW_VALUE === 'true', pollIdleMs: d.POLL_IDLE_MS };
}

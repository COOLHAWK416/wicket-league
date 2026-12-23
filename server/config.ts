import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.WL_TEST && existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
const env = process.env; const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
const STORE = arg('storage') ? join(ROOT, 'storage', arg('storage')!) : (env.STORAGE_DIR ?? join(ROOT, 'storage'));

export const config = {
  dev: process.argv.includes('--dev'),
  test: !!env.WL_TEST,
  port: Number(arg('port') ?? env.PORT ?? 4100),
  host: env.HOST ?? '127.0.0.1',
  publicUrl: (env.PUBLIC_URL ?? `http://localhost:${arg('port') ?? env.PORT ?? 4100}`).replace(/\/$/, ''),
  storage: STORE,
  db: arg('storage') ? join(STORE, 'wicket.db') : (env.DATABASE_FILE ?? join(STORE, 'wicket.db')),
  admins: (env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  google: env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET } : null,
  mail: { resendKey: env.RESEND_API_KEY ?? null, from: env.MAIL_FROM ?? 'Wicket League <no-reply@example.com>' },
  /** On hosts that allow only a little computing per request, the browser does the slow part of the password check (see web/src/secret.ts). */
  passwords: { inBrowser: false, cost: 32768 },
  cricket: {
    provider: (env.CRICKET_PROVIDER ?? 'none') as 'none' | 'sportmonks' | 'cricketdata', season: 2027,
    cricketdataKey: env.CRICKETDATA_API_KEY ?? null, cricketdataSeries: env.CRICKETDATA_SERIES_ID ?? null,
    sportmonksToken: env.SPORTMONKS_API_TOKEN ?? null, sportmonksLeague: Number(env.SPORTMONKS_LEAGUE_ID ?? 1), sportmonksSeason: env.SPORTMONKS_SEASON_ID ? Number(env.SPORTMONKS_SEASON_ID) : null,
    livePollMs: Number(env.CRICKET_LIVE_POLL_MS ?? (env.CRICKET_PROVIDER === 'cricketdata' ? 60_000 : 10_000)), hourlyBudget: Number(env.CRICKET_HOURLY_BUDGET ?? 1500), webhookSecret: env.CRICKET_WEBHOOK_SECRET ?? null,
  },
};
export const secure = config.publicUrl.startsWith('https://');
mkdirSync(config.storage, { recursive: true });

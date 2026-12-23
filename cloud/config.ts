/** Stands in for server/config.ts on Cloudflare. Settings come from the Worker's variables and secrets (see docs/CLOUDFLARE.md). */
import { env } from 'cloudflare:workers';
import type { config as Real } from '../server/config.ts';
const e = env as Record<string, string | undefined>;
const fixedUrl = (e.PUBLIC_URL ?? '').replace(/\/$/, '');

export const ROOT = '';
export const config: typeof Real = {
  dev: false, test: false, port: 0, host: '', storage: '', db: 'wicket.db',
  // Without PUBLIC_URL, links in emails use the address the site was reached at (cloud/router.ts sets it).
  publicUrl: fixedUrl || 'https://wicket-league.invalid',
  admins: (e.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  google: e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET ? { id: e.GOOGLE_CLIENT_ID, secret: e.GOOGLE_CLIENT_SECRET } : null,
  mail: { resendKey: e.RESEND_API_KEY ?? null, from: e.MAIL_FROM ?? 'Wicket League <no-reply@example.com>' },
  // A request gets a few milliseconds of computing on the free plan, so the browser does the slow part (web/src/secret.ts).
  passwords: { inBrowser: true, cost: 1024 },
  cricket: {
    provider: (e.CRICKET_PROVIDER ?? 'none') as 'none' | 'sportmonks' | 'cricketdata', season: 2027,
    cricketdataKey: e.CRICKETDATA_API_KEY ?? null, cricketdataSeries: e.CRICKETDATA_SERIES_ID ?? null,
    sportmonksToken: e.SPORTMONKS_API_TOKEN ?? null, sportmonksLeague: Number(e.SPORTMONKS_LEAGUE_ID ?? 1), sportmonksSeason: e.SPORTMONKS_SEASON_ID ? Number(e.SPORTMONKS_SEASON_ID) : null,
    livePollMs: Number(e.CRICKET_LIVE_POLL_MS ?? (e.CRICKET_PROVIDER === 'cricketdata' ? 60_000 : 10_000)), hourlyBudget: Number(e.CRICKET_HOURLY_BUDGET ?? 1500), webhookSecret: e.CRICKET_WEBHOOK_SECRET ?? null,
  },
};
export const fixed = !!fixedUrl;
export const secure = !fixedUrl.startsWith('http://');

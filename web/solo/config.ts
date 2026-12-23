/** Stands in for server/config.ts in the preview: no keys, no mail, no match feed, and nobody is the site owner. */
import type { config as Real } from '../../server/config.ts';
export const ROOT = '';
export const config: typeof Real = {
  dev: false, test: false, port: 0, host: '', publicUrl: 'http://preview.invalid', storage: '', db: 'wicket.db', admins: ['nobody'], google: null, mail: { resendKey: null, from: '' }, passwords: { inBrowser: false, cost: 32768 },
  cricket: { provider: 'none', season: 2027, cricketdataKey: null, cricketdataSeries: null, sportmonksToken: null, sportmonksLeague: 1, sportmonksSeason: null, livePollMs: 10_000, hourlyBudget: 0, webhookSecret: null },
};
export const secure = false;

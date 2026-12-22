import { api, qc } from './api.ts';
import { stretch } from './stretch.ts';

/**
 * What the browser sends in place of a password. On the free Cloudflare host a request gets only a few
 * milliseconds of computing, too little for a proper password check, so there the browser does the slow
 * part itself and the server stores a quick hash of the
 * result. Someone who copied the database would still have to repeat the slow part for every guess.
 * Elsewhere the server does all of it and this returns the password unchanged.
 */
export async function secret(email: string, password: string): Promise<string> {
  const cfg = await qc.ensureQueryData({ queryKey: ['config'], queryFn: () => api('/config'), staleTime: Infinity });
  if (cfg?.passwords !== 'browser') return password;
  return stretch(email, password);
}
/** A reset link knows its account, so the email for the salt comes from the server. */
export async function resetSecret(token: string, password: string): Promise<string> {
  const cfg = await qc.ensureQueryData({ queryKey: ['config'], queryFn: () => api('/config'), staleTime: Infinity });
  return cfg?.passwords === 'browser' ? secret((await api<{ email: string }>('/auth/reset/email', { body: { token } })).email, password) : password;
}
/** The server cannot see the real password when the browser prepares it, so the length rule is checked here. */
export const tooShort = (p: string) => (p.length < 8 ? 'Use at least 8 characters for your password.' : null);

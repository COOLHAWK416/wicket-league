import { run } from '../db/index.ts';
import { config } from '../config.ts';
import { log } from './util.ts';
/** Sends through Resend when a key is set. Without one, mail is kept in the outbox table and its text printed in development. */
export async function sendMail(to: string, subject: string, body: string) {
  let status = 'stored';
  if (config.mail.resendKey) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { authorization: `Bearer ${config.mail.resendKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ from: config.mail.from, to, subject, text: body }) }).catch(() => null);
    status = r?.ok ? 'sent' : 'failed';
  } else if (config.dev) log(`[mail] ${subject}\n${body}`);
  run('INSERT INTO outbox (to_addr,subject,body,status,created_at) VALUES (?,?,?,?,?)', to, subject, status === 'sent' ? '' : body, status, Date.now());
}

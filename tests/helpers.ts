process.env.WL_TEST = '1';
const { buildApp } = await import('../server/app.ts'); const { COOKIE } = await import('../server/http/routes.ts');
export const app = await buildApp();
export interface Agent { call: (method: string, url: string, body?: unknown) => Promise<{ status: number; data: any }>; id: string; name: string }
let n = 0;
export async function agent(name = `user${++n}`): Promise<Agent> {
  let cookie = ''; const call: Agent['call'] = async (method, url, body) => { const r = await app.inject({ method: method as any, url: `/api${url}`, payload: body as any, headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) } }); const c = r.cookies.find((x) => x.name === COOKIE); if (c) cookie = `${COOKIE}=${c.value}`; return { status: r.statusCode, data: r.body ? JSON.parse(r.body) : null }; };
  const r = await call('POST', '/auth/register', { email: `${name}@test.dev`, password: 'correct horse 9' }); await call('PATCH', '/me', { username: name, onboarded: true }); return { call, id: r.data.user.id, name };
}
export async function league(host: Agent, over: object = {}, season = 'practice') { const r = await host.call('POST', '/leagues', { name: 'Test League', privacy: 'private', season, settings: over }); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); return r.data.id as string; }
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

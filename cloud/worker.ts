/** Cloudflare's entry point. Pages and pictures are served by Cloudflare directly; only /api and /ws reach this, and all of it goes to the one game object. */
export { Game } from './game.ts';
export default {
  fetch(req: Request, env: { GAME: DurableObjectNamespace }) { return env.GAME.get(env.GAME.idFromName('wicket-league')).fetch(req); },
};

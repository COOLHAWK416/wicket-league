import players from '../../../server/data/players.json?raw';
/** node:fs, node:path and node:util, as far as the game needs them. The only file it reads is the squad list. */
export const readFileSync = (path: string) => { if (path.endsWith('players.json')) return players; throw new Error(`No such file in the preview: ${path}`); };
export const join = (...p: string[]) => p.join('/');
export const promisify = (f: (...a: any[]) => unknown) => async (...a: unknown[]) => f(...a);

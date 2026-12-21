/** How the screens reach the game. The GitHub Pages preview swaps this file for web/solo/link.ts, which runs the game inside the browser. */
export const SOLO: boolean = false;
export const request = (path: string, init: RequestInit): Promise<Response> => fetch(`/api${path}`, init);
export type Socket = Pick<WebSocket, 'readyState' | 'send' | 'close' | 'onopen' | 'onmessage' | 'onclose'>;
export const socket = (): Socket => new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
/** Wipes the saved game. Only the preview keeps one. */
export const startOver = async (): Promise<void> => {};
/** False when the browser will not store anything, such as some private windows. */
export const saves = (): boolean => true;

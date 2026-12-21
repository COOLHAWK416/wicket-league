import { EventEmitter } from 'node:events';
/** In-process pub/sub. The WebSocket hub listens; swap this for Redis if the app ever runs on more than one node. */
export const bus = new EventEmitter(); bus.setMaxListeners(100);
export const publish = (topic: string, type: string, data: unknown) => { bus.emit('msg', { topic, type, data }); };

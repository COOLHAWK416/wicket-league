/** The few parts of Cloudflare's runtime this folder uses. The full type package clashes with the browser types the rest of the project needs. */
declare module 'cloudflare:workers' {
  export const env: Record<string, unknown>;
  export abstract class DurableObject<E = unknown> { protected ctx: DurableObjectState; protected env: E; constructor(ctx: DurableObjectState, env: E); }
}
interface SqlCursor<T = Record<string, unknown>> { toArray(): T[]; one(): T; next(): { done?: boolean; value?: T }; readonly rowsRead: number; readonly rowsWritten: number }
interface DurableObjectStorage {
  sql: { exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): SqlCursor<T> };
  transactionSync<T>(fn: () => T): T;
  getAlarm(): Promise<number | null>; setAlarm(at: number): Promise<void>; deleteAlarm(): Promise<void>;
}
interface DurableObjectState { storage: DurableObjectStorage; blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T> }
interface DurableObjectStub { fetch(req: Request): Promise<Response> }
interface DurableObjectNamespace { idFromName(name: string): unknown; get(id: unknown): DurableObjectStub }
declare class WebSocketPair { 0: WebSocket & { accept(): void }; 1: WebSocket & { accept(): void } }
interface ResponseInit { webSocket?: WebSocket }

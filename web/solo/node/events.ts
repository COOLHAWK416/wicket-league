type F = (x: any) => void;
export class EventEmitter {
  private fs = new Map<string, Set<F>>();
  on(k: string, f: F) { let s = this.fs.get(k); if (!s) this.fs.set(k, (s = new Set())); s.add(f); return this; }
  off(k: string, f: F) { this.fs.get(k)?.delete(f); return this; }
  emit(k: string, x: unknown) { for (const f of [...(this.fs.get(k) ?? [])]) f(x); return true; }
  setMaxListeners() { return this; }
}

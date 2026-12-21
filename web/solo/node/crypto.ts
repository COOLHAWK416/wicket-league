/** The few parts of node:crypto the game uses, for the in-browser preview. Checked against the real module in tests/solo.test.ts. */
class Bytes extends Uint8Array {
  override toString(enc?: string): string {
    if (enc === 'hex') return [...this].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (enc === 'base64url') return btoa(String.fromCharCode(...this)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return super.toString();
  }
}
export const randomBytes = (n: number) => crypto.getRandomValues(new Bytes(n));

const primes = (n: number) => { const p: number[] = []; for (let i = 2; p.length < n; i++) if (p.every((x) => i % x)) p.push(i); return p; };
const frac = (x: number) => ((x - Math.floor(x)) * 2 ** 32) >>> 0;
const K = primes(64).map((p) => frac(Math.cbrt(p))), H0 = primes(8).map((p) => frac(Math.sqrt(p)));
const rot = (x: number, n: number) => (x >>> n) | (x << (32 - n));
export function sha256(text: string): Bytes {
  const src = new TextEncoder().encode(text); const buf = new Uint8Array(((src.length + 8) >> 6 << 6) + 64); buf.set(src); buf[src.length] = 0x80;
  const v = new DataView(buf.buffer); v.setUint32(buf.length - 8, Math.floor(src.length / 2 ** 29)); v.setUint32(buf.length - 4, (src.length << 3) >>> 0);
  const h = [...H0], w = new Int32Array(64);
  for (let o = 0; o < buf.length; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getInt32(o + i * 4);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], b = w[i - 2]; w[i] = w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10)); }
    let [a, b, c, d, e, f, g, z] = h;
    for (let i = 0; i < 64; i++) { const t = (z + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0; const u = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0; z = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0; }
    [a, b, c, d, e, f, g, z].forEach((x, i) => (h[i] = (h[i] + x) | 0));
  }
  const out = new Bytes(32); const dv = new DataView(out.buffer); h.forEach((x, i) => dv.setInt32(i * 4, x)); return out;
}
export const createHash = (_kind: 'sha256') => { let s = ''; const self = { update: (x: string) => { s += x; return self; }, digest: (enc: string) => sha256(s).toString(enc) }; return self; };

/** The preview has no passwords and takes no webhooks, so these are never reached. */
const absent = () => { throw new Error('Not available in the preview.'); };
export const scrypt = absent, timingSafeEqual = absent, createHmac = absent;

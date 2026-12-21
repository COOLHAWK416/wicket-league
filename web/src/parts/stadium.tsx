import { useEffect, useRef } from 'react';

/**
 * A floodlit ground drawn in 3D on a plain canvas: mown outfield, rope, stands,
 * and shots leaving the bat. Lime runs along the ground for four; gold clears it.
 */
export function Stadium({ side }: { side?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!; const g = cv.getContext('2d')!; const still = matchMedia('(prefers-reduced-motion: reduce)').matches; let W = 0, H = 0, raf = 0, seen = true; const TAU = Math.PI * 2;
    const css = getComputedStyle(document.documentElement); const LIME = css.getPropertyValue('--lime').trim() || '#B7F34A', GOLD = css.getPropertyValue('--gold').trim() || '#F5C451';
    let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const crowd = Array.from({ length: 4600 }, () => { const tier = rnd() < 0.55 ? 0 : 1; const u = rnd(); return { a: rnd() * TAU, r: tier ? 1.52 + u * 0.32 : 1.13 + u * 0.27, z: tier ? 0.33 + u * 0.24 : 0.045 + u * 0.17, p: rnd() * TAU, c: rnd() }; });
    interface Shot { a: number; reach: number; h: number; six: boolean; t0: number; d: number } let shots: Shot[] = []; let next = 0; const pop: { x: number; y: number; t: number; six: boolean }[] = [];
    const size = () => { const d = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * d; cv.height = H * d; g.setTransform(d, 0, 0, d, 0, 0); };
    let yaw = 0.5; const wide = () => W > 900 && !side; const pitchA = 0.47;
    const proj = (x: number, y: number, z: number): [number, number, number] => { const c = Math.cos(yaw), n = Math.sin(yaw); const X = x * c - y * n, Y = x * n + y * c; const cy = Math.cos(pitchA), sy = Math.sin(pitchA); const depth = 3.5 + Y * cy - z * sy; const up = Y * sy + z * cy; const f = Math.min(W * (wide() ? 0.92 : 1.3), H * 1.75); const k = f / depth; return [(wide() ? W * 0.7 : W * 0.5) + X * k, (wide() ? H * 0.6 : side ? H * 0.52 : H * 0.36) - up * k, k]; };
    const ring = (r: number, z = 0) => { g.beginPath(); for (let i = 0; i <= 72; i++) { const a = (i / 72) * TAU; const p = proj(Math.cos(a) * r, Math.sin(a) * r, z); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); } g.closePath(); };
    const frame = (now: number) => {
      if (seen && !still) raf = requestAnimationFrame(frame); const t = now / 1000; yaw = 0.5 + (still ? 0 : t * 0.035); g.clearRect(0, 0, W, H); const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#0a1222'); sky.addColorStop(0.55, '#0d182b'); sky.addColorStop(1, '#090f1c'); g.fillStyle = sky; g.fillRect(0, 0, W, H);
      // stands, back to front
      for (const [r0, z0, r1, z1, c] of [[1.9, 0.6, 1.5, 0.31, '#131f36'], [1.44, 0.24, 1.1, 0.03, '#16243d']] as const) { g.fillStyle = c; ring(r0, z0); g.fill(); g.fillStyle = '#0b1424'; ring(r1, z1); g.fill(); g.strokeStyle = 'rgba(148,163,184,.22)'; g.lineWidth = 1; ring(r0, z0); g.stroke(); }
      for (const p of crowd) { const [x, y, k] = proj(Math.cos(p.a) * p.r, Math.sin(p.a) * p.r, p.z); const tw = 0.34 + 0.6 * Math.abs(Math.sin(t * 0.9 + p.p)); g.globalAlpha = tw * (p.c > 0.93 ? 1 : 0.55); g.fillStyle = p.c > 0.95 ? LIME : p.c > 0.88 ? GOLD : '#c9d6ea'; const z = Math.max(0.8, k / 330); g.fillRect(x, y, z, z); } g.globalAlpha = 1;
      // outfield in mown rings
      for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#17331f' : '#1c3d25'; ring(1.04 - i * 0.125); g.fill(); } const [cx, cy, ck] = proj(0, 0, 0); const glow = g.createRadialGradient(cx, cy, 0, cx, cy, ck * 1.1); glow.addColorStop(0, 'rgba(214,255,170,.22)'); glow.addColorStop(1, 'rgba(9,15,28,.30)'); g.fillStyle = glow; ring(1.04); g.fill();
      g.strokeStyle = '#e8eef7'; g.lineWidth = 2.2; ring(1); g.stroke(); g.setLineDash([3, 6]); g.strokeStyle = 'rgba(232,238,247,.45)'; g.lineWidth = 1.2; ring(0.46); g.stroke(); g.setLineDash([]);
      const quad = (x: number, y: number, c: string) => { g.fillStyle = c; g.beginPath(); for (const [i, [a, b]] of [[-x, -y], [x, -y], [x, y], [-x, y]].entries()) { const p = proj(a, b, 0.001); if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); } g.closePath(); g.fill(); }; quad(0.036, 0.16, '#c8b17b'); quad(0.036, 0.118, '#d6c18d');
      g.strokeStyle = '#f8fafc'; for (const y of [-0.15, 0.15]) for (const x of [-0.008, 0, 0.008]) { const a = proj(x, y, 0), b = proj(x, y, 0.055); g.lineWidth = Math.max(1, a[2] / 420); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
      // floodlights
      for (let i = 0; i < 4; i++) { const a = i * (TAU / 4) + 0.6; const [bx, by] = proj(Math.cos(a) * 2.02, Math.sin(a) * 2.02, 0.5), [x, y, k] = proj(Math.cos(a) * 2.02, Math.sin(a) * 2.02, 1.12); if (Math.sin(a + yaw) < 0.12) continue; g.strokeStyle = '#24344f'; g.lineWidth = k / 190; g.beginPath(); g.moveTo(bx, by); g.lineTo(x, y); g.stroke(); const h = g.createRadialGradient(x, y, 0, x, y, k * 0.5); h.addColorStop(0, 'rgba(235,244,255,.55)'); h.addColorStop(0.12, 'rgba(200,220,255,.16)'); h.addColorStop(1, 'rgba(200,220,255,0)'); g.fillStyle = h; g.fillRect(x - k * 0.5, y - k * 0.5, k, k); g.fillStyle = '#f4f8ff'; for (let r = 0; r < 2; r++) for (let c = 0; c < 5; c++) { g.beginPath(); g.arc(x + (c - 2) * k * 0.022, y + (r - 0.5) * k * 0.026, k * 0.0075, 0, TAU); g.fill(); } }
      // shots
      if (still && !shots.length) shots = [0.3, 1.4, 2.5, 3.9, 5.2].map((a, i) => ({ a, reach: i % 2 ? 1.5 : 1, h: i % 2 ? 0.5 : 0.02, six: !!(i % 2), t0: t - 1.1, d: 1.6 })); if (!still && t > next) { const six = Math.random() < 0.36; shots.push({ a: Math.random() * TAU, reach: six ? 1.2 + Math.random() * 0.35 : 1, h: six ? 0.42 + Math.random() * 0.24 : 0.018, six, t0: t, d: six ? 2.1 : 1.35 }); next = t + 0.75 + Math.random() * 0.7; }
      shots = shots.filter((b) => still || t - b.t0 < b.d + 1.3); for (const b of shots) { const u = Math.min(1, (t - b.t0) / b.d); const e = b.six ? u : 1 - (1 - u) ** 1.7; const fade = Math.max(0, 1 - Math.max(0, t - b.t0 - b.d) / 1.3); const at = (q: number) => proj(Math.cos(b.a) * b.reach * q, Math.sin(b.a) * b.reach * q + 0.13 * (1 - q), Math.max(0, 4 * b.h * q * (1 - q)) + (b.six ? q * 0.18 : 0)); const c = b.six ? GOLD : LIME; const N = 26; for (let i = 0; i < N; i++) { const q0 = (i / N) * e, q1 = ((i + 1) / N) * e; const p0 = at(q0), p1 = at(q1); g.globalAlpha = fade * (0.12 + 0.75 * (i / N)); g.strokeStyle = c; g.lineWidth = Math.max(1.2, p1[2] / 330); g.beginPath(); g.moveTo(p0[0], p0[1]); g.lineTo(p1[0], p1[1]); g.stroke(); } const p = at(e); g.globalAlpha = fade; g.fillStyle = '#fff'; g.beginPath(); g.arc(p[0], p[1], Math.max(2, p[2] / 160), 0, TAU); g.fill(); g.globalAlpha = 1; if (u === 1 && !still && !(b as any).done) { (b as any).done = 1; pop.push({ x: p[0], y: p[1], t, six: b.six }); } }
      for (let i = pop.length - 1; i >= 0; i--) { const q = (t - pop[i].t) / 1.1; if (q > 1) { pop.splice(i, 1); continue; } g.globalAlpha = 1 - q; g.fillStyle = pop[i].six ? GOLD : LIME; g.font = `800 ${W > 700 ? 30 : 22}px 'Archivo Variable', sans-serif`; g.textAlign = 'center'; g.fillText(pop[i].six ? '6' : '4', pop[i].x, pop[i].y - 14 - q * 26); g.globalAlpha = 1; }
    };
    size(); raf = requestAnimationFrame(frame); const ro = new ResizeObserver(() => { size(); if (still) frame(performance.now()); }); ro.observe(cv); const io = new IntersectionObserver(([e]) => { const v = e.isIntersecting; if (v && !seen) { seen = true; raf = requestAnimationFrame(frame); } seen = v; }); io.observe(cv); return () => { seen = false; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); };
  }, [side]);
  return <canvas ref={ref} aria-hidden="true" />;
}

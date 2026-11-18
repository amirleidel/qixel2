// Dev harness: renders a synthetic halftone QR through docs/qixel.wasm and writes a PGM.
// usage: node tools/render.mjs <out.pgm> [text] [version|0] [mask:disc|full|none] [image:sphere|photo]
import { readFileSync, writeFileSync } from 'node:fs';

const [out = 'out.pgm', text = 'https://qixel.eu', ver = '0', maskKind = 'disc', imgKind = 'sphere'] = process.argv.slice(2);
const logs = [];
const { instance } = await WebAssembly.instantiate(readFileSync(new URL('../docs/qixel.wasm', import.meta.url)), {
  env: { log: (c, a, b) => logs.push([c, a, b]) },
});
const q = instance.exports, mem = () => new Uint8Array(q.memory.buffer);
q.qx_init();

const bytes = new TextEncoder().encode(text);
mem().set([...bytes, 0], q.ptr_text());
const min = q.qx_fit();
const version = Math.max(min, +ver || 8);
const n = version * 4 + 17, s = n * 3;

// synthetic image: lit sphere on a mid-gray gradient, or a noisy "photo"
const rgba = mem().subarray(q.ptr_rgba(), q.ptr_rgba() + s * s * 4);
for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
  const u = x / s - 0.5, v = y / s - 0.5, r = Math.hypot(u, v);
  let l;
  if (imgKind === 'photo') l = 0.5 + 0.35 * Math.sin(u * 9) * Math.cos(v * 7) + 0.1 * Math.sin(x * y * 0.01);
  else l = r < 0.32 ? Math.max(0.05, 1.05 - Math.hypot(u + 0.12, v + 0.12) * 2.3) : 0.25 + 0.3 * (y / s);
  const k = Math.round(Math.min(1, Math.max(0, l)) * 255), i = (y * s + x) * 4;
  rgba[i] = rgba[i + 1] = rgba[i + 2] = k; rgba[i + 3] = 255;
}

const R = q.mask_res(), m = mem().subarray(q.ptr_mask(), q.ptr_mask() + R * R);
for (let y = 0; y < R; y++) for (let x = 0; x < R; x++)
  m[y * R + x] = maskKind === 'full' ? 255 : maskKind === 'none' ? 0 : Math.hypot(x / R - 0.5, y / R - 0.5) < 0.33 ? 255 : 0;

let t = performance.now();
q.qx_prepare(n, 1, 1);
const tPrep = performance.now() - t;
t = performance.now();
const pattern = q.qx_render(version);
const tRender = performance.now() - t;
q.qx_colorize(n, 0xff000000, 0xffffffff);

const px = mem().subarray(q.ptr_out(), q.ptr_out() + s * s * 4);
const gray = Buffer.alloc(s * s);
for (let i = 0; i < s * s; i++) gray[i] = px[i * 4];
writeFileSync(out, Buffer.concat([Buffer.from(`P5 ${s} ${s} 255\n`), gray]));
console.log(JSON.stringify({ version, min, n, pattern, prep_ms: +tPrep.toFixed(2), render_ms: +tRender.toFixed(2), logs }));

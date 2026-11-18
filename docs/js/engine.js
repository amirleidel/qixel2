// Thin wrapper over qixel.wasm. All buffers live in wasm memory; nothing is copied back
// except what the canvas needs.
import { log } from './log.js';

const C_LOG = { 1: 'pattern', 2: 'auto mask', 3: 'tone range' };

export async function loadEngine(url) {
  const imports = { env: { log: (code, a, b) => log('core', C_LOG[code] ?? `code ${code}`, [a, b]) } };
  let res;
  try {
    res = await WebAssembly.instantiateStreaming(fetch(url), imports);
  } catch {
    // servers without the application/wasm MIME type
    res = await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), imports);
  }
  const q = res.instance.exports;
  q.qx_init();
  const view = (ptr, len) => new Uint8Array(q.memory.buffer, ptr, len);
  const enc = new TextEncoder();

  return {
    maskRes: q.mask_res(),
    autoRes: q.auto_res(),

    /** Stores the payload; returns the smallest version that holds it (0 = too long). */
    setText(text) {
      const bytes = enc.encode(text);
      if (bytes.length > 4000) return 0;
      const t = view(q.ptr_text(), bytes.length + 1);
      t.set(bytes);
      t[bytes.length] = 0;
      return q.qx_fit();
    },

    /** rgba: S x S frame pixels, S = 3n. */
    setFrame(rgba) { view(q.ptr_rgba(), rgba.length).set(rgba); },

    prepare(n, contrast, gamma) { q.qx_prepare(n, contrast, gamma); },

    setMask(alpha) { view(q.ptr_mask(), alpha.length).set(alpha); },

    /** Returns the chosen mask pattern, -1 if the frame was prepared for another size. */
    render(version) { return q.qx_render(version); },

    /** N x N map of halftoned modules from the last render. */
    freeModules(n) { return view(q.ptr_free(), n * n); },

    /** Returns an ImageData backed directly by wasm memory. */
    colorize(n, dark, light) {
      q.qx_colorize(n, dark, light);
      const s = n * 3;
      return new ImageData(new Uint8ClampedArray(q.memory.buffer, q.ptr_out(), s * s * 4), s, s);
    },

    /** rgba: autoRes^2 frame pixels. Returns { kind, alpha } with alpha in 0/255. */
    autoMask(rgba) {
      view(q.ptr_auto_in(), rgba.length).set(rgba);
      const kind = q.qx_auto_mask();
      return { kind, alpha: view(q.ptr_auto_out(), this.autoRes * this.autoRes).slice() };
    },
  };
}

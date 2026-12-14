// Source image and painted mask, both in "frame" units: the code square spans [0, 1].

const SRC_MAX = 1024;  // working copy bound: plenty for v40 (531 px), cheap to redraw

/** Decodes any browser-readable image (EXIF orientation applied) into a bounded canvas. */
export async function loadSource(url) {
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  await img.decode();
  const w = img.naturalWidth || SRC_MAX, h = img.naturalHeight || SRC_MAX;
  const k = Math.min(1, SRC_MAX / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** Image rect in frame units for a view { x, y, zoom }; zoom 1 = cover. */
export function placement(src, view) {
  const k = view.zoom / Math.min(src.width, src.height);
  const w = src.width * k, h = src.height * k;
  return { x: view.x - w / 2, y: view.y - h / 2, w, h };
}

export function drawSource(g, size, src, view) {
  const p = placement(src, view);
  g.clearRect(0, 0, size, size);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, p.x * size, p.y * size, p.w * size, p.h * size);
}

/** Engine prepare() arguments for UI contrast and brightness (-100..100). */
export function tone(contrast, bright, invert) {
  const b = invert ? -bright : bright;  // brighter still looks brighter once inverted
  return [2 ** ((contrast / 100) * 1.3), 2 ** ((-b / 100) * 1.2)];
}

/** Inverts RGB in place; inverted designs feed the engine a negative so the image reads positive. */
export function invertRgba(px) {
  for (let i = 0; i < px.length; i += 4) { px[i] = 255 - px[i]; px[i + 1] = 255 - px[i + 1]; px[i + 2] = 255 - px[i + 2]; }
}

const MASK_MAX = 768;  // long side of the image-space mask

/**
 * Painted halftone region: white = image, transparent = plain QR.
 * Stored in image space, so it moves and zooms with the image. Callers work in frame
 * units and pass the image placement p from placement(); res is the side of frame-space views.
 */
export class Mask {
  constructor(res) {
    this.res = res;
    this.canvas = document.createElement('canvas');
    this.g = this.canvas.getContext('2d', { willReadFrequently: true });
    this.view = new OffscreenCanvas(res, res);  // frame-space scratch
    this.vg = this.view.getContext('2d', { willReadFrequently: true });
    this.auto = true;  // follows the image until the user paints
    this.history = [];
    this.future = [];
  }

  /** Sizes the mask to a new image; empties it and its history. */
  setSource(src) {
    const k = Math.min(1, MASK_MAX / Math.max(src.width, src.height));
    this.canvas.width = Math.max(1, Math.round(src.width * k));
    this.canvas.height = Math.max(1, Math.round(src.height * k));
    this.reset();
  }

  // history keeps alpha only: a quarter of the RGBA size
  state() {
    const { width: w, height: h } = this.canvas, d = this.g.getImageData(0, 0, w, h).data;
    const a = new Uint8Array(w * h);
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
    return { a, auto: this.auto };
  }

  restore({ a, auto }) {
    const { width: w, height: h } = this.canvas, img = new ImageData(w, h), d = img.data;
    d.fill(255);
    for (let i = 0; i < a.length; i++) d[i * 4 + 3] = a[i];
    this.g.putImageData(img, 0, 0);
    this.auto = auto;
  }

  snapshot() {
    this.history.push(this.state());
    if (this.history.length > 30) this.history.shift();
    this.future = [];
  }

  /** Steps back (dir -1) or forward (+1) through the history. */
  step(dir) {
    const [from, to] = dir < 0 ? [this.history, this.future] : [this.future, this.history];
    const h = from.pop();
    if (!h) return false;
    to.push(this.state());
    this.restore(h);
    return true;
  }

  reset() { this.history = []; this.future = []; }

  /** Frame units -> mask pixels for placement p. */
  local(f, p) {
    return { x: ((f.x - p.x) / p.w) * this.canvas.width, y: ((f.y - p.y) / p.h) * this.canvas.height };
  }

  stroke(a, b, radius, erase, p) {
    const g = this.g, m = this.local(a, p), n = this.local(b, p);
    g.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    g.strokeStyle = '#fff';
    g.lineCap = 'round';
    g.lineWidth = (radius * 2 * this.canvas.width) / p.w;
    g.beginPath();
    g.moveTo(m.x, m.y);
    g.lineTo(n.x + 0.01, n.y);
    g.stroke();
    g.globalCompositeOperation = 'source-over';
  }

  /** Draws a frame-space image (covering the whole frame) into the mask. */
  paste(c, p) {
    const o = this.local({ x: 0, y: 0 }, p), w = this.canvas.width / p.w, h = this.canvas.height / p.h;
    this.g.imageSmoothingQuality = 'high';
    this.g.drawImage(c, o.x, o.y, w, h);
  }

  /**
   * Adds the connected region of similar color around pt (frame units).
   * rgba: res x res frame pixels. A pixel joins when it is close to the neighbour it was
   * reached from (follows gradients) and not too far from the seed (stops slow drifts).
   */
  bucket(rgba, pt, p) {
    const r = this.res, LOCAL = 40, SEED = 330;
    const x0 = Math.min(r - 1, Math.max(0, Math.floor(pt.x * r)));
    const y0 = Math.min(r - 1, Math.max(0, Math.floor(pt.y * r)));
    const dist = (i, j) => {
      const ai = rgba[i + 3], aj = rgba[j + 3];
      if (ai < 16 && aj < 16) return 0;  // transparent counts as one color
      return Math.abs(rgba[i] - rgba[j]) + Math.abs(rgba[i + 1] - rgba[j + 1]) + Math.abs(rgba[i + 2] - rgba[j + 2]) + 2 * Math.abs(ai - aj);
    };
    const seed = (y0 * r + x0) * 4, hit = new Uint8Array(r * r), stack = new Int32Array(r * r);
    let top = 0;
    stack[top++] = y0 * r + x0;
    hit[y0 * r + x0] = 1;
    const visit = (k, q) => {
      if (hit[q] || dist(k * 4, q * 4) > LOCAL || dist(seed, q * 4) > SEED) return;
      hit[q] = 1;
      stack[top++] = q;
    };
    while (top) {
      const k = stack[--top], x = k % r;
      if (x > 0) visit(k, k - 1);
      if (x < r - 1) visit(k, k + 1);
      if (k >= r) visit(k, k - r);
      if (k < r * r - r) visit(k, k + r);
    }
    const img = new ImageData(r, r), d = img.data;
    for (let k = 0; k < hit.length; k++) {
      // one pixel of growth covers anti-aliased borders
      const x = k % r;
      if (hit[k] || (x > 0 && hit[k - 1]) || (x < r - 1 && hit[k + 1]) || hit[k - r] || hit[k + r]) {
        d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = d[k * 4 + 3] = 255;
      }
    }
    this.vg.putImageData(img, 0, 0);
    this.paste(this.view, p);
  }

  clear() { this.g.clearRect(0, 0, this.canvas.width, this.canvas.height); }

  /** Replaces the mask with a frame-space alpha (ares x ares bytes, 0/255), scaled up smoothly. */
  setAlpha(alpha, ares, p) {
    const small = new ImageData(ares, ares), d = small.data;
    d.fill(255);
    for (let i = 0; i < alpha.length; i++) d[i * 4 + 3] = alpha[i];
    this.small ??= new OffscreenCanvas(ares, ares);
    this.small.getContext('2d').putImageData(small, 0, 0);
    this.clear();
    this.paste(this.small, p);
  }

  /** The mask as seen through the frame: res x res alpha bytes. */
  alpha(p) {
    const r = this.res, vg = this.vg;
    vg.clearRect(0, 0, r, r);
    vg.imageSmoothingQuality = 'high';
    vg.drawImage(this.canvas, p.x * r, p.y * r, p.w * r, p.h * r);
    const d = vg.getImageData(0, 0, r, r).data, out = new Uint8Array(r * r);
    for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3];
    return out;
  }
}

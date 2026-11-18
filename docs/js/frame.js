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

/** Painted halftone region: white = image, transparent = plain QR. */
export class Mask {
  constructor(res) {
    this.res = res;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = res;
    this.g = this.canvas.getContext('2d', { willReadFrequently: true });
    this.auto = true;  // follows the image until the user paints
    this.history = [];
  }

  snapshot() {
    this.history.push({ data: this.g.getImageData(0, 0, this.res, this.res), auto: this.auto });
    if (this.history.length > 30) this.history.shift();
  }

  undo() {
    const h = this.history.pop();
    if (!h) return false;
    this.g.putImageData(h.data, 0, 0);
    this.auto = h.auto;
    return true;
  }

  stroke(a, b, radius, erase) {
    const g = this.g, r = this.res;
    g.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
    g.strokeStyle = g.fillStyle = '#fff';
    g.lineCap = 'round';
    g.lineWidth = radius * 2 * r;
    g.beginPath();
    g.moveTo(a.x * r, a.y * r);
    g.lineTo(b.x * r + 0.01, b.y * r);
    g.stroke();
    g.globalCompositeOperation = 'source-over';
  }

  /**
   * Adds the connected region of similar color around p (frame units).
   * rgba: res x res frame pixels. A pixel joins when it is close to the neighbour it was
   * reached from (follows gradients) and not too far from the seed (stops slow drifts).
   */
  bucket(rgba, p) {
    const r = this.res, LOCAL = 40, SEED = 330;
    const x0 = Math.min(r - 1, Math.max(0, Math.floor(p.x * r)));
    const y0 = Math.min(r - 1, Math.max(0, Math.floor(p.y * r)));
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
    const img = this.g.getImageData(0, 0, r, r), d = img.data;
    for (let k = 0; k < hit.length; k++) {
      // one pixel of growth covers anti-aliased borders
      const x = k % r;
      if (hit[k] || (x > 0 && hit[k - 1]) || (x < r - 1 && hit[k + 1]) || hit[k - r] || hit[k + r]) {
        d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = d[k * 4 + 3] = 255;
      }
    }
    this.g.putImageData(img, 0, 0);
  }

  clear() { this.g.clearRect(0, 0, this.res, this.res); }

  /** alpha: ares x ares bytes (0/255), scaled up smoothly. */
  setAlpha(alpha, ares) {
    const small = new ImageData(ares, ares), d = small.data;
    d.fill(255);
    for (let i = 0; i < alpha.length; i++) d[i * 4 + 3] = alpha[i];
    this.small ??= new OffscreenCanvas(ares, ares);
    this.small.getContext('2d').putImageData(small, 0, 0);
    this.clear();
    this.g.imageSmoothingQuality = 'high';
    this.g.drawImage(this.small, 0, 0, this.res, this.res);
  }

  alpha() {
    const d = this.g.getImageData(0, 0, this.res, this.res).data;
    const out = new Uint8Array(this.res * this.res);
    for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3];
    return out;
  }
}

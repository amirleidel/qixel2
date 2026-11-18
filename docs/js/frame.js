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

  fill() { this.g.fillStyle = '#fff'; this.g.fillRect(0, 0, this.res, this.res); }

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

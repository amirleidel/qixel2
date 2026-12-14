// Code design: frames, eye shapes and dot pixels. Geometry is built once through a "pen"
// (a Path2D, or SvgPen for export) so the canvas and the SVG always draw the same shapes.
// Units: modules, origin at the code's top-left corner, unless noted.

export const FRAMES = ['none', 'corners', 'square', 'circle', 'hexagon', 'bottom', 'top', 'bubble', 'badge'];
export const EYES = ['square', 'rounded', 'circle', 'leaf', 'drop', 'almond'];

const QZ = 4;   // quiet zone without a frame
const GAP = 2;  // paper between code and frame
export const FILLS = ['circle', 'hexagon', 'badge'];  // frames that can hold decorative modules
const INK = '#101418', PAPER = '#f3f1ec';
/** Ink and paper colours; invert swaps them. */
export const palette = (invert) => (invert ? { ink: PAPER, paper: INK } : { ink: INK, paper: PAPER });

// module sizes in subpixels (a module is 3): touching by default, gapped on request
const SIZE = {
  dot: { mod: 1.5, sub: 0.55 },
  dotGap: { mod: 1.3, sub: 0.46 },
  squareGap: { mod: 1.26, sub: 0.42 },  // half the side of the inset square
};
const K = 0.5523;  // cubic bezier handle for a quarter circle
const TAU = Math.PI * 2;

/** SVG path string with the Path2D methods this module uses (arc draws full circles only). */
export class SvgPen {
  d = '';
  #n(v) { return +v.toFixed(3); }
  moveTo(x, y) { this.d += `M${this.#n(x)} ${this.#n(y)}`; }
  lineTo(x, y) { this.d += `L${this.#n(x)} ${this.#n(y)}`; }
  bezierCurveTo(a, b, c, d, x, y) { this.d += `C${[a, b, c, d, x, y].map((v) => this.#n(v)).join(' ')}`; }
  closePath() { this.d += 'Z'; }
  rect(x, y, w, h) { this.d += `M${x} ${y}h${w}v${h}h${-w}z`; }
  arc(x, y, r) {
    const n = (v) => this.#n(v);
    this.d += `A${n(r)} ${n(r)} 0 1 1 ${n(x - r)} ${n(y)}A${n(r)} ${n(r)} 0 1 1 ${n(x + r)} ${n(y)}Z`;
  }
}

function dot(p, x, y, r) {
  p.moveTo(x + r, y);
  p.arc(x, y, r, 0, TAU);
}

/** Rectangle with per-corner radii [tl, tr, br, bl], drawn clockwise. */
function rrect(p, x, y, w, h, r) {
  const [a, b, c, d] = typeof r === 'number' ? [r, r, r, r] : r;
  p.moveTo(x + a, y);
  p.lineTo(x + w - b, y);
  if (b) p.bezierCurveTo(x + w - b + b * K, y, x + w, y + b - b * K, x + w, y + b);
  p.lineTo(x + w, y + h - c);
  if (c) p.bezierCurveTo(x + w, y + h - c + c * K, x + w - c + c * K, y + h, x + w - c, y + h);
  p.lineTo(x + d, y + h);
  if (d) p.bezierCurveTo(x + d - d * K, y + h, x, y + h - d + d * K, x, y + h - d);
  p.lineTo(x, y + a);
  if (a) p.bezierCurveTo(x, y + a - a * K, x + a - a * K, y, x + a, y);
  p.closePath();
}

/** Convex polygon with every corner rounded to radius r. */
function rpoly(p, pts, r) {
  const n = pts.length;
  pts.forEach((v, i) => {
    const u = pts[(i + n - 1) % n], w = pts[(i + 1) % n];
    const ax = u[0] - v[0], ay = u[1] - v[1], bx = w[0] - v[0], by = w[1] - v[1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    const inner = Math.acos((ax * bx + ay * by) / (la * lb));
    const t = r / Math.tan(inner / 2), h = (r * 4) / 3 * Math.tan((Math.PI - inner) / 4);
    const p1 = [v[0] + (ax / la) * t, v[1] + (ay / la) * t], p2 = [v[0] + (bx / lb) * t, v[1] + (by / lb) * t];
    if (i) p.lineTo(...p1); else p.moveTo(...p1);
    if (r) p.bezierCurveTo(p1[0] - (ax / la) * h, p1[1] - (ay / la) * h, p2[0] - (bx / lb) * h, p2[1] - (by / lb) * h, ...p2);
  });
  p.closePath();
}

// ---------- eyes ----------

/**
 * Corner radii [tl, tr, br, bl] for a shape of half-size h whose outward corner is `out`.
 * Sharp corners keep the others at 0.6 h: fuller curves stop ZXing from locating the eye.
 */
function radii(kind, h, out, round = 1) {
  const r = Array(4).fill(round * ({ square: 0, rounded: h * 0.57, circle: h }[kind] ?? h * 0.6));
  if (kind === 'leaf' || kind === 'almond') r[out] = 0;
  if (kind === 'drop' || kind === 'almond') r[(out + 2) % 4] = 0;
  return r;
}

const EYE_AT = (n) => [[0, 0, 0], [n - 7, 0, 1], [0, n - 7, 3]];  // x, y, outward corner

/** The three finder patterns: ring (7x7 minus 5x5) and center (3x3), evenodd. */
function eyes(p, n, ring, center, dots) {
  for (const [x, y, out] of EYE_AT(n)) {
    const r = radii(ring, 3.5, out, dots ? 0.8 : 1);  // full curves among dots fail tilted scans
    rrect(p, x, y, 7, 7, r);
    rrect(p, x + 1, y + 1, 5, 5, r.map((v) => Math.max(0, v - 1)));
    rrect(p, x + 2, y + 2, 3, 3, radii(center, 1.5, out));
  }
}

/** One top-left eye in a 7x7 box, ring or center only (option thumbnails). */
export function eyeIcon(kind, part) {
  const p = new SvgPen();
  if (part === 'ring') {
    const r = radii(kind, 3.5, 0);
    rrect(p, 0, 0, 7, 7, r);
    rrect(p, 1, 1, 5, 5, r.map((v) => Math.max(0, v - 1)));
  } else rrect(p, 1, 1, 5, 5, radii(kind, 2.5, 0));
  return `<svg viewBox="-.5 -.5 8 8"><path fill="currentColor" fill-rule="evenodd" d="${p.d}"/></svg>`;
}

// ---------- layout ----------

/**
 * Lays out a design around an n x n code. o: { frame, round, fill, text, ring, center, dots, gaps }.
 * measure(text) gives the text width at size 1. Returns { n, w, h, x, y, parts, label }:
 * the canvas is w x h modules with the code at (x, y); parts and label are code-relative.
 * Every part is ink: { draw(pen), rule } or { draw, stroke, cap }.
 */
export function compose(n, o, measure = (s) => s.length * 0.55) {
  const parts = [], a = -GAP, b = n + GAP, side = b - a, c = n / 2;
  const T = Math.max(1.2, n * 0.026), M = Math.max(2, n * 0.04);  // frame line, outer paper
  const R = o.round ? 2 + T : 0;
  let box, label = null, inside = null;
  const TEXT = 0.84;  // label size as a share of its band; long text shrinks to fit
  const tw = measure(o.text ?? ''), base = Math.max(5, Math.round(side * 0.16));
  // a band w wide grows past the base while its text would still fit across, up to a cap;
  // pad is the end room in band heights
  const fit = (w, min = base, pad = 0.6) => (tw ? Math.min(Math.max(min, side * 0.27), Math.max(min, w / (tw * TEXT + pad))) : min);
  const text = (x, y, w, h, pad = 0.6) => {
    label = { x, y, w, h, size: tw ? Math.min(h * TEXT, (w - h * pad) / tw) : h * TEXT, text: o.text ?? '' };
  };

  switch (o.frame) {
    case 'corners': {
      const L = Math.max(3, side * 0.2), x0 = a - T / 2, x1 = b + T / 2, rr = o.round ? 2 : 0;
      parts.push({
        stroke: T, cap: o.round ? 'round' : 'square',
        draw(p) {
          for (const [x, y, sx, sy] of [[x0, x0, 1, 1], [x1, x0, -1, 1], [x1, x1, -1, -1], [x0, x1, 1, -1]]) {
            p.moveTo(x, y + sy * L);
            p.lineTo(x, y + sy * rr);
            if (rr) p.bezierCurveTo(x, y + sy * rr * (1 - K), x + sx * rr * (1 - K), y, x + sx * rr, y);
            p.lineTo(x + sx * L, y);
          }
        },
      });
      box = [a - T - M, a - T - M, b + T + M, b + T + M];
      break;
    }
    case 'square':
    case 'bubble': {
      parts.push({ rule: 'evenodd', draw(p) { rrect(p, a - T, a - T, side + 2 * T, side + 2 * T, R); rrect(p, a, a, side, side, Math.max(0, R - T)); } });
      box = [a - T - M, a - T - M, b + T + M, b + T + M];
      if (o.frame === 'bubble') {
        // as wide as the frame above it
        const w = side + 2 * T, h = fit(w, base * 0.8, 1), top = b + T + 1.8, tip = 1.3;
        parts.push({
          rule: 'nonzero',
          draw(p) {
            rrect(p, c - w / 2, top, w, h, o.round ? h / 2 : 0);
            p.moveTo(c - tip, top + 0.2); p.lineTo(c, top - tip); p.lineTo(c + tip, top + 0.2); p.closePath();
          },
        });
        text(c - w / 2, top, w, h, 1);
        box[3] = top + h + M;
      }
      break;
    }
    case 'circle': {
      const r = (n * Math.SQRT2) / 2 + 1;
      parts.push({ rule: 'evenodd', draw(p) { dot(p, c, c, r + T); dot(p, c, c, r); } });
      inside = (x, y) => Math.hypot(x - c, y - c) <= r - 1;
      box = [c - r - T - M, c - r - T - M, c + r + T + M, c + r + T + M];
      break;
    }
    case 'hexagon': {
      // flat top and bottom; the inner hexagon clears the code's corners by GAP
      const ri = (side / 2) * (1 + 1 / Math.sqrt(3)), ro = ri + (2 * T) / Math.sqrt(3);
      const hex = (r) => [0, 1, 2, 3, 4, 5].map((i) => [c + r * Math.cos((i * Math.PI) / 3), c + r * Math.sin((i * Math.PI) / 3)]);
      parts.push({ rule: 'evenodd', draw(p) { rpoly(p, hex(ro), R); rpoly(p, hex(ri), Math.max(0, R - T)); } });
      const ap = (ri * Math.sqrt(3)) / 2 - 1;  // apothem, one module in from the line
      inside = (x, y) => Math.abs(y - c) <= ap && (Math.sqrt(3) * Math.abs(x - c) + Math.abs(y - c)) / 2 <= ap;
      const hy = (ro * Math.sqrt(3)) / 2;
      box = [c - ro - M, c - hy - M, c + ro + M, c + hy + M];
      break;
    }
    case 'bottom':
    case 'top': {
      const t = T * 1.2, down = o.frame === 'bottom', band = fit(side), y0 = down ? a - t : a - band;
      parts.push({
        rule: 'evenodd',
        draw(p) {
          rrect(p, a - t, y0, side + 2 * t, side + t + band, R);
          const ri = Math.max(0, R - t), rb = Math.min(ri, 0.5);
          rrect(p, a, a, side, side, down ? [ri, ri, rb, rb] : [rb, rb, ri, ri]);
        },
      });
      text(a, down ? b : a - band, side, band);
      box = [a - t - M, y0 - M, b + t + M, y0 + side + t + band + M];
      break;
    }
    case 'badge': {
      const r = (n * Math.SQRT2) / 2 + 1.2, pad = 2 + T, w = 2 * (r + pad), y0 = c - r - pad, band = fit(w);
      parts.push({ rule: 'evenodd', draw(p) { rrect(p, c - w / 2, y0, w, w + band - pad, o.round ? 4 : 0); dot(p, c, c, r); } });
      inside = (x, y) => Math.hypot(x - c, y - c) <= r - 1;
      text(c - w / 2, c + r, w, band);
      box = [c - w / 2 - M, y0 - M, c + w / 2 + M, y0 + w + band - pad + M];
      break;
    }
    default:
      box = [-QZ, -QZ, n + QZ, n + QZ];
  }
  parts.push({ rule: 'evenodd', draw: (p) => eyes(p, n, o.ring, o.center, o.dots) });
  if (o.fill && inside) {
    const cells = deco(n, inside);
    parts.push({ rule: 'nonzero', draw: (p) => drawModules(p, cells, o.dots, o.gaps) });
  }

  // whole modules around a centred code, so exports land the code on the pixel grid
  const sx = Math.ceil(Math.max(-box[0], box[2] - n)), top = Math.ceil(-box[1]), bottom = Math.ceil(box[3] - n);
  return { n, w: n + 2 * sx, h: n + top + bottom, x: sx, y: top, parts, label };
}

// ---------- code modules ----------

/** Cheap stable hash of a module position to [0, 1). */
function rnd(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Decorative modules around the code: [x, y] cells (module units, code-relative) whose
 * centre is inside the frame. Dark at the density of QR data, so they read as more code;
 * the finders keep two clear modules around them so scanners still find them.
 */
function deco(n, inside) {
  const out = [], e = Math.ceil(n * 0.32) + 5;
  const C = 2;  // clear modules around each finder
  const near = (v, lo) => v >= lo - C && v <= lo + 6 + C;
  const nearEye = (x, y) => (near(x, 0) && (near(y, 0) || near(y, n - 7))) || (near(x, n - 7) && near(y, 0));
  for (let y = -e; y < n + e; y++)
    for (let x = -e; x < n + e; x++) {
      if (x >= 0 && x < n && y >= 0 && y < n) continue;
      if (nearEye(x, y) || !inside(x + 0.5, y + 0.5) || rnd(x, y) >= 0.48) continue;
      out.push([x, y]);
    }
  return out;
}

/** Whole modules in the current pixel style, module units. */
function drawModules(p, cells, dots, gaps) {
  if (dots) {
    const r = (gaps ? SIZE.dotGap : SIZE.dot).mod / 3;
    for (const [x, y] of cells) dot(p, x + 0.5, y + 0.5, r);
    return;
  }
  const h = gaps ? SIZE.squareGap.mod / 3 : 0.5;
  for (const [x, y] of cells) p.rect(x + 0.5 - h, y + 0.5 - h, 2 * h, 2 * h);
}

/**
 * Draws the code's dark subpixels into pen p, in subpixel units, finders left out.
 * bits: S x S, 1 = dark; free: N x N halftoned modules. Touching squares merge into row
 * runs; otherwise each plain module is one shape and each halftone subpixel a third of it.
 */
export function drawCode(p, n, bits, free, dots, gaps = false) {
  const s = n * 3;
  const eye = (mx, my) => (mx < 7 && (my < 7 || my >= n - 7)) || (mx >= n - 7 && my < 7);
  if (!dots && !gaps) {
    for (let y = 0; y < s; y++) {
      const my = (y / 3) | 0;
      for (let x = 0; x < s;) {
        if (!bits[y * s + x] || eye((x / 3) | 0, my)) { x++; continue; }
        const x0 = x;
        while (x < s && bits[y * s + x] && !eye((x / 3) | 0, my)) x++;
        p.rect(x0, y, x - x0, 1);
      }
    }
    return;
  }
  const z = dots ? (gaps ? SIZE.dotGap : SIZE.dot) : SIZE.squareGap;
  const mark = dots ? (cx, cy, r) => dot(p, cx, cy, r) : (cx, cy, r) => p.rect(cx - r, cy - r, 2 * r, 2 * r);
  for (let my = 0; my < n; my++)
    for (let mx = 0; mx < n; mx++) {
      if (eye(mx, my)) continue;
      const x = mx * 3, y = my * 3;
      if (!free[my * n + mx]) {
        if (bits[(y + 1) * s + x + 1]) mark(x + 1.5, y + 1.5, z.mod);
        continue;
      }
      for (let j = 0; j < 3; j++)
        for (let i = 0; i < 3; i++) if (bits[(y + j) * s + x + i]) mark(x + i + 0.5, y + j + 0.5, z.sub);
    }
}

// ---------- painters ----------

export const FONT = 'Geist, ui-sans-serif, system-ui, sans-serif';

/**
 * Paints comp onto g with k device px per module and the canvas origin at (ox, oy).
 * code: Path2D from drawCode. bg: fill the paper first. paper null: transparent paper,
 * so label text is cut out of its band.
 */
export function paint(g, comp, code, k, ox, oy, { ink, paper }, bg = true) {
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (bg && paper) { g.fillStyle = paper; g.fillRect(ox, oy, comp.w * k, comp.h * k); }
  g.setTransform(k, 0, 0, k, ox + comp.x * k, oy + comp.y * k);
  g.fillStyle = g.strokeStyle = ink;
  for (const part of comp.parts) {
    const p = new Path2D();
    part.draw(p);
    if (part.stroke) {
      g.lineWidth = part.stroke;
      g.lineCap = part.cap;
      g.lineJoin = part.cap === 'round' ? 'round' : 'miter';
      g.stroke(p);
    } else g.fill(p, part.rule);
  }
  g.scale(1 / 3, 1 / 3);
  g.fill(code);
  const l = comp.label;
  if (l?.text) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (paper) g.fillStyle = paper;
    else g.globalCompositeOperation = 'destination-out';
    g.font = `600 ${l.size * k}px ${FONT}`;
    g.textAlign = 'center';
    g.fillText(l.text, ox + (comp.x + l.x + l.w / 2) * k, oy + (comp.y + l.y + l.h / 2 + l.size * 0.35) * k);
  }
  g.restore();
}

const esc = (s) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** The whole design as an SVG document, in subpixel units. */
export function toSvg(comp, code, { ink, paper }, crisp) {
  const W = comp.w * 3, H = comp.h * 3;
  const parts = comp.parts.map((part) => {
    const p = new SvgPen();
    part.draw(p);
    return part.stroke
      ? `<path d="${p.d}" fill="none" stroke="${ink}" stroke-width="${part.stroke}" stroke-linecap="${part.cap}" stroke-linejoin="${part.cap === 'round' ? 'round' : 'miter'}"/>`
      : `<path d="${p.d}" fill="${ink}" fill-rule="${part.rule}"/>`;
  }).join('');
  const l = comp.label;
  const label = l?.text
    ? `<text x="${+(l.x + l.w / 2).toFixed(3)}" y="${+(l.y + l.h / 2 + l.size * 0.35).toFixed(3)}" font-family="${FONT}" font-weight="600" font-size="${+l.size.toFixed(3)}" text-anchor="middle" fill="${paper}">${esc(l.text)}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * 4}" height="${H * 4}">`
    + `<rect width="${W}" height="${H}" fill="${paper}"/>`
    + `<path d="${code}" fill="${ink}" transform="translate(${comp.x * 3} ${comp.y * 3})"${crisp ? ' shape-rendering="crispEdges"' : ''}/>`
    + `<g transform="scale(3) translate(${comp.x} ${comp.y})">${parts}${label}</g></svg>`;
}

/** Small currentColor preview of a frame for the option buttons. */
export function frameIcon(frame, round) {
  const comp = compose(21, { frame, round, text: 'Scan me', ring: 'square', center: 'square' });
  const parts = comp.parts.map((part) => {
    const p = new SvgPen();
    part.draw(p);
    return part.stroke
      ? `<path d="${p.d}" fill="none" stroke="currentColor" stroke-width="${part.stroke * 1.4}" stroke-linecap="${part.cap}"/>`
      : `<path d="${p.d}" fill="currentColor" fill-rule="${part.rule}"/>`;
  }).join('');
  const m = Math.max(comp.w, comp.h);
  return `<svg viewBox="${-(m - comp.w) / 2 - comp.x} ${-(m - comp.h) / 2 - comp.y} ${m} ${m}">`
    + `<rect x="1" y="1" width="19" height="19" rx="1" fill="currentColor" opacity=".28"/>${parts}</svg>`;
}

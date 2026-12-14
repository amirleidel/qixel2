// qixel app: state, staged render pipeline, step UI, stage interactions.
import { log, warn, timer } from './log.js';
import { loadEngine } from './engine.js';
import { loadSource, drawSource, placement, Mask, tone, invertRgba } from './frame.js';
import { savePng, saveSvg, pngSizes } from './export.js';
import { segmented, slider, lit, picker, choice, trapezoids } from './ui.js';
import { load, save } from './store.js';
import { LOOKS, ABOUT, renderLooks } from './showcase.js';
import { reel } from './reel.js';
import { compose, drawCode, paint, toSvg, SvgPen, FRAMES, FILLS, EYES, FONT, frameIcon, eyeIcon, palette } from './design.js';

const $ = (id) => document.getElementById(id);
const AUTO_RES = 10;  // default version floor: enough modules to carry an image

const state = {
  text: 'https://qixel.eu',  // the whole payload, scheme included
  minVersion: 1,
  pickedVersion: null,  // null = auto
  src: null,
  view: { x: 0.5, y: 0.5, zoom: 1 },
  contrast: 0,
  bright: 0,
  invert: false,  // light code on dark; the image is fed inverted so it still reads positive
  design: { frame: 'none', round: false, fill: false, text: 'Scan me', dots: false, gaps: false, ring: 'square', center: 'square' },
  page: 0,  // HOME, EDITOR or MORE
  step: 0,
  dtab: 0,  // customize sub-tab
  tool: 0,  // BRUSH, BUCKET or ERASE
  svg: false,
  alpha: false,  // PNG with transparent paper
  size: 0,  // index into pngSizes(), 0 = largest
  name: 'demo',  // uploaded file name without extension
  file: null,  // uploaded file name as shown
  brush: 8,
  n: 0,
  ready: false,
  booted: false,  // saves start once the saved state is back
};
const DESIGN0 = { ...state.design };

const BRUSH = 0, BUCKET = 1, ERASE = 2;
const place = () => placement(state.src, state.view);
const colors = () => palette(state.invert);
const version = () => Math.max(state.minVersion, state.pickedVersion ?? AUTO_RES);
const packColor = (hex) => {
  const v = parseInt(hex.slice(1), 16);
  return ((v >> 16) | (v & 0xff00) | ((v & 0xff) << 16) | 0xff000000) >>> 0;
};

let engine, mask;
const out = $('out'), veil = $('veil'), overlay = $('overlay'), code = $('code'), tile = $('tile'), label = $('label');
const outG = out.getContext('2d');
const frame = document.createElement('canvas');
const frameG = frame.getContext('2d', { willReadFrequently: true });
let autoG;  // small canvas for auto-mask analysis, sized once the engine reports its resolution
let bits, free, art, comp;  // dark subpixels, halftoned modules, code path, laid-out design

// ---------- pipeline: frame -> prepare -> mask -> render -> color -> art -> show ----------

const dirty = new Set();
let raf = 0;

function invalidate(...stages) {
  stages.forEach((s) => dirty.add(s));
  if (stages.includes('mask') || stages.includes('auto')) maskData = null;
  if (!raf) raf = requestAnimationFrame(flush);
  remember();
}

function flush() {
  cancelAnimationFrame(raf);
  raf = 0;
  if (!state.ready || !state.src || !state.minVersion || !dirty.size) return;
  const v = version(), n = v * 4 + 17, s = n * 3;
  if (n !== state.n) dirty.add('frame');
  const done = timer('pipeline', [...dirty].join(' '));

  if (dirty.has('auto') && mask.auto) {
    const r = engine.autoRes;
    autoG ??= new OffscreenCanvas(r, r).getContext('2d', { willReadFrequently: true });
    drawSource(autoG, r, state.src, state.view);
    const { kind, alpha } = engine.autoMask(autoG.getImageData(0, 0, r, r).data);
    mask.setAlpha(alpha, r, place());
    log('mask', 'auto', ['alpha', 'background', 'disc'][kind]);
    dirty.add('mask');
  }
  if (dirty.has('frame')) {
    frame.width = frame.height = s;
    drawSource(frameG, s, state.src, state.view);
    const px = frameG.getImageData(0, 0, s, s).data;
    if (state.invert) invertRgba(px);
    engine.setFrame(px);
    dirty.add('prepare');
    dirty.add('mask');  // the mask is anchored to the image, so it moves with the view
  }
  if (dirty.has('prepare')) {
    engine.prepare(n, ...tone(state.contrast, state.bright, state.invert));
    dirty.add('render');
  }
  if (dirty.has('mask')) {
    engine.setMask(mask.alpha(place()));
    dirty.add('render');
  }
  if (dirty.has('render')) {
    const pattern = engine.render(v);
    if (pattern < 0) warn('pipeline', 'render failed', { v, n });
    dirty.add('color');
  }
  if (dirty.has('color')) {
    const d = engine.colorize(n, 0xff000000, 0xffffffff).data;
    bits = new Uint8Array(s * s);
    for (let i = 0; i < bits.length; i++) bits[i] = d[i * 4] === 0;
    free = engine.freeModules(n).slice();
    dirty.add('art');
  }
  if (dirty.has('art')) {
    art = new Path2D();
    drawCode(art, n, bits, free, state.design.dots, state.design.gaps);
    dirty.add('show');
  }
  if (n !== state.n) {
    state.n = n;
    syncRes();
  }
  if (dirty.has('show')) show();
  dirty.clear();
  done({ v, n });
  drawOverlay();
}

// ---------- display: the design fitted to the tile; the lightbox shows it pixel-exact ----------

let measureG;
const measure = (str) => {
  measureG ??= new OffscreenCanvas(1, 1).getContext('2d');
  measureG.font = `600 100px ${FONT}`;
  return measureG.measureText(str).width / 100;
};

let shownSize = '';
function show() {
  if (!art) return;
  comp = compose(state.n, state.design, measure);
  const dpr = devicePixelRatio || 1, px = Math.round(tile.clientWidth * dpr);
  if (!px) return;
  if (out.width !== px) out.width = out.height = px;
  const k = px / Math.max(comp.w, comp.h), ox = (px - comp.w * k) / 2, oy = (px - comp.h * k) / 2;
  outG.clearRect(0, 0, px, px);
  const c = colors();
  tile.style.setProperty('--paper', c.paper);
  paint(outG, comp, art, k, ox, oy, c, false);
  // the code element (overlay, veil, pointer area) sits exactly on the code
  const pc = (v) => `${(v / px) * 100}%`;
  Object.assign(code.style, { left: pc(ox + comp.x * k), top: pc(oy + comp.y * k), width: pc(state.n * k) });
  const l = comp.label;
  label.hidden = !l;
  if (l) {
    Object.assign(label.style, {
      left: pc(ox + (comp.x + l.x) * k), top: pc(oy + (comp.y + l.y) * k),
      width: pc(l.w * k), height: pc(l.h * k), fontSize: `${(l.size * k) / dpr}px`,
    });
  }
  if (`${comp.w}x${comp.h}` !== shownSize) { shownSize = `${comp.w}x${comp.h}`; syncFormat(); }
  if (box.dataset.open !== undefined && boxItem === current) openBox();
}

const box = $('lightbox'), boxCanvas = box.querySelector('canvas');
const current = () => ({ comp, art, colors: colors(), name: fileName() });  // the editor's design
let boxItem = current;  // what the lightbox shows: a function returning { comp, art, colors, name }

function openBox(item = boxItem) {
  boxItem = item;
  const { comp, art, colors } = item();
  if (!comp) return;
  const dpr = devicePixelRatio || 1;
  const B = 44, GAP = 14;  // save button under the canvas's bottom right
  const fit = Math.min((innerWidth * dpr * 0.9) / comp.w, Math.min(innerHeight * 0.86, innerHeight - B - GAP - 48) * dpr / comp.h) / 3;
  const p = Math.max(1, Math.floor(fit)), w = comp.w * 3 * p, h = comp.h * 3 * p;
  boxCanvas.width = w;
  boxCanvas.height = h;
  paint(boxCanvas.getContext('2d'), comp, art, 3 * p, 0, 0, colors);
  // whole device pixels for size and position; canvas and button are centred as one group
  const left = Math.round((innerWidth * dpr - w) / 2) / dpr, top = Math.round((innerHeight * dpr - h - (B + GAP) * dpr) / 2) / dpr;
  Object.assign(boxCanvas.style, { width: `${w / dpr}px`, height: `${h / dpr}px`, left: `${left}px`, top: `${top}px` });
  Object.assign($('boxSave').style, { left: `${left + w / dpr - B}px`, top: `${top + h / dpr + GAP}px` });
  if (box.hidden) {
    box.hidden = false;
    void box.offsetWidth;
    box.dataset.open = '';
    play();
    log('ui', 'preview', { p, w, h });
  }
}

function closeBox() {
  if (box.dataset.open === undefined) return;
  delete box.dataset.open;
  play();
  setTimeout(() => { if (box.dataset.open === undefined) box.hidden = true; }, 320);
}

// ---------- overlay: framing guide (Image) and halftone region (Mask) ----------

let hover = null;

function drawOverlay() {
  const r = code.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  const w = Math.round(r.width * dpr);
  if (overlay.width !== w) overlay.width = overlay.height = w;
  const g = overlay.getContext('2d');
  g.clearRect(0, 0, w, w);
  if (!state.ready || !state.n) return;

  if (state.step === 1) {
    const p = placement(state.src, state.view);
    g.globalAlpha = dragging ? 0.85 : 0.55;
    g.drawImage(state.src, p.x * w, p.y * w, p.w * w, p.h * w);
    g.globalAlpha = 1;
  } else if (state.step === 2) {
    // faint image underneath, so there is always something to paint on
    const p = placement(state.src, state.view);
    g.globalAlpha = 0.3;
    g.drawImage(state.src, p.x * w, p.y * w, p.w * w, p.h * w);
    g.globalAlpha = 1;
    const n = state.n, m = engine.freeModules(n), k = w / n;
    g.fillStyle = 'rgb(224 144 186 / .38)';
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        if (m[y * n + x]) g.fillRect(Math.floor(x * k), Math.floor(y * k), Math.ceil(k), Math.ceil(k));
    const rad = (state.brush / 200) * w;
    if (preview > 0) {
      g.globalAlpha = preview;
      g.fillStyle = 'rgb(255 255 255 / .22)';
      g.beginPath(); g.arc(w / 2, w / 2, rad, 0, 7); g.fill();
      ring(g, w / 2, w / 2, rad, dpr, false);
      g.globalAlpha = 1;
    }
    if (hover && state.tool === BUCKET) {
      const x = hover.x * w, y = hover.y * w, a = 9 * dpr;
      for (const [c, lw] of [['rgb(0 0 0 / .5)', 3.5], ['#fff', 1.5]]) {
        g.strokeStyle = c; g.lineWidth = lw * dpr;
        g.beginPath(); g.moveTo(x - a, y); g.lineTo(x + a, y); g.moveTo(x, y - a); g.lineTo(x, y + a); g.stroke();
      }
    } else if (hover) {
      ring(g, hover.x * w, hover.y * w, rad, dpr, state.tool === ERASE);
    }
  }
}

function ring(g, x, y, rad, dpr, dashed) {
  g.lineWidth = 1.5 * dpr;
  g.strokeStyle = 'rgb(0 0 0 / .5)';
  g.beginPath(); g.arc(x, y, rad + dpr, 0, 7); g.stroke();
  g.strokeStyle = '#fff';
  g.setLineDash(dashed ? [4 * dpr, 4 * dpr] : []);
  g.beginPath(); g.arc(x, y, rad, 0, 7); g.stroke();
  g.setLineDash([]);
}

// brush size preview: shown while the size changes, then fades out
let preview = 0, previewAt = 0;
function showPreview() {
  const idle = preview <= 0;
  previewAt = performance.now();
  preview = 1;
  if (!idle) return drawOverlay();
  const tick = (now) => {
    const t = now - previewAt;
    preview = t < 600 ? 1 : Math.max(0, 1 - (t - 600) / 300);
    drawOverlay();
    if (preview > 0) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// ---------- reveal: dither-dissolve the paper veil away ----------

function reveal() {
  const s = state.n * 3;
  if (!s || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  veil.width = veil.height = s;
  const g = veil.getContext('2d'), img = g.createImageData(s, s), d = img.data;
  const noise = new Float32Array(s * s).map(() => Math.random());
  new Uint32Array(d.buffer).fill(packColor(colors().paper));
  const t0 = performance.now(), dur = 900;
  const step = (now) => {
    const t = Math.min(1, (now - t0) / dur), e = 1 - (1 - t) ** 3;
    for (let i = 0; i < noise.length; i++) if (noise[i] < e) d[i * 4 + 3] = 0;
    g.putImageData(img, 0, 0);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------- inputs ----------

const utf8 = new TextEncoder();

function setText(text) {
  state.text = text;
  const min = engine.setText(text);
  const field = $('field');
  $('bytes').textContent = `${utf8.encode(text).length} Bytes`;
  if (!min) {
    field.dataset.state = 'error';
    tile.dataset.invalid = '';
    state.minVersion = 0;  // pauses the pipeline until the text fits again
    fieldIcon();
    warn('text', 'payload too long', text.length);
    return;
  }
  if (field.dataset.state) {
    delete field.dataset.state;
    delete tile.dataset.invalid;
    fieldIcon();
  }
  state.minVersion = min;
  syncRes();  // the version floor may have risen without changing the size
  invalidate('render');
}

// ---------- payload type: a muted scheme in front of the typed text ----------

const KINDS = [
  { prefix: '', icon: 'type', hint: 'Any text' },
  { prefix: 'https://', icon: 'link', hint: 'qixel.eu' },
  { prefix: 'tel:', icon: 'phone', hint: '+1 555 0100' },
  { prefix: 'mailto:', icon: 'mail', hint: 'hello@qixel.eu' },
  { prefix: 'geo:', icon: 'pin', hint: '47.5622,13.6493' },
];
let kind = 1, kindSeg;
const kindOf = (s) => Math.max(0, KINDS.findLastIndex((k) => k.prefix && s.toLowerCase().startsWith(k.prefix)));

function fieldIcon() {
  $('field').querySelector('use').setAttribute('href', `img/icons.svg#${$('field').dataset.state ? 'warn' : KINDS[kind].icon}`);
}

function showKind(i) {
  kind = i;
  kindSeg.select(i, false);
  $('prefix').textContent = KINDS[i].prefix;
  $('text').placeholder = KINDS[i].hint;
  fieldIcon();
}

/** Puts a whole payload in the field: its scheme picks the type, the rest is what you type. */
function setPayload(s, apply = true) {
  const i = kindOf(s);
  showKind(i);
  $('text').value = s.slice(KINDS[i].prefix.length);
  if (apply) setText(s);
}

let resSync;
function syncRes() {
  const res = $('res');
  res.min = state.minVersion || 1;
  res.value = version();
  resSync();
}

/** keep: a saved { image, view, mask } to resume instead of starting fresh. */
async function setSource(url, label, keep) {
  tile.dataset.busy = '';
  try {
    const t = timer('image', 'decode');
    state.src = await loadSource(url);
    // kept as WebP (alpha survives) for the saved state; the demo reloads from its file.
    // A new image is worked on from that saved copy, so a reload renders the same code.
    // an example keeps its file path
    srcData = keep ? keep.image : label === 'demo' ? null : label === 'example' ? url : state.src.toDataURL('image/webp', 0.9);
    if (srcData && !keep) state.src = await loadSource(srcData);
    t({ label, w: state.src.width, h: state.src.height });
    state.view = keep?.view ?? { x: 0.5, y: 0.5, zoom: 1 };
    $('zoom').value = Math.round(Math.log2(state.view.zoom) * 100);
    zoomSync();
    mask.setSource(state.src);
    mask.auto = !keep?.mask;
    if (keep?.mask) {
      const img = new Image();
      img.src = keep.mask;
      await img.decode();
      mask.g.drawImage(img, 0, 0, mask.canvas.width, mask.canvas.height);
    }
    syncMaskButtons();
    invalidate('frame', 'auto');
    flush();
    reveal();
  } catch (e) {
    warn('image', 'decode failed', String(e));
  } finally {
    delete tile.dataset.busy;
  }
}

function loadFile(file) {
  if (!file || !file.type.startsWith('image/')) return;
  $('fileName').textContent = state.file = file.name || 'image';
  state.name = (file.name || 'image').replace(/\.[^.]+$/, '') || 'image';
  $('pick').dataset.filled = '';
  const url = URL.createObjectURL(file);
  setSource(url, file.type).finally(() => URL.revokeObjectURL(url));
  if (state.step !== 1 && state.step !== 2) tabs.select(1);
}

function setZoom(z, about = { x: 0.5, y: 0.5 }) {
  z = Math.min(4, Math.max(0.5, z));
  const v = state.view, f = z / v.zoom;
  state.view = { zoom: z, x: about.x + (v.x - about.x) * f, y: about.y + (v.y - about.y) * f };
  $('zoom').value = Math.round(Math.log2(z) * 100);
  zoomSync();
  invalidate('frame', 'auto');
}

function syncMaskButtons() {
  $('undo').disabled = !mask.history.length;
  $('redo').disabled = !mask.future.length;
  $('auto').setAttribute('aria-pressed', String(mask.auto));
}

function editMask(fn) {
  mask.snapshot();
  mask.auto = false;
  fn();
  syncMaskButtons();
  invalidate('mask');
}

let bucketG;
function bucketAt(p) {
  const t = timer('mask', 'bucket'), r = mask.res;
  bucketG ??= new OffscreenCanvas(r, r).getContext('2d', { willReadFrequently: true });
  drawSource(bucketG, r, state.src, state.view);
  editMask(() => mask.bucket(bucketG.getImageData(0, 0, r, r).data, p, place()));
  t();
}

// ---------- stage pointer handling ----------

const pointers = new Map();
let dragging = false, last = null, pinch = null;

function local(e) {
  const r = code.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}

code.addEventListener('pointerdown', (e) => {
  if (state.step !== 1 && state.step !== 2) return;
  code.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, local(e));
  last = local(e);
  dragging = true;
  if (state.step === 2) {
    if (pointers.size > 1) return;
    if (state.tool === BUCKET) {
      dragging = false;
      pointers.delete(e.pointerId);
      return bucketAt(last);
    }
    mask.snapshot();
    mask.auto = false;
    mask.stroke(last, last, state.brush / 200, state.tool === ERASE, place());
    syncMaskButtons();
    invalidate('mask');
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: state.view.zoom };
  }
  drawOverlay();
});

code.addEventListener('pointermove', (e) => {
  const p = local(e);
  hover = e.pointerType === 'mouse' ? p : null;
  if (!dragging) { if (state.step === 2) drawOverlay(); return; }
  pointers.set(e.pointerId, p);
  if (state.step === 1) {
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      setZoom(pinch.z * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.d), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    } else if (pointers.size === 1) {
      state.view = { ...state.view, x: state.view.x + p.x - last.x, y: state.view.y + p.y - last.y };
      invalidate('frame', 'auto');
    }
  } else if (state.step === 2 && pointers.size === 1) {
    for (const c of e.getCoalescedEvents?.() ?? [e]) {
      const q = local(c);
      mask.stroke(last, q, state.brush / 200, state.tool === ERASE, place());
      last = q;
    }
    invalidate('mask');
  }
  last = p;
});

const release = (e) => {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
  if (!pointers.size) dragging = false;
  if (e.type === 'pointerleave') hover = null;
  drawOverlay();
};
code.addEventListener('pointerup', release);
code.addEventListener('pointercancel', release);
code.addEventListener('pointerleave', release);

code.addEventListener('wheel', (e) => {
  if (state.step !== 1) return;
  e.preventDefault();
  setZoom(state.view.zoom * Math.exp(-e.deltaY * 0.0015), local(e));
}, { passive: false });

code.addEventListener('dblclick', () => { if (state.step === 1) $('recenter').click(); });

// ---------- steps ----------

const STEPS = 6;
const EDIT = [1, 2];  // steps that use the pointer on the code
const next = $('next');

function setStep(i, quiet = false) {
  state.step = i;
  document.body.dataset.step = i;
  $('count').textContent = `0${i + 1} / 0${STEPS}`;
  document.querySelectorAll('#card .pane').forEach((p, j) => {
    p.hidden = j !== i;
    if (j === i && !quiet) { p.removeAttribute('data-enter'); void p.offsetWidth; p.dataset.enter = ''; }
  });
  const last = i === STEPS - 1;
  next.classList.toggle('orb--cta', last);
  next.setAttribute('aria-label', last ? 'Download' : 'Next');
  next.querySelector('use').setAttribute('href', `img/icons.svg#${last ? 'download' : 'arrow'}`);
  if (i === 2) toolSeg.select(state.tool, false);
  log('ui', 'step', i);
  drawOverlay();
  remember();
}

const tabs = segmented($('tabs'), setStep);
const toolSeg = segmented($('tool'), (i) => { state.tool = i; drawOverlay(); remember(); });

next.addEventListener('click', () => {
  if (state.step < STEPS - 1) tabs.select(state.step + 1);
  else download();
});

// ---------- controls ----------

const fileName = () => `${state.name}-halftone`;

function history(dir) {
  if (!mask.step(dir)) return;
  syncMaskButtons();
  invalidate('mask');
}

function wire() {
  const text = $('text');
  kindSeg = segmented($('kind'), (i) => { showKind(i); setText(KINDS[i].prefix + text.value); });
  setPayload(state.text, false);
  // a pasted link, tel: or mailto: switches the type itself
  text.addEventListener('input', () => (kindOf(text.value) ? setPayload(text.value) : setText(KINDS[kind].prefix + text.value)));
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter') { text.blur(); tabs.select(1); } });

  $('pick').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', (e) => { loadFile(e.target.files[0]); e.target.value = ''; });
  $('recenter').addEventListener('click', () => {
    state.view = { x: 0.5, y: 0.5, zoom: 1 };
    $('zoom').value = 0;
    zoomSync();
    invalidate('frame', 'auto');
  });

  $('zoom').addEventListener('input', (e) => setZoom(2 ** (e.target.value / 100)));
  zoomSync = slider($('zoom'), (v) => `${(2 ** (v / 100)).toFixed(1)}×`);
  // brush value is a diameter in % of the code, shown in screen pixels
  brushSync = slider($('brush'), (v) => `${Math.round((v / 100) * code.clientWidth)} px`);
  $('brush').addEventListener('input', (e) => { state.brush = +e.target.value; showPreview(); remember(); });

  $('undo').addEventListener('click', () => history(-1));
  $('redo').addEventListener('click', () => history(1));
  addEventListener('keydown', (e) => {
    if (state.step !== 2 || !(e.ctrlKey || e.metaKey) || e.target.matches?.('input:not([type=range])')) return;
    const k = e.key.toLowerCase();
    if (k === 'z' || k === 'y') { e.preventDefault(); history(k === 'y' || e.shiftKey ? 1 : -1); }
  });
  $('clear').addEventListener('click', () => editMask(() => mask.clear()));
  $('auto').addEventListener('click', () => {
    if (mask.auto) return;
    mask.snapshot();
    mask.auto = true;
    syncMaskButtons();
    invalidate('auto');
  });

  resSync = slider($('res'), (v) => `v${v}`);
  $('res').addEventListener('input', (e) => { state.pickedVersion = +e.target.value; invalidate('frame'); });
  slider($('contrast'), (v) => (v > 0 ? `+${v}` : v));
  slider($('bright'), (v) => (v > 0 ? `+${v}` : v));
  $('contrast').addEventListener('input', (e) => { state.contrast = +e.target.value; invalidate('prepare'); });
  $('bright').addEventListener('input', (e) => { state.bright = +e.target.value; invalidate('prepare'); });
  $('invert').addEventListener('change', (e) => { state.invert = e.target.checked; invalidate('frame'); });

  wireDesign();

  // drop and paste anywhere
  addEventListener('dragover', (e) => { e.preventDefault(); tile.dataset.drop = ''; });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) delete tile.dataset.drop; });
  addEventListener('drop', (e) => { e.preventDefault(); delete tile.dataset.drop; loadFile(e.dataTransfer.files[0]); });
  addEventListener('paste', (e) => {
    const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
    if (f) loadFile(f);
  });

  new ResizeObserver(() => { drawOverlay(); brushSync(); }).observe(code);
  new ResizeObserver(() => invalidate('show')).observe(tile);
  addEventListener('resize', () => { invalidate('show'); paintShows(); if (box.dataset.open !== undefined) openBox(); });
  document.fonts?.load(`600 16px ${FONT}`).then(() => invalidate('show'));

  tile.addEventListener('click', (e) => {
    if (EDIT.includes(state.step) || e.target === label || tile.matches('[data-busy], [data-invalid]')) return;
    openBox(current);
  });
  box.addEventListener('click', closeBox);
  $('boxSave').addEventListener('click', (e) => { e.stopPropagation(); download({ size: 'medium', item: boxItem === current ? undefined : boxItem() }); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBox(); });
  ['home', 'card', 'more'].forEach((id) => lit($(id)));
  wirePages();
}

// ---------- customize: frame, pixels, eyes ----------

function wireDesign() {
  const d = state.design, set = (patch, stage = 'show') => { Object.assign(d, patch); invalidate(stage); };
  const subs = document.querySelectorAll('[data-sub]');
  segmented($('dtab'), (i) => { state.dtab = i; subs.forEach((el, j) => { el.hidden = i !== j; }); remember(); }).select(state.dtab);

  const frames = $('frames'), pick = {};
  const icons = () => FRAMES.forEach((f, i) => { frames.children[i].innerHTML = frameIcon(f, d.round); });
  frames.innerHTML = FRAMES.map((f) => `<button class="opt" aria-label="${f}"></button>`).join('');
  icons();
  $('round').checked = d.round;
  $('round').addEventListener('change', (e) => { set({ round: e.target.checked }); icons(); });
  // decorative fill only exists for frames with room around the code
  const fill = $('fill'), fillable = () => { fill.closest('.check').toggleAttribute('data-off', !FILLS.includes(d.frame)); };
  fill.checked = d.fill;
  fill.addEventListener('change', () => set({ fill: fill.checked }));
  pick.frame = choice(frames, FRAMES.indexOf(d.frame), (i) => { set({ frame: FRAMES[i] }); fillable(); });
  fillable();

  pick.dots = choice($('pixels'), +d.dots, (i) => set({ dots: i === 1 }, 'art'));
  $('gaps').checked = d.gaps;
  $('gaps').addEventListener('change', (e) => set({ gaps: e.target.checked }, 'art'));

  $('rings').innerHTML = EYES.map((k) => `<button class="opt opt--sm" aria-label="${k} eye">${eyeIcon(k, 'ring')}</button>`).join('');
  $('centers').innerHTML = EYES.map((k) => `<button class="opt opt--sm" aria-label="${k} center">${eyeIcon(k, 'center')}</button>`).join('');
  pick.ring = choice($('rings'), EYES.indexOf(d.ring), (i) => set({ ring: EYES[i] }));
  pick.center = choice($('centers'), EYES.indexOf(d.center), (i) => set({ center: EYES[i] }));

  label.value = d.text;
  label.addEventListener('input', () => set({ text: label.value }));
  label.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') label.blur(); });

  // controls follow a design set from outside, e.g. an example opened for editing
  designSync = () => {
    pick.frame.select(FRAMES.indexOf(d.frame));
    pick.dots.select(+d.dots);
    pick.ring.select(EYES.indexOf(d.ring));
    pick.center.select(EYES.indexOf(d.center));
    $('round').checked = d.round;
    fill.checked = d.fill;
    $('gaps').checked = d.gaps;
    label.value = d.text;
    icons();
    fillable();
  };
}

let designSync = () => {};

let zoomSync = () => {}, brushSync = () => {};

// ---------- export ----------

const formatSeg = segmented($('format'), (i) => { state.svg = i === 1; syncFormat(); remember(); });
const sizes = picker($('size'), (i) => { state.size = i; remember(); });
$('alpha').addEventListener('change', (e) => { state.alpha = e.target.checked; remember(); });

function syncFormat() {
  $('size').toggleAttribute('data-off', state.svg);
  $('alpha').closest('.check').toggleAttribute('data-off', state.svg);
  if (!comp) return;
  const list = pngSizes(comp);
  sizes.set(list.map(({ w, h }) => `${w}×${h}<small>px</small>`), Math.min(state.size, list.length - 1));
}

/**
 * Saves the editor's design, or item ({ comp, art, colors, name }) as PNG.
 * size 'medium' saves the middle PNG size whatever the Save step says.
 */
async function download({ size, item } = {}) {
  const it = item ?? current();
  if (!it.comp) return;
  const svg = state.svg && !item && !size, t = timer('export', svg ? 'svg' : 'png');
  if (svg) {
    const p = new SvgPen();
    const { dots, gaps } = state.design;
    drawCode(p, state.n, bits, free, dots, gaps);
    return t({ bytes: saveSvg(toSvg(comp, p.d, colors(), !dots && !gaps), fileName()) });
  }
  const list = pngSizes(it.comp), { p } = list[size ? Math.min(1, list.length - 1) : sizes.index];
  const c = pngCanvas(p, item ? it : { ...it, colors: { ...it.colors, paper: state.alpha ? null : it.colors.paper } });
  t({ bytes: await savePng(c, it.name), w: c.width, h: c.height });
}

/** A design at p pixels per subpixel. */
function pngCanvas(p, { comp, art, colors } = current()) {
  const c = document.createElement('canvas');
  c.width = comp.w * 3 * p;
  c.height = comp.h * 3 * p;
  paint(c.getContext('2d'), comp, art, 3 * p, 0, 0, colors);
  return c;
}

// ---------- pages: home carousel, editor, more ----------

const HOME = 0, EDITOR = 1, MORE = 2;
const TOUCH = matchMedia('(hover: none) and (pointer: coarse)').matches;  // phones start with the flat reel
const PAGES = ['home', 'editor', 'more'], cards = [$('home'), $('card'), $('more')];
const pageTabs = [...document.querySelectorAll('.page-tab')];

function setPage(i, quiet = false) {
  state.page = i;
  document.body.dataset.page = PAGES[i];
  pageTabs.forEach((t, j) => { t.setAttribute('aria-selected', String(i === j)); t.tabIndex = i === j ? 0 : -1; });
  cards.forEach((c, j) => {
    c.hidden = j !== i;
    if (j === i && !quiet) { c.removeAttribute('data-enter'); void c.offsetWidth; c.dataset.enter = ''; }
  });
  if (i !== EDITOR) renderShows();
  play();
  // #editor and #more link straight to their page; Home is the bare address
  const hash = i === HOME ? '' : `#${PAGES[i]}`;
  if (location.hash !== hash) window.history.replaceState(null, '', hash || location.pathname + location.search);
  log('ui', 'page', PAGES[i]);
  remember();
}

function wirePages() {
  trapezoids($('pages'));
  pageTabs.forEach((t, i) => t.addEventListener('click', () => setPage(i)));
  $('pages').addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!d) return;
    const i = (state.page + d + PAGES.length) % PAGES.length;
    setPage(i);
    pageTabs[i].focus();
  });
  $('create').addEventListener('click', () => setPage(EDITOR));
  addEventListener('hashchange', () => { const i = PAGES.indexOf(location.hash.slice(1)); if (i >= 0 && i !== state.page) setPage(i); });
  $('slideEdit').addEventListener('click', () => editLook(shown));
  $('aboutTile').addEventListener('click', () => { if (about) openBox(() => about); });
  new ResizeObserver(paintShows).observe($('aboutTile'));
}

let shows, slides = null, about = null, showReel = null;

/** Renders the showcase designs once, then hands the engine back to the editor. */
function renderShows() {
  if (shows || !engine) return;
  const t = timer('showcase', 'render');
  shows = renderLooks(engine, [...LOOKS, ABOUT], measure).then((items) => {
    t({ looks: items.length });
    if (state.minVersion) engine.setText(state.text);
    invalidate('frame');
    slides = items.slice(0, LOOKS.length);
    showReel = reel($('reel'), $('reelAnchor'), slides, { onCenter: caption, onFlat: (fps) => log('showcase', 'flat reel', { fps }), share: 0.62, y: 0.42, flat: TOUCH });
    play();
    about = { ...items[LOOKS.length], canvas: $('aboutTile').appendChild(Object.assign(document.createElement('canvas'), { className: 'smooth' })) };
    about.canvas.dataset.on = '';
    $('aboutTile').style.setProperty('--paper', about.colors.paper);
    paintShows();
    delete $('aboutTile').dataset.busy;
  }).catch((e) => warn('showcase', 'render failed', String(e)));
}

/** Paints the More page's design at device pixels for its tile, the paper filling the tile. */
function paintShows() {
  for (const it of about ? [about] : []) {
    const c = it.canvas, dpr = devicePixelRatio || 1, px = Math.round(c.parentElement.clientWidth * dpr);
    if (!px) continue;
    c.width = c.height = px;
    const g = c.getContext('2d'), k = px / Math.max(it.comp.w, it.comp.h);
    g.fillStyle = it.colors.paper;
    g.fillRect(0, 0, px, px);
    paint(g, it.comp, it.art, k, (px - it.comp.w * k) / 2, (px - it.comp.h * k) / 2, it.colors, false);
  }
}

let shown = 0;  // the example named under the headline

/** Names the design in the middle of the reel: the old name drifts up and out, the new one rises in. */
function caption(i) {
  const two = (k) => String(k).padStart(2, '0'), el = $('slideText'), first = !$('slideTitle').textContent;
  const fill = () => {
    $('slideTitle').textContent = LOOKS[i].title;
    $('slideMeta').textContent = LOOKS[i].meta;
    $('slideIcon').setAttribute('href', `img/icons.svg#${LOOKS[i].icon}`);
  };
  shown = i;
  $('slideCount').textContent = `${two(i + 1)} / ${two(LOOKS.length)}`;
  if (first) return fill();
  el.getAnimations().forEach((a) => a.cancel());
  const out = el.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-8px)', filter: 'blur(6px)' }], { duration: 240, easing: 'ease-in', fill: 'forwards' });
  out.finished.then(() => {
    fill();
    el.animate([{ opacity: 0, transform: 'translateY(10px)', filter: 'blur(6px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 520, easing: 'cubic-bezier(.2, .7, .2, 1)' });
    out.cancel();
  }, () => {});
}

/** Opens example i in the editor with its settings, ready to change. */
function editLook(i) {
  const look = LOOKS[i], it = slides?.[i];
  if (!it) return;
  Object.assign(state.design, DESIGN0, look.design);
  designSync();
  state.contrast = look.contrast ?? 0;
  state.bright = look.bright ?? 0;
  state.invert = !!look.invert;
  state.pickedVersion = it.v;
  state.name = it.name.replace(/^qixel-/, '');
  $('fileName').textContent = state.file = look.img.split('/').pop();
  $('pick').dataset.filled = '';
  for (const k of ['contrast', 'bright']) { $(k).value = state[k]; $(k).dispatchEvent(new Event('input')); }
  $('invert').checked = state.invert;
  setPayload(look.text);
  log('showcase', 'edit', look.title);
  setPage(EDITOR);
  setSource(look.img, 'example');
}

/** The reel moves only while Home is in view and the lightbox is closed. */
function play() {
  showReel?.play(state.page === HOME && box.dataset.open === undefined);
}

// ---------- saved state ----------

let srcData = null, maskData = null;  // encoded image and painted mask, cached between saves

function snapshot() {
  if (!mask.auto) maskData ??= mask.canvas.toDataURL();
  const { page, step, dtab, tool, brush, svg, alpha, size, text, pickedVersion, view, contrast, bright, invert, design, name, file } = state;
  return {
    page, step, dtab, tool, brush, svg, alpha, size, text, pickedVersion, view, contrast, bright, invert, design, name, file,
    image: srcData, mask: mask.auto ? null : maskData,
  };
}

function remember() {
  if (state.booted) save(snapshot);
}

/** Puts saved settings into state and the controls, before they are wired. */
function restore(s) {
  for (const k of ['page', 'step', 'dtab', 'tool', 'brush', 'svg', 'alpha', 'size', 'pickedVersion', 'view', 'contrast', 'bright', 'invert', 'name', 'file']) {
    if (s[k] !== undefined) state[k] = s[k];
  }
  Object.assign(state.design, s.design);
  if (!s.image) { state.file = null; state.name = 'demo'; }  // the image did not fit the storage
  if (typeof s.text === 'string') state.text = s.text;
  $('contrast').value = state.contrast;
  $('bright').value = state.bright;
  $('invert').checked = state.invert;
  $('alpha').checked = state.alpha;
  $('brush').value = state.brush;
  if (state.file) { $('fileName').textContent = state.file; $('pick').dataset.filled = ''; }
  formatSeg.select(+state.svg, false);
  log('store', 'restored', { page: s.page, step: s.step, image: !!s.image, mask: !!s.mask });
}

// ---------- boot ----------

// debug hooks next to qixel.logs(): inspect state, force a pipeline pass
Object.assign(window.qixel, { state, flush: () => { flush(); return state.n; }, design: (patch) => { Object.assign(state.design, patch); invalidate('art'); flush(); return comp; }, flatReel: () => showReel?.flat(), png: (p = 2, show) => (flush(), pngCanvas(p, show == null ? current() : [...slides, about][show])) });
Object.defineProperties(window.qixel, { engine: { get: () => engine }, mask: { get: () => mask } });

function bootStep(k, s) {
  const el = document.querySelector(`#boot [data-k="${k}"]`);
  el.removeAttribute('data-active');
  el.removeAttribute('data-done');
  el.setAttribute(`data-${s}`, '');
}

async function boot() {
  const t = timer('boot', 'ready');
  const saved = load();
  if (saved) restore(saved);
  const linked = PAGES.indexOf(location.hash.slice(1));
  if (linked >= 0) state.page = linked;
  wire();
  setPage(state.page, true);
  tabs.select(state.step, false);
  setStep(state.step, true);
  bootStep('engine', 'active');
  try {
    engine = await loadEngine('qixel.wasm');
  } catch (e) {
    warn('boot', 'engine failed', String(e));
    $('boot').innerHTML = '<svg class="icon"><use href="img/icons.svg#warn"/></svg>';
    return;
  }
  bootStep('engine', 'done');
  bootStep('image', 'active');
  mask = new Mask(engine.maskRes);
  state.ready = true;
  if (state.page !== EDITOR) renderShows();
  setText(state.text);
  const keep = saved && { image: saved.image, view: saved.view, mask: saved.mask };
  await setSource(saved?.image ?? 'img/demo.svg', saved?.image ? 'saved' : 'demo', keep);
  state.booted = true;
  bootStep('image', 'done');
  bootStep('code', 'done');
  $('boot').innerHTML = '<span class="spinner"></span>';  // later loads only need a spinner
  t({ version: version(), n: state.n });
}

boot();

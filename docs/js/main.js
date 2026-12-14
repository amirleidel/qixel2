// qixel app: state, staged render pipeline, step UI, stage interactions.
import { log, warn, timer } from './log.js';
import { loadEngine } from './engine.js';
import { loadSource, drawSource, placement, Mask } from './frame.js';
import { savePng, saveSvg, pngSizes } from './export.js';
import { segmented, slider, lit, picker, choice } from './ui.js';
import { compose, drawCode, paint, toSvg, SvgPen, FRAMES, FILLS, EYES, FONT, frameIcon, eyeIcon } from './design.js';

const $ = (id) => document.getElementById(id);
const AUTO_RES = 10;  // default version floor: enough modules to carry an image
const INK = '#101418', PAPER = '#f3f1ec';

const state = {
  text: '',
  minVersion: 1,
  pickedVersion: null,  // null = auto
  src: null,
  view: { x: 0.5, y: 0.5, zoom: 1 },
  contrast: 0,
  bright: 0,
  invert: false,  // light code on dark; the image is fed inverted so it still reads positive
  design: { frame: 'none', round: false, fill: false, text: 'Scan me', dots: false, gaps: false, ring: 'square', center: 'square' },
  step: 0,
  tool: 0,  // BRUSH, BUCKET or ERASE
  svg: false,
  size: 0,  // index into pngSizes(), 0 = largest
  name: 'demo',  // uploaded file name without extension
  brush: 8,
  n: 0,
  ready: false,
};

const BRUSH = 0, BUCKET = 1, ERASE = 2;
const place = () => placement(state.src, state.view);
const colors = () => (state.invert ? { ink: PAPER, paper: INK } : { ink: INK, paper: PAPER });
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
  if (!raf) raf = requestAnimationFrame(flush);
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
    if (state.invert) for (let i = 0; i < px.length; i += 4) { px[i] = 255 - px[i]; px[i + 1] = 255 - px[i + 1]; px[i + 2] = 255 - px[i + 2]; }
    engine.setFrame(px);
    dirty.add('prepare');
    dirty.add('mask');  // the mask is anchored to the image, so it moves with the view
  }
  if (dirty.has('prepare')) {
    const bright = state.invert ? -state.bright : state.bright;  // brighter still looks brighter once inverted
    engine.prepare(n, 2 ** (state.contrast / 100 * 1.3), 2 ** (-bright / 100 * 1.2));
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
  if (box.dataset.open !== undefined) openBox();
}

const box = $('lightbox'), boxCanvas = box.querySelector('canvas');

function openBox() {
  if (!comp) return;
  const dpr = devicePixelRatio || 1;
  const fit = Math.min((innerWidth * dpr * 0.9) / comp.w, (innerHeight * dpr * 0.86) / comp.h) / 3;
  const p = Math.max(1, Math.floor(fit)), w = comp.w * 3 * p, h = comp.h * 3 * p;
  boxCanvas.width = w;
  boxCanvas.height = h;
  paint(boxCanvas.getContext('2d'), comp, art, 3 * p, 0, 0, colors());
  // whole device pixels for size and position
  Object.assign(boxCanvas.style, {
    width: `${w / dpr}px`, height: `${h / dpr}px`,
    left: `${Math.round((innerWidth * dpr - w) / 2) / dpr}px`, top: `${Math.round((innerHeight * dpr - h) / 2) / dpr}px`,
  });
  if (box.hidden) {
    box.hidden = false;
    void box.offsetWidth;
    box.dataset.open = '';
    log('ui', 'preview', { p, w, h });
  }
}

function closeBox() {
  if (box.dataset.open === undefined) return;
  delete box.dataset.open;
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
    field.querySelector('use').setAttribute('href', 'img/icons.svg#warn');
    warn('text', 'payload too long', text.length);
    return;
  }
  if (field.dataset.state) {
    delete field.dataset.state;
    delete tile.dataset.invalid;
    field.querySelector('use').setAttribute('href', 'img/icons.svg#link');
  }
  state.minVersion = min;
  syncRes();  // the version floor may have risen without changing the size
  invalidate('render');
}

let resSync;
function syncRes() {
  const res = $('res');
  res.min = state.minVersion || 1;
  res.value = version();
  resSync();
}

async function setSource(url, label) {
  tile.dataset.busy = '';
  try {
    const t = timer('image', 'decode');
    state.src = await loadSource(url);
    t({ label, w: state.src.width, h: state.src.height });
    state.view = { x: 0.5, y: 0.5, zoom: 1 };
    $('zoom').value = 0;
    zoomSync();
    mask.auto = true;
    mask.setSource(state.src);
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
  $('fileName').textContent = file.name || 'image';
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

function setStep(i) {
  state.step = i;
  document.body.dataset.step = i;
  $('count').textContent = `0${i + 1} / 0${STEPS}`;
  document.querySelectorAll('.pane').forEach((p, j) => {
    p.hidden = j !== i;
    if (j === i) { p.removeAttribute('data-enter'); void p.offsetWidth; p.dataset.enter = ''; }
  });
  const last = i === STEPS - 1;
  next.classList.toggle('orb--cta', last);
  next.setAttribute('aria-label', last ? 'Download' : 'Next');
  next.querySelector('use').setAttribute('href', `img/icons.svg#${last ? 'download' : 'arrow'}`);
  if (i === 2) toolSeg.select(state.tool, false);
  log('ui', 'step', i);
  drawOverlay();
}

const tabs = segmented($('tabs'), setStep);
const toolSeg = segmented($('tool'), (i) => { state.tool = i; drawOverlay(); });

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
  text.addEventListener('input', () => setText(text.value));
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
  $('brush').addEventListener('input', (e) => { state.brush = +e.target.value; showPreview(); });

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
  addEventListener('resize', () => invalidate('show'));
  document.fonts?.load(`600 16px ${FONT}`).then(() => invalidate('show'));

  tile.addEventListener('click', (e) => {
    if (EDIT.includes(state.step) || e.target === label || tile.matches('[data-busy], [data-invalid]')) return;
    openBox();
  });
  box.addEventListener('click', closeBox);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBox(); });
  lit($('card'));
}

// ---------- customize: frame, pixels, eyes ----------

function wireDesign() {
  const d = state.design, set = (patch, stage = 'show') => { Object.assign(d, patch); invalidate(stage); };
  const subs = document.querySelectorAll('[data-sub]');
  segmented($('dtab'), (i) => subs.forEach((el, j) => { el.hidden = i !== j; }));

  const frames = $('frames');
  const icons = () => FRAMES.forEach((f, i) => { frames.children[i].innerHTML = frameIcon(f, d.round); });
  frames.innerHTML = FRAMES.map((f) => `<button class="opt" aria-label="${f}"></button>`).join('');
  icons();
  $('round').checked = d.round;
  $('round').addEventListener('change', (e) => { set({ round: e.target.checked }); icons(); });
  // decorative fill only exists for frames with room around the code
  const fill = $('fill'), fillable = () => { fill.closest('.check').toggleAttribute('data-off', !FILLS.includes(d.frame)); };
  fill.checked = d.fill;
  fill.addEventListener('change', () => set({ fill: fill.checked }));
  choice(frames, FRAMES.indexOf(d.frame), (i) => { set({ frame: FRAMES[i] }); fillable(); });
  fillable();

  choice($('pixels'), +d.dots, (i) => set({ dots: i === 1 }, 'art'));
  $('gaps').checked = d.gaps;
  $('gaps').addEventListener('change', (e) => set({ gaps: e.target.checked }, 'art'));

  $('rings').innerHTML = EYES.map((k) => `<button class="opt opt--sm" aria-label="${k} eye">${eyeIcon(k, 'ring')}</button>`).join('');
  $('centers').innerHTML = EYES.map((k) => `<button class="opt opt--sm" aria-label="${k} center">${eyeIcon(k, 'center')}</button>`).join('');
  choice($('rings'), EYES.indexOf(d.ring), (i) => set({ ring: EYES[i] }));
  choice($('centers'), EYES.indexOf(d.center), (i) => set({ center: EYES[i] }));

  label.value = d.text;
  label.addEventListener('input', () => set({ text: label.value }));
  label.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') label.blur(); });
}

let zoomSync = () => {}, brushSync = () => {};

// ---------- export ----------

segmented($('format'), (i) => { state.svg = i === 1; syncFormat(); });
const sizes = picker($('size'), (i) => { state.size = i; });

function syncFormat() {
  $('size').toggleAttribute('data-off', state.svg);
  if (!comp) return;
  const list = pngSizes(comp);
  sizes.set(list.map(({ w, h }) => `${w}×${h}<small>px</small>`), Math.min(state.size, list.length - 1));
}

async function download() {
  if (!comp) return;
  const t = timer('export', state.svg ? 'svg' : 'png');
  if (state.svg) {
    const p = new SvgPen();
    const { dots, gaps } = state.design;
    drawCode(p, state.n, bits, free, dots, gaps);
    return t({ bytes: saveSvg(toSvg(comp, p.d, colors(), !dots && !gaps), fileName()) });
  }
  const { p } = pngSizes(comp)[sizes.index], c = pngCanvas(p);
  t({ bytes: await savePng(c, fileName()), w: c.width, h: c.height });
}

/** The design at p pixels per subpixel. */
function pngCanvas(p) {
  const c = document.createElement('canvas');
  c.width = comp.w * 3 * p;
  c.height = comp.h * 3 * p;
  paint(c.getContext('2d'), comp, art, 3 * p, 0, 0, colors());
  return c;
}

// ---------- boot ----------

// debug hooks next to qixel.logs(): inspect state, force a pipeline pass
Object.assign(window.qixel, { state, flush: () => { flush(); return state.n; }, design: (patch) => { Object.assign(state.design, patch); invalidate('art'); flush(); return comp; }, png: (p = 2) => (flush(), pngCanvas(p)) });
Object.defineProperties(window.qixel, { engine: { get: () => engine }, mask: { get: () => mask } });

function bootStep(k, s) {
  const el = document.querySelector(`#boot [data-k="${k}"]`);
  el.removeAttribute('data-active');
  el.removeAttribute('data-done');
  el.setAttribute(`data-${s}`, '');
}

async function boot() {
  const t = timer('boot', 'ready');
  wire();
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
  setText($('text').value);
  await setSource('img/demo.svg', 'demo');
  bootStep('image', 'done');
  bootStep('code', 'done');
  $('boot').innerHTML = '<span class="spinner"></span>';  // later loads only need a spinner
  t({ version: version(), n: state.n });
}

boot();

// Showcase reel: designs drift right to left on a curved 3D track, fading in and out at the ends.
// A device that cannot keep the frame rate gets a flat strip instead.
import { paint } from './design.js';

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const SHARE = 0.66;  // item size as a share of the anchor's width
const SLOW_FPS = 45, WINDOW = 30, STRIKES = 3;  // three slow 30-frame windows in a row go flat

/**
 * root: the reel element (absolutely placed, may be wider than the anchor).
 * anchor: the element whose centre the reel turns around and whose width sets the item size.
 * items: [{ comp, art, colors }]. onCenter(i) when another item reaches the middle,
 * onPick(i) when one is tapped, onFlat(fps) when it gives up on 3D. share: item size per anchor width,
 * y: the track's height in the anchor, flat: start as the flat strip. Returns { play(on), flat() }.
 */
export function reel(root, anchor, items, { onCenter, onPick, onFlat, speed = 0.2, share = SHARE, y = 0.5, flat = false } = {}) {
  const n = items.length;
  const els = items.map(() => {
    const el = root.appendChild(Object.assign(document.createElement('div'), { className: 'reel__item' }));
    el.appendChild(document.createElement('canvas'));
    return el;
  });
  let s = 0, offset = 0, vel = speed, last = 0, raf = 0, center = -1, hover = false, drag = null, on = false, t = 0;
  let spent = 0, frames = 0, strikes = 0;
  if (flat) root.dataset.flat = '';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // each design drawn once per size, a little sharper than shown so the front item stays crisp
  function draw() {
    const a = anchor.getBoundingClientRect(), r = root.getBoundingClientRect();
    s = a.width * share;
    if (!s) return;
    root.style.setProperty('--cx', `${a.left + a.width / 2 - r.left}px`);
    root.style.setProperty('--cy', `${a.top + a.height * y - r.top}px`);
    root.style.setProperty('--edge', `${a.right - r.left}px`);  // where the fade under the text begins
    root.style.perspective = flat ? 'none' : `${a.width * 1.3}px`;
    root.style.perspectiveOrigin = `${a.left + a.width / 2 - r.left}px 45%`;
    const dpr = devicePixelRatio || 1;
    items.forEach((it, i) => {
      const c = els[i].firstChild, k = s / Math.max(it.comp.w, it.comp.h), kp = k * dpr * (flat ? 1 : 1.25);
      c.width = Math.round(it.comp.w * kp);
      c.height = Math.round(it.comp.h * kp);
      els[i].style.width = `${it.comp.w * k}px`;
      els[i].style.height = `${it.comp.h * k}px`;
      els[i].style.setProperty('--paper', it.colors.paper);
      paint(c.getContext('2d'), it.comp, it.art, kp, 0, 0, it.colors);
    });
  }

  function place() {
    els.forEach((el, i) => {
      let x = (((i - offset) % n) + n) % n;
      if (x > n / 2) x -= n;  // -n/2 .. n/2, 0 = front
      const a = Math.abs(x), dir = Math.sign(x);
      if (flat) {
        const o = 1 - smooth(1.1, 1.9, a);
        el.style.transform = `translate(-50%, -50%) translate3d(${x * s * 1.1}px, 0, 0)`;
        el.style.opacity = o.toFixed(3);
        el.style.visibility = o < 0.01 ? 'hidden' : '';
        return;
      }
      // near the front the track is wide, further out it bunches up and turns away
      const tx = dir * (Math.min(a, 1) * s * 0.86 + Math.max(0, a - 1) * s * 0.55);
      const bob = Math.sin(t * 1.3 + i * 1.7) * s * 0.012;
      const o = 1 - smooth(1.6, 2.4, a);
      el.style.transform = `translate(-50%, -50%) translate3d(${tx}px, ${bob}px, ${-Math.min(a, 2.6) * s * 0.6}px) rotateY(${-Math.max(-1.5, Math.min(1.5, x)) * 42}deg)`;
      el.style.opacity = o.toFixed(3);
      el.style.zIndex = String(100 - Math.round(a * 10));
      el.style.visibility = o < 0.01 ? 'hidden' : '';
      el.style.setProperty('--x', x.toFixed(3));  // drives the glare sweep
    });
    const ci = ((Math.round(offset) % n) + n) % n;
    if (ci !== center) { center = ci; onCenter?.(ci); }
  }

  function goFlat(fps) {
    if (flat) return;
    flat = true;
    root.dataset.flat = '';
    draw();
    onFlat?.(fps);
  }

  // average frame rate over short windows; long gaps (a hidden tab, a pause) are not lag
  function watch(gap) {
    if (flat || !gap || gap > 0.25 || document.hidden) return;
    spent += gap;
    if (++frames < WINDOW) return;
    const fps = frames / spent;
    strikes = fps < SLOW_FPS ? strikes + 1 : 0;
    spent = frames = 0;
    if (strikes >= STRIKES) goFlat(Math.round(fps));
  }

  function frame(now) {
    const gap = last ? (now - last) / 1000 : 0, dt = Math.min(0.05, gap);
    last = now;
    watch(gap);
    if (!drag && !reduced) {
      vel += ((hover ? speed * 0.2 : speed) - vel) * Math.min(1, dt * 3);
      offset += vel * dt;
      t += dt;
    }
    place();
    raf = on ? requestAnimationFrame(frame) : 0;
  }

  // drag scrubs, a tap picks the item under the pointer
  root.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, offset, moved: false, el: e.target.closest('.reel__item') };
    root.dataset.drag = '';
    root.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 4) drag.moved = true;
    offset = drag.offset - dx / (s * 0.8);
    if (!on) place();
  });
  const up = () => {
    if (!drag) return;
    if (!drag.moved && drag.el) onPick?.(els.indexOf(drag.el));
    drag = null;
    delete root.dataset.drag;
  };
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
  root.addEventListener('pointerover', (e) => { hover = !!e.target.closest('.reel__item'); });
  root.addEventListener('pointerleave', () => { hover = false; });
  const ro = new ResizeObserver(() => { draw(); place(); });
  ro.observe(root);
  ro.observe(anchor);

  return {
    play(v) {
      on = v;
      last = 0;
      if (on && !raf) raf = requestAnimationFrame(frame);
    },
    flat: () => goFlat(0),
  };
}

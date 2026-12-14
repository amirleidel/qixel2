// Small UI behaviours shared by the app and the design page.

// Liquid refraction needs SVG filters inside backdrop-filter (Chromium); desktop only to spare mobile GPUs.
if (navigator.userAgentData && matchMedia('(hover: hover) and (pointer: fine)').matches) {
  document.documentElement.classList.add('liquid');
}

/** Segmented pill: sliding thumb follows the selected button. */
export function segmented(root, onSelect) {
  const thumb = root.querySelector('.seg__thumb');
  const btns = [...root.querySelectorAll('.seg__btn')];
  const attr = root.getAttribute('role') === 'tablist' ? 'aria-selected' : 'aria-pressed';
  let raf = 0;

  const place = () => {
    const b = btns.find((x) => x.getAttribute(attr) === 'true');
    if (!b || !thumb) return;
    thumb.style.width = `${b.offsetWidth}px`;
    thumb.style.transform = `translateX(${b.offsetLeft}px)`;
  };
  // tab labels animate their width, so track the active button until that settles
  const follow = (until) => {
    place();
    if (performance.now() < until) raf = requestAnimationFrame(() => follow(until));
  };
  const select = (i, emit = true) => {
    btns.forEach((x, j) => {
      x.setAttribute(attr, String(i === j));
      if (attr === 'aria-selected') x.tabIndex = i === j ? 0 : -1;
    });
    cancelAnimationFrame(raf);
    follow(performance.now() + 420);
    if (emit && onSelect) onSelect(i);
  };

  btns.forEach((b, i) => b.addEventListener('click', () => select(i)));
  root.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!d) return;
    const i = btns.findIndex((x) => x.getAttribute(attr) === 'true');
    const n = (i + d + btns.length) % btns.length;
    select(n);
    btns[n].focus();
    e.preventDefault();
  });
  new ResizeObserver(place).observe(root);
  document.fonts?.ready.then(place);
  if (thumb) {
    thumb.style.transition = 'none';  // first placement snaps, later ones glide
    place();
    requestAnimationFrame(() => { thumb.style.transition = ''; });
  }
  return { select, get index() { return btns.findIndex((x) => x.getAttribute(attr) === 'true'); } };
}

/**
 * Wheel picker: native scroll with snapping, plus mouse drag, stepped wheel, click and arrow keys.
 * Items fade and tilt with their distance from the centre row.
 */
export function picker(root, onSelect) {
  const scroller = root.querySelector('.picker__scroll');
  let items = [], index = 0, raf = 0, settle = 0, drag = null, acc = 0;
  const row = () => items[0]?.offsetHeight || 36;

  const paint = () => {
    raf = 0;
    const h = row(), mid = scroller.scrollTop / h;
    items.forEach((el, i) => {
      const d = i - mid, a = Math.abs(d);
      el.style.opacity = Math.max(0.12, 1 - a * 0.6);
      el.style.transform = `rotateX(${-d * 24}deg) scale(${1 - Math.min(a, 2) * 0.07})`;
    });
  };
  const commit = () => {
    const i = Math.max(0, Math.min(items.length - 1, Math.round(scroller.scrollTop / row())));
    items.forEach((el, j) => el.setAttribute('aria-selected', String(i === j)));
    if (i !== index) { index = i; onSelect?.(i); }
  };
  const go = (i, smooth = true) => {
    i = Math.max(0, Math.min(items.length - 1, i));
    scroller.scrollTo({ top: i * row(), behavior: smooth ? 'smooth' : 'instant' });
  };

  scroller.addEventListener('scroll', () => {
    raf ||= requestAnimationFrame(paint);
    clearTimeout(settle);
    settle = setTimeout(commit, 120);  // scrollend is not everywhere yet
  }, { passive: true });

  // one row per wheel notch; trackpads accumulate
  root.addEventListener('wheel', (e) => {
    e.preventDefault();
    acc += e.deltaY;
    if (Math.abs(acc) < 40) return;
    go(Math.round(scroller.scrollTop / row()) + Math.sign(acc));
    acc = 0;
  }, { passive: false });

  // mouse drag (touch already scrolls natively)
  scroller.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') return;
    drag = { y: e.clientY, top: scroller.scrollTop, moved: false };
    scroller.setPointerCapture(e.pointerId);
    scroller.style.scrollSnapType = 'none';
  });
  scroller.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (Math.abs(dy) > 3) drag.moved = true;
    scroller.scrollTop = drag.top - dy;
  });
  const drop = () => {
    if (!drag) return;
    scroller.style.scrollSnapType = '';
    if (drag.moved) go(Math.round(scroller.scrollTop / row()));
    setTimeout(() => { drag = null; });  // lets the click handler see the drag
  };
  scroller.addEventListener('pointerup', drop);
  scroller.addEventListener('pointercancel', drop);

  scroller.addEventListener('click', (e) => {
    const el = e.target.closest('.picker__item');
    if (!el || drag?.moved) return;
    go(items.indexOf(el));
    root.focus({ preventScroll: true });
  });
  root.addEventListener('keydown', (e) => {
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    go(index + d);
  });

  return {
    /** labels: HTML strings; keeps the selected index when it still exists. */
    set(labels, i = index) {
      scroller.innerHTML = labels.map((l) => `<div class="picker__item" role="option">${l}</div>`).join('');
      items = [...scroller.children];
      index = Math.max(0, Math.min(items.length - 1, i));
      requestAnimationFrame(() => { go(index, false); paint(); commit(); });
    },
    get index() { return index; },
  };
}

/** Group of option buttons, one pressed at a time. */
export function choice(root, index, onSelect) {
  const btns = () => [...root.children];
  const select = (i) => btns().forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.parentElement !== root) return;
    const i = btns().indexOf(b);
    select(i);
    onSelect(i);
  });
  select(index);
  return { select };
}

/** Range input: paints the filled track and mirrors the value into the row's .num. */
export function slider(input, format = (v) => v) {
  const out = input.closest('.slider')?.querySelector('.num');
  const sync = () => {
    const p = ((input.value - input.min) / (input.max - input.min)) * 100;
    input.style.setProperty('--p', `${p}%`);
    if (out) out.textContent = format(+input.value);
  };
  input.addEventListener('input', sync);
  sync();
  return sync;
}

/**
 * Rounded trapezoid tabs: redraws each .page-tab outline at its pixel size, so the slant
 * and corner radius stay the same however wide the tab gets.
 */
export function trapezoids(root) {
  const draw = () => root.querySelectorAll('.page-tab').forEach((t) => {
    const w = t.offsetWidth, h = t.offsetHeight, svg = t.querySelector('svg');
    if (!w) return;
    const s = h * 0.36, r = Math.min(h * 0.3, 18), l = Math.hypot(s, h), dx = (s / l) * r, dy = (h / l) * r;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.querySelector('path').setAttribute('d', `M0 ${h}L${s - dx} ${dy}Q${s} 0 ${s + r} 0H${w - s - r}Q${w - s} 0 ${w - s + dx} ${dy}L${w} ${h}`);
  });
  new ResizeObserver(draw).observe(root);
  draw();
}

/** Specular highlight that follows the pointer across a .glass--lit surface. */
export function lit(el) {
  if (!matchMedia('(hover: hover)').matches) return;
  el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  });
}

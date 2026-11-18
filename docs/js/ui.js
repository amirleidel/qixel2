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

/** Specular highlight that follows the pointer across a .glass--lit surface. */
export function lit(el) {
  if (!matchMedia('(hover: hover)').matches) return;
  el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  });
}

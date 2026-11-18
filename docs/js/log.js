// Debug log: always buffered, printed only when enabled.
// Enable with ?debug or localStorage['qixel:debug'] = '1'. Inspect with qixel.logs().

const buf = [];
const MAX = 400;
let on = false;
try { on = /[?&]debug\b/.test(location.search) || localStorage.getItem('qixel:debug') === '1'; } catch { /* storage blocked */ }

export function log(scope, msg, data) {
  const e = { t: Math.round(performance.now()), scope, msg, ...(data !== undefined && { data }) };
  buf.push(e);
  if (buf.length > MAX) buf.shift();
  if (on) console.debug(`%c${scope}%c ${msg}`, 'color:#46bab5', '', data ?? '');
}

export function warn(scope, msg, data) {
  log(scope, `! ${msg}`, data);
  console.warn(`[qixel:${scope}] ${msg}`, data ?? '');
}

/** Starts a timer; call the result to log the elapsed time. */
export function timer(scope, label) {
  const t0 = performance.now();
  return (data) => log(scope, `${label} ${(performance.now() - t0).toFixed(2)}ms`, data);
}

addEventListener('error', (e) => warn('window', e.message, `${e.filename}:${e.lineno}`));
addEventListener('unhandledrejection', (e) => warn('window', 'unhandled rejection', String(e.reason)));

window.qixel = {
  logs: () => buf.slice(),
  debug(v = true) {
    on = v;
    try { localStorage.setItem('qixel:debug', v ? '1' : '0'); } catch { /* ignore */ }
    return `debug ${v ? 'on' : 'off'}`;
  },
};

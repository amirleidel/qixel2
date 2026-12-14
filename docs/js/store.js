// The whole editor and UI state as one localStorage string, so a reload lands where the user left.
import { log, warn } from './log.js';

const KEY = 'qixel', VERSION = 1, WAIT = 400;
let pending = null, timer = 0;

export function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    return s?.v === VERSION ? s : null;
  } catch {
    return null;
  }
}

/** Schedules a save; get() builds the snapshot when the edits settle. */
export function save(get) {
  pending = get;
  clearTimeout(timer);
  timer = setTimeout(flush, WAIT);
}

function flush() {
  clearTimeout(timer);
  if (!pending) return;
  const data = { v: VERSION, ...pending() };
  pending = null;
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch (e) {
    // over quota: keep the settings, drop the image and mask
    warn('store', 'image not kept', String(e));
    try { localStorage.setItem(KEY, JSON.stringify({ ...data, image: null, mask: null })); } catch {}
    return;
  }
  log('store', 'saved', { kb: Math.round(localStorage.getItem(KEY).length / 1024) });
}

addEventListener('pagehide', flush);

// Fixed designs for the landing carousel and the More page, rendered by the live engine.
import { loadSource, drawSource, placement, Mask, tone, invertRgba } from './frame.js';
import { compose, drawCode, palette } from './design.js';

// payloads are plausible but harmless: a made-up network, a fiction-reserved phone number, a public place
export const LOOKS = [
  {
    title: 'Café Wi-Fi', icon: 't-wifi', meta: 'Joins the network', img: 'img/show/cup.svg', version: 9,
    text: 'WIFI:T:WPA;S:Qixel Cafe;P:flatwhite42;;',
    design: { frame: 'badge', round: true, fill: true, text: 'Free Wi-Fi', dots: true, gaps: false, ring: 'rounded', center: 'circle' },
  },
  {
    title: 'Trailhead', icon: 't-mountain', meta: 'Opens the map', img: 'img/show/peak.svg', invert: true, contrast: 25, version: 8,
    text: 'geo:47.5622,13.6493',
    design: { frame: 'circle', fill: true, dots: true, gaps: false, ring: 'circle', center: 'circle' },
  },
  {
    title: 'Museum', icon: 't-headphones', meta: 'Plays the audio guide', img: 'img/show/pearl.webp', contrast: 30, version: 6,
    text: 'https://qixel.eu/#pearl',
    design: { frame: 'circle', fill: true, dots: true, gaps: false, ring: 'circle', center: 'circle' },
  },
  {
    title: 'Wedding', icon: 't-heart', meta: 'Sends the RSVP', img: 'img/show/heart.svg', version: 5,
    text: 'https://qixel.eu/#rsvp',
    design: { frame: 'bubble', round: true, text: 'RSVP', dots: true, gaps: false, ring: 'circle', center: 'circle' },
  },
  {
    title: 'Pet tag', icon: 't-paw', meta: 'Calls the owner', img: 'img/show/paw.svg', contrast: 20, version: 6,
    text: 'tel:+15555550123',
    design: { frame: 'bottom', round: true, text: 'If found, call me', dots: false, gaps: true, ring: 'rounded', center: 'rounded' },
  },
  {
    title: 'Gig poster', icon: 't-music', meta: 'Plays the single', img: 'img/show/note.svg', invert: true, version: 7,
    text: 'https://qixel.eu/#live',
    design: { frame: 'corners', round: true, dots: true, gaps: false, ring: 'drop', center: 'circle' },
  },
  {
    title: 'Record store', icon: 't-disc', meta: 'Plays the album', img: 'img/show/vinyl.svg', version: 10,
    text: 'https://qixel.eu/#vinyl',
    design: { frame: 'hexagon', round: true, fill: true, dots: false, gaps: false, ring: 'square', center: 'square' },
  },
  {
    title: 'Plant care', icon: 't-leaf', meta: 'Shows watering tips', img: 'img/show/leaf.svg', version: 6,
    text: 'https://qixel.eu/#monstera',
    design: { frame: 'none', dots: true, gaps: true, ring: 'leaf', center: 'leaf' },
  },
  {
    title: 'EV charger', icon: 't-bolt', meta: 'Starts charging', img: 'img/show/bolt.svg', version: 7,
    text: 'https://qixel.eu/#ev-07',
    design: { frame: 'square', round: true, dots: false, gaps: true, ring: 'rounded', center: 'square' },
  },
  {
    title: 'Sushi bar', icon: 't-fish', meta: 'Opens the menu', img: 'img/show/fish.svg', version: 8,
    text: 'https://qixel.eu/#menu',
    design: { frame: 'top', round: true, text: 'Menu', dots: false, gaps: false, ring: 'almond', center: 'circle' },
  },
  {
    title: 'Planetarium', icon: 't-planet', meta: 'Books the show', img: 'img/demo.svg', version: 10,
    text: 'https://qixel.eu/#stars',
    design: { frame: 'bubble', round: true, text: 'Tonight 21:00', dots: true, gaps: false, ring: 'leaf', center: 'circle' },
  },
];

export const ABOUT = {
  title: 'ajgl.blog', img: 'img/demo.svg', text: 'https://ajgl.blog/',
  design: { frame: 'bottom', round: true, text: 'ajgl.blog', dots: false, gaps: false, ring: 'rounded', center: 'circle' },
};

const VERSION = 10;  // when a look names none

/**
 * Renders looks to { comp, art, colors, name }. Images load first, then every engine call runs
 * in one synchronous pass, so the editor's pipeline never sees another look's state.
 * The engine is left holding the last look: the caller restores its own text and frame.
 */
export async function renderLooks(engine, looks, measure) {
  const srcs = await Promise.all(looks.map((l) => loadSource(l.img)));
  const r = engine.autoRes, ag = new OffscreenCanvas(r, r).getContext('2d', { willReadFrequently: true });
  return looks.map((look, i) => {
    const src = srcs[i], view = { x: 0.5, y: 0.5, zoom: 1 }, p = placement(src, view);
    const v = Math.max(engine.setText(look.text), look.version ?? VERSION), n = v * 4 + 17, s = n * 3;
    const g = new OffscreenCanvas(s, s).getContext('2d', { willReadFrequently: true });
    drawSource(g, s, src, view);
    const px = g.getImageData(0, 0, s, s).data;
    if (look.invert) invertRgba(px);
    engine.setFrame(px);
    engine.prepare(n, ...tone(look.contrast ?? 0, look.bright ?? 0, look.invert));
    drawSource(ag, r, src, view);
    const mask = new Mask(engine.maskRes);
    mask.setSource(src);
    mask.setAlpha(engine.autoMask(ag.getImageData(0, 0, r, r).data).alpha, r, p);
    engine.setMask(mask.alpha(p));
    engine.render(v);
    const d = engine.colorize(n, 0xff000000, 0xffffffff).data, bits = new Uint8Array(s * s);
    for (let k = 0; k < bits.length; k++) bits[k] = d[k * 4] === 0;
    const art = new Path2D();
    drawCode(art, n, bits, engine.freeModules(n).slice(), look.design.dots, look.design.gaps);
    const name = `qixel-${look.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    return { comp: compose(n, look.design, measure), art, colors: palette(look.invert), name, v };
  });
}

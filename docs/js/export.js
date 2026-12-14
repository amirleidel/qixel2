// PNG and SVG downloads. The design (frame, quiet zone) is painted by design.js.

const PNG_TARGETS = [2048, 1024, 512];

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/**
 * Export sizes for a w x h module design, largest first: p whole pixels per subpixel.
 * p >= 2: at one pixel per subpixel, large codes stop scanning once printed or blurred.
 */
export function pngSizes(comp) {
  const long = 3 * Math.max(comp.w, comp.h);
  // the largest size reaches the first target, so big codes keep a print-size option
  const ps = [...new Set(PNG_TARGETS.map((t, i) => Math.max(2, (i ? Math.round : Math.ceil)(t / long))))];
  return ps.map((p) => ({ p, w: comp.w * 3 * p, h: comp.h * 3 * p }));
}

export function savePng(canvas, name) {
  return new Promise((ok) => canvas.toBlob((b) => { download(b, `${name}.png`); ok(b.size); }, 'image/png'));
}

export function saveSvg(svg, name) {
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  download(blob, `${name}.svg`);
  return blob.size;
}

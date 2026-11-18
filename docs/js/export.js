// PNG and SVG export with a 4-module quiet zone.

const QZ = 12;  // quiet zone in subpixels (4 modules)
const PNG_TARGETS = [2048, 1024, 512];

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** Export edge lengths for an S x S code, largest first: whole-pixel upscales near each target. */
export function pngSizes(s) {
  const w = s + QZ * 2;
  return [...new Set(PNG_TARGETS.map((t) => w * Math.max(1, Math.round(t / w))))];
}

/** img: S x S ImageData of the colorized code; size: one of pngSizes(S). */
export function savePng(img, paper, name, size) {
  const w = img.width + QZ * 2;
  const small = new OffscreenCanvas(w, w), sg = small.getContext('2d');
  sg.fillStyle = paper;
  sg.fillRect(0, 0, w, w);
  sg.putImageData(img, QZ, QZ);
  const big = document.createElement('canvas');
  big.width = big.height = size;
  const bg = big.getContext('2d');
  bg.imageSmoothingEnabled = false;
  bg.drawImage(small, 0, 0, size, size);
  return new Promise((ok) => big.toBlob((b) => { download(b, `${name}.png`); ok(b.size); }, 'image/png'));
}

/** bits: dark test per subpixel index. Dark runs per row become one path. */
export function saveSvg(s, isDark, ink, paper, name) {
  const w = s + QZ * 2;
  let d = '';
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s;) {
      if (!isDark(y * s + x)) { x++; continue; }
      const x0 = x;
      while (x < s && isDark(y * s + x)) x++;
      d += `M${x0 + QZ} ${y + QZ}h${x - x0}v1h${x0 - x}z`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${w}" shape-rendering="crispEdges"><rect width="${w}" height="${w}" fill="${paper}"/><path fill="${ink}" d="${d}"/></svg>`;
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  download(blob, `${name}.svg`);
  return blob.size;
}

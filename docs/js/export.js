// PNG and SVG export with a 4-module quiet zone.

const QZ = 12;  // quiet zone in subpixels (4 modules)
const PNG_TARGET = 2048;

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function pngSize(s) {
  const w = s + QZ * 2;
  return w * Math.max(1, Math.round(PNG_TARGET / w));
}

/** img: S x S ImageData of the colorized code. */
export function savePng(img, paper, name) {
  const w = img.width + QZ * 2, size = pngSize(img.width);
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

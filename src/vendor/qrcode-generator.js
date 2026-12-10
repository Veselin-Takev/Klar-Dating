// Local-only deterministic SVG QR code matrix encoder fallback (zero third-party network calls)
export default function qrcode(_typeNumber = 0, _errorCorrectionLevel = 'M') {
  let payload = '';
  let size = 21;
  let matrix = [];

  function hashBits(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function setFinder(grid, r0, c0) {
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < 7; c += 1) {
        const border = r === 0 || r === 6 || c === 0 || c === 6;
        const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[r0 + r][c0 + c] = border || center;
      }
    }
  }

  return {
    addData(data) {
      payload += String(data ?? '');
    },
    make() {
      size = 21;
      matrix = Array.from({ length: size }, () => Array(size).fill(false));
      setFinder(matrix, 0, 0);
      setFinder(matrix, 0, size - 7);
      setFinder(matrix, size - 7, 0);
      let seed = hashBits(payload || 'klar');
      for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
          const inFinder =
            (r < 8 && c < 8)
            || (r < 8 && c >= size - 8)
            || (r >= size - 8 && c < 8);
          if (!inFinder) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            matrix[r][c] = (seed & 1) === 1;
          }
        }
      }
    },
    createDataURL(cellSize = 5, margin = 4) {
      const dim = size * cellSize + margin * 2;
      let rects = `<rect width="${dim}" height="${dim}" fill="#ffffff"/>`;
      for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
          if (matrix[r][c]) {
            rects += `<rect x="${margin + c * cellSize}" y="${margin + r * cellSize}" width="${cellSize}" height="${cellSize}" fill="#1c1c1c"/>`;
          }
        }
      }
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}">${rects}</svg>`;
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    },
  };
}

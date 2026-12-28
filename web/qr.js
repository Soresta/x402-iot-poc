/**
 * qr.js — a QR code for a short address. Byte mode, error correction M,
 * versions 1 to 6 (up to 106 bytes), which is all this page needs.
 *
 * Written here so that no outside service sees the address and no package is
 * added for one image. Checked by decoding its output with OpenCV.
 */

// [data codewords per block, error-correction codewords per block, blocks], version 1–6 at level M
const VERSIONS = [[16, 10, 1], [28, 16, 1], [44, 26, 1], [32, 18, 2], [43, 24, 2], [27, 16, 4]];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = x & 128 ? (x << 1) ^ 0x11d : x << 1;
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function errorCorrection(data, count) {
  let gen = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((g, j) => {
      next[j] ^= g;
      next[j + 1] ^= mul(g, EXP[i]);
    });
    gen = next;
  }
  const rest = [...data, ...new Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const lead = rest[i];
    if (lead) gen.forEach((g, j) => (rest[i + j] ^= mul(g, lead)));
  }
  return rest.slice(data.length);
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** @returns {boolean[][]} true = dark */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const v = VERSIONS.findIndex(([d, , b]) => bytes.length + 2 <= d * b);
  if (v < 0) throw new Error("address too long for this QR code");
  const [perBlock, ecCount, blocks] = VERSIONS[v];

  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  push(4, 4);
  push(bytes.length, 8);
  bytes.forEach((b) => push(b, 8));
  const capacity = perBlock * blocks * 8;
  push(0, Math.min(4, capacity - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < perBlock * blocks; pad ^= 0xec ^ 0x11) data.push(pad);

  const dataBlocks = Array.from({ length: blocks }, (_, b) => data.slice(b * perBlock, (b + 1) * perBlock));
  const ecBlocks = dataBlocks.map((block) => errorCorrection(block, ecCount));
  const stream = [];
  for (let i = 0; i < perBlock; i++) dataBlocks.forEach((b) => stream.push(b[i]));
  for (let i = 0; i < ecCount; i++) ecBlocks.forEach((b) => stream.push(b[i]));

  const size = 21 + v * 4;
  const cells = Array.from({ length: size }, () => new Array(size).fill(null));
  const set = (r, c, dark) => {
    if (r >= 0 && c >= 0 && r < size && c < size) cells[r][c] = dark;
  };
  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(r0 + r, c0 + c, ring !== 2 && ring !== 4);
      }
    }
  }
  if (v > 0) {
    const at = size - 7;
    for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(at + r, at + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  }
  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  const writeFormat = (grid, mask) => {
    const value = mask; // level M is 00
    let rest = value << 10;
    for (let i = 14; i >= 10; i--) if ((rest >> i) & 1) rest ^= 0x537 << (i - 10);
    const format = ((value << 10) | rest) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const dark = ((format >> i) & 1) === 1;
      if (i < 6) grid[i][8] = dark;
      else if (i < 8) grid[i + 1][8] = dark;
      else grid[size - 15 + i][8] = dark;
      if (i < 8) grid[8][size - 1 - i] = dark;
      else if (i === 8) grid[8][7] = dark;
      else grid[8][14 - i] = dark;
    }
    grid[size - 8][8] = true;
  };
  writeFormat(cells, 0); // reserves the cells; rewritten per mask below

  const free = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) if (cells[r][c] === null) free.push([r, c]);
    }
  }

  const candidates = MASKS.map((mask, index) => {
    const grid = cells.map((row) => [...row]);
    free.forEach(([r, c], i) => {
      const bit = ((stream[i >> 3] ?? 0) >> (7 - (i & 7))) & 1;
      grid[r][c] = (bit === 1) !== mask(r, c);
    });
    writeFormat(grid, index);
    return grid;
  });
  return candidates.reduce((best, grid) => (penalty(grid) < penalty(best) ? grid : best));
}

/** Long runs and solid squares are what confuse scanners. */
function penalty(grid) {
  const size = grid.length;
  let score = 0;
  for (const at of [(i, j) => grid[i][j], (i, j) => grid[j][i]]) {
    for (let i = 0; i < size; i++) {
      for (let j = 1, run = 1; j <= size; j++) {
        if (j < size && at(i, j) === at(i, j - 1)) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
    }
  }
  for (let r = 1; r < size; r++) {
    for (let c = 1; c < size; c++) {
      if (grid[r][c] === grid[r - 1][c] && grid[r][c] === grid[r][c - 1] && grid[r][c] === grid[r - 1][c - 1]) score += 3;
    }
  }
  return score;
}

export function qrSvg(text) {
  const grid = qrMatrix(text);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `-4 -4 ${grid.length + 8} ${grid.length + 8}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `QR: ${text}`);
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", grid.flatMap((row, r) => row.flatMap((dark, c) => (dark ? [`M${c} ${r}h1v1h-1z`] : []))).join(""));
  svg.append(path);
  return svg;
}

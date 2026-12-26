/**
 * Byte-mode QR encoder, ECC M, versions 1–6. Enough for a bag tag payload.
 * Output is a square matrix of dark modules, then an SVG.
 */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a]! + LOG[b]!]!;
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j += 1) {
      const coeff = poly[j] ?? 0;
      next[j] = (next[j] ?? 0) ^ coeff;
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMul(coeff, EXP[i] ?? 0);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGenerator(ecCount);
  const ecc = new Uint8Array(ecCount);
  for (const byte of data) {
    const factor = byte ^ ecc[0]!;
    ecc.copyWithin(0, 1);
    ecc[ecCount - 1] = 0;
    if (factor === 0) continue;
    for (let i = 0; i < ecCount; i += 1) {
      ecc[i] = (ecc[i] ?? 0) ^ gfMul(gen[i + 1] ?? 0, factor);
    }
  }
  return ecc;
}

/** Total codewords, EC codewords per block, block count for ECC M. */
const VERSION_M: Record<number, { data: number; ec: number; blocks: number }> = {
  1: { data: 16, ec: 10, blocks: 1 },
  2: { data: 28, ec: 16, blocks: 1 },
  3: { data: 44, ec: 26, blocks: 1 },
  4: { data: 64, ec: 18, blocks: 2 },
  5: { data: 86, ec: 24, blocks: 2 },
  6: { data: 108, ec: 16, blocks: 4 },
};

const ALIGN: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
};

function sizeOf(version: number): number {
  return 21 + (version - 1) * 4;
}

function chooseVersion(byteLength: number): number {
  // Byte mode: 4 mode bits + 8 length bits + data + terminator, then pad to data codewords.
  for (let version = 1; version <= 6; version += 1) {
    const capacity = VERSION_M[version]!.data;
    const needed = Math.ceil((4 + 8 + byteLength * 8 + 4) / 8);
    if (needed <= capacity) return version;
  }
  throw new Error("QR payload is too long for this tag printer");
}

function bitsToBytes(bits: number[]): Uint8Array {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i += 1) {
    if (bits[i]) out[i >> 3]! |= 0x80 >> (i & 7);
  }
  return out;
}

function encodeData(payload: Uint8Array, version: number): Uint8Array {
  const capacity = VERSION_M[version]!.data;
  const bits: number[] = [];
  const push = (value: number, width: number) => {
    for (let i = width - 1; i >= 0; i -= 1) bits.push((value >> i) & 1);
  };
  push(0b0100, 4);
  push(payload.length, 8);
  for (const byte of payload) push(byte, 8);
  const maxBits = capacity * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < terminator; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const data = Array.from(bitsToBytes(bits));
  const pads = [0xec, 0x11];
  let pad = 0;
  while (data.length < capacity) {
    data.push(pads[pad % 2]!);
    pad += 1;
  }
  return Uint8Array.from(data);
}

function interleave(data: Uint8Array, version: number): Uint8Array {
  const spec = VERSION_M[version]!;
  const shortLen = Math.floor(spec.data / spec.blocks);
  const longBlocks = spec.data % spec.blocks;
  const shortBlocks = spec.blocks - longBlocks;
  const blocks: Uint8Array[] = [];
  const eccs: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.blocks; i += 1) {
    const len = i < shortBlocks ? shortLen : shortLen + 1;
    const block = data.subarray(offset, offset + len);
    offset += len;
    blocks.push(block);
    eccs.push(rsEncode(block, spec.ec));
  }
  const out: number[] = [];
  const maxData = shortLen + (longBlocks ? 1 : 0);
  for (let i = 0; i < maxData; i += 1) {
    for (const block of blocks) if (i < block.length) out.push(block[i]!);
  }
  for (let i = 0; i < spec.ec; i += 1) {
    for (const ecc of eccs) out.push(ecc[i]!);
  }
  return Uint8Array.from(out);
}

type Cell = 0 | 1 | null;

function placeFinder(grid: Cell[][], row: number, col: number) {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = row + r;
      const cc = col + c;
      if (rr < 0 || cc < 0 || rr >= grid.length || cc >= grid.length) continue;
      const on = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
      grid[rr]![cc] = on ? 1 : 0;
    }
  }
}

function placeAlignment(grid: Cell[][], version: number) {
  const centers = ALIGN[version] ?? [];
  for (const r of centers) {
    for (const c of centers) {
      if (grid[r]![c] !== null) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const on = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          grid[r + dr]![c + dc] = on ? 1 : 0;
        }
      }
    }
  }
}

function reserveFormat(grid: Cell[][]) {
  const n = grid.length;
  for (let i = 0; i < 9; i += 1) {
    if (grid[8]![i] === null) grid[8]![i] = 0;
    if (grid[i]![8] === null) grid[i]![8] = 0;
  }
  for (let i = 0; i < 8; i += 1) {
    if (grid[8]![n - 1 - i] === null) grid[8]![n - 1 - i] = 0;
    if (grid[n - 1 - i]![8] === null) grid[n - 1 - i]![8] = 0;
  }
  grid[n - 8]![8] = 1;
}

function maskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function placeData(grid: Cell[][], codewords: Uint8Array, mask: number) {
  const n = grid.length;
  const bits: number[] = [];
  for (const byte of codewords) {
    for (let i = 7; i >= 0; i -= 1) bits.push((byte >> i) & 1);
  }
  let bit = 0;
  let upward = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let i = 0; i < n; i += 1) {
      const row = upward ? n - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (grid[row]![c] !== null) continue;
        const dark = (bits[bit] ?? 0) === 1;
        bit += 1;
        grid[row]![c] = (dark !== maskBit(mask, row, c) ? 1 : 0);
      }
    }
    upward = !upward;
  }
}

/** ECC M format strings, mask 0–7, already XOR-masked. Bit 14 is first. */
const FORMAT_M = [
  0b101010000010010,
  0b101000100100101,
  0b101111001111100,
  0b101101101001011,
  0b100010111111001,
  0b100000011001110,
  0b100111110011111,
  0b100101010101000,
] as const;

function placeFormat(grid: Cell[][], mask: number) {
  const bits = FORMAT_M[mask] ?? FORMAT_M[0];
  const n = grid.length;
  const get = (i: number) => ((bits >> (14 - i)) & 1) as 0 | 1;
  const first: Array<[number, number]> = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  first.forEach(([row, col], i) => {
    grid[row]![col] = get(i);
  });
  for (let i = 0; i < 7; i += 1) grid[n - 1 - i]![8] = get(i);
  for (let i = 0; i < 8; i += 1) grid[8]![n - 8 + i] = get(7 + i);
  grid[n - 8]![8] = 1;
}

function cloneGrid(grid: Cell[][]): Cell[][] {
  return grid.map((row) => row.slice());
}

function penalty(grid: Cell[][]): number {
  const n = grid.length;
  const dark = (r: number, c: number) => grid[r]![c] === 1;
  let score = 0;
  for (let r = 0; r < n; r += 1) {
    let run = 1;
    for (let c = 1; c < n; c += 1) {
      if (dark(r, c) === dark(r, c - 1)) run += 1;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < n; c += 1) {
    let run = 1;
    for (let r = 1; r < n; r += 1) {
      if (dark(r, c) === dark(r - 1, c)) run += 1;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let r = 0; r < n - 1; r += 1) {
    for (let c = 0; c < n - 1; c += 1) {
      const v = dark(r, c);
      if (v === dark(r, c + 1) && v === dark(r + 1, c) && v === dark(r + 1, c + 1)) score += 3;
    }
  }
  const pattern = [true, false, true, true, true, false, true];
  const match = (cells: boolean[]) => {
    for (let i = 0; i <= cells.length - 7; i += 1) {
      if (pattern.every((bit, j) => cells[i + j] === bit)) {
        const left = cells.slice(Math.max(0, i - 4), i);
        const right = cells.slice(i + 7, i + 11);
        if (left.length === 4 && left.every((b) => !b)) score += 40;
        if (right.length === 4 && right.every((b) => !b)) score += 40;
      }
    }
  };
  for (let r = 0; r < n; r += 1) match(Array.from({ length: n }, (_, c) => dark(r, c)));
  for (let c = 0; c < n; c += 1) match(Array.from({ length: n }, (_, r) => dark(r, c)));
  let darkCount = 0;
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (dark(r, c)) darkCount += 1;
  const percent = (darkCount * 100) / (n * n);
  score += Math.floor(Math.abs(percent - 50) / 5) * 10;
  return score;
}

function functionGrid(version: number): Cell[][] {
  const n = sizeOf(version);
  const grid: Cell[][] = Array.from({ length: n }, () => Array<Cell>(n).fill(null));
  placeFinder(grid, 0, 0);
  placeFinder(grid, 0, n - 7);
  placeFinder(grid, n - 7, 0);
  for (let i = 8; i < n - 8; i += 1) {
    grid[6]![i] = i % 2 === 0 ? 1 : 0;
    grid[i]![6] = i % 2 === 0 ? 1 : 0;
  }
  placeAlignment(grid, version);
  reserveFormat(grid);
  grid[n - 8]![8] = 1;
  return grid;
}

export function qrMatrix(text: string): boolean[][] {
  const payload = new TextEncoder().encode(text);
  const version = chooseVersion(payload.length);
  const data = encodeData(payload, version);
  const codewords = interleave(data, version);
  const reserved = functionGrid(version);
  let best: Cell[][] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask += 1) {
    const grid = cloneGrid(reserved);
    placeData(grid, codewords, mask);
    placeFormat(grid, mask);
    const score = penalty(grid);
    if (score < bestScore) {
      bestScore = score;
      best = grid;
    }
  }
  return (best ?? reserved).map((row) => row.map((cell) => cell === 1));
}

export function qrSvg(text: string, size = 168): string {
  const matrix = qrMatrix(text);
  const n = matrix.length;
  const quiet = 4;
  const dim = n + quiet * 2;
  const cells: string[] = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (matrix[r]![c]) cells.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR ${escapeXml(text)}"><rect width="${dim}" height="${dim}" fill="#fff"/><g fill="#000">${cells.join("")}</g></svg>`;
}

export function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

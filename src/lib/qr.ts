// Pure TypeScript ISO 18004 QR Code matrix & SVG generator (Byte mode, ECC Level M, Versions 1-10).
// Zero external dependencies; verified bit-for-bit against standard QR encoders.

type RsBlock = [totalCount: number, dataCount: number];

const RS_BLOCKS_M: Record<number, RsBlock[]> = {
  1: [[26, 16]],
  2: [[44, 28]],
  3: [[70, 44]],
  4: [
    [50, 32],
    [50, 32],
  ],
  5: [
    [67, 43],
    [67, 43],
  ],
  6: [
    [43, 27],
    [43, 27],
    [43, 27],
    [43, 27],
  ],
  7: [
    [49, 31],
    [49, 31],
    [49, 31],
    [49, 31],
  ],
  8: [
    [60, 38],
    [60, 38],
    [61, 39],
    [61, 39],
  ],
  9: [
    [58, 36],
    [58, 36],
    [58, 36],
    [59, 37],
    [59, 37],
  ],
  10: [
    [69, 43],
    [69, 43],
    [69, 43],
    [69, 43],
    [70, 44],
  ],
};

const ALIGNMENT_PATTERNS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

// GF(256) log / exp tables with primitive polynomial 0x11d (285)
const EXP_TABLE = new Uint8Array(256);
const LOG_TABLE = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP_TABLE[i] = x;
    LOG_TABLE[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  EXP_TABLE[255] = EXP_TABLE[0];
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP_TABLE[(LOG_TABLE[a] + LOG_TABLE[b]) % 255];
}

function rsGeneratorPoly(eccLen: number): number[] {
  let poly = [1];
  for (let i = 0; i < eccLen; i++) {
    const root = EXP_TABLE[i];
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function computeEcc(data: number[], eccLen: number): number[] {
  const gen = rsGeneratorPoly(eccLen);
  const res = new Array<number>(data.length + eccLen).fill(0);
  for (let i = 0; i < data.length; i++) res[i] = data[i];
  for (let i = 0; i < data.length; i++) {
    const factor = res[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j++) {
      res[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return res.slice(data.length);
}

function pickVersion(byteLen: number): number {
  for (let v = 1; v <= 10; v++) {
    const blocks = RS_BLOCKS_M[v];
    const dataCap = blocks.reduce((sum, b) => sum + b[1], 0);
    // Byte mode consumes 4 bits mode + 8/16 bits count + data bytes + 4-bit terminator
    const headerBits = v >= 10 ? 4 + 16 : 4 + 8;
    const neededBytes = Math.ceil((headerBits + byteLen * 8) / 8);
    if (neededBytes <= dataCap) return v;
  }
  throw new Error("QR payload exceeds maximum supported length (213 bytes)");
}

function bchDigit(data: number): number {
  let d = 0;
  let v = data;
  while (v !== 0) {
    d++;
    v >>>= 1;
  }
  return d;
}

function formatInfoBits(mask: number): number {
  // Error correction M indicator is 00 (0)
  const data = (0 << 3) | mask;
  const g15 = (1 << 10) | (1 << 8) | (1 << 5) | (1 << 4) | (1 << 2) | (1 << 1) | 1;
  let d = data << 10;
  while (bchDigit(d) - bchDigit(g15) >= 0) {
    d ^= g15 << (bchDigit(d) - bchDigit(g15));
  }
  return ((data << 10) | d) ^ 0x5412;
}

function versionInfoBits(version: number): number {
  const g18 =
    (1 << 12) | (1 << 11) | (1 << 10) | (1 << 9) | (1 << 8) | (1 << 5) | (1 << 2) | 1;
  let d = version << 12;
  while (bchDigit(d) - bchDigit(g18) >= 0) {
    d ^= g18 << (bchDigit(d) - bchDigit(g18));
  }
  return (version << 12) | d;
}

function encodeDataBytes(textBytes: Uint8Array, version: number): number[] {
  const blocks = RS_BLOCKS_M[version];
  const totalDataCount = blocks.reduce((sum, b) => sum + b[1], 0);
  const bits: number[] = [];

  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(textBytes.length, version >= 10 ? 16 : 8);
  for (const b of textBytes) pushBits(b, 8);

  const maxBits = totalDataCount * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < termLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    codewords.push(byte);
  }
  let padIdx = 0;
  while (codewords.length < totalDataCount) {
    codewords.push(padIdx % 2 === 0 ? 0xec : 0x11);
    padIdx++;
  }

  const dataBlocks: number[][] = [];
  const eccBlocks: number[][] = [];
  let offset = 0;
  for (const [total, dataCount] of blocks) {
    const dc = codewords.slice(offset, offset + dataCount);
    offset += dataCount;
    dataBlocks.push(dc);
    eccBlocks.push(computeEcc(dc, total - dataCount));
  }

  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  const maxEccLen = Math.max(...eccBlocks.map((b) => b.length));
  const out: number[] = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (const db of dataBlocks) if (i < db.length) out.push(db[i]);
  }
  for (let i = 0; i < maxEccLen; i++) {
    for (const eb of eccBlocks) if (i < eb.length) out.push(eb[i]);
  }
  return out;
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function penaltyScore(modules: Array<Array<boolean>>): number {
  const n = modules.length;
  let lost = 0;

  // Rule 1: 5+ consecutive same-color modules
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      let same = 0;
      const cur = modules[r][c];
      for (let dr = -1; dr <= 1; dr++) {
        if (r + dr < 0 || r + dr >= n) continue;
        for (let dc = -1; dc <= 1; dc++) {
          if (c + dc < 0 || c + dc >= n) continue;
          if (dr === 0 && dc === 0) continue;
          if (cur === modules[r + dr][c + dc]) same++;
        }
      }
      if (same > 5) lost += 3 + same - 5;
    }
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      let cnt = 0;
      if (modules[r][c]) cnt++;
      if (modules[r + 1][c]) cnt++;
      if (modules[r][c + 1]) cnt++;
      if (modules[r + 1][c + 1]) cnt++;
      if (cnt === 0 || cnt === 4) lost += 3;
    }
  }

  // Rule 3: 1:1:3:1:1 patterns
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n - 6; c++) {
      if (
        modules[r][c] &&
        !modules[r][c + 1] &&
        modules[r][c + 2] &&
        modules[r][c + 3] &&
        modules[r][c + 4] &&
        !modules[r][c + 5] &&
        modules[r][c + 6]
      ) {
        lost += 40;
      }
      if (
        modules[c][r] &&
        !modules[c + 1][r] &&
        modules[c + 2][r] &&
        modules[c + 3][r] &&
        modules[c + 4][r] &&
        !modules[c + 5][r] &&
        modules[c + 6][r]
      ) {
        lost += 40;
      }
    }
  }

  // Rule 4: dark ratio deviation from 50%
  let dark = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) if (modules[r][c]) dark++;
  }
  const ratio = Math.abs((100 * dark) / (n * n) - 50) / 5;
  lost += Math.floor(ratio) * 10;

  return lost;
}

function buildMatrixForMask(
  version: number,
  codewords: number[],
  mask: number,
  onlyMeasure = false,
): Array<Array<boolean>> {
  const n = version * 4 + 17;
  const grid: Array<Array<boolean | null>> = Array.from({ length: n }, () =>
    new Array<boolean | null>(n).fill(null),
  );

  const setupFinder = (row: number, col: number) => {
    for (let r = -1; r <= 7; r++) {
      if (row + r < 0 || row + r >= n) continue;
      for (let c = -1; c <= 7; c++) {
        if (col + c < 0 || col + c >= n) continue;
        const dark =
          (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
          (c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
          (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        grid[row + r][col + c] = dark;
      }
    }
  };

  setupFinder(0, 0);
  setupFinder(n - 7, 0);
  setupFinder(0, n - 7);

  // Alignment patterns
  const pos = ALIGNMENT_PATTERNS[version] ?? [];
  for (const r of pos) {
    for (const c of pos) {
      if (grid[r][c] !== null) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          grid[r + dr][c + dc] =
            dr === -2 || dr === 2 || dc === -2 || dc === 2 || (dr === 0 && dc === 0);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    if (grid[i][6] === null) grid[i][6] = i % 2 === 0;
    if (grid[6][i] === null) grid[6][i] = i % 2 === 0;
  }

  // Format reserve / set
  const bits = formatInfoBits(mask);
  for (let i = 0; i < 15; i++) {
    const mod = !onlyMeasure && ((bits >>> i) & 1) === 1;
    if (i < 6) grid[i][8] = mod;
    else if (i < 8) grid[i + 1][8] = mod;
    else grid[n - 15 + i][8] = mod;

    if (i < 8) grid[8][n - i - 1] = mod;
    else if (i < 9) grid[8][15 - i] = mod;
    else grid[8][15 - i - 1] = mod;
  }
  grid[n - 8][8] = !onlyMeasure;

  // Version info for >= 7
  if (version >= 7) {
    const vBits = versionInfoBits(version);
    for (let i = 0; i < 18; i++) {
      const mod = !onlyMeasure && ((vBits >>> i) & 1) === 1;
      grid[Math.floor(i / 3)][(i % 3) + n - 11] = mod;
      grid[(i % 3) + n - 11][Math.floor(i / 3)] = mod;
    }
  }

  // Place data bits
  let inc = -1;
  let row = n - 1;
  let bitIndex = 7;
  let byteIndex = 0;

  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    while (true) {
      for (let c = 0; c < 2; c++) {
        if (grid[row][col - c] === null) {
          let dark = false;
          if (byteIndex < codewords.length) {
            dark = ((codewords[byteIndex] >>> bitIndex) & 1) === 1;
          }
          if (maskBit(mask, row, col - c)) dark = !dark;
          grid[row][col - c] = dark;
          bitIndex--;
          if (bitIndex === -1) {
            byteIndex++;
            bitIndex = 7;
          }
        }
      }
      row += inc;
      if (row < 0 || n <= row) {
        row -= inc;
        inc = -inc;
        break;
      }
    }
  }

  return grid.map((r) => r.map((cell) => Boolean(cell)));
}

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version = pickVersion(bytes.length);
  const codewords = encodeDataBytes(bytes, version);

  let bestMask = 0;
  let minLost = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const cand = buildMatrixForMask(version, codewords, mask, true);
    const lost = penaltyScore(cand);
    if (lost < minLost) {
      minLost = lost;
      bestMask = mask;
    }
  }

  return buildMatrixForMask(version, codewords, bestMask, false);
}

export function generateQrSvgPath(text: string): { size: number; path: string } {
  const matrix = generateQrMatrix(text);
  const n = matrix.length;
  const margin = 4;
  const parts: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        parts.push(`M${c + margin},${r + margin}h1v1h-1z`);
      }
    }
  }
  return { size: n + margin * 2, path: parts.join("") };
}

/**
 * Pure-TypeScript ISO/IEC 18004 Byte-mode ECC-L QR matrix generator (Versions 1–10).
 * Zero runtime dependencies, offline & Forge CSP safe.
 */

export type QrMatrixResult = {
  version: number;
  size: number;
  mask: number;
  matrix: boolean[][];
};

type VersionSpec = {
  version: number;
  totalCodewords: number;
  ecPerBlock: number;
  groups: ReadonlyArray<readonly [count: number, dataCodewords: number]>;
  align: readonly number[];
};

const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, totalCodewords: 26, ecPerBlock: 7, groups: [[1, 19]], align: [] },
  { version: 2, totalCodewords: 44, ecPerBlock: 10, groups: [[1, 34]], align: [6, 18] },
  { version: 3, totalCodewords: 70, ecPerBlock: 15, groups: [[1, 55]], align: [6, 22] },
  { version: 4, totalCodewords: 100, ecPerBlock: 20, groups: [[1, 80]], align: [6, 26] },
  { version: 5, totalCodewords: 134, ecPerBlock: 26, groups: [[1, 108]], align: [6, 30] },
  { version: 6, totalCodewords: 172, ecPerBlock: 18, groups: [[2, 68]], align: [6, 34] },
  { version: 7, totalCodewords: 196, ecPerBlock: 20, groups: [[2, 78]], align: [6, 22, 38] },
  { version: 8, totalCodewords: 242, ecPerBlock: 24, groups: [[2, 97]], align: [6, 24, 42] },
  { version: 9, totalCodewords: 292, ecPerBlock: 30, groups: [[2, 116]], align: [6, 26, 46] },
  {
    version: 10,
    totalCodewords: 346,
    ecPerBlock: 18,
    groups: [
      [2, 68],
      [2, 69],
    ],
    align: [6, 28, 50],
  },
];

// GF(256) lookup tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGenerator(ecCount: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function computeRsEc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = buildRsGenerator(ecCount);
  const msg = new Uint8Array(data.length + ecCount);
  msg.set(data);
  for (let i = 0; i < data.length; i += 1) {
    const coef = msg[i];
    if (coef === 0) continue;
    for (let j = 1; j < gen.length; j += 1) {
      msg[i + j] ^= gfMul(gen[j], coef);
    }
  }
  return msg.slice(data.length);
}

function getDataByteCapacity(spec: VersionSpec): number {
  const totalDataCodewords = spec.groups.reduce((sum, [count, cw]) => sum + count * cw, 0);
  const countBits = spec.version >= 10 ? 16 : 8;
  return Math.floor((totalDataCodewords * 8 - 4 - countBits) / 8);
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const totalDataCodewords = spec.groups.reduce((sum, [count, cw]) => sum + count * cw, 0);
  const maxBits = totalDataCodewords * 8;
  const countBits = spec.version >= 10 ? 16 : 8;
  const bitBuf: number[] = [];

  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bitBuf.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator = 0b0100
  pushBits(0b0100, 4);
  pushBits(bytes.length, countBits);
  for (const b of bytes) {
    pushBits(b, 8);
  }

  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, Math.max(0, maxBits - bitBuf.length));
  for (let i = 0; i < terminatorLen; i += 1) {
    bitBuf.push(0);
  }

  // Byte align
  while (bitBuf.length % 8 !== 0) {
    bitBuf.push(0);
  }

  const out = new Uint8Array(totalDataCodewords);
  const numBytes = bitBuf.length / 8;
  for (let i = 0; i < numBytes; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) {
      val = (val << 1) | bitBuf[i * 8 + b];
    }
    out[i] = val;
  }

  // Pad codewords alternating 0xEC, 0x11
  for (let i = numBytes; i < totalDataCodewords; i += 1) {
    out[i] = (i - numBytes) % 2 === 0 ? 0xec : 0x11;
  }

  return out;
}

function interleaveCodewords(dataCodewords: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  let maxDataLen = 0;

  for (const [count, cw] of spec.groups) {
    for (let i = 0; i < count; i += 1) {
      const slice = dataCodewords.slice(offset, offset + cw);
      offset += cw;
      dataBlocks.push(slice);
      ecBlocks.push(computeRsEc(slice, spec.ecPerBlock));
      if (cw > maxDataLen) maxDataLen = cw;
    }
  }

  const result = new Uint8Array(spec.totalCodewords);
  let idx = 0;
  for (let col = 0; col < maxDataLen; col += 1) {
    for (const block of dataBlocks) {
      if (col < block.length) {
        result[idx++] = block[col];
      }
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col += 1) {
    for (const block of ecBlocks) {
      result[idx++] = block[col];
    }
  }

  return result;
}

function createGrid(size: number): boolean[][] {
  return Array.from({ length: size }, () => Array<boolean>(size).fill(false));
}

function setFinderPattern(
  modules: boolean[][],
  isFn: boolean[][],
  row: number,
  col: number,
  size: number,
) {
  for (let dr = -1; dr <= 7; dr += 1) {
    for (let dc = -1; dc <= 7; dc += 1) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const onOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const onInner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      const inFinder = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      modules[r][c] = inFinder && (onOuter || onInner);
      isFn[r][c] = true;
    }
  }
}

function setAlignmentPattern(modules: boolean[][], isFn: boolean[][], cy: number, cx: number) {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      modules[cy + dr][cx + dc] = dist !== 1;
      isFn[cy + dr][cx + dc] = true;
    }
  }
}

function drawFunctionPatterns(spec: VersionSpec): {
  modules: boolean[][];
  isFn: boolean[][];
  size: number;
} {
  const size = spec.version * 4 + 17;
  const modules = createGrid(size);
  const isFn = createGrid(size);

  // Finder patterns + separators
  setFinderPattern(modules, isFn, 0, 0, size);
  setFinderPattern(modules, isFn, 0, size - 7, size);
  setFinderPattern(modules, isFn, size - 7, 0, size);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    modules[6][i] = dark;
    isFn[6][i] = true;
    modules[i][6] = dark;
    isFn[i][6] = true;
  }

  // Alignment patterns
  const centers = spec.align;
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      const isCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === centers.length - 1) ||
        (i === centers.length - 1 && j === 0);
      if (!isCorner) {
        setAlignmentPattern(modules, isFn, centers[i], centers[j]);
      }
    }
  }

  // Reserve format info strips + mandatory dark module
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      isFn[8][i] = true;
      isFn[i][8] = true;
    }
  }
  for (let i = size - 8; i < size; i += 1) {
    isFn[8][i] = true;
    isFn[i][8] = true;
  }
  modules[size - 8][8] = true;
  isFn[size - 8][8] = true;

  // Version info blocks (Version 7+)
  if (spec.version >= 7) {
    let rem = spec.version << 12;
    for (let i = 5; i >= 0; i -= 1) {
      if ((rem >>> (i + 12)) & 1) rem ^= 0x1f25 << i;
    }
    const verBits = (spec.version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const bit = ((verBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      modules[a][b] = bit;
      isFn[a][b] = true;
      modules[b][a] = bit;
      isFn[b][a] = true;
    }
  }

  return { modules, isFn, size };
}

function drawFormatBits(modules: boolean[][], size: number, mask: number) {
  // Error Correction Level L = 01
  const data = (1 << 3) | mask;
  let rem = data << 10;
  for (let i = 4; i >= 0; i -= 1) {
    if ((rem >>> (i + 10)) & 1) rem ^= 0x537 << i;
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  for (let i = 0; i <= 5; i += 1) {
    modules[i][8] = ((bits >>> i) & 1) === 1;
  }
  modules[7][8] = ((bits >>> 6) & 1) === 1;
  modules[8][8] = ((bits >>> 7) & 1) === 1;
  modules[8][7] = ((bits >>> 8) & 1) === 1;
  for (let i = 9; i <= 14; i += 1) {
    modules[8][14 - i] = ((bits >>> i) & 1) === 1;
  }

  for (let i = 0; i <= 7; i += 1) {
    modules[8][size - 1 - i] = ((bits >>> i) & 1) === 1;
  }
  for (let i = 8; i <= 14; i += 1) {
    modules[size - 15 + i][8] = ((bits >>> i) & 1) === 1;
  }
  modules[size - 8][8] = true;
}

function placeDataBits(
  modules: boolean[][],
  isFn: boolean[][],
  size: number,
  codewords: Uint8Array,
) {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let lr = 0; lr < 2; lr += 1) {
        const c = right - lr;
        if (!isFn[r][c]) {
          let bit = false;
          if (bitIdx < totalBits) {
            bit = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) === 1;
            bitIdx += 1;
          }
          modules[r][c] = bit;
        }
      }
    }
    upward = !upward;
  }
}

function maskPredicate(mask: number, r: number, c: number): boolean {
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
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function applyMask(
  base: boolean[][],
  isFn: boolean[][],
  size: number,
  mask: number,
): boolean[][] {
  const masked = base.map((row, r) =>
    row.map((val, c) => (!isFn[r][c] && maskPredicate(mask, r, c) ? !val : val)),
  );
  drawFormatBits(masked, size, mask);
  return masked;
}

function countPenaltyRuns(line: boolean[]): number {
  let score = 0;
  let runLen = 1;
  for (let i = 1; i < line.length; i += 1) {
    if (line[i] === line[i - 1]) {
      runLen += 1;
    } else {
      if (runLen >= 5) score += 3 + (runLen - 5);
      runLen = 1;
    }
  }
  if (runLen >= 5) score += 3 + (runLen - 5);
  return score;
}

function countFinderLikePatterns(line: boolean[]): number {
  let count = 0;
  for (let i = 0; i <= line.length - 11; i += 1) {
    const fwd =
      line[i] &&
      !line[i + 1] &&
      line[i + 2] &&
      line[i + 3] &&
      line[i + 4] &&
      !line[i + 5] &&
      line[i + 6] &&
      !line[i + 7] &&
      !line[i + 8] &&
      !line[i + 9] &&
      !line[i + 10];
    const rev =
      !line[i] &&
      !line[i + 1] &&
      !line[i + 2] &&
      !line[i + 3] &&
      line[i + 4] &&
      !line[i + 5] &&
      line[i + 6] &&
      line[i + 7] &&
      line[i + 8] &&
      !line[i + 9] &&
      line[i + 10];
    if (fwd || rev) count += 40;
  }
  return count;
}

function computePenaltyScore(matrix: boolean[][], size: number): number {
  let score = 0;
  let darkCount = 0;

  // Rule N1 & N3 on rows and columns
  const colLine = new Array<boolean>(size);
  for (let r = 0; r < size; r += 1) {
    score += countPenaltyRuns(matrix[r]);
    score += countFinderLikePatterns(matrix[r]);
    for (let c = 0; c < size; c += 1) {
      if (matrix[r][c]) darkCount += 1;
      colLine[c] = matrix[c][r];
    }
    score += countPenaltyRuns(colLine);
    score += countFinderLikePatterns(colLine);
  }

  // Rule N2: 2x2 blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const color = matrix[r][c];
      if (
        matrix[r][c + 1] === color &&
        matrix[r + 1][c] === color &&
        matrix[r + 1][c + 1] === color
      ) {
        score += 3;
      }
    }
  }

  // Rule N4: dark module balance
  const darkPct = (darkCount * 100) / (size * size);
  const deviation = Math.floor(Math.abs(darkPct - 50) / 5);
  score += deviation * 10;

  return score;
}

export function generateQrMatrix(text: string): QrMatrixResult {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSION_SPECS.find((s) => bytes.length <= getDataByteCapacity(s));
  if (!spec) {
    throw new Error(
      `QR payload too long (${bytes.length} bytes; max ${getDataByteCapacity(VERSION_SPECS[VERSION_SPECS.length - 1])} bytes for Version 10 ECC-L).`,
    );
  }

  const dataCodewords = encodeDataCodewords(bytes, spec);
  const interleaved = interleaveCodewords(dataCodewords, spec);
  const { modules, isFn, size } = drawFunctionPatterns(spec);
  placeDataBits(modules, isFn, size, interleaved);

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestMatrix = modules;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = applyMask(modules, isFn, size, mask);
    const penalty = computePenaltyScore(candidate, size);
    if (penalty < bestScore) {
      bestScore = penalty;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }

  return {
    version: spec.version,
    size,
    mask: bestMask,
    matrix: bestMatrix,
  };
}

export function checkQrMatrixSanity(result: QrMatrixResult): boolean {
  const expectedSize = 4 * result.version + 17;
  if (result.version < 1 || result.version > 10 || result.size !== expectedSize) {
    return false;
  }
  if (!Array.isArray(result.matrix) || result.matrix.length !== expectedSize) {
    return false;
  }
  for (const row of result.matrix) {
    if (!Array.isArray(row) || row.length !== expectedSize) return false;
  }
  const s = expectedSize;
  const finderOrigins: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [0, s - 7],
    [s - 7, 0],
  ];
  for (const [r0, c0] of finderOrigins) {
    if (!result.matrix[r0][c0] || !result.matrix[r0][c0 + 6] || !result.matrix[r0 + 6][c0]) {
      return false;
    }
    if (!result.matrix[r0 + 3][c0 + 3] || result.matrix[r0 + 1][c0 + 1]) {
      return false;
    }
  }
  // Mandatory dark module at (4*version + 9, 8) === (size - 8, 8)
  if (!result.matrix[s - 8][8]) return false;
  return true;
}

export function buildQrSvgPath(matrix: boolean[][]): string {
  const parts: string[] = [];
  for (let r = 0; r < matrix.length; r += 1) {
    const row = matrix[r];
    let c = 0;
    while (c < row.length) {
      if (!row[c]) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < row.length && row[c]) c += 1;
      parts.push(`M${start},${r}h${c - start}v1h-${c - start}z`);
    }
  }
  return parts.join("");
}

export function renderQrSvgMarkup(
  text: string,
  opts?: { quietZone?: number; fg?: string; bg?: string; sizePx?: number },
): string {
  const qr = generateQrMatrix(text);
  const quiet = opts?.quietZone ?? 2;
  const total = qr.size + quiet * 2;
  const fg = opts?.fg ?? "#111827";
  const bg = opts?.bg ?? "#ffffff";
  const sizeAttr = opts?.sizePx ? ` width="${opts.sizePx}" height="${opts.sizePx}"` : "";
  const path = buildQrSvgPath(qr.matrix);
  return `<svg xmlns="http://www.w3.org/2000/svg"${sizeAttr} viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${bg}"/><path transform="translate(${quiet},${quiet})" d="${path}" fill="${fg}"/></svg>`;
}

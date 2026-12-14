// QR Model 2, level M. Each row gives the data codewords per block, parity
// codewords per block, and alignment centres for one symbol version.
const versions = [
  { blocks: [16], parity: 10, centres: [] },
  { blocks: [28], parity: 16, centres: [6, 18] },
  { blocks: [44], parity: 26, centres: [6, 22] },
  { blocks: [32, 32], parity: 18, centres: [6, 26] },
  { blocks: [43, 43], parity: 24, centres: [6, 30] },
  { blocks: [27, 27, 27, 27], parity: 16, centres: [6, 34] },
  { blocks: [31, 31, 31, 31], parity: 18, centres: [6, 22, 38] },
  { blocks: [38, 38, 39, 39], parity: 22, centres: [6, 24, 42] },
  { blocks: [36, 36, 36, 37, 37], parity: 22, centres: [6, 26, 46] },
  { blocks: [43, 43, 43, 43, 44], parity: 26, centres: [6, 28, 50] },
  { blocks: [50, 51, 51, 51, 51], parity: 30, centres: [6, 30, 54] },
  { blocks: [36, 36, 36, 36, 36, 36, 37, 37], parity: 22, centres: [6, 32, 58] },
  { blocks: [37, 37, 37, 37, 37, 37, 37, 37, 38], parity: 22, centres: [6, 34, 62] },
];

type SymbolPlan = (typeof versions)[number];
type Matrix = (boolean | null)[][];
const bit = (value: number, index: number) => (value >> index) & 1;
const capacity = (plan: SymbolPlan) => plan.blocks.reduce((sum, count) => sum + count, 0);

function multiplyInField(left: number, right: number) {
  let product = 0;
  while (right) {
    if (right & 1) product ^= left;
    left = (left << 1) ^ (left & 0x80 ? 0x11d : 0);
    right >>= 1;
  }
  return product;
}

function generatorPolynomial(degree: number) {
  let coefficients = [1];
  let root = 1;
  for (let term = 0; term < degree; term++) {
    const next = Array<number>(coefficients.length + 1).fill(0);
    coefficients.forEach((coefficient, index) => {
      next[index] ^= coefficient;
      next[index + 1] ^= multiplyInField(coefficient, root);
    });
    coefficients = next;
    root = multiplyInField(root, 2);
  }
  return coefficients;
}

function parityForBlock(block: number[], generator: number[]) {
  const remainder = block.concat(Array<number>(generator.length - 1).fill(0));
  for (let offset = 0; offset < block.length; offset++) {
    const leading = remainder[offset];
    for (let term = 1; term < generator.length; term++) {
      remainder[offset + term] ^= multiplyInField(generator[term], leading);
    }
  }
  return remainder.slice(block.length);
}

function encodeCodewords(bytes: Uint8Array, plan: SymbolPlan, version: number) {
  const bits: number[] = [];
  function append(value: number, size: number) {
    for (let position = size - 1; position >= 0; position--) bits.push(bit(value, position));
  }
  const count = capacity(plan);
  append(4, 4); // Byte mode
  append(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) append(byte, 8);
  append(0, Math.min(4, count * 8 - bits.length));
  append(0, (8 - bits.length % 8) % 8);
  const data: number[] = [];
  for (let index = 0; index < bits.length; index += 8) {
    data.push(bits.slice(index, index + 8).reduce((byte, value) => byte * 2 + value, 0));
  }
  for (let pad = 0; data.length < count; pad++) data.push(pad % 2 === 0 ? 0xec : 0x11);

  let offset = 0;
  const blocks = plan.blocks.map(length => {
    const block = data.slice(offset, offset + length);
    offset += length;
    return block;
  });
  const generator = generatorPolynomial(plan.parity);
  const parity = blocks.map(block => parityForBlock(block, generator));
  const codewords: number[] = [];
  for (let index = 0; index < Math.max(...plan.blocks); index++) {
    for (const block of blocks) {
      if (index < block.length) codewords.push(block[index]);
    }
  }
  for (let index = 0; index < plan.parity; index++) {
    for (const block of parity) codewords.push(block[index]);
  }
  return codewords;
}

function bch(value: number, degree: number, divisor: number) {
  let remainder = value << degree;
  for (let shift = Math.floor(Math.log2(value || 1)); shift >= 0; shift--) {
    if (bit(remainder, degree + shift)) remainder ^= divisor << shift;
  }
  return (value << degree) | remainder;
}

function drawFormat(matrix: Matrix, mask: number) {
  const size = matrix.length;
  const format = bch(mask, 10, 0x537) ^ 0x5412; // Level M has format bits 00.
  const value = (index: number) => Boolean(bit(format, index));
  for (let index = 0; index < 6; index++) matrix[index][8] = value(index);
  matrix[7][8] = value(6);
  matrix[8][8] = value(7);
  matrix[8][7] = value(8);
  for (let index = 9; index < 15; index++) matrix[8][14 - index] = value(index);
  for (let index = 0; index < 8; index++) matrix[8][size - 1 - index] = value(index);
  for (let index = 8; index < 15; index++) matrix[size - 15 + index][8] = value(index);
  matrix[size - 8][8] = true;
}

function functionPatterns(version: number, centres: number[]) {
  const size = 4 * version + 17;
  const matrix: Matrix = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null));
  for (let index = 0; index < size; index++) matrix[index][6] = matrix[6][index] = index % 2 === 0;
  const finders = [[3, 3], [size - 4, 3], [3, size - 4]];
  for (const [x, y] of finders) {
    for (let row = Math.max(0, y - 4); row <= Math.min(size - 1, y + 4); row++) {
      for (let col = Math.max(0, x - 4); col <= Math.min(size - 1, x + 4); col++) {
        const distance = Math.max(Math.abs(x - col), Math.abs(y - row));
        matrix[row][col] = distance !== 2 && distance !== 4;
      }
    }
  }
  for (const y of centres) {
    for (const x of centres) {
      if (finders.some(([col, row]) => Math.abs(x - col) <= 3 && Math.abs(y - row) <= 3)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) matrix[y + dy][x + dx] = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
      }
    }
  }
  drawFormat(matrix, 0);
  if (version >= 7) {
    const versionBits = bch(version, 12, 0x1f25);
    for (let index = 0; index < 18; index++) {
      const col = size - 11 + index % 3;
      const row = Math.floor(index / 3);
      matrix[row][col] = matrix[col][row] = Boolean(bit(versionBits, index));
    }
  }
  return matrix;
}

const dataMasks = [
  (x: number, y: number) => (x + y) % 2 === 0,
  (_x: number, y: number) => y % 2 === 0,
  (x: number) => x % 3 === 0,
  (x: number, y: number) => (x + y) % 3 === 0,
  (x: number, y: number) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x: number, y: number) => (x * y) % 2 + (x * y) % 3 === 0,
  (x: number, y: number) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
  (x: number, y: number) => ((x + y) % 2 + (x * y) % 3) % 2 === 0,
];

function linePenalty(line: boolean[]) {
  let penalty = 0;
  let run = 1;
  for (let index = 1; index < line.length; index++) {
    run = line[index] === line[index - 1] ? run + 1 : 1;
    penalty += run === 5 ? 3 : run > 5 ? 1 : 0;
  }
  let window = 0;
  for (let index = 0; index < line.length + 4; index++) {
    window = ((window << 1) | Number(Boolean(line[index]))) & 0x7ff;
    if (index >= 6 && (window === 0b00001011101 || window === 0b10111010000)) penalty += 40;
  }
  return penalty;
}

function maskPenalty(matrix: boolean[][]) {
  let penalty = 0;
  let dark = 0;
  for (let row = 0; row < matrix.length; row++) {
    penalty += linePenalty(matrix[row]) + linePenalty(matrix.map(line => line[row]));
    for (let col = 0; col < matrix.length; col++) {
      const value = matrix[row][col];
      if (value) dark++;
      if (col && row && value === matrix[row][col - 1] && value === matrix[row - 1][col] && value === matrix[row - 1][col - 1]) penalty += 3;
    }
  }
  return penalty + 10 * Math.floor(Math.abs(100 * dark / matrix.length ** 2 - 50) / 5);
}

export function profileQrMatrix(link: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(link);
  const planIndex = versions.findIndex((plan, index) => bytes.length * 8 + (index < 9 ? 12 : 20) <= capacity(plan) * 8);
  if (planIndex < 0) return null;

  const version = planIndex + 1;
  const plan = versions[planIndex];
  const codewords = encodeCodewords(bytes, plan, version);
  const reserved = functionPatterns(version, plan.centres);
  const size = reserved.length;
  const positions: [number, number][] = [];
  let upwards = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const row = upwards ? size - 1 - step : step;
      for (const col of [right, right - 1]) {
        if (reserved[row][col] === null) positions.push([row, col]);
      }
    }
    upwards = !upwards;
  }
  let best: boolean[][] | null = null;
  let lowestPenalty = Infinity;
  dataMasks.forEach((mask, maskIndex) => {
    const matrix = reserved.map(row => row.map(Boolean));
    drawFormat(matrix, maskIndex);
    positions.forEach(([row, col], index) => {
      const value = Boolean(bit(codewords[Math.floor(index / 8)] ?? 0, 7 - index % 8));
      matrix[row][col] = value !== mask(col, row);
    });
    const penalty = maskPenalty(matrix);
    if (penalty < lowestPenalty) {
      best = matrix;
      lowestPenalty = penalty;
    }
  });
  return best;
}

export function downloadQrLabel(url: string, filename: string) {
  const matrix = profileQrMatrix(url);
  if (!matrix) throw new Error("The CampusFind URL is too long for this label.");
  const scale = 12;
  const canvas = document.createElement("canvas");
  canvas.width = (matrix.length + 8) * scale;
  canvas.height = canvas.width;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser could not create the QR label.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  matrix.forEach((row, y) => row.forEach((black, x) => {
    if (black) context.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
  }));
  const link = document.createElement("a");
  link.download = filename;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

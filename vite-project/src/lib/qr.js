/**
 * Minimal QR code renderer (mode: byte, ECC: L/M, versions 1-10).
 *
 * The authenticator secret must never leave the browser for a QR image hosted
 * by a third-party service, and shipping a new dependency for this one screen is
 * not worth it - so the encoder lives here.
 *
 * Scope is deliberately narrow: byte-mode data up to a SHA-256-sized payload
 * fits comfortably in the versions below, which is far more than an
 * `otpauth://` URI needs (around 140 characters).
 */

const ECC_CODEWORDS_PER_BLOCK = {
  L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18],
  M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26],
};

const NUM_ERROR_CORRECTION_BLOCKS = {
  L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4],
  M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5],
};

const ALIGNMENT_POSITIONS = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

function utf8Bytes(text) {
  const bytes = [];
  for (const char of unescape(encodeURIComponent(text))) {
    bytes.push(char.charCodeAt(0));
  }
  return bytes;
}

/** GF(256) arithmetic for Reed-Solomon. */
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function rsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i += 1) {
    for (let j = 0; j < degree; j += 1) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift();
    result.push(0);
    divisor.forEach((coefficient, index) => {
      result[index] ^= gfMul(coefficient, factor);
    });
  }
  return result;
}

export function qrMatrix(text, ecc = "M") {
  const data = utf8Bytes(text);
  let version = 0;
  for (let candidate = 1; candidate <= 10; candidate += 1) {
    // Total data-bit capacity for this version/ECC level. The header is a
    // 4-bit mode indicator plus an 8-bit (or 16-bit) length field.
    const dataCodewords =
      Math.floor(rawDataModules(candidate) / 8) -
      ECC_CODEWORDS_PER_BLOCK[ecc][candidate] *
        NUM_ERROR_CORRECTION_BLOCKS[ecc][candidate];
    const capacityBits = dataCodewords * 8;
    const needed = 4 + (candidate <= 9 ? 8 : 16) + data.length * 8;
    if (needed <= capacityBits) {
      version = candidate;
      break;
    }
  }
  if (!version) throw new Error("QR payload too large for this renderer");

  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () =>
    new Array(size).fill(false),
  );
  const isFunction = Array.from({ length: size }, () =>
    new Array(size).fill(false),
  );

  drawFunctionPatterns(modules, isFunction, size, version, ecc);

  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i -= 1)
      bits.push(((value >>> i) & 1) === 1);
  };
  push(0b0100, 4); // byte mode
  push(data.length, version <= 9 ? 8 : 16);
  data.forEach((byte) => push(byte, 8));

  const capacityDataBits =
    rawDataModules(version) -
    8 *
      ECC_CODEWORDS_PER_BLOCK[ecc][version] *
      NUM_ERROR_CORRECTION_BLOCKS[ecc][version];
  push(0, Math.min(4, capacityDataBits - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacityDataBits; pad ^= 0xec ^ 0x11) {
    push(pad, 8);
  }

  const dataCodewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j += 1) value = (value << 1) | (bits[i + j] ? 1 : 0);
    dataCodewords.push(value);
  }

  const allCodewords = addEccAndInterleave(dataCodewords, version, ecc);
  drawCodewords(modules, isFunction, size, allCodewords);
  drawFormatBits(modules, isFunction, size, ecc);
  return modules;
}

function rawDataModules(version) {
  let result = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const numAlign = Math.floor(version / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (version >= 7) result -= 36;
  }
  return result;
}

function drawFunctionPatterns(modules, isFunction, size, version) {
  for (let i = 0; i < size; i += 1) {
    setFunction(modules, isFunction, 6, i, i % 2 === 0);
    setFunction(modules, isFunction, i, 6, i % 2 === 0);
  }
  drawFinder(modules, isFunction, 3, 3);
  drawFinder(modules, isFunction, size - 4, 3);
  drawFinder(modules, isFunction, 3, size - 4);

  const positions = ALIGNMENT_POSITIONS[version];
  const count = positions.length;
  for (let i = 0; i < count; i += 1) {
    for (let j = 0; j < count; j += 1) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === count - 1) ||
        (i === count - 1 && j === 0)
      ) {
        continue;
      }
      drawAlignment(modules, isFunction, positions[i], positions[j]);
    }
  }
  drawFormatBits(modules, isFunction, size, "M");
  if (version >= 7) drawVersion(modules, isFunction, size, version);
}

function setFunction(modules, isFunction, x, y, dark) {
  modules[y][x] = dark;
  isFunction[y][x] = true;
}

function drawFinder(modules, isFunction, cx, cy) {
  for (let dy = -4; dy <= 4; dy += 1) {
    for (let dx = -4; dx <= 4; dx += 1) {
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= modules.length || y >= modules.length)
        continue;
      setFunction(modules, isFunction, x, y, distance !== 2 && distance !== 4);
    }
  }
}

function drawAlignment(modules, isFunction, cx, cy) {
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      setFunction(
        modules,
        isFunction,
        cx + dx,
        cy + dy,
        Math.max(Math.abs(dx), Math.abs(dy)) !== 1,
      );
    }
  }
}

function drawFormatBits(modules, isFunction, size, ecc) {
  const eccFormatBits = ecc === "L" ? 1 : 0;
  const data = eccFormatBits << 3;
  let remainder = data;
  for (let i = 0; i < 10; i += 1)
    remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  const bits = ((data << 10) | remainder) ^ 0x5412;
  const bit = (index) => ((bits >>> index) & 1) === 1;

  for (let i = 0; i <= 5; i += 1)
    setFunction(modules, isFunction, 8, i, bit(i));
  setFunction(modules, isFunction, 8, 7, bit(6));
  setFunction(modules, isFunction, 8, 8, bit(7));
  setFunction(modules, isFunction, 7, 8, bit(8));
  for (let i = 9; i < 15; i += 1)
    setFunction(modules, isFunction, 14 - i, 8, bit(i));

  for (let i = 0; i < 8; i += 1)
    setFunction(modules, isFunction, size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i += 1)
    setFunction(modules, isFunction, 8, size - 15 + i, bit(i));
  setFunction(modules, isFunction, 8, size - 8, true);
}

function drawVersion(modules, isFunction, size, version) {
  let remainder = version;
  for (let i = 0; i < 12; i += 1)
    remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  const bits = (version << 12) | remainder;
  for (let i = 0; i < 18; i += 1) {
    const dark = ((bits >>> i) & 1) === 1;
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFunction(modules, isFunction, a, b, dark);
    setFunction(modules, isFunction, b, a, dark);
  }
}

function addEccAndInterleave(data, version, ecc) {
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecc][version];
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecc][version];
  const rawCodewords = Math.floor(rawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const divisor = rsDivisor(blockEccLen);

  const blocks = [];
  for (let i = 0, k = 0; i < numBlocks; i += 1) {
    const datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
    const dat = data.slice(k, k + datLen);
    k += datLen;
    const eccBytes = rsRemainder(dat, divisor);
    if (i < numShortBlocks) dat.push(0);
    blocks.push(dat.concat(eccBytes));
  }

  const result = [];
  for (let i = 0; i < blocks[0].length; i += 1) {
    blocks.forEach((block, j) => {
      if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) {
        result.push(block[i]);
      }
    });
  }
  return result;
}

function drawCodewords(modules, isFunction, size, codewords) {
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!isFunction[y][x] && i < codewords.length * 8) {
          modules[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
          i += 1;
        }
      }
    }
  }
}

/** SVG string for an <img src> / dangerouslySetInnerHTML. */
export function qrSvg(text, { size = 200, margin = 2 } = {}) {
  const modules = qrMatrix(text);
  const count = modules.length;
  const total = count + margin * 2;
  let path = "";
  modules.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${x + margin},${y + margin}h1v1h-1z`;
    });
  });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" ` +
    `viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges">` +
    `<rect width="${total}" height="${total}" fill="#fff"/>` +
    `<path d="${path}" fill="#0b1220"/></svg>`
  );
}

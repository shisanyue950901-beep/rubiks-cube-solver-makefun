import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

function read(name) {
  return brotliDecompressSync(readFileSync(new URL('./tables/' + name + '.br', import.meta.url)));
}

export function loadDistances(name, size) {
  const packed = read(name);
  if (packed.length !== ((size + 1) >> 1)) throw new Error('Invalid distance table: ' + name);
  const distances = new Uint8Array(size);
  for (let i = 0; i < size; i++) distances[i] = (packed[i >> 1] >> ((i & 1) * 4)) & 15;
  return distances;
}

// Eight diagonal cube symmetries reduce 2,187 twists to 324 orbits.
// The asset contains the orbit/symmetry of each twist, the eight flip maps,
// and exact distances for each representative twist paired with every flip.
export function loadTwistFlip() {
  const packed = read('twist-flip');
  if (packed.readUInt32LE(0) !== 324 || packed.length !== 371110) throw new Error('Invalid twist/flip table');
  const distances = new Uint8Array(2187 * 2048);
  for (let t = 0; t < 2187; t++) {
    const row = packed.readUInt16LE(4 + t * 2) * 2048;
    const symmetryOffset = 6566 + packed[4378 + t] * 4096;
    for (let f = 0; f < 2048; f++) {
      const index = row + packed.readUInt16LE(symmetryOffset + f * 2);
      distances[t * 2048 + f] = (packed[39334 + (index >> 1)] >> ((index & 1) * 4)) & 15;
    }
  }
  return distances;
}

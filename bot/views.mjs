import { Cube } from './cube.mjs';
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const faces = 'URFDLB';
export const rotationMaps = [faces, 'RFULBD', 'FURBDL'];

export function rotate(cube, rotation) {
  const map = rotationMaps[rotation];
  const color = f => map[faces.indexOf(f)];
  const result = new Cube();
  for (const [names, perm, ori, mod] of [[CC, 'cp', 'co', 3], [EC, 'ep', 'eo', 2]]) {
    for (let pos = 0; pos < names.length; pos++) {
      const loc = [...names[pos]].map(color).join('');
      const dest = names.findIndex(n => [...n].every(f => loc.includes(f)));
      const stickers = new Array(mod);
      for (let n = 0; n < mod; n++) {
        const f = names[cube[perm][pos]][(n - cube[ori][pos] + mod) % mod];
        stickers[names[dest].indexOf(loc[n])] = color(f);
      }
      for (let piece = 0; piece < names.length; piece++) {
        for (let o = 0; o < mod; o++) {
          if (stickers.every((f, n) => f === names[piece][(n - o + mod) % mod])) {
            result[perm][dest] = piece;
            result[ori][dest] = o;
          }
        }
      }
    }
  }
  return result;
}

export function inverse(cube) {
  const result = new Cube();
  for (let i = 0; i < 8; i++) {
    result.cp[cube.cp[i]] = i;
    result.co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    result.ep[cube.ep[i]] = i;
    result.eo[cube.ep[i]] = cube.eo[i];
  }
  return result;
}

export function unmap(moves, rotation, inverted) {
  const map = rotationMaps[rotation];
  let result = moves.map(m => map.indexOf(faces[(m / 3) | 0]) * 3 + m % 3);
  if (inverted) result = result.reverse().map(m => ((m / 3) | 0) * 3 + 2 - m % 3);
  return result;
}

export function normalize(moves) {
  const out = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 1; i < out.length; i++) {
      const a = (out[i - 1] / 3) | 0, b = (out[i] / 3) | 0;
      if (a === b) {
        const power = (out[i - 1] % 3 + out[i] % 3 + 2) % 4;
        out.splice(i - 1, 2, ...(power ? [a * 3 + power - 1] : []));
        changed = true;
        break;
      }
      if (a === b + 3) {
        [out[i - 1], out[i]] = [out[i], out[i - 1]];
        changed = true;
        break;
      }
    }
  }
  return out;
}

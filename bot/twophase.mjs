// make.fun's two-phase solver for rubiks-cube-solver-01: Herbert Kociemba's algorithm as cubejs 1.3.2 implements it
// (src/solve.coffee: its coordinates, move tables, pruning tables and move restrictions; MIT, "Copyright (c)
// 2013-2017 Petri Lehtinen <petri@digip.org>", "Copyright (c) 2018 Ludovic Fernandez"), ported to an ES module on
// typed arrays, with one change of driver: solve() keeps searching after its first solution for shorter ones, as
// Kociemba's own Cube Explorer does, until a node budget is spent. Deterministic: it counts nodes, never the clock.
//
//   initTables()                                     builds move tables and loads compact pruning tables
//   solve(cube, {maxLength, nodes, first})           {moves, nodes}: the shortest solution it found within maxLength
//                                                    moves and `nodes` search nodes; with `first`, the first one

import { BASIC, Cube, rotate } from './cube.mjs';
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

// ---------------------------------------------------------------- coordinates (cubejs's Include)

const Cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
};
const factorial = (n) => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const rotateLeft = (a, l, r) => {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
};
const rotateRight = (a, l, r) => {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
};

/** cubejs's permutationIndex: {get(cube), set(cube, index)} for the cubies start..end of the corners or the edges. */
function permutationIndex(corners, start, end, fromEnd = false) {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) {
          rotateRight(our, 0, j);
          k--;
        }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = Cnk(maxAll - j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[maxOur - x];
            a -= c;
            x--;
          }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = Cnk(j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[x];
            a -= c;
            x--;
          }
        }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(maxAll - j, x + 1);
            our[maxOur - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) {
          rotateLeft(our, 0, j);
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

export const COORD = {
  twist: {
    set(cube, twist) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        cube.co[i] = ori;
        parity += ori;
      }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube) {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
  },
  flip: {
    set(cube, flip) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        cube.eo[i] = ori;
        parity += ori;
      }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube) {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
  },
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables (cubejs's moveTables and pruningTables)

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;
const N_PARITY = 2;

const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** The moves allowed after a move of face f (no face twice running, opposite faces only in the order U D, R L, F B). */
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

const T = {};
// Generate exact subgroup membership up to this depth at startup.
const GROUP_LIMIT = 8;
function buildGroup() {
  // 16 symmetries preserve the U/D axis and the phase-two subgroup.
  const nSym = 16;
  const maps = Array.from({ length: nSym }, (_, s) => {
    const perm = s & 8 ? [0,2,1,3,5,4] : [0,1,2,3,4,5];
    return perm.map(f => s & (1 << (f % 3)) ? (f + 3) % 6 : f);
  });
  const twistSym = new Uint16Array(N_TWIST * nSym);
  const flipSym = new Uint16Array(N_FLIP * nSym);
  const sliceSym = new Uint16Array(N_SLICE1 * nSym);
  const flipShift = new Uint16Array(N_SLICE1 * nSym);
  for (let s = 0; s < nSym; s++) {
    const map = maps[s], cube = new Cube();
    for (let t = 0; t < N_TWIST; t++) {
      COORD.twist.set(cube, t);
      twistSym[t * nSym + s] = COORD.twist.get(rotate(cube, map));
    }
    cube.co.fill(0);
    for (let f = 0; f < N_FLIP; f++) {
      COORD.flip.set(cube, f);
      flipSym[f * nSym + s] = COORD.flip.get(rotate(cube, map));
    }
    cube.eo.fill(0);
    for (let slice = 0; slice < N_SLICE1; slice++) {
      COORD.FRtoBR.set(cube, slice * 24);
      let nonSlice = 0;
      for (let p = 0; p < 12; p++) if (cube.ep[p] < 0) cube.ep[p] = nonSlice++;
      const rotated = rotate(cube, map);
      sliceSym[slice * nSym + s] = (COORD.FRtoBR.get(rotated) / 24) | 0;
      flipShift[slice * nSym + s] = COORD.flip.get(rotated);
    }
  }
  // A canonical pair stores its twist-row offset and one mapping in the low four bits.
  // Track all mappings tied for the minimum so the BFS also handles stabilizers.
  const group = new Uint32Array(N_FLIP * N_SLICE1);
  const mask = new Uint16Array(group.length);
  const pairs = [];
  for (let f = 0; f < N_FLIP; f++) for (let sl = 0; sl < N_SLICE1; sl++) {
    const q = f * N_SLICE1 + sl;
    let best = q, first = 0, ties = 1;
    for (let j = 1; j < nSym; j++) {
      const other = (flipSym[f * nSym + j] ^ flipShift[sl * nSym + j]) * N_SLICE1 + sliceSym[sl * nSym + j];
      if (other < best) {
        best = other;
        first = j;
        ties = 1 << j;
      } else if (other === best) ties |= 1 << j;
    }
    if (best === q) {
      group[q] = pairs.length * N_TWIST * nSym;
      pairs.push(q);
    } else group[q] = group[best] + first;
    mask[q] = ties;
  }
  const transition = new Uint32Array(pairs.length * 18);
  const transitionMask = new Uint16Array(transition.length);
  for (let i = 0; i < pairs.length; i++) {
    const q = pairs[i], f = (q / N_SLICE1) | 0, sl = q % N_SLICE1;
    for (let m = 0; m < 18; m++) {
      const next = T.flip[f * 18 + m] * N_SLICE1 + T.slice[sl * 18 + m];
      transition[i * 18 + m] = group[next];
      transitionMask[i * 18 + m] = mask[next];
    }
  }
  const seen = new Uint32Array(Math.ceil(pairs.length * N_TWIST / 32));
  
  const layers = [];
  const layerMasks = [];
  // Collisions only make a nonmember look reachable, so the lower bound stays valid.
  function compact(bits, exponent) {
    const mask = (1 << exponent) - 1;
    const filtered = new Uint32Array((mask + 1) >>> 5);
    for (let w = 0; w < bits.length; w++) {
      let word = bits[w];
      while (word) {
        const bit = word & -word;
        word ^= bit;
        const coord = (w << 5) + 31 - Math.clz32(bit);
        const h = (coord ^ (coord >>> 15)) & mask;
        filtered[h >>> 5] |= 1 << (h & 31);
      }
    }
    return [filtered, mask];
  }

  seen[0] = 1;
  let frontier = [Uint32Array.of(0)];
  for (let depth = 1; depth <= GROUP_LIMIT; depth++) {
    const blocks = [];
    let nextCount = 0;
    let block;
    for (const tile of frontier) for (const p of tile) {
      const row = ((p / N_TWIST) | 0) * 18;
      const tr = (p % N_TWIST) * 18;
      for (let m = 0; m < 18; m++) {
        const val = transition[row + m], offset = val >>> 4;
        const t = T.twist[tr + m] * nSym;
        let symMask = transitionMask[row + m];
        while (symMask) {
          const bit = symMask & -symMask;
          symMask ^= bit;
          const sym = 31 - Math.clz32(bit);
          const next = offset + twistSym[t + sym];
          const word = next >>> 5;
          const flag = 1 << (next & 31);
          if (seen[word] & flag) continue;
          seen[word] |= flag;
          if (depth === GROUP_LIMIT) continue;
          const n = nextCount++ & 65535;
          if (n === 0) {
            block = new Uint32Array(65536);
            blocks.push(block);
          }
          block[n] = next;
        }
      }
    }
    
    if (depth === 6 || depth === 7) {
      [layers[depth], layerMasks[depth]] = compact(seen, depth === 6 ? 21 : 24);
    } else if (depth >= 8) layers[depth] = depth === GROUP_LIMIT ? seen : seen.slice();
    if (blocks.length && (nextCount & 65535)) blocks[blocks.length - 1] = block.subarray(0, nextCount & 65535);
    frontier = blocks;
  }
  T.group = group;
  T.fullLayers = layers;
  T.layerMasks = layerMasks;
  T.twistSym = twistSym;
}

export const tableData = () => T;

function moveTable(corners, coord, size) {
  const table = coord === 'URtoDF' ? new Int32Array(size * 18) : new Uint16Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) {
          table[j] = depth + 1;
          done++;
        }
      }
    }
  }
  return table;
}

/** Builds every table once. */
export function initTables(generate = false) {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.slice = new Uint16Array(N_SLICE1 * 18);
  for (let s = 0; s < N_SLICE1; s++) for (let m = 0; m < 18; m++) T.slice[s * 18 + m] = (T.FRtoBR[s * 24 * 18 + m] / 24) | 0;
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let v = 0;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            v = -1;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = v === -1 ? -1 : COORD.URtoDF.get(b);
    }
  }
  if (!generate) {
    const load = name => brotliDecompressSync(readFileSync(new URL(`./data/${name}.br`, import.meta.url)));
    for (const [name, size] of [
      ['sliceTwist', N_SLICE1 * N_TWIST], ['sliceFlip', N_SLICE1 * N_FLIP],
      ['sliceURFtoDLFParity', N_SLICE2 * N_URFtoDLF * N_PARITY],
      ['sliceURtoDFParity', N_SLICE2 * N_URtoDF * N_PARITY],
    ]) {
      T[name] = load(name);
      if (T[name].length !== size) throw new Error(`Invalid ${name} table`);
    }
    // Coordinate orbits under independently exchanging each pair of opposite faces.
    // Every representative is the smallest index in its orbit, so it is decoded first.
    const blob = load('twistFlip-symmetry');
    const mapsLength = (N_TWIST + N_FLIP) * 8;
    const maps = new Uint16Array(mapsLength);
    for (let i = 0; i < mapsLength; i++) maps[i] = blob.readUInt16LE(i * 2);
    const flipOffset = N_TWIST * 8;
    let cursor = mapsLength * 2;
    T.twistFlip = new Uint8Array(N_TWIST * N_FLIP);
    for (let t = 0; t < N_TWIST; t++) for (let f = 0; f < N_FLIP; f++) {
      const index = t * N_FLIP + f;
      let canonical = index;
      for (let s = 1; s < 8; s++) {
        const other = maps[t * 8 + s] * N_FLIP + maps[flipOffset + f * 8 + s];
        if (other < canonical) canonical = other;
      }
      T.twistFlip[index] = canonical === index ? blob[cursor++] : T.twistFlip[canonical];
    }
    if (cursor !== blob.length) throw new Error('Invalid symmetry table');
    buildGroup();
    T.ready = true;
    return;
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + T.slice[slice * 18 + m];
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + T.slice[slice * 18 + m];
  });
  T.twistFlip = pruningTable(N_TWIST * N_FLIP, all, (i, m) => {
    const flip = i % N_FLIP;
    const twist = (i / N_FLIP) | 0;
    return T.twist[twist * 18 + m] * N_FLIP + T.flip[flip * 18 + m];
  });
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}

// ---------------------------------------------------------------- the search

/**
 * The shortest solution of `cube` the search finds: phase 1 by iterative deepening to the subgroup <U, D, R2, F2, L2,
 * B2>, then for each phase-1 solution phase 2 inside the moves left. With `first` it stops at its first solution (as
 * cubejs's solve does); otherwise it goes on for shorter ones until `nodes` are spent. {moves, nodes}; moves null when
 * none fits maxLength.
 */
export function solve(cube, { maxLength = 22, nodes = Infinity, first = false, maxPhase2 = 10, widePruning = false, stopLength = 0 } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let phase1Nodes = 0;
  let phase2Nodes = 0;
  let candidates = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) => Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice], T.twistFlip[twist * N_FLIP + flip]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity], T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    phase2Nodes++;
    if (++spent > nodes) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    candidates++;
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d2 <= maxPhase2 && d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first || best.length <= stopLength) stop = true;
        return;
      }
      if (stop) return;
    }
  }


  const group = T.group, twistSym = T.twistSym, layers = T.fullLayers, layerMasks = T.layerMasks;
  function jointBound(f, t, s, d) {
    const code = group[f * N_SLICE1 + s];
    const i = (code >>> 4) + twistSym[t * 16 + (code & 15)];
    const h = i ^ (i >>> 15);
    const first = d < 8 ? h & layerMasks[d] : i;
    if (layers[d][first >>> 5] & (1 << (first & 31))) return d;
    if (d < GROUP_LIMIT) {
      const next = d === 6 ? h & layerMasks[7] : i;
      if (!(layers[d + 1][next >>> 5] & (1 << (next & 31)))) return d + 2;
    }
    return d + 1;
  }
  function phase1(depth, togo, flip, twist, slice, last) {
    phase1Nodes++;
    if (togo === 0) {
      if (depth === 0 || !IN_MOVES2[path[depth - 1]]) startPhase2(depth);
      return;
    }
    const next = NEXT1[last];
    const flipRow = flip * 18, twistRow = twist * 18, sliceRow = slice * 18;
    const remaining = togo - 1;
    for (let k = 0; k < next.length; k++) {
      if (++spent > nodes) { stop = true; return; }
      const m = next[k];
      const f = T.flip[flipRow + m], t = T.twist[twistRow + m], s = T.slice[sliceRow + m];
      let h = remaining >= 7 && remaining <= GROUP_LIMIT ? jointBound(f, t, s, remaining) : 0;
      if (remaining !== GROUP_LIMIT && h <= remaining) {
        h = T.sliceTwist[N_SLICE1 * t + s];
        if (h <= remaining) h = T.sliceFlip[N_SLICE1 * f + s];
        if (h <= remaining) h = T.twistFlip[t * N_FLIP + f];
      }
      if (widePruning && remaining === 6 && h <= remaining) h = jointBound(f, t, s, remaining);
      if (h > remaining) {
        // All three powers of a face are mutual neighbours in the move graph.
        if (h > togo) k += 2 - m % 3;
        continue;
      }
      path[depth] = m;
      phase1(depth + 1, remaining, f, t, s, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = dist1(flip0, twist0, slice0); d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes), phase1Nodes, phase2Nodes, candidates };
}

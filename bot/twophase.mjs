// make.fun's two-phase solver for rubiks-cube-solver-01: Herbert Kociemba's algorithm as cubejs 1.3.2 implements it
// (src/solve.coffee: its coordinates, move tables, pruning tables and move restrictions; MIT, "Copyright (c)
// 2013-2017 Petri Lehtinen <petri@digip.org>", "Copyright (c) 2018 Ludovic Fernandez"), ported to an ES module on
// typed arrays, with one change of driver: solve() keeps searching after its first solution for shorter ones, as
// Kociemba's own Cube Explorer does, until a node budget is spent. Deterministic: it counts nodes, never the clock.
//
//   initTables()                                     builds move tables and loads compact pruning tables
//   solve(cube, {maxLength, nodes, first})           {moves, nodes}: the shortest solution it found within maxLength
//                                                    moves and `nodes` search nodes; with `first`, the first one

import { BASIC, Cube, rotation } from './cube.mjs';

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

const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
const FACE = Uint8Array.from(ALL_MOVES, m => (m / 3) | 0);
const NO_MOVE = 18;

// Opposite faces commute. Put the turn outside G1 first, then order ties by face.
const NEXT1 = Array.from({ length: 19 }, (_, last) => Int8Array.from(ALL_MOVES.filter(m => {
  if (last === NO_MOVE) return true;
  const a = FACE[last], b = FACE[m];
  if (a === b) return false;
  if (Math.abs(a - b) !== 3) return true;
  return IN_MOVES2[last] < IN_MOVES2[m] || (IN_MOVES2[last] === IN_MOVES2[m] && a < b);
})));
const NEXT2 = NEXT1.map(next => next.filter(m => IN_MOVES2[m]));
const skipFaces = moves => moves.map(next => Uint8Array.from(next, (m, k) => {
  while (k + 1 < next.length && FACE[next[k + 1]] === FACE[m]) k++;
  return k;
}));
const SKIP_FACE = skipFaces(NEXT1);
const NEXT2_BITS = NEXT2.map(moves => moves.reduce((bits, m) => bits | (1 << MOVES2.indexOf(m)), 0));
const PHASE2_FACE_BITS = MOVES2.map(m => MOVES2.reduce((bits, other, i) =>
  FACE[m] === FACE[other] ? bits | (1 << i) : bits, 0));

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
    const transform = rotation(maps[s]), cube = new Cube(), rotated = new Cube();
    for (let t = 0; t < N_TWIST; t++) {
      COORD.twist.set(cube, t);
      twistSym[t * nSym + s] = COORD.twist.get(transform(cube, rotated));
    }
    cube.co.fill(0);
    for (let f = 0; f < N_FLIP; f++) {
      COORD.flip.set(cube, f);
      flipSym[f * nSym + s] = COORD.flip.get(transform(cube, rotated));
    }
    cube.eo.fill(0);
    for (let slice = 0; slice < N_SLICE1; slice++) {
      COORD.FRtoBR.set(cube, slice * 24);
      let nonSlice = 0;
      for (let p = 0; p < 12; p++) if (cube.ep[p] < 0) cube.ep[p] = nonSlice++;
      transform(cube, rotated);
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
  // An entry stores both distance and the move toward the previous layer.
  // Nonzero entries reserve 18 move codes per depth, with 255 meaning unseen.
  const distance = new Uint8Array(pairs.length * N_TWIST).fill(255);

  const frameMove = new Uint8Array(nSym * 18), unframeMove = new Uint8Array(nSym * 18);
  const composeFrame = new Uint8Array(nSym * nSym);
  const inverseMove = Uint8Array.from(ALL_MOVES, m => m + 2 - 2 * (m % 3));
  const twistJump = new Uint16Array(T.twist.length * 16);
  for (let i = 0; i < T.twist.length; i++) {
    const t = T.twist[i] * 16;
    for (let s = 0; s < 16; s++) twistJump[i * 16 + s] = twistSym[t + s];
  }
  for (let s = 0; s < nSym; s++) {
    const mirror = (s ^ (s >>> 1) ^ (s >>> 2) ^ (s >>> 3)) & 1;
    for (let m = 0; m < 18; m++) {
      const mapped = maps[s][FACE[m]] * 3 + (mirror ? 2 - m % 3 : m % 3);
      frameMove[s * 18 + m] = mapped;
      unframeMove[s * 18 + mapped] = m;
    }
    for (let f = 0; f < nSym; f++) {
      composeFrame[s * 16 + f] = maps.findIndex(map => map.every((v, i) => v === maps[s][maps[f][i]]));
    }
  }

  distance[0] = 0;
  let frontier = [Uint32Array.of(0)];
  for (let depth = 1; depth <= GROUP_LIMIT; depth++) {
    const codeBase = (depth - 1) * 18 + 1;
    const scan = GROUP_LIMIT === 9 && depth === GROUP_LIMIT;
    const blocks = [];
    let nextCount = 0;
    let block;
    // The largest frontier is cheaper to scan in coordinate order. All of one
    // representative's twists then update the same small set of destination rows.
    for (let tile = 0; tile < (scan ? 1 : frontier.length); tile++) {
      const source = frontier[tile];
      const size = scan ? distance.length : source.length;
      for (let k = 0; k < size; k++) {
        const p = scan ? k : source[k];
        const code = distance[p];
        if (scan && (code < codeBase - 18 || code >= codeBase)) continue;
        const previousFace = code ? (((code - 1) % 18) / 3) | 0 : 6;
        const row = ((p / N_TWIST) | 0) * 18;
        const tr = (p % N_TWIST) * 18;
        for (let m = 0; m < 18; m++) {
          if (FACE[m] === previousFace) continue;
          const off = transition[row + m] >>> 4;
          const t = (tr + m) * 16;
          const back = inverseMove[m];
          let symMask = transitionMask[row + m];
          while (symMask) {
            const bit = symMask & -symMask;
            symMask ^= bit;
            const sym = 31 - Math.clz32(bit);
            const next = off + twistJump[t + sym];
            if (distance[next] !== 255) continue;
            distance[next] = codeBase + frameMove[sym * 18 + back];
            if (depth === GROUP_LIMIT || (GROUP_LIMIT === 9 && depth === 8)) continue;
            const n = nextCount++ & 65535;
            if (n === 0) {
              block = new Uint32Array(65536);
              blocks.push(block);
            }
            block[n] = next;
          }
        }
      }
    }
    if (blocks.length && (nextCount & 65535)) blocks[blocks.length - 1] = block.subarray(0, nextCount & 65535);
    frontier = blocks;
  }
  T.group = group;
  T.groupLimit = GROUP_LIMIT;
  T.twistSym = twistSym;
  T.groupMoves = transition;
  T.groupMoveMask = transitionMask;
  T.groupDistance = distance;
  T.twistJump = twistJump;

  T.frameMove = frameMove;
  T.unframeMove = unframeMove;
  T.composeFrame = composeFrame;
  return flipSym;
}

// Extend the existing exact subgroup distances after the protected floor has
// finished. The distance byte also stores a shortest predecessor turn.
export function extendGroupNine() {
  if(T.groupLimit>=9) return;
  const distance=T.groupDistance, moves=T.groupMoves, ties=T.groupMoveMask;
  const twist=T.twistJump, frames=T.frameMove;
  let added=0;
  for(let i=0;i<distance.length;i++) {
    const entry=distance[i];
    if(entry<127 || entry>144) continue;
    const backFace=(((entry-1)%18)/3)|0;
    const row=((i/N_TWIST)|0)*18, tr=(i%N_TWIST)*18;
    for(let m=0;m<18;m++) {
      if(FACE[m]===backFace) continue;
      const offset=moves[row+m]>>>4, t=(tr+m)*16;
      const back=m+2-2*(m%3);
      let mask=ties[row+m];
      while(mask) {
        const bit=mask&-mask;
        mask^=bit;
        const sym=31-Math.clz32(bit);
        const next=offset+twist[t+sym];
        if(distance[next]!==255) continue;
        distance[next]=145+frames[sym*18+back];
        added++;
      }
    }
  }
  T.groupLimit=9;
  console.error('Depth-nine additions',added);
}

export const tableData = () => T;

export function initBaselineBounds() {
  const distance = T.groupDistance;
  const six = new Uint32Array(1 << 16), seven = new Uint32Array(1 << 19);
  const eight = new Uint32Array(Math.ceil(distance.length / 32));
  function mark(i) {
    const d = distance[i];
    if (d > 144) return;
    eight[i >>> 5] |= 1 << (i & 31);
    if (d > 126) return;
    const hash = i ^ (i >>> 15);
    seven[(hash & 16777215) >>> 5] |= 1 << (hash & 31);
    if (d <= 108) six[(hash & 2097151) >>> 5] |= 1 << (hash & 31);
  }
  const groups = new Uint32Array(distance.buffer, 0, distance.length >>> 2);
  for (let word = 0; word < groups.length; word++) {
    if (groups[word] === 0xffffffff) continue;
    const i = word * 4;
    mark(i);
    mark(i + 1);
    mark(i + 2);
    mark(i + 3);
  }
  for (let i = groups.length * 4; i < distance.length; i++) mark(i);
  T.baselineLayers = [];
  T.baselineLayers[6] = six;
  T.baselineLayers[7] = seven;
  T.baselineLayers[8] = eight;
}



export function subgroupStart(cube) {
  const flip = COORD.flip.get(cube), twist = COORD.twist.get(cube);
  const slice = (COORD.FRtoBR.get(cube) / 24) | 0;
  const code = T.group[flip * N_SLICE1 + slice];
  return (code + (T.twistSym[twist * 16 + (code & 15)] << 4)) >>> 0;
}

export function subgroupWithin(cube, depth) {
  return subgroupContains(subgroupStart(cube), depth);
}

export function subgroupContains(code, depth) {
  return T.groupDistance[code >>> 4] <= 18 * depth;
}

export function subgroupStep(code, move) {
  const frame = code & 15, index = code >>> 4;
  const m = T.frameMove[frame * 18 + move];
  const next = T.groupMoves[((index / N_TWIST) | 0) * 18 + m];
  const sym = next & 15;
  const twist = T.twist[(index % N_TWIST) * 18 + m];
  const i = (next >>> 4) + T.twistSym[twist * 16 + sym];
  return ((i << 4) | T.composeFrame[sym * 16 + frame]) >>> 0;
}

export function subgroupDistance(code) {
  const entry = T.groupDistance[code >>> 4];
  return entry === 255 ? T.groupLimit + 1 : ((entry + 17) / 18) | 0;
}

export function greedyToSubgroup(code, budget, out) {
  const distances = T.groupDistance, unframe = T.unframeMove;
  let entry = distances[code >>> 4];
  out.length = 0;
  while (entry && out.length < budget) {
    const m = unframe[(code & 15) * 18 + (entry - 1) % 18];
    code = subgroupStep(code, m);
    const next = distances[code >>> 4];
    if (next > ((entry - 1) / 18 | 0) * 18) throw new Error('Invalid shortest subgroup predecessor');
    out.push(m);
    entry = next;
  }
  return { spent: out.length, reached: entry === 0 };
}

// Enumerate canonical move words in the physical frame while advancing a
// symmetry-reduced coordinate. The callback alone decides when to build a cube.
export function screenPrefixes(cube, depth, radius, budget, visit) {
  const groupMoves = T.groupMoves, twistJump = T.twistJump, distance = T.groupDistance;
  const frameMove = T.frameMove, composeFrame = T.composeFrame;
  const path = new Int8Array(depth);
  let spent = 0;
  function walk(code, d, last) {
    const frame = code & 15, index = code >>> 4;
    const row = ((index / N_TWIST) | 0) * 18, twist = (index % N_TWIST) * 18;
    const choices = NEXT1[last];
    const remaining = depth - d - 1;
    const bound = radius + remaining < GROUP_LIMIT + 1 ? (radius + remaining) * 18 : 255;
    for (let k = 0; k < choices.length; k++) {
      if (spent >= budget) return false;
      spent++;
      const m = choices[k], mapped = frameMove[frame * 18 + m];
      const next = groupMoves[row + mapped];
      const sym = next & 15;
      const i = (next >>> 4) + twistJump[(twist + mapped) * 16 + sym];
      path[d] = m;
      if (distance[i] <= bound) {
        const nextCode = ((i << 4) | composeFrame[sym * 16 + frame]) >>> 0;
        if (remaining) {
          if (!walk(nextCode, d + 1, m)) return false;
        } else {
          const trial = visit(path, nextCode, budget - spent);
          spent += trial.spent;
          if (trial.done) return false;
        }
      }
    }
    return true;
  }
  walk(subgroupStart(cube), 0, NO_MOVE);
  return spent;
}

// A left premove P changes the input to P * cube. Propagate coordinates of P
// and project into the input view before starting an expensive search.
export function screenPremoves(cube, depth, radius, budget, visit) {
  const twists = new Uint16Array(N_TWIST);
  const flips = new Uint16Array(N_FLIP);
  const slices = new Uint16Array(N_SLICE1);
  const state = new Cube();
  for (let twist = 0; twist < N_TWIST; twist++) {
    COORD.twist.set(state, twist);
    let mapped = 0;
    for (let i = 0; i < 7; i++) mapped = mapped * 3 + (state.co[cube.cp[i]] + cube.co[i]) % 3;
    twists[twist] = mapped;
  }
  for (let flip = 0; flip < N_FLIP; flip++) {
    COORD.flip.set(state, flip);
    let mapped = 0;
    for (let i = 0; i < 11; i++) mapped = (mapped << 1) | (state.eo[cube.ep[i]] ^ cube.eo[i]);
    flips[flip] = mapped;
  }
  for (let slice = 0; slice < N_SLICE1; slice++) {
    COORD.FRtoBR.set(state, slice * 24);
    state.edgeMultiply(cube);
    slices[slice] = (COORD.FRtoBR.get(state) / 24) | 0;
  }
  const flipMoves = T.flip, twistMoves = T.twist, sliceMoves = T.slice;
  const group = T.group, twistSym = T.twistSym, distances = T.groupDistance;
  const path = new Int8Array(depth);
  const bound = radius * 18;
  let spent = 0;
  function walk(level, last, flip, twist, slice, end) {
    const next = NEXT1[last];
    const flipRow = flip * 18, twistRow = twist * 18, sliceRow = slice * 18;
    const leaf = level + 1 === depth;
    for (let k = 0; k < next.length && spent < end; k++) {
      const move = next[k];
      spent++;
      path[level] = move;
      const nextFlip = flipMoves[flipRow + move];
      const nextTwist = twistMoves[twistRow + move];
      const nextSlice = sliceMoves[sliceRow + move];
      if (leaf) {
        const pair = group[flips[nextFlip] * N_SLICE1 + slices[nextSlice]];
        const index = (pair >>> 4) + twistSym[twists[nextTwist] * 16 + (pair & 15)];
        if (radius <= T.groupLimit && distances[index] > bound) continue;
        const code = ((index << 4) | (pair & 15)) >>> 0;
        const trial = visit(path, code, end - spent);
        spent += trial.spent;
        if (trial.done) return true;
      } else if (walk(level + 1, move, nextFlip, nextTwist, nextSlice, end)) return true;
    }
    return false;
  }
  // The inverse leading quarter turn has identical phase-one coordinates.
  // Its separate permutation root is tested at each phase-one leaf.
  const firstMoves = ALL_MOVES.filter(move => !IN_MOVES2[move] && move % 3 === 0);
  for (let k = 0; k < firstMoves.length && spent < budget; k++) {
    const move = firstMoves[k];
    const end = spent + Math.ceil((budget - spent) / (firstMoves.length - k));
    spent++;
    path[0] = move;
    if (walk(1, move, flipMoves[move], twistMoves[move], sliceMoves[move], end)) break;
  }
  return spent;
}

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

function pairPruning(na, nb, moveA, moveB, qA, qB) {
  const size = na * nb;
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  let curQ = qA, nxtQ = qB, qLen = 1;
  const qCap = qA.length;
  curQ[0] = 0;
  const aOff = new Int32Array(18);
  const half = size >>> 1;
  for (let depth = 0; done < size; depth++) {
    const nextDepth = depth + 1;
    if (qLen >= 0 && done < half) {
      let nLen = 0, overflow = false;
      for (let q = 0; q < qLen; q++) {
        const idx = curQ[q];
        const a = (idx / nb) | 0;
        const b = idx - a * nb;
        const ra = a * 18, rb = b * 18;
        for (let m = 0; m < 18; m++) {
          const j = moveA[ra + m] * nb + moveB[rb + m];
          if (table[j] === 255) {
            table[j] = nextDepth;
            done++;
            if (!overflow) {
              if (nLen < qCap) nxtQ[nLen++] = j;
              else overflow = true;
            }
          }
        }
      }
      if (overflow) qLen = -1;
      else { const tmp = curQ; curQ = nxtQ; nxtQ = tmp; qLen = nLen; }
    } else if (done < half) {
      let idx = 0;
      for (let a = 0; a < na; a++) {
        const ra = a * 18;
        let hasA = false;
        for (let b = 0; b < nb; b++, idx++) {
          if (table[idx] !== depth) continue;
          if (!hasA) { for (let m = 0; m < 18; m++) aOff[m] = moveA[ra + m] * nb; hasA = true; }
          const rb = b * 18;
          for (let m = 0; m < 18; m++) {
            const j = aOff[m] + moveB[rb + m];
            if (table[j] === 255) { table[j] = nextDepth; done++; }
          }
        }
      }
    } else {
      let idx = 0;
      for (let a = 0; a < na; a++) {
        const ra = a * 18;
        let hasA = false;
        for (let b = 0; b < nb; b++, idx++) {
          if (table[idx] !== 255) continue;
          if (!hasA) { for (let m = 0; m < 18; m++) aOff[m] = moveA[ra + m] * nb; hasA = true; }
          const rb = b * 18;
          for (let m = 0; m < 18; m++) {
            if (table[aOff[m] + moveB[rb + m]] === depth) { table[idx] = nextDepth; done++; break; }
          }
        }
      }
    }
  }
  return table;
}

function twistFlipSymPruning(flipSym, qA, qB) {
  const nSym = 8;
  const twistSym = T.twistSym, twistMoves = T.twist, flipMoves = T.flip;
  const twistClass = new Uint16Array(N_TWIST);
  const twistToSym = new Uint8Array(N_TWIST);
  const twistRep = new Uint16Array(400);
  let nClass = 0;
  for (let t = 0; t < N_TWIST; t++) {
    let best = t, first = 0;
    for (let s = 1; s < nSym; s++) {
      const u = twistSym[t * 16 + s];
      if (u < best) { best = u; first = s; }
    }
    if (best === t) {
      twistClass[t] = nClass;
      twistToSym[t] = 0;
      twistRep[nClass++] = t;
    } else {
      twistClass[t] = twistClass[best];
      twistToSym[t] = first;
    }
  }
  const cNextOff = new Int32Array(nClass * 18);
  const cMask = new Uint8Array(nClass * 18);
  const cFirstSym = new Uint8Array(nClass * 18);
  for (let c = 0; c < nClass; c++) {
    const t = twistRep[c];
    for (let m = 0; m < 18; m++) {
      const nt = twistMoves[t * 18 + m];
      const nc = twistClass[nt];
      const rep = twistRep[nc];
      let mask = 0, first = 0;
      for (let s = nSym - 1; s >= 0; s--) if (twistSym[nt * 16 + s] === rep) { mask |= 1 << s; first = s; }
      cNextOff[c * 18 + m] = nc * N_FLIP;
      cMask[c * 18 + m] = mask;
      cFirstSym[c * 18 + m] = first;
    }
  }
  const flipJump = new Uint16Array(N_FLIP * 18 * 8);
  for (let i = 0; i < N_FLIP * 18; i++) {
    const nf = flipMoves[i] * 16, base = i * 8;
    for (let s = 0; s < 8; s++) flipJump[base + s] = flipSym[nf + s];
  }
  const rSize = nClass * N_FLIP;
  const red = new Uint8Array(rSize).fill(255);
  red[0] = 0;
  let done = 1;
  let curQ = qA, nxtQ = qB, qLen = 1;
  const qCap = qA.length;
  curQ[0] = 0;
  const half = rSize >>> 1;
  for (let depth = 0; done < rSize; depth++) {
    const nextDepth = depth + 1;
    if (qLen >= 0 && done < half) {
      let nLen = 0, overflow = false;
      for (let q = 0; q < qLen; q++) {
        const idx = curQ[q];
        const c = idx >>> 11, f = idx & 2047;
        const rc = c * 18, rf = f * 18;
        for (let m = 0; m < 18; m++) {
          const off = cNextOff[rc + m];
          const fj = (rf + m) * 8;
          let mask = cMask[rc + m];
          while (mask) {
            const bit = mask & -mask;
            mask ^= bit;
            const j = off + flipJump[fj + (31 - Math.clz32(bit))];
            if (red[j] === 255) {
              red[j] = nextDepth;
              done++;
              if (!overflow) {
                if (nLen < qCap) nxtQ[nLen++] = j;
                else overflow = true;
              }
            }
          }
        }
      }
      if (overflow) qLen = -1;
      else { const tmp = curQ; curQ = nxtQ; nxtQ = tmp; qLen = nLen; }
    } else if (done < half) {
      let idx = 0;
      for (let c = 0; c < nClass; c++) {
        const rc = c * 18;
        for (let f = 0; f < N_FLIP; f++, idx++) {
          if (red[idx] !== depth) continue;
          const rf = f * 18;
          for (let m = 0; m < 18; m++) {
            const off = cNextOff[rc + m];
            const fj = (rf + m) * 8;
            let mask = cMask[rc + m];
            while (mask) {
              const bit = mask & -mask;
              mask ^= bit;
              const j = off + flipJump[fj + (31 - Math.clz32(bit))];
              if (red[j] === 255) { red[j] = nextDepth; done++; }
            }
          }
        }
      }
    } else {
      let idx = 0;
      for (let c = 0; c < nClass; c++) {
        const rc = c * 18;
        for (let f = 0; f < N_FLIP; f++, idx++) {
          if (red[idx] !== 255) continue;
          const rf = f * 18;
          for (let m = 0; m < 18; m++) {
            if (red[cNextOff[rc + m] + flipJump[(rf + m) * 8 + cFirstSym[rc + m]]] === depth) {
              red[idx] = nextDepth;
              done++;
              break;
            }
          }
        }
      }
    }
  }
  const full = new Uint8Array(N_TWIST * N_FLIP);
  for (let t = 0; t < N_TWIST; t++) {
    const off = twistClass[t] * N_FLIP;
    const s = twistToSym[t];
    const dst = t * N_FLIP;
    if (s === 0) {
      full.set(red.subarray(off, off + N_FLIP), dst);
    } else {
      for (let f = 0; f < N_FLIP; f++) full[dst + f] = red[off + flipSym[f * 16 + s]];
    }
  }
  return full;
}

function phase2Pruning(coordMoves, qA, qB) {
  const nC = N_URFtoDLF, nSP = N_SLICE2 * N_PARITY;
  const size = nC * nSP;
  const table = new Uint8Array(size).fill(255);
  const spMove = new Uint8Array(nSP * 10);
  for (let s = 0; s < N_SLICE2; s++) {
    for (let p = 0; p < 2; p++) {
      const sp = s * 2 + p;
      for (let k = 0; k < 10; k++) {
        const m = MOVES2[k];
        spMove[sp * 10 + k] = T.FRtoBR[s * 18 + m] * 2 + PARITY_MOVE[p][m];
      }
    }
  }
  const cMove = new Int32Array(nC * 10);
  for (let c = 0; c < nC; c++) {
    const rc = c * 18, dst = c * 10;
    for (let k = 0; k < 10; k++) cMove[dst + k] = coordMoves[rc + MOVES2[k]] * nSP;
  }
  table[0] = 0;
  let done = 1;
  let curQ = qA, nxtQ = qB, qLen = 1;
  const qCap = qA.length;
  curQ[0] = 0;
  const half = size >>> 1;
  for (let depth = 0; done < size; depth++) {
    const nextDepth = depth + 1;
    if (qLen >= 0 && done < half) {
      let nLen = 0, overflow = false;
      for (let q = 0; q < qLen; q++) {
        const idx = curQ[q];
        const c = (idx / nSP) | 0;
        const sp = idx - c * nSP;
        const rc = c * 10, rsp = sp * 10;
        for (let k = 0; k < 10; k++) {
          const j = cMove[rc + k] + spMove[rsp + k];
          if (table[j] === 255) {
            table[j] = nextDepth;
            done++;
            if (!overflow) {
              if (nLen < qCap) nxtQ[nLen++] = j;
              else overflow = true;
            }
          }
        }
      }
      if (overflow) qLen = -1;
      else { const tmp = curQ; curQ = nxtQ; nxtQ = tmp; qLen = nLen; }
    } else if (done < half) {
      let idx = 0;
      for (let c = 0; c < nC; c++) {
        const rc = c * 10;
        for (let sp = 0; sp < nSP; sp++, idx++) {
          if (table[idx] !== depth) continue;
          const rsp = sp * 10;
          for (let k = 0; k < 10; k++) {
            const j = cMove[rc + k] + spMove[rsp + k];
            if (table[j] === 255) { table[j] = nextDepth; done++; }
          }
        }
      }
    } else {
      let idx = 0;
      for (let c = 0; c < nC; c++) {
        const rc = c * 10;
        for (let sp = 0; sp < nSP; sp++, idx++) {
          if (table[idx] !== 255) continue;
          const rsp = sp * 10;
          for (let k = 0; k < 10; k++) {
            if (table[cMove[rc + k] + spMove[rsp + k]] === depth) { table[idx] = nextDepth; done++; break; }
          }
        }
      }
    }
  }
  return table;
}

function buildExactPhase2() {
  // Corners with parity and the two edge permutations uniquely name a G1 cube.
  const mask = (1 << 19) - 1;
  const corners = new Uint32Array(mask + 1), edges = new Uint32Array(mask + 1);
  const queue = new Uint32Array(mask + 1);
  function slot(c, e) {
    const hash = Math.imul(c, 0x9e3779b1) ^ Math.imul(e, 0x85ebca77);
    let i = (hash ^ (hash >>> 16)) & mask;
    while (corners[i] && ((corners[i] >>> 3) !== c || edges[i] !== e)) i = (i + 1) & mask;
    return i;
  }
  let length = 0;
  function insert(c, e, depth) {
    const i = slot(c, e);
    if (corners[i]) return;
    if (length === mask) throw new Error('Phase two exact table is full');
    corners[i] = (c << 3) | (depth + 1);
    edges[i] = e;
    queue[length++] = i;
  }
  insert(0, 0, 0);
  for (let head = 0; head < length; head++) {
    const i = queue[head];
    const depth = corners[i] & 7;
    if (depth === 7) break;
    const c = corners[i] >>> 4, p = (corners[i] >>> 3) & 1;
    const e = (edges[i] / 24) | 0, s = edges[i] % 24;
    for (const m of MOVES2) {
      insert(T.URFtoDLF[c * 18 + m] * 2 + PARITY_MOVE[p][m],
        T.URtoDF[e * 18 + m] * 24 + T.FRtoBR[s * 18 + m], depth);
    }
  }
  T.distance2 = (c, e) => {
    const entry = corners[slot(c, e)];
    return entry ? (entry & 7) - 1 : 7;
  };
  const downhill = new Uint16Array(mask + 1);
  for (let head = 1; head < length; head++) {
    const i = queue[head];
    const entry = corners[i], depth = (entry & 7) - 1;
    const c = entry >>> 4, p = (entry >>> 3) & 1;
    const e = (edges[i] / 24) | 0, s = edges[i] % 24;
    for (let k = 0; k < MOVES2.length; k++) {
      const m = MOVES2[k];
      const parity = PARITY_MOVE[p][m];
      const child = slot(T.URFtoDLF[c * 18 + m] * 2 + parity,
        T.URtoDF[e * 18 + m] * 24 + T.FRtoBR[s * 18 + m]);
      if ((corners[child] & 7) === depth) downhill[i] |= 1 << k;
    }
  }
  T.exactDownhill = (c, e, d) => {
    const i = slot(c, e);
    return (corners[i] & 7) === d + 1 ? downhill[i] : 1023;
  };
  function downhillProjection(distance, moves) {
    const mask = new Uint16Array(distance.length);
    for (let i = 0; i < distance.length; i++) {
      const value = distance[i];
      const parity = i & 1, coord = (i / 48) | 0, slice = (i >>> 1) % 24;
      for (let k = 0; k < MOVES2.length; k++) {
        const m = MOVES2[k];
        const next = (moves[coord * 18 + m] * 24 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
        if (distance[next] < value) mask[i] |= 1 << k;
      }
    }
    return mask;
  }
  T.cornerDownhill = downhillProjection(T.sliceURFtoDLFParity, T.URFtoDLF);
  T.edgeDownhill = downhillProjection(T.sliceURtoDFParity, T.URtoDF);
}

/** Builds every table once. */
export function initTables() {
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
  const qA = new Uint32Array(320000), qB = new Uint32Array(320000);
  T.sliceTwist = pairPruning(N_TWIST, N_SLICE1, T.twist, T.slice, qA, qB);
  T.sliceFlip = pairPruning(N_FLIP, N_SLICE1, T.flip, T.slice, qA, qB);
  T.sliceURFtoDLFParity = phase2Pruning(T.URFtoDLF, qA, qB);
  T.sliceURtoDFParity = phase2Pruning(T.URtoDF, qA, qB);
  const flipSym = buildGroup();
  T.twistFlip = twistFlipSymPruning(flipSym, qA, qB);
  buildExactPhase2();
  T.ready = true;
}

// ---------------------------------------------------------------- the search

/**
 * The shortest solution of `cube` the search finds: phase 1 by iterative deepening to the subgroup <U, D, R2, F2, L2,
 * B2>, then for each phase-1 solution phase 2 inside the moves left. With `first` it stops at its first solution (as
 * cubejs's solve does); otherwise it goes on for shorter ones until `nodes` are spent. {moves, nodes}; moves null when
 * none fits maxLength.
 */
export function searchCoordinates(cube) {
  return Uint32Array.of(subgroupStart(cube), COORD.FRtoBR.get(cube), cornerParity(cube),
    COORD.URFtoDLF.get(cube), COORD.URtoUL.get(cube), COORD.UBtoDF.get(cube));
}

export function extendCoordinates(root, moves, code, out) {
  let slice = root[1], parity = root[2], corner = root[3], up = root[4], down = root[5];
  const sr = T.FRtoBR, cp = T.URFtoDLF, u = T.URtoUL, d = T.UBtoDF;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    slice = sr[slice * 18 + m];
    parity = PARITY_MOVE[parity][m];
    corner = cp[corner * 18 + m];
    up = u[up * 18 + m];
    down = d[down * 18 + m];
  }
  out[0] = code;
  out[1] = slice;
  out[2] = parity;
  out[3] = corner;
  out[4] = up;
  out[5] = down;
  return out;
}


// Project the premove permutation coordinates into P * cube once a screen
// accepts it. Both leading-quarter-turn variants share these fixed maps.
export function leftCoordinates(cube) {
  function transform(coord, size, name) {
    const map = new Uint16Array(size);
    const source = new Cube();
    const product = { cp: new Int16Array(8), ep: new Int16Array(12) };
    const input = cube[name], sourcePermutation = source[name], destination = product[name];
    for (let index = 0; index < size; index++) {
      coord.set(source, index);
      for (let i = 0; i < input.length; i++) destination[i] = sourcePermutation[input[i]];
      map[index] = coord.get(product);
    }
    return map;
  }
  const corners = transform(COORD.URFtoDLF, N_URFtoDLF, 'cp');
  const slice = transform(COORD.FRtoBR, N_FRtoBR, 'ep');
  const up = transform(COORD.URtoUL, N_URtoUL, 'ep');
  const down = transform(COORD.UBtoDF, N_UBtoDF, 'ep');
  const caches = Array.from({ length: 2 }, () => {
    const downPath = new Uint16Array(9);
    downPath[0] = COORD.UBtoDF.get(new Cube());
    return {
      cornerPath: new Uint16Array(9), slicePath: new Uint16Array(9),
      upPath: new Uint16Array(9), downPath, previous: new Int8Array(8).fill(-1),
    };
  });
  const cornerMoves = T.URFtoDLF, sliceMoves = T.FRtoBR;
  const upMoves = T.URtoUL, downMoves = T.UBtoDF;
  const inputParity = cornerParity(cube);
  return (word, code, out, invertedFirst = false) => {
    const { cornerPath, slicePath, upPath, downPath, previous } = caches[Number(invertedFirst)];
    let changed = false, parity = inputParity;
    for (let depth = 0; depth < word.length; depth++) {
      const move = word[depth] + (depth === 0 && invertedFirst ? 2 : 0);
      parity ^= Number(move % 3 !== 1);
      changed ||= previous[depth] !== move;
      if (!changed) continue;
      previous[depth] = move;
      cornerPath[depth + 1] = cornerMoves[cornerPath[depth] * 18 + move];
      slicePath[depth + 1] = sliceMoves[slicePath[depth] * 18 + move];
      upPath[depth + 1] = upMoves[upPath[depth] * 18 + move];
      downPath[depth + 1] = downMoves[downPath[depth] * 18 + move];
    }
    previous[word.length] = -1;
    const length = word.length;
    out[0] = code;
    out[1] = slice[slicePath[length]];
    out[2] = parity;
    out[3] = corners[cornerPath[length]];
    out[4] = up[upPath[length]];
    out[5] = down[downPath[length]];
    return out;
  };
}

export function solve(cube, options) {
  initTables();
  return solveCoordinates(searchCoordinates(cube), options);
}

let sharedCoordinateSolver;
export function solveCoordinates(root, options) {
  sharedCoordinateSolver ??= createCoordinateSolver();
  return sharedCoordinateSolver(root, options);
}

function createCoordinateSolver() {
  let group0, frtobr0, parity0, urftodlf0, urtoul0, ubtodf0;
  let maxLength, nodes, first, stopLength, layer, acceptCandidate, alternateRoot, maxPhase1, groupLimit;
  let best, bestLen, spent, stop;
  const path = new Int8Array(64);
  const cpMoves = T.URFtoDLF, epMoves = T.URtoDF, sliceOrderMoves = T.FRtoBR;
  const epBound = T.sliceURtoDFParity, cpBound = T.sliceURFtoDLFParity, exact2 = T.distance2;
  const epDown = T.edgeDownhill, cpDown = T.cornerDownhill, exactDown = T.exactDownhill;
  function dist2(urtodf, urftodlf, frtobr, parity, deep = false) {
    const e = N_SLICE2 * urtodf + frtobr;
    const base = Math.max(epBound[e * 2 + parity], cpBound[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);
    return base > 6 || deep ? base : exact2(urftodlf * 2 + parity, e);
  }

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    let next = NEXT2_BITS[last];
    const er = (24 * urtodf + frtobr) * 2 + parity, cr = (24 * urftodlf + frtobr) * 2 + parity;
    if (epBound[er] === togo) next &= epDown[er];
    if (cpBound[cr] === togo) next &= cpDown[cr];
    if (togo <= 6 && next) next &= exactDown(urftodlf * 2 + parity, er >>> 1, togo);
    const e = urtodf * 18, c = urftodlf * 18, s = frtobr * 18, p = PARITY_MOVE[parity];
    const remaining = togo - 1;
    while (next) {
      const bit = next & -next;
      next ^= bit;
      const k = 31 - Math.clz32(bit);
      if (++spent > nodes) { stop = true; return false; }
      const m = MOVES2[k];
      const a = epMoves[e + m], b = cpMoves[c + m], x = sliceOrderMoves[s + m], y = p[m];
      if (remaining === 0) {
        if ((a | b | x | y) !== 0) continue;
        path[depth] = m;
        return true;
      }
      const lower = dist2(a, b, x, y, remaining >= 7);
      if (lower > remaining) {
        if (lower > togo) next &= ~PHASE2_FACE_BITS[k];
        continue;
      }
      path[depth] = m;
      if (phase2(depth + 1, remaining, a, b, x, y, m)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1,variant=0) {
    let urftodlf = variant ? alternateRoot[3] : urftodlf0;
    let frtobr = variant ? alternateRoot[1] : frtobr0;
    let parity = variant ? alternateRoot[2] : parity0;
    let urtoul = variant ? alternateRoot[4] : urtoul0;
    let ubtodf = variant ? alternateRoot[5] : ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? NO_MOVE : path[d1 - 1];
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (++spent > nodes) { stop = true; return; }
      if (d2 === 0 || phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        const limit = acceptCandidate?.(best, variant);
        bestLen = typeof limit === 'number' ? Math.min(maxLength + 1, limit + 1) : d1 + d2;
        if (first || best.length <= stopLength) stop = true;
        return;
      }
      if (stop) return;
    }
  }


  const groupMoves = T.groupMoves, twistJump = T.twistJump, distances = T.groupDistance;
  const frames = T.frameMove, compose = T.composeFrame;
  function phase1(depth, togo, code, last) {
    if (togo === 0) {
      if ((code >>> 4) !== 0) return;
      if (depth === 0 || !IN_MOVES2[path[depth - 1]]) {
        startPhase2(depth);
        if(alternateRoot && !stop) startPhase2(depth,1);
      }
      return;
    }
    const next = NEXT1[last];
    const skip = SKIP_FACE[last];
    const frame = code & 15, index = code >>> 4;
    const row = ((index / N_TWIST) | 0) * 18, twist = (index % N_TWIST) * 18;
    const remaining = togo - 1;
    const bound = remaining <= groupLimit ? remaining * 18 : 255;
    const siblingBound = togo <= groupLimit ? togo * 18 : 255;
    for (let k = 0; k < next.length; k++) {
      if (++spent > nodes) { stop = true; return; }
      const m = next[k];
      const mapped = frames[frame * 18 + m];
      const choice = groupMoves[row + mapped], sym = choice & 15;
      const i = (choice >>> 4) + twistJump[(twist + mapped) * 16 + sym];
      const value = distances[i];
      if (value > bound) {
        // All three powers of a face are mutual neighbours in the move graph.
        if (value > siblingBound) k = skip[k];
        continue;
      }
      path[depth] = m;
      phase1(depth + 1, remaining, (i << 4) | compose[sym * 16 + frame], m);
      if (stop) return;
    }
  }

  return (root, options = {}) => {
    ({maxLength=22,nodes=Infinity,first=false,stopLength=0,layer=null,acceptCandidate,alternateRoot=null,maxPhase1=Infinity}=options);
    [group0,frtobr0,parity0,urftodlf0,urtoul0,ubtodf0]=root;
    best=null;
    bestLen=maxLength+1;
    spent=0;
    stop=false;
    groupLimit=T.groupLimit;
  const lower = Math.min(subgroupDistance(group0), groupLimit + 1);
  const lastLayer = layer ?? Math.min(maxLength,maxPhase1);
  for (let d1 = Math.max(lower, layer ?? 0); d1 <= lastLayer && d1 < bestLen && !stop; d1++) {
    phase1(0, d1, group0, NO_MOVE);
  }
  return { moves: best, nodes: Math.min(spent, nodes), complete: !stop };
}
}

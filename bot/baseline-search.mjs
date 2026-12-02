// The original baseline search with its move order and accounting preserved.
import { COORD, tableData } from './twophase.mjs';
const T = tableData();
const GROUP_LIMIT = 8;

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

const N_FLIP = 2048;
const N_SLICE1 = 495;
const N_SLICE2 = 24;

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

export function solveBaseline(cube, { maxLength = 22, nodes = Infinity, first = false, maxPhase2 = 10, widePruning = false, stopLength = 0 } = {}) {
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
  let stop = false;

  const flipMoves = T.flip, twistMoves = T.twist, sliceMoves = T.slice;
  const flBound = T.sliceFlip, twBound = T.sliceTwist, tfBound = T.twistFlip;
  const epMoves = T.URtoDF, cpMoves = T.URFtoDLF, sliceOrder = T.FRtoBR;
  const epBound = T.sliceURtoDFParity, cpBound = T.sliceURFtoDLFParity;
  const upMoves = T.URtoUL, downMoves = T.UBtoDF, merge = T.merge;
  const dist1 = (flip, twist, slice) => Math.max(flBound[N_SLICE1 * flip + slice], twBound[N_SLICE1 * twist + slice], tfBound[twist * N_FLIP + flip]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(epBound[(N_SLICE2 * urtodf + frtobr) * 2 + parity], cpBound[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    const next = NEXT2[last], remaining = togo - 1;
    const er = urtodf * 18, cr = urftodlf * 18, sr = frtobr * 18;
    const parityMoves = PARITY_MOVE[parity];
    for (let k = 0; k < next.length; k++) {
      if (++spent > nodes) { stop = true; return false; }
      const m = next[k];
      const e = epMoves[er + m], c = cpMoves[cr + m], s = sliceOrder[sr + m], p = parityMoves[m];
      if (dist2(e, c, s, p) > remaining) continue;
      path[depth] = m;
      if (!remaining || phase2(depth + 1, remaining, e, c, s, p, (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = cpMoves[urftodlf * 18 + m];
      frtobr = sliceOrder[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = upMoves[urtoul * 18 + m];
      ubtodf = downMoves[ubtodf * 18 + m];
    }
    const urtodf = merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d2 <= maxPhase2 && d1 + d2 < bestLen; d2++) {
      if (++spent > nodes) { stop = true; return; }
      if (!d2 || phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first || best.length <= stopLength) stop = true;
        return;
      }
      if (stop) return;
    }
  }


  const group = T.group, twistSym = T.twistSym, layers = T.baselineLayers;
  function jointBound(f, t, s, d) {
    const code = group[f * N_SLICE1 + s];
    const i = (code >>> 4) + twistSym[t * 16 + (code & 15)];
    const h = i ^ (i >>> 15);
    const first = d < 8 ? h & (d === 6 ? 2097151 : 16777215) : i;
    if (layers[d][first >>> 5] & (1 << (first & 31))) return d;
    if (d < GROUP_LIMIT) {
      const next = d === 6 ? h & 16777215 : i;
      if (!(layers[d + 1][next >>> 5] & (1 << (next & 31)))) return d + 2;
    }
    return d + 1;
  }
  function phase1(depth, togo, flip, twist, slice, last) {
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
      const f = flipMoves[flipRow + m], t = twistMoves[twistRow + m], s = sliceMoves[sliceRow + m];
      let h = remaining >= 7 && remaining <= GROUP_LIMIT ? jointBound(f, t, s, remaining) : 0;
      if (remaining !== GROUP_LIMIT && h <= remaining) {
        h = twBound[N_SLICE1 * t + s];
        if (h <= remaining) h = flBound[N_SLICE1 * f + s];
        if (h <= remaining) h = tfBound[t * N_FLIP + f];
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
  return { moves: best, nodes: Math.min(spent, nodes) };
}

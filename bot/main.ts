import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName, rotate, inverse } from './cube.mjs';
import { extendCoordinates, greedyToSubgroup, initBaselineBounds, initTables, screenPrefixes, searchCoordinates, solveCoordinates, screenPremoves, subgroupDistance, leftCoordinates, extendGroupNine } from './twophase.mjs';

import { solveBaseline } from './baseline-search.mjs';

function simplify(moves) {
  const stack = [];
  for (const move of moves) {
    const face = (move / 3) | 0;
    const axis = face % 3;
    let pair = stack.at(-1);
    if (pair?.axis !== axis) {
      pair = { axis, powers: [0, 0] };
      stack.push(pair);
    }
    const side = face < 3 ? 0 : 1;
    pair.powers[side] = (pair.powers[side] + move % 3 + 1) & 3;
    if (!(pair.powers[0] || pair.powers[1])) stack.pop();
  }
  return stack.flatMap(({axis, powers}) => powers.flatMap((power, side) =>
    power ? [(axis + 3 * side) * 3 + power - 1] : []));
}

function simplifyBaseline(moves) {
  moves = moves.slice();
  for (let i = 0; i + 1 < moves.length;) {
    const a = (moves[i] / 3) | 0, b = (moves[i+1] / 3) | 0;
    if (a === b) {
      const power = (moves[i] % 3 + moves[i+1] % 3 + 2) % 4;
      moves.splice(i, 2, ...(power ? [a * 3 + power - 1] : []));
      i = Math.max(0, i - 2);
    } else if (a === b + 3) {
      [moves[i], moves[i+1]] = [moves[i+1], moves[i]];
      i = Math.max(0, i - 2);
    } else i++;
  }
  return moves;
}

const BASELINE_BUDGET = 250_000_000;
const SET_BUDGET = 279_000_000;
const ROUND2_BUDGET = 312_000_000;
let activeBudget = SET_BUDGET;
const RECOVERY_PLAN_END = 284_000_000;
const PRE_MOVES = [3, 5, 6, 8, 12, 14, 15, 17];
const ROTATIONS = [[0,1,2,3,4,5], [1,2,0,4,5,3], [2,0,1,5,3,4]];
const input = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function accepts(a, b) {
  const from = (a / 3) | 0, to = (b / 3) | 0;
  return from !== to && to !== from - 3;
}

const singleMoves = PRE_MOVES.map(m => [m]);
const doubleMoves = PRE_MOVES.flatMap(a => PRE_MOVES.filter(b => accepts(a, b)).map(b => [a, b]));
const tripleMoves = PRE_MOVES.flatMap(a =>
  Array.from({ length: 18 }, (_, b) => b)
    .filter(b => accepts(a, b))
    .flatMap(b => PRE_MOVES.filter(c => accepts(b, c)).map(c => [a, b, c]))
);
let setSpent = 0;

function prepare(id) {
  const cube = Cube.fromFacelets(readFileSync(join(input, id, 'cube.txt'), 'utf8').trim());
  if (!cube) throw new Error(id + '/cube.txt names no cube');
  const views = [cube, inverse(cube)].flatMap((state, direction) => ROTATIONS.map(rotation => ({
    cube: rotate(state, rotation),
    direction,
    unmap: rotation.map((_, f) => rotation.indexOf(f)),
  })));
  const roots = views.map(view => searchCoordinates(view.cube));
  const left = views.map(() => null);
  const leftRoot = new Uint32Array(6);
  const alternateLeftRoot = new Uint32Array(6);
  let best = null;

  function record(view, moves) {
    moves = moves.map(m => view.unmap[(m / 3) | 0] * 3 + m % 3);
    if (view.direction) moves = moves.reverse().map(m => ((m / 3) | 0) * 3 + 2 - m % 3);
    if (!cube.clone().apply(moves).isSolved()) throw new Error('Search returned an invalid solution for ' + id);
    if (!best || moves.length < best.length) best = moves;
  }

  function baselineSearch(view, premoves, budget, fallback = false, target = 16) {
    budget = Math.min(budget, BASELINE_BUDGET - setSpent);
    if (budget <= 0 || (best && best.length <= 14)) return;
    const state = premoves.length === 0 ? view.cube
      : new Cube().apply(premoves).cornerMultiply(view.cube).edgeMultiply(view.cube);
    const result = solveBaseline(state, {
      maxLength: fallback ? 30 : best ? best.length - Math.max(1, premoves.length) : 24,
      nodes: budget, maxPhase2: fallback ? 18 : 10, first: fallback,
      widePruning: premoves.length >= 3, stopLength: Math.max(0, target - premoves.length),
    });
    setSpent += result.nodes;
    if (result.moves) record(view, simplifyBaseline([...result.moves, ...premoves]));
  }

  function search(view, preMoves, budget, target = 16, layer = null) {
    budget = Math.min(budget, activeBudget - setSpent);
    if (budget <= 0 || (best && best.length <= 14)) return 0;
    const root = preMoves.length === 0 ? roots[views.indexOf(view)] : searchCoordinates(
      new Cube().apply(preMoves).cornerMultiply(view.cube).edgeMultiply(view.cube));
    const result = solveCoordinates(root, {
      maxLength: best.length - Math.max(1, preMoves.length),
      nodes: budget, layer,
      stopLength: Math.max(0, target - preMoves.length),
      acceptCandidate: moves => record(view, simplify([...moves, ...preMoves])),
    });
    setSpent += result.nodes;
    return result.nodes;
  }

  return {
    id,
    get length() { return best?.length ?? Infinity; },
    seedBaseline() {
      for (let i = 0; i < views.length; i++) {
        if (i === views.length - 1 && !best) baselineSearch(views[0], [], 3_000_000, true);
        else baselineSearch(views[i], [], 3_000_000);
        if (best && best.length <= 16) break;
      }
      if (!best) throw new Error('No baseline solution for ' + id);
    },
    improveBaseline(prefixes, attemptBudget, passBudget, target) {
      const end = Math.min(BASELINE_BUDGET, setSpent + passBudget);
      for (const view of views) for (const premoves of prefixes) {
        if (best.length <= target || setSpent >= end) return;
        baselineSearch(view, premoves, Math.min(attemptBudget, end - setSpent), false, target);
      }
    },
    direct(passBudget) {
      const end = Math.min(SET_BUDGET, setSpent + passBudget);
      const room = views.map(() => Math.floor((end - setSpent) / views.length));
      for (let d1 = 0; d1 < best.length && setSpent < end && room.some(n => n > 0); d1++) {
        for (let i = 0; i < views.length && d1 < best.length && setSpent < end; i++) {
          room[i] -= search(views[i], [], Math.min(room[i], end - setSpent), 16, d1);
        }
      }
    },
    improveRecovered(prefixes, attemptBudget, end, target) {
      for (let i = 0; i < views.length; i++) {
        const view = views[i];
        const viewEnd = setSpent + Math.ceil((end - setSpent) / (views.length - i));
        for (const premoves of prefixes) {
          if (best.length <= target || setSpent >= end) return;
          if (setSpent >= viewEnd) break;
          search(view, premoves, Math.min(attemptBudget, viewEnd - setSpent), target);
        }
      }
    },
    screen(depth, radius, attemptBudget, passBudget, target, greedy = false) {
      const end = Math.min(SET_BUDGET, setSpent + passBudget);
      const descent = [];
      const scratch = new Uint32Array(6);
      for (let i = 0; i < views.length; i++) {
        if (best.length <= target || setSpent >= end) return;
        const view = views[i];
        const viewBudget = Math.ceil((end - setSpent) / (views.length - i));
        setSpent += screenPrefixes(view.cube, depth, radius, viewBudget, (prefix, code, room) => {
          let spent = 0;
          let front = prefix;
          if (greedy) {
            const probe = greedyToSubgroup(code, room, descent);
            spent = probe.spent;
            if (!probe.reached) return { spent, done: false };
            front = [...prefix, ...descent];
          }
          const maxLength = best.length - front.length - 1;
          if (room > spent && maxLength >= 0) {
            const result = solveCoordinates(extendCoordinates(roots[i], front, greedy ? 0 : code, scratch), {
              maxLength, nodes: Math.min(attemptBudget, room - spent), layer: greedy ? 0 : null,
              stopLength: Math.max(0, target - front.length),
              acceptCandidate: moves => record(view, simplify([...front, ...moves])),
            });
            spent += result.nodes;
          }
          return { spent, done: best.length <= target };
        });
      }
    },
    leftScreen(depth, radius, attemptBudget, passBudget, allowTie = false, stopAfterGain = false) {
      const target = stopAfterGain ? Math.max(16, best.length - 1) : 16;
      const end = Math.min(activeBudget, setSpent + passBudget);
      for (let i = 0; i < views.length && setSpent < end && best.length > target; i++) {
        const view = views[i];
        left[i] ??= leftCoordinates(view.cube);
        const viewBudget = Math.ceil((end - setSpent) / (views.length - i));
        setSpent += screenPremoves(view.cube, depth, radius, viewBudget, (premoves, code, room) => {
          const root = left[i](premoves, code, leftRoot);
          const alternateRoot = left[i](premoves, code, alternateLeftRoot, true);
          const result = solveCoordinates(root, {
            maxLength: best.length - depth - 1 + Number(allowTie),
            nodes: Math.min(attemptBudget, room),
            layer: radius >= 9 ? null : subgroupDistance(code),
            maxPhase1: radius,
            alternateRoot,
            acceptCandidate: (moves, variant) => {
              const suffix = Array.from(premoves);
              if (variant) suffix[0] += 2;
              record(view, simplify([...moves, ...suffix]));
              return best.length - depth - 1 + Number(allowTie);
            },
          });
          return { spent: result.nodes, done: best.length <= target };
        });
      }
    },
    residualProbe(passBudget) {
      const viewIndex = 5;
      const view = views[viewIndex];
      left[viewIndex] ??= leftCoordinates(view.cube);
      const before = best.length;
      const budget = Math.min(passBudget, activeBudget - setSpent);
      let probes = 0;
      const spent = screenPremoves(view.cube, 6, 7, budget, (premoves, code, room) => {
        probes++;
        const root = left[viewIndex](premoves, code, leftRoot);
        const alternateRoot = left[viewIndex](premoves, code, alternateLeftRoot, true);
        const result = solveCoordinates(root, {
          maxLength: best.length - 7,
          nodes: Math.min(1000, room),
          layer: 9,
          alternateRoot,
          first: true,
          acceptCandidate: (moves, variant) => {
            const suffix = Array.from(premoves);
            if (variant) suffix[0] += 2;
            record(view, simplify([...moves, ...suffix]));
          },
        });
        return { spent: result.nodes, done: best.length < before };
      });
      setSpent += spent;
      console.error('Residual probe', id, before, best.length, spent, probes);
    },
    answer() { return best.map(moveName).join(' ') + '\n'; },
    save() {
      mkdirSync(join(output, id), { recursive: true });
      writeFileSync(join(output, id, 'solution.txt'), this.answer());
    },
  };
}

// Rank by the expected gain from one fewer move over the three possible par values.
function marginal(length) {
  let gain = 0;
  for (let par = 14; par <= 16; par++) {
    gain += Math.min(1, par / (length - 1)) ** 2 - Math.min(1, par / length) ** 2;
  }
  return gain;
}

initTables();
initBaselineBounds();
const jobs = readdirSync(input).sort().map(prepare);
for (const job of jobs) job.seedBaseline();
const priority = () => jobs.slice().sort((a, b) => marginal(b.length) - marginal(a.length));
for (const job of priority()) job.improveBaseline(singleMoves, 100_000, 4_800_000, 16);
for (const job of priority()) {
  if (job.length >= 19) job.improveBaseline(tripleMoves, 5_000, 15_000_000, 17);
}
for (const job of priority()) {
  if (job.length > 16) job.improveBaseline(doubleMoves, 25_000, 6_000_000, 16);
}
for (const job of priority()) job.improveBaseline(tripleMoves, 7_000, 3_000_000, 14);
const floor = jobs.map(job => job.length);
const digest = createHash('sha256');
for (const job of jobs) digest.update(job.answer());
console.error('Baseline floor:', setSpent, floor.join(','), digest.digest('hex'));

const hard = () => jobs.filter(job => job.length >= 18).sort((a, b) => b.length - a.length);
for (const job of priority()) if (job.length >= 17) job.direct(115_000);
for (const job of hard()) job.screen(6, 8, 220, 225_000, 17, true);
const doubleEnd = Math.min(SET_BUDGET, setSpent + Math.floor((RECOVERY_PLAN_END - setSpent) / 5));
for (const job of priority()) if (job.length >= 17) {
  job.improveRecovered(doubleMoves, 20_000, Math.min(doubleEnd, setSpent + 1_650_000), 16);
}
const tripleEnd = Math.min(SET_BUDGET, setSpent + Math.floor(0.85 * (RECOVERY_PLAN_END - setSpent)));
for (const job of priority()) if (job.length >= 17) {
  job.improveRecovered(tripleMoves, 4_800, Math.min(tripleEnd, setSpent + 3_600_000), 16);
}
for (const job of hard()) job.screen(4, 8, 900, 390_000, 17);
for (const job of hard()) job.screen(5, 8, 750, 540_000, 17);
for (const job of priority()) if (job.length >= 17) {
  job.improveRecovered(singleMoves, 30_000, Math.min(SET_BUDGET, setSpent + 600_000), 16);
}
const strongFloor = jobs.map(job => job.length);
console.error('Round-one floor', setSpent, strongFloor.join(','));
activeBudget = ROUND2_BUDGET;
for (const job of priority()) {
  if (job.length > 16) job.leftScreen(4, 8, 2300, 5_000_000);
}
for (const job of hard()) job.leftScreen(5, 8, 1800, 7_200_000);
for (const job of priority()) {
  if (job.length === 17) job.leftScreen(5, 8, 1600, 5_400_000);
}

// Amortize the deeper table over a small residual pool. Nineteen-move
// incumbents can improve because every generator scramble has at most 18 turns.
const deeper = hard();
if (deeper.length > 0 && deeper.length <= 6) {
  activeBudget = 330_000_000;
  extendGroupNine();
  const shortEnd = setSpent + Math.floor((activeBudget - setSpent) * 0.4);
  for (const job of deeper) {
    if (setSpent >= shortEnd) break;
    job.leftScreen(3, 10, 4500, Math.min(4_200_000, shortEnd - setSpent), true, true);
  }
  const targets = deeper.filter(job => job.length >= 18 && (deeper.length <= 2 || job.length >= 19));
  const deepEnd = setSpent + Math.floor((activeBudget - setSpent) * 0.75);
  for (let i = 0; i < targets.length; i++) {
    const room = Math.ceil((deepEnd - setSpent) / (targets.length - i));
    targets[i].leftScreen(4, 9, 6000, Math.min(16_000_000, room), true, true);
  }
  for (const job of priority()) {
    if (job.length === 17 && setSpent < activeBudget) {
      job.leftScreen(3, 10, 4500, Math.min(1_500_000, activeBudget - setSpent), true, true);
    }
  }
}
const roundTwoFloor = jobs.map(job => job.length);
const roundTwoDigest = createHash('sha256');
for (const job of jobs) roundTwoDigest.update(job.answer());
console.error('Round-two floor:', setSpent, roundTwoFloor.join(','), roundTwoDigest.digest('hex'));
const residual = hard();
if (residual.length > 0 && residual.length <= 2) {
  activeBudget = setSpent + 12_000_000;
  for (let i = 0; i < residual.length; i++) {
    const room = Math.ceil((activeBudget - setSpent) / (residual.length - i));
    residual[i].residualProbe(room);
  }
}
for (let i = 0; i < jobs.length; i++) {
  const job = jobs[i];
  if (job.length > roundTwoFloor[i]) throw new Error('Round-two floor displaced for ' + job.id);
  job.save();
  console.error(job.id + ': ' + job.length + ' moves');
}
console.error('Counted attempts:', setSpent);

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName, rotate, inverse } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

function simplify(moves) {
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

const SET_BUDGET = 183_000_000;
const PRIMARY_BUDGET = 3_000_000;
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
  let best = null;

  function search(view, preMoves, budget, fallback = false, target = 16) {
    budget = Math.min(budget, SET_BUDGET - setSpent);
    if (budget <= 0 || (best && best.length <= 14)) return;
    const state = preMoves.length === 0
      ? view.cube
      : new Cube().apply(preMoves).cornerMultiply(view.cube).edgeMultiply(view.cube);
    const result = solve(state, {
      maxLength: fallback ? 30 : best ? best.length - Math.max(1, preMoves.length) : 24,
      nodes: budget, maxPhase2: fallback ? 18 : 10, first: fallback,
      widePruning: preMoves.length >= 3,
      stopLength: Math.max(0, target - preMoves.length),
    });
    setSpent += result.nodes;
    if (!result.moves) return;
    let moves = simplify([...result.moves, ...preMoves]);
    moves = moves.map(m => view.unmap[(m / 3) | 0] * 3 + m % 3);
    if (view.direction) moves = moves.reverse().map(m => ((m / 3) | 0) * 3 + 2 - m % 3);
    if (!cube.clone().apply(moves).isSolved()) throw new Error('Search returned an invalid solution');
    if (!best || moves.length < best.length) best = moves;
  }

  return {
    id,
    get length() { return best?.length ?? Infinity; },
    seed() {
      for (let i = 0; i < views.length; i++) {
        if (i === views.length - 1 && !best) search(views[0], [], PRIMARY_BUDGET, true);
        else search(views[i], [], PRIMARY_BUDGET);
        if (best && best.length <= 16) break;
      }
      if (!best) throw new Error('No solution within the fixed search budget for ' + id);
    },
    improve(prefixes, attemptBudget, passBudget, target) {
      const end = Math.min(SET_BUDGET, setSpent + passBudget);
      for (const view of views) for (const preMoves of prefixes) {
        if (best.length <= target || setSpent >= end) return;
        search(view, preMoves, Math.min(attemptBudget, end - setSpent), false, target);
      }
    },
    save() {
      mkdirSync(join(output, id), { recursive: true });
      writeFileSync(join(output, id, 'solution.txt'), best.map(moveName).join(' ') + '\n');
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
const jobs = readdirSync(input).sort().map(prepare);
for (const job of jobs) job.seed();
const priority = () => jobs.slice().sort((a, b) => marginal(b.length) - marginal(a.length));
for (const job of priority()) job.improve(singleMoves, 100_000, 4_800_000, 16);
// Try to reach the generator's maximum scramble length before fine improvements.
for (const job of priority()) {
  if (job.length >= 19) job.improve(tripleMoves, 5_000, 15_000_000, 17);
}
for (const job of priority()) {
  if (job.length > 16) job.improve(doubleMoves, 25_000, 6_000_000, 16);
}
for (const job of priority()) job.improve(tripleMoves, 7_000, 3_000_000, 14);
for (const job of jobs) {
  job.save();
  console.error(job.id + ': ' + job.length + ' moves');
}
console.error('Counted attempts:', setSpent);

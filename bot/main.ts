import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName, rotate, inverse } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

// Fixed work limits per cube: 6 primary views, 48 one-move prefixes,
// and 240 canonical two-move prefixes. Never consult the clock.
const PRIMARY_BUDGET = 5_000_000;
const PRE_BUDGET = 400_000;
const DOUBLE_BUDGET = 60_000;
const TOTAL_BUDGET = 6 * PRIMARY_BUDGET + 48 * PRE_BUDGET + 240 * DOUBLE_BUDGET;
const PRE_MOVES = [3, 5, 6, 8, 12, 14, 15, 17];
const input = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const rotations = [[0,1,2,3,4,5], [1,2,0,4,5,3], [2,0,1,5,3,4]];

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

initTables();
for (const id of readdirSync(input).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(input, id, 'cube.txt'), 'utf8').trim());
  if (!cube) throw new Error(`${id}/cube.txt names no cube`);
  let best = null;
  let spent = 0;
  const views = [];
  for (let direction = 0; direction < 2; direction++) for (const rotation of rotations) {
    views.push({ cube: rotate(direction ? inverse(cube) : cube, rotation), direction,
      unmap: rotation.map((_, f) => rotation.indexOf(f)) });
  }

  function search(view, preMoves, budget, fallback = false) {
    // Every generated instance has par >= 14, so further shortening cannot
    // improve the competition score once we reach this length.
    if (best && best.length <= 14) return;
    budget = Math.min(budget, TOTAL_BUDGET - spent);
    if (budget <= 0) return;
    const state = preMoves.length === 0 ? view.cube : new Cube().apply(preMoves).cornerMultiply(view.cube).edgeMultiply(view.cube);
    const result = solve(state, {
      maxLength: fallback ? 30 : best ? best.length - Math.max(1, preMoves.length) : 24,
      nodes: budget, maxPhase2: fallback ? 18 : 10, first: fallback,
    });
    spent += result.nodes;
    if (!result.moves) return;
    let moves = result.moves.slice();
    // (M C) S = I implies C (S M) = I.
    moves.push(...preMoves);
    moves = simplify(moves);
    moves = moves.map(m => view.unmap[(m / 3) | 0] * 3 + m % 3);
    if (view.direction) moves = moves.reverse().map(m => ((m / 3) | 0) * 3 + 2 - m % 3);
    if (!cube.clone().apply(moves).isSolved()) throw new Error('Search returned an invalid solution');
    if (!best || moves.length < best.length) best = moves;
  }

  for (const view of views) search(view, [], PRIMARY_BUDGET);
  // A bounded rescue search allows a larger phase-two depth if the
  // shorter phase-two searches did not produce an incumbent.
  if (!best) search(views[0], [], PRIMARY_BUDGET, true);
  // Non-subgroup quarter turns on the left diversify phase-one endpoints.
  for (const view of views) for (const m of PRE_MOVES) search(view, [m], PRE_BUDGET);
  for (const view of views) for (const a of PRE_MOVES) for (const b of PRE_MOVES) {
    const fa = (a / 3) | 0, fb = (b / 3) | 0;
    if (fa !== fb && fb !== fa - 3) search(view, [a, b], DOUBLE_BUDGET);
  }
  if (!best) throw new Error('No solution within fixed search budget');
  mkdirSync(join(output, id), { recursive: true });
  writeFileSync(join(output, id, 'solution.txt'), best.map(moveName).join(' ') + '\n');
  console.error(`${id}: ${best.length} moves, ${spent} nodes`);
}

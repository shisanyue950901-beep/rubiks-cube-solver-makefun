import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';
import { inverse, normalize, rotate, unmap } from './views.mjs';

const input = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const sideQuarters = [3, 5, 6, 8, 12, 14, 15, 17];
initTables();
for (const id of readdirSync(input).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(input, id, 'cube.txt'), 'utf8').trim());
  if (!cube) throw new Error('Invalid cube: ' + id);
  let best = solve(cube, { maxLength: 22, first: true, nodes: 2000000 }).moves;
  if (!best) best = solve(cube, { maxLength: 24, first: true, nodes: 2000000 }).moves;
  if (!best) throw new Error('Initial solution budget exhausted: ' + id);
  const inv = inverse(cube);
  const views = Array.from({ length: 6 }, (_, v) => rotate(v < 3 ? cube : inv, v % 3));

  // Each call has a fixed candidate-move budget. Prefixing the state with P
  // gives C*S*P = identity when (P*C)*S = identity, so append P to its answer.
  function improve(view, prefix, nodes) {
    if (best.length <= 14) return; // Every instance's par is at least 14.
    const start = prefix.length
      ? new Cube().apply(prefix).cornerMultiply(views[view]).edgeMultiply(views[view])
      : views[view];
    // Allow a tie before normalization: a phase-2 half turn can merge with P.
    const maxLength = best.length - prefix.length - (prefix.length ? 0 : 1);
    const result = solve(start, { maxLength, nodes });
    if (result.moves) {
      const candidate = normalize(unmap([...result.moves, ...prefix], view % 3, view >= 3));
      if (candidate.length < best.length) best = candidate;
    }
  }

  for (let v = 0; v < 6; v++) improve(v, [], 1000000);
  for (let v = 0; v < 6; v++) for (const a of sideQuarters) improve(v, [a], 250000);
  for (let v = 0; v < 6; v++) for (const a of sideQuarters) for (let b = 0; b < 18; b++) {
    const f = (a / 3) | 0, g = (b / 3) | 0;
    if (g !== f && g !== f - 3) improve(v, [a, b], 10000);
  }
  if (!cube.clone().apply(best).isSolved()) throw new Error('Internal verification failed: ' + id);
  mkdirSync(join(output, id), { recursive: true });
  writeFileSync(join(output, id, 'solution.txt'), best.map(moveName).join(' ') + '\n');
  console.error(id, best.length);
}

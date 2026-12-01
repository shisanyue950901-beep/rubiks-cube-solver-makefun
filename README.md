Run `node main.ts` with Node 22.18 or later. The repository-root entry point loads `bot/main.ts`.

`MAKEFUN_INPUT_DIR` defaults to `/input`; `MAKEFUN_OUTPUT_DIR` defaults to `/output`.
Each input subdirectory must contain `cube.txt`. Each output subdirectory receives `solution.txt`.
No dependencies, installation, network, or writable repository are required.

Search work is bounded by candidate-move counts. The solver uses three cube orientations, their inverses,
and one- and two-move prefixes. Four compressed pruning assets contain only generic cube distances.
Attribution and upstream MIT notices are in `bot/NOTICE`; see `LICENSE`.

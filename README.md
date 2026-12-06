# Rubik's Cube solver

A fast Rubik's Cube solver for [make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) ($150 in USDC).

## What it does

`main.ts` (Node 22, no dependencies) answers a set of 10 scrambled cubes.
It reads `/input/<id>/cube.txt` — a 54-letter facelet string in Kociemba
order — and writes a solving move string to `/output/<id>/solution.txt`,
one move per token in the half-turn metric (`U`, `U2`, `U'` each count one).

## How it works

Herbert Kociemba's two-phase algorithm, implemented from scratch:

- **Cubie model** — corners and edges with orientations, facelet strings in
  Kociemba order, whole-cube rotations for three search orientations.
- **Coordinates and tables** — twist (3^7), flip (2^11), subset-permutation
  coordinates for the U/D and middle-slice edges and the U/D corners; move
  tables and BFS pruning tables for both phases, all built at start-up in
  about two seconds. Nothing is shipped as data: every table is computed
  when the program runs.
- **Search** — iterative deepening over the phase-1 depth, phase 2 inside
  the subgroup H, on three orientations of the cube (U/D, R/L, F/B on top)
  and, when the forward search stalls above 18 moves, on the inverse cube,
  keeping the shorter of the two. A child that cannot reach the phase-1
  goal in the remaining moves is counted as a node in its parent instead of
  costing a call of its own, which makes the search about 20% faster.
- **Deterministic** — the search stops on fixed node budgets (30M nodes
  forward and 30M on the inverse cube, per cube; a 480M-node pool bounds a
  whole set), never on the wall clock, so two runs write identical bytes.

## Results

On the kit's practice set: **696,705 / 1,000,000** (mean 19.1 moves; the
house baseline, make.fun's own two-phase 1.0.0, scores 564,967 on the
29 November practice set). On 300 random scrambles of 16–18 moves, same
distribution as the scored set, every cube solved; see the validation
summary in the commit history.

## Run it

```sh
MAKEFUN_INPUT_DIR=path/to/input MAKEFUN_OUTPUT_DIR=path/to/output node main.ts
```

Without those variables it uses `/input` and `/output`, as the grader does.
A set of 10 cubes takes about 19 seconds on one CPU, inside the 60-second
budget.

## License

MIT — see [LICENSE](LICENSE).

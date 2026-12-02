# Nonogram Solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/albar-maker/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/albar-maker/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

https://make.fun/bounty/nonogram-solver-01-run-20261202

A nonogram solver for the [make.fun "Build the best nonogram solver" bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202). One program (`main.ts`, Node 22, builtins only) answers all 10 instances of a set in a single run.

## How it works

- **Exact DP line solver** — forward/backward feasibility tables per row/column, writing every cell all consistent placements agree on. DP tables reuse preallocated scratch buffers (over a million line solves per set).
- **Propagation to a fixed point** with dirty row/column sets, so only lines that changed are re-solved.
- **Single-cell probing at the root** — each unknown cell tried both ways (most-constrained cells first); a value that contradicts is ruled out, cells both trials agree on are forced. Stops early when a pass stops paying off.
- **Depth-first search** — branches on the placements of the most constrained line (fewest consistent placements, counted for every line), with placement probing: every placement is tried with propagation, contradicting placements are dropped, cells all survivors agree on are forced, and the search branches on the already-propagated survivors. Placements are ordered by how well they fit the perpendicular lines' remaining fill-need. When every placement count is huge, it falls back to branching on a single cell (likelier value first).
- **Deterministic, work-budgeted** — all budgets are counted in line solves and search nodes, never wall-clock time, so two runs write byte-identical output. If the budget runs out, the instance is still answered in the required format with a best-effort grid.

## Practice-set score

600,000 / 1,000,000 on the kit's practice set (6 of 10 instances solved: i001–i006), vs 200,000 for the house baseline line-guess 1.0.0. Total run ≈ 22 s of the 60 s budget.

// Nonogram solver, written from scratch for make.fun nonogram-solver-01.
// Approach: exact DP line solver (forward/backward feasibility) + propagation
// to a fixed point, single-cell probing, then depth-first search branching on
// the placements of the most constrained line. All budgets are counted in
// work units (line solves / search nodes), never wall-clock time, so two runs
// on the same input produce byte-identical output.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------- parsing
function parsePuzzle(text) {
  const lines = text.trim().split("\n");
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => (l.trim() === "0" ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

// ---------------------------------------------------------------- line DP
// Solve one line exactly. `line` holds UNKNOWN/FILLED/EMPTY, `clue` the block
// lengths. Writes the forced cells into `out` (same encoding). Returns false
// on contradiction, true otherwise. Uses forward/backward DP tables:
//   fwd[j][i] = first j blocks fit inside prefix [0, i)
//   bwd[j][i] = blocks j..k-1 fit inside suffix [i, L)
function solveLine(line, clue, out, sc) {
  const L = line.length;
  const k = clue.length;
  const prefF = sc.prefF;
  const prefE = sc.prefE;
  for (let i = 0; i < L; i++) {
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  // Prefix sums are read inline below (no closures: this runs >1M times).

  // fwd[j*(L+1)+i]
  const W1 = L + 1;
  const fwd = sc.fwd;
  for (let j = 1; j <= k; j++) fwd[j * W1] = 0; // no block fits in an empty prefix
  for (let i = 0; i <= L; i++) fwd[i] = prefF[i] === 0 ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      // cell i-1 left empty
      if (fwd[base + i - 1] && line[i - 1] !== FILLED) ok = 1;
      // block j-1 ends at i
      const s = i - len;
      if (!ok && s >= 0 && prefE[i] - prefE[s] === 0) {
        if (j === 1) ok = fwd[s] ? 1 : 0;
        else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1]) ok = 1;
      }
      fwd[base + i] = ok;
    }
  }
  if (!fwd[k * W1 + L]) return false;

  // bwd[j*(L+2)+i], i in [0, L]
  const W2 = L + 2;
  const bwd = sc.bwd;
  for (let j = 0; j < k; j++) bwd[j * W2 + L] = 0; // blocks remain, empty suffix
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = prefF[L] - prefF[i] === 0 ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      // cell i left empty
      if (line[i] !== FILLED && bwd[base + i + 1]) ok = 1;
      // block j starts at i
      const e = i + len;
      if (!ok && e <= L && prefE[e] - prefE[i] === 0) {
        if (j === k - 1) ok = bwd[k * W2 + e] ? 1 : 0;
        else if (e < L && line[e] !== FILLED && bwd[next + e + 1]) ok = 1;
      }
      bwd[base + i] = ok;
    }
  }

  const canEmpty = sc.canEmpty;
  canEmpty.fill(0, 0, L);
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] && bwd[j * W2 + c + 1]) { canEmpty[c] = 1; break; }
    }
  }
  const canFill = sc.canFill;
  canFill.fill(0, 0, L);
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (prefE[s + len] - prefE[s] !== 0) continue;
      const left = j === 0 ? !!fwd[s] : s >= 1 && line[s - 1] !== FILLED && !!fwd[j * W1 + s - 1];
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? !!bwd[k * W2 + e] : e < L && line[e] !== FILLED && !!bwd[(j + 1) * W2 + e + 1];
      if (!right) continue;
      for (let c = s; c < e; c++) canFill[c] = 1;
    }
  }
  for (let c = 0; c < L; c++) {
    if (line[c] !== UNKNOWN) { out[c] = line[c]; continue; }
    const f = canFill[c] === 1;
    const e = canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

// Count consistent placements of a line, capped at `cap` (returns cap+1 if
// more). Same recurrence as the forward DP, but counting.
function countPlacements(line, clue, cap, sc) {
  const L = line.length;
  const k = clue.length;
  const prefF = sc.prefF;
  const prefE = sc.prefE;
  for (let i = 0; i < L; i++) {
    prefF[i + 1] = prefF[i] + (line[i] === FILLED ? 1 : 0);
    prefE[i + 1] = prefE[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => prefF[b] - prefF[a] === 0;
  const noEmpty = (a, b) => prefE[b] - prefE[a] === 0;
  const W1 = L + 1;
  const cnt = sc.cnt;
  for (let j = 1; j <= k; j++) cnt[j * W1] = 0; // no block fits in an empty prefix
  for (let i = 0; i <= L; i++) cnt[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let v = 0;
      if (cnt[base + i - 1] > 0 && line[i - 1] !== FILLED) v += cnt[base + i - 1];
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (j === 1) v += cnt[s];
        else if (s >= 1 && line[s - 1] !== FILLED) v += cnt[prev + s - 1];
      }
      cnt[base + i] = v > cap ? cap + 1 : v;
    }
  }
  return cnt[k * W1 + L];
}

// Enumerate all placements of a line consistent with known cells, as arrays
// of FILLED/EMPTY of length L. Stops after `cap` placements.
function enumPlacements(line, clue, cap) {
  const L = line.length;
  const k = clue.length;
  const out = [];
  const cur = new Int8Array(L).fill(EMPTY);
  function rec(j, pos) {
    if (out.length >= cap) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      out.push(Int8Array.from(cur));
      return;
    }
    const len = clue[j];
    // minimum space the remaining blocks need after this one
    let rest = 0;
    for (let t = j + 1; t < k; t++) rest += clue[t] + 1;
    for (let s = pos; s + len + rest <= L; s++) {
      if (s > pos && line[s - 1] === FILLED) break; // separator cell forced filled: no later start works
      let ok = true;
      for (let c = s; c < s + len; c++) if (line[c] === EMPTY) { ok = false; break; }
      // The cell right after a block is a separator (or trailing empty):
      // it must not be filled, or this placement leaves it uncovered.
      const e = s + len;
      if (ok && e < L && line[e] === FILLED) ok = false;
      if (ok) {
        for (let c = s; c < s + len; c++) cur[c] = FILLED;
        const saved = cur[s + len];
        rec(j + 1, s + len + 1);
        for (let c = s; c < s + len; c++) cur[c] = EMPTY;
        cur[s + len] = saved;
      }
      if (line[s] === FILLED) break; // a filled cell must be covered by this block
    }
  }
  rec(0, 0);
  return out;
}

// ---------------------------------------------------------------- solver
class Solver {
  constructor(puzzle, workBudget) {
    this.p = puzzle;
    this.W = puzzle.width;
    this.H = puzzle.height;
    this.work = 0;          // line solves spent
    this.workBudget = workBudget;
    this.nodes = 0;         // search nodes visited
    this.nodeBudget = Math.max(200, Math.floor(workBudget / 40));
    this.outOfBudget = false;
    this.rowBuf = new Int8Array(this.W);
    this.rowOut = new Int8Array(this.W);
    this.colBuf = new Int8Array(this.H);
    this.colOut = new Int8Array(this.H);
    // Reused DP scratch: allocating the DP tables per line solve dominated
    // runtime (over a million line solves per set).
    const maxL = Math.max(this.W, this.H);
    let maxK = 0;
    for (const c of puzzle.rows) maxK = Math.max(maxK, c.length);
    for (const c of puzzle.cols) maxK = Math.max(maxK, c.length);
    this.scratch = {
      prefF: new Int32Array(maxL + 1),
      prefE: new Int32Array(maxL + 1),
      fwd: new Uint8Array((maxK + 1) * (maxL + 1)),
      bwd: new Uint8Array((maxK + 1) * (maxL + 2)),
      canEmpty: new Uint8Array(maxL),
      canFill: new Uint8Array(maxL),
      cnt: new Float64Array((maxK + 1) * (maxL + 1)),
    };
  }



  // Propagate to a fixed point. grid modified in place.
  // Returns "solved" | "stuck" | "contradiction" | "budget".
  propagate(grid, dirtyRows, dirtyCols) {
    const { width: W, height: H, rows, cols } = this.p;
    // Copy: callers reuse dirty sets across children, propagate consumes them.
    const rowDirty = dirtyRows ? dirtyRows.slice() : new Uint8Array(H).fill(1);
    const colDirty = dirtyCols ? dirtyCols.slice() : new Uint8Array(W).fill(1);
    for (let more = true; more;) {
      more = false;
      for (let y = 0; y < H; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unk = 0;
        for (let x = 0; x < W; x++) {
          this.rowBuf[x] = grid[y * W + x];
          if (this.rowBuf[x] === UNKNOWN) unk++;
        }
        if (unk === 0) continue;
        if (++this.work > this.workBudget) { this.outOfBudget = true; return "budget"; }
        if (!solveLine(this.rowBuf, rows[y], this.rowOut, this.scratch)) return "contradiction";
        for (let x = 0; x < W; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            grid[y * W + x] = this.rowOut[x];
            colDirty[x] = 1;
            more = true;
          }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        let unk = 0;
        for (let y = 0; y < H; y++) {
          this.colBuf[y] = grid[y * W + x];
          if (this.colBuf[y] === UNKNOWN) unk++;
        }
        if (unk === 0) continue;
        if (++this.work > this.workBudget) { this.outOfBudget = true; return "budget"; }
        if (!solveLine(this.colBuf, cols[x], this.colOut, this.scratch)) return "contradiction";
        for (let y = 0; y < H; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            grid[y * W + x] = this.colOut[y];
            rowDirty[y] = 1;
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return "stuck";
    return this.verify(grid) ? "solved" : "contradiction";
  }

  verify(grid) {
    const { width: W, height: H, rows, cols } = this.p;
    const clueOf = (get, n) => {
      const out = [];
      let run = 0;
      for (let i = 0; i < n; i++) {
        if (get(i) === FILLED) run++;
        else if (run > 0) { out.push(run); run = 0; }
      }
      if (run > 0) out.push(run);
      return out;
    };
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    for (let y = 0; y < H; y++) if (!same(clueOf((x) => grid[y * W + x], W), rows[y])) return false;
    for (let x = 0; x < W; x++) if (!same(clueOf((y) => grid[y * W + x], H), cols[x])) return false;
    return true;
  }

  unknownCount(grid) {
    let n = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
    return n;
  }

  // Single-cell probing: try each unknown cell both ways with propagation.
  // A value that contradicts is ruled out (the other trial's grid is
  // adopted); cells both trials agree on are forced. `maxTrials` bounds the
  // number of cell trials (deterministic order).
  probe(grid, maxTrials) {
    let trials = 0;
    // Try the most constrained cells first: cells in lines with few
    // unknowns are likeliest to force something. Deterministic order.
    const rowUnk = new Int32Array(this.H);
    const colUnk = new Int32Array(this.W);
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) if (grid[y * this.W + x] === UNKNOWN) { rowUnk[y]++; colUnk[x]++; }
    const cells = [];
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) cells.push(i);
    cells.sort((a, b) => (rowUnk[(a / this.W) | 0] + colUnk[a % this.W]) - (rowUnk[(b / this.W) | 0] + colUnk[b % this.W]) || a - b);
    for (let moved = true; moved;) {
      moved = false;
      const unkBefore = this.unknownCount(grid);
      const trialsBefore = trials;
      for (const cell of cells) {
        if (this.outOfBudget) return "budget";
        if (grid[cell] !== UNKNOWN) continue;
        if (trials >= maxTrials) return "stuck";
        trials++;
        const y = (cell / this.W) | 0;
        const x = cell % this.W;
        let solvedGrid = null;
        let contradictionCount = 0;
        const trialGrids = [];
        for (const v of [FILLED, EMPTY]) {
          const g = grid.slice();
          g[cell] = v;
          const dr = new Uint8Array(this.H);
          const dc = new Uint8Array(this.W);
          dr[y] = 1; dc[x] = 1;
          const st = this.propagate(g, dr, dc);
          if (st === "budget") return "budget";
          if (st === "contradiction") contradictionCount++;
          else if (st === "solved") { solvedGrid = g; break; }
          else trialGrids.push(g);
        }
        if (solvedGrid) { grid.set(solvedGrid); return "solved"; }
        if (contradictionCount === 2) return "contradiction";
        if (contradictionCount === 1) {
          grid.set(trialGrids[0]);
          moved = true;
        } else {
          // Both trials stuck: cells they agree on are forced.
          let changed = false;
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && trialGrids[0][i] !== UNKNOWN && trialGrids[0][i] === trialGrids[1][i]) {
              grid[i] = trialGrids[0][i];
              changed = true;
            }
          }
          if (changed) {
            moved = true;
            const st = this.propagate(grid);
            if (st === "budget") return "budget";
            if (st === "contradiction") return "contradiction";
            if (st === "solved") return "solved";
          }
        }
      }
      // Early stop: a pass that spends many trials for very few fixed cells
      // is not paying off (some puzzles are locally consistent everywhere).
      if (moved) {
        const fixed = unkBefore - this.unknownCount(grid);
        const spent = trials - trialsBefore;
        if (fixed > 0 && fixed < spent / 100) break;
      }
    }
    return this.propagate(grid) === "solved" ? "solved" : "stuck";
  }


  // Pick the branching line: among the lines with the fewest unknown cells,
  // the one with the fewest consistent placements (>1). Placement counting
  // runs only on a handful of candidates: counting every line at every node
  // dominated the runtime.
  pickBranchLine(grid) {
    const { width: W, height: H, rows, cols } = this.p;
    const cands = [];
    for (let y = 0; y < H; y++) {
      let unk = 0;
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) unk++;
      if (unk > 0) cands.push({ isRow: true, index: y, unk });
    }
    for (let x = 0; x < W; x++) {
      let unk = 0;
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) unk++;
      if (unk > 0) cands.push({ isRow: false, index: x, unk });
    }
    if (cands.length === 0) return null;
    cands.sort((a, b) => a.unk - b.unk || (a.isRow === b.isRow ? 0 : a.isRow ? -1 : 1) || a.index - b.index);
    const CAP = 512;
    let best = null;
    // Count placements for every candidate line: the fewest-placement line
    // is often not among the fewest-unknown lines, and counting is cheap
    // with the reused scratch buffers.
    for (const c of cands) {
      let line, clue;
      if (c.isRow) {
        for (let x = 0; x < W; x++) this.rowBuf[x] = grid[c.index * W + x];
        line = this.rowBuf; clue = rows[c.index];
      } else {
        for (let y = 0; y < H; y++) this.colBuf[y] = grid[y * W + c.index];
        line = this.colBuf; clue = cols[c.index];
      }
      const n = countPlacements(line, clue, CAP, this.scratch);
      if (n <= 1) continue;
      if (!best || n < best.count) best = { isRow: c.isRow, index: c.index, count: n };
      if (n === 2) break;
    }
    return best;
  }

  // Dirty sets for a child that just fixed one line: only the perpendicular
  // lines can change. `dr`/`dc` of all zeros means "already propagated".
  childDirty(branch) {
    const dr = new Uint8Array(this.H);
    const dc = new Uint8Array(this.W);
    if (branch.isRow) { dr[branch.index] = 1; dc.fill(1); }
    else { dr.fill(1); dc[branch.index] = 1; }
    return { dr, dc };
  }

  // Order a line's placements by how well they fit the perpendicular
  // lines' remaining needs: a placement is likelier when it fills cells in
  // lines that still need many filled cells, and empties cells in lines
  // that need few. Score = sum of log probabilities (deterministic).
  // Returns the placements sorted best-first (stable on ties).
  scorePlacements(branch, placements, grid) {
    const { W, H, rows, cols } = this.p;
    // Perpendicular lines' remaining fill-need and unknown counts, once.
    const need = new Float64Array(branch.isRow ? W : H);
    const unk = new Float64Array(branch.isRow ? W : H);
    if (branch.isRow) {
      for (let x = 0; x < W; x++) {
        let total = 0, filled = 0, u = 0;
        for (const c of cols[x]) total += c;
        for (let y = 0; y < H; y++) {
          const v = grid[y * W + x];
          if (v === FILLED) filled++;
          else if (v === UNKNOWN) u++;
        }
        need[x] = total - filled;
        unk[x] = u;
      }
    } else {
      for (let y = 0; y < H; y++) {
        let total = 0, filled = 0, u = 0;
        for (const c of rows[y]) total += c;
        for (let x = 0; x < W; x++) {
          const v = grid[y * W + x];
          if (v === FILLED) filled++;
          else if (v === UNKNOWN) u++;
        }
        need[y] = total - filled;
        unk[y] = u;
      }
    }
    const scored = placements.map((pl, idx) => {
      let score = 0;
      const L = pl.length;
      for (let i = 0; i < L; i++) {
        const p = Math.min(0.98, Math.max(0.02, (need[i] + 0.5) / (unk[i] + 1)));
        score += pl[i] === FILLED ? Math.log(p) : Math.log(1 - p);
      }
      return { pl, score, idx };
    });
    scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
    return scored.map((s) => s.pl);
  }

  dfs(grid, depth, dr, dc) {
    if (this.outOfBudget) return null;
    if (++this.nodes > this.nodeBudget) { this.outOfBudget = true; return null; }
    let st = this.propagate(grid, dr, dc);
    if (st === "budget") return null;
    if (st === "contradiction") return null;
    if (st === "solved") return grid;
    // Probing at the root only: it is expensive, and probing at every
    // shallow node eats the work budget for little gain.
    if (depth === 0) {
      st = this.probe(grid, 8000);
      if (st === "budget") return null;
      if (st === "contradiction") return null;
      if (st === "solved") return grid;
    }
    // Placement probing loop: for the most constrained line, try every
    // placement with propagation. Placements that contradict are dropped;
    // cells all surviving placements agree on are forced (which may
    // collapse the node without branching); otherwise branch on the
    // already-propagated surviving grids.
    for (;;) {
      const branch = this.pickBranchLine(grid);
      if (!branch) {
        // No line has >1 placements but cells remain unknown: fall back to
        // branching on the first unknown cell of the least-unknown line.
        return this.branchOnCell(grid, depth);
      }
      const W = this.W, H = this.H;
      let line, clue;
      if (branch.isRow) {
        line = new Int8Array(W);
        for (let x = 0; x < W; x++) line[x] = grid[branch.index * W + x];
        clue = this.p.rows[branch.index];
      } else {
        line = new Int8Array(H);
        for (let y = 0; y < H; y++) line[y] = grid[y * W + branch.index];
        clue = this.p.cols[branch.index];
      }
      if (branch.count > 512) return this.branchOnCell(grid, depth);
      const placements = this.scorePlacements(branch, enumPlacements(line, clue, 512), grid);
      if (branch.count > 32) {
        // Too many placements to probe them all: plain branch.
        const { dr: cdr, dc: cdc } = this.childDirty(branch);
        for (const pl of placements) {
          if (this.outOfBudget) return null;
          const g = grid.slice();
          if (branch.isRow) {
            for (let x = 0; x < W; x++) g[branch.index * W + x] = pl[x];
          } else {
            for (let y = 0; y < H; y++) g[y * W + branch.index] = pl[y];
          }
          const sol = this.dfs(g, depth + 1, cdr, cdc);
          if (sol) return sol;
        }
        return null;
      }
      const { dr: cdr, dc: cdc } = this.childDirty(branch);
      const survivors = [];
      for (const pl of placements) {
        if (this.outOfBudget) return null;
        const g = grid.slice();
        if (branch.isRow) {
          for (let x = 0; x < W; x++) g[branch.index * W + x] = pl[x];
        } else {
          for (let y = 0; y < H; y++) g[y * W + branch.index] = pl[y];
        }
        const st2 = this.propagate(g, cdr, cdc);
        if (st2 === "budget") return null;
        if (st2 === "solved") return g;
        if (st2 === "contradiction") continue;
        survivors.push(g);
      }
      if (survivors.length === 0) return null;
      if (survivors.length === 1) {
        // Only one placement survives: it is forced.
        return this.dfs(survivors[0], depth + 1, new Uint8Array(H), new Uint8Array(W));
      }
      // Intersect the survivors: cells they all agree on are forced.
      let changed = false;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] !== UNKNOWN) continue;
        const v = survivors[0][i];
        if (v === UNKNOWN) continue;
        let all = true;
        for (let s = 1; s < survivors.length; s++) {
          if (survivors[s][i] !== v) { all = false; break; }
        }
        if (all) { grid[i] = v; changed = true; }
      }
      if (!changed) {
        // Branch on the already-propagated survivors.
        const emptyDr = new Uint8Array(H);
        const emptyDc = new Uint8Array(W);
        for (const g of survivors) {
          if (this.outOfBudget) return null;
          const sol = this.dfs(g, depth + 1, emptyDr, emptyDc);
          if (sol) return sol;
        }
        return null;
      }
      st = this.propagate(grid);
      if (st === "budget") return null;
      if (st === "contradiction") return null;
      if (st === "solved") return grid;
      // Loop: re-pick the branching line on the strengthened grid.
    }
  }

  branchOnCell(grid, depth) {
    const W = this.W, H = this.H;
    // first unknown cell of the line with fewest unknowns
    let bestCell = -1;
    let bestN = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0, first = -1;
      for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      if (n > 0 && n < bestN) { bestN = n; bestCell = first; }
    }
    for (let x = 0; x < W; x++) {
      let n = 0, first = -1;
      for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      if (n > 0 && n < bestN) { bestN = n; bestCell = first; }
    }
    if (bestCell < 0) return null;
    const y = (bestCell / W) | 0;
    const x = bestCell % W;
    // Try the likelier value first, from the row's and column's remaining
    // fill-need over their unknown cells.
    let pRow = 0.5, pCol = 0.5;
    {
      let total = 0, filled = 0, u = 0;
      for (const c of this.p.rows[y]) total += c;
      for (let xx = 0; xx < W; xx++) { const v = grid[y * W + xx]; if (v === FILLED) filled++; else if (v === UNKNOWN) u++; }
      pRow = (total - filled + 0.5) / (u + 1);
      total = 0; filled = 0; u = 0;
      for (const c of this.p.cols[x]) total += c;
      for (let yy = 0; yy < H; yy++) { const v = grid[yy * W + x]; if (v === FILLED) filled++; else if (v === UNKNOWN) u++; }
      pCol = (total - filled + 0.5) / (u + 1);
    }
    const order = (pRow + pCol) / 2 >= 0.5 ? [FILLED, EMPTY] : [EMPTY, FILLED];
    for (const v of order) {
      if (this.outOfBudget) return null;
      const g = grid.slice();
      g[bestCell] = v;
      const dr = new Uint8Array(H);
      const dc = new Uint8Array(W);
      dr[y] = 1; dc[x] = 1;
      const sol = this.dfs(g, depth + 1, dr, dc);
      if (sol) return sol;
    }
    return null;
  }

  solve() {
    const grid = new Int8Array(this.W * this.H);
    const sol = this.dfs(grid, 0, null, null);
    if (sol) return sol;
    // Fallback: best-effort grid in the required format (scores 0, but the
    // instance stays answered). Re-propagate from scratch and fill unknowns.
    // (work / outOfBudget are left as the search left them, for diagnostics.)
    const g = new Int8Array(this.W * this.H);
    this.propagate(g);
    for (let i = 0; i < g.length; i++) if (g[i] === UNKNOWN) g[i] = EMPTY;
    return g;
  }
}

// ---------------------------------------------------------------- driver
function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = "";
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? "#" : ".";
    out.push(row);
  }
  return out.join("\n") + "\n";
}

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  for (let n = 1; n <= 10; n++) {
    const id = "i" + String(n).padStart(3, "0");
    const text = readFileSync(join(inputDir, id, "puzzle.txt"), "utf8");
    const puzzle = parsePuzzle(text);
    const cells = puzzle.width * puzzle.height;
    // Work budget scaled by size (line solves). Deterministic: no clock.
    // Kept so a full run stays near a third of the 60 s wall on this
    // machine, leaving room for a slower sandbox and a harder final draw.
    const workBudget = cells <= 900 ? 400000 : cells <= 2500 ? 300000 : 150000;
    const solver = new Solver(puzzle, workBudget);
    const solution = solver.solve();
    const outDir = join(outputDir, id);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "solution.txt"), gridText(puzzle, solution), "utf8");
  }
}

main();

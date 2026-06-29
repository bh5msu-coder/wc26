import { points } from "./scoring";
import type { Weights } from "./types";

/**
 * Monte Carlo tournament predictor for the 48-team World Cup format.
 *
 * Each run plays the REST of the tournament forward: every group from its current
 * table, then the full Round-of-32 knockout bracket (R32 → R16 → QF → SF → Final).
 * For each run it scores every owned nation with the pool's weights and folds the
 * results into per-manager and per-nation statistics.
 *
 * WHAT DRIVES IT — each nation's `strength` (20–99) blends expected win % (FIFA-points
 * base), tournament form, and expert adjustment upstream. The match model: two
 * independent Poisson goal counts whose rates depend on the strength gap, with
 * penalties (a strength-weighted flip) breaking knockout ties.
 *
 * Matches already entered (`lockedGroup` / `lockedKO`) are taken as fact — their points
 * are assumed to be in each manager's `baseTotal`, so only the UNPLAYED remainder is
 * simulated and credited. Group matches lock reliably (fixed round-robin pairings);
 * knockout matches lock by team-pair, so a locked KO result only applies in runs whose
 * simulated bracket reproduces that pairing (exact once the group stage is complete).
 *
 * Layers, one-way dependency (orchestration → tournament → match → primitives), every
 * layer below `simulate` a pure exported function for isolated unit testing.
 */

// ── public types ────────────────────────────────────────────────────────────
export type SimNation = {
  code: string;
  strength: number;
  ownerId: string | null; // membershipId of the manager who drafted it, if any
  group: string; // "A".."L"
};

/** A Round-of-32 slot: a group winner/runner-up, or a best-third placed at run time. */
export type SlotRef = { seed: "W" | "R"; group: string } | { seed: "T" };
export type Bracket = {
  format: { bestThirds: number };
  r32: { id: string; home: SlotRef; away: SlotRef }[];
};

export type SimManager = { membershipId: string; baseTotal: number };

/** Entered results, keyed by the unordered team pair (see `pairKey`). */
export type LockedGroup = Record<string, Record<string, number>>; // pair → { code: goals }
export type LockedKO = Record<string, { winner: string; goals: Record<string, number> }>;

export type SimInput = {
  nations: Record<string, SimNation>;
  groups: Record<string, string[]>; // group letter → member codes
  bracket?: Bracket; // defaults to the standard 2026 topology
  weights: Weights;
  managers: SimManager[];
  lockedGroup?: LockedGroup;
  lockedKO?: LockedKO;
  runs?: number;
  /** controls match randomness; lower = more upsets. default 40 */
  strengthScale?: number;
  seed?: number;
};

export type ManagerResult = {
  membershipId: string;
  winProb: number; // P(finish 1st in the pool)
  podiumProb: number; // P(finish top 3)
  expectedPoints: number; // mean final total
  expectedAdded: number; // mean points gained from here on
  p10: number;
  p90: number;
  best: number;
  worst: number;
};

export type NationResult = {
  code: string;
  sfProb: number;
  finalProb: number;
  champProb: number;
};

export type SimResult = {
  runs: number;
  managers: ManagerResult[];
  nations: NationResult[];
};

// ── defaults & match-engine constants ───────────────────────────────────────
export const DEFAULTS = { runs: 10_000, strengthScale: 40 } as const;

const MATCH = {
  baseGoals: 1.35, // expected goals per side in an evenly-matched tie
  shootoutSharpness: 0.7, // penalty-flip steepness, relative to strengthScale
  fallbackStrength: 50, // assumed strength when a nation code is unknown
} as const;

/**
 * Standard 2026 knockout topology. Each run fills the R32 slots from that run's group
 * tables (12 winners, 12 runners-up, 8 best thirds) obeying the confirmed FIFA rules:
 * winners never meet winners in R32, thirds always face a winner, and no team meets a
 * side from its own group. R16/QF/SF pair adjacent winners of the previous round.
 */
export const FULL_BRACKET: Bracket = {
  format: { bestThirds: 8 },
  r32: [
    { id: "r32-1", home: { seed: "W", group: "A" }, away: { seed: "T" } },
    { id: "r32-2", home: { seed: "W", group: "B" }, away: { seed: "T" } },
    { id: "r32-3", home: { seed: "W", group: "C" }, away: { seed: "T" } },
    { id: "r32-4", home: { seed: "W", group: "D" }, away: { seed: "T" } },
    { id: "r32-5", home: { seed: "W", group: "E" }, away: { seed: "T" } },
    { id: "r32-6", home: { seed: "W", group: "F" }, away: { seed: "T" } },
    { id: "r32-7", home: { seed: "W", group: "G" }, away: { seed: "T" } },
    { id: "r32-8", home: { seed: "W", group: "H" }, away: { seed: "T" } },
    { id: "r32-9", home: { seed: "W", group: "I" }, away: { seed: "R", group: "A" } },
    { id: "r32-10", home: { seed: "W", group: "J" }, away: { seed: "R", group: "B" } },
    { id: "r32-11", home: { seed: "W", group: "K" }, away: { seed: "R", group: "C" } },
    { id: "r32-12", home: { seed: "W", group: "L" }, away: { seed: "R", group: "D" } },
    { id: "r32-13", home: { seed: "R", group: "E" }, away: { seed: "R", group: "J" } },
    { id: "r32-14", home: { seed: "R", group: "F" }, away: { seed: "R", group: "I" } },
    { id: "r32-15", home: { seed: "R", group: "G" }, away: { seed: "R", group: "L" } },
    { id: "r32-16", home: { seed: "R", group: "H" }, away: { seed: "R", group: "K" } },
  ],
};

/* ===========================================================================
 * Layer 1 — pure math primitives
 * ======================================================================== */

/** Deterministic mulberry32 PRNG → reproducible runs from a single seed. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Knuth's algorithm for sampling a Poisson(lambda) goal count. */
export function poisson(lambda: number, rnd: () => number): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rnd();
  } while (p > L);
  return k - 1;
}

export const sigmoid = (x: number): number => 1 / (1 + Math.exp(-x));

/** Nearest-rank percentile of an array that is ALREADY sorted ascending. */
export function percentileOfSorted(sortedAsc: number[], p: number): number {
  const n = sortedAsc.length;
  if (n === 0) return 0;
  const idx = Math.min(n - 1, Math.max(0, Math.round((p / 100) * (n - 1))));
  return sortedAsc[idx];
}

/* ===========================================================================
 * Layer 2 — match model
 * ======================================================================== */

const strengthOf = (nations: Record<string, SimNation>, code: string): number =>
  nations[code]?.strength ?? MATCH.fallbackStrength;

/** Poisson goal expectations for both sides from their strength gap. */
function expectedGoals(sh: number, sa: number, scale: number): [number, number] {
  const diff = sh - sa;
  return [MATCH.baseGoals * Math.exp(diff / scale / 2), MATCH.baseGoals * Math.exp(-diff / scale / 2)];
}

export type GroupScore = { gh: number; ga: number };
export type MatchOutcome = { winner: string; loser: string; gh: number; ga: number; shootout: boolean };

/** A group-stage match: a draw is a legal outcome. */
export function simulateGroupMatch(
  homeCode: string,
  awayCode: string,
  nations: Record<string, SimNation>,
  scale: number,
  rnd: () => number,
): GroupScore {
  const [lh, la] = expectedGoals(strengthOf(nations, homeCode), strengthOf(nations, awayCode), scale);
  return { gh: poisson(lh, rnd), ga: poisson(la, rnd) };
}

/** A knockout match: penalties (a strength-weighted flip) break ties. */
export function simulateMatch(
  homeCode: string,
  awayCode: string,
  nations: Record<string, SimNation>,
  scale: number,
  rnd: () => number,
): MatchOutcome {
  const sh = strengthOf(nations, homeCode);
  const sa = strengthOf(nations, awayCode);
  const [lambdaH, lambdaA] = expectedGoals(sh, sa, scale);
  const gh = poisson(lambdaH, rnd);
  const ga = poisson(lambdaA, rnd);
  if (gh === ga) {
    const pHome = sigmoid((sh - sa) / (scale * MATCH.shootoutSharpness));
    return rnd() < pHome
      ? { winner: homeCode, loser: awayCode, gh, ga, shootout: true }
      : { winner: awayCode, loser: homeCode, gh, ga, shootout: true };
  }
  return gh > ga
    ? { winner: homeCode, loser: awayCode, gh, ga, shootout: false }
    : { winner: awayCode, loser: homeCode, gh, ga, shootout: false };
}

/** Pure scoring rule: points one nation earns for a single knockout match. */
export function knockoutSidePoints(won: boolean, goalsFor: number, goalsConceded: number, w: Weights): number {
  let pts = 0;
  if (won) pts += w.win + w.ko;
  pts += w.goal * goalsFor;
  if (goalsConceded === 0) pts += w.cs;
  return pts;
}

/* ===========================================================================
 * Layer 3 — tournament
 * ======================================================================== */

type Tally = { W: number; D: number; L: number; GF: number; CS: number; KOW: number; champion: boolean };
const blankTally = (): Tally => ({ W: 0, D: 0, L: 0, GF: 0, CS: 0, KOW: 0, champion: false });

/** Unordered pair key so an entered result can be looked up regardless of home/away order. */
export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

type StandingRow = { code: string; pts: number; gd: number; gf: number; tb: number };

/** Group/third-place ranking: points, then goal difference, then goals, then a per-run random tiebreak. */
function cmpStanding(a: StandingRow, b: StandingRow): number {
  return b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || b.tb - a.tb;
}

/** Apply a finished group score to two scoring tallies (draws allowed). */
function applyGroupScore(home: Tally, away: Tally, gh: number, ga: number): void {
  home.GF += gh;
  away.GF += ga;
  if (ga === 0) home.CS += 1;
  if (gh === 0) away.CS += 1;
  if (gh > ga) {
    home.W += 1;
    away.L += 1;
  } else if (ga > gh) {
    away.W += 1;
    home.L += 1;
  } else {
    home.D += 1;
    away.D += 1;
  }
}

/** Simulate (or read off) one group's six round-robin matches; return the ranked table. */
function simulateGroup(
  codes: string[],
  nations: Record<string, SimNation>,
  scale: number,
  locked: LockedGroup,
  delta: Record<string, Tally>,
  rnd: () => number,
): StandingRow[] {
  const table: Record<string, StandingRow> = {};
  for (const c of codes) table[c] = { code: c, pts: 0, gd: 0, gf: 0, tb: rnd() };
  for (let i = 0; i < codes.length; i++) {
    for (let j = i + 1; j < codes.length; j++) {
      const a = codes[i];
      const b = codes[j];
      const lk = locked[pairKey(a, b)];
      let gh: number;
      let ga: number;
      if (lk) {
        gh = lk[a]; // entered result — counts toward the table but NOT toward credited points (in base)
        ga = lk[b];
      } else {
        const r = simulateGroupMatch(a, b, nations, scale, rnd);
        gh = r.gh;
        ga = r.ga;
        applyGroupScore(delta[a], delta[b], gh, ga); // unplayed → credit both sides
      }
      table[a].gf += gh;
      table[b].gf += ga;
      table[a].gd += gh - ga;
      table[b].gd += ga - gh;
      if (gh > ga) table[a].pts += 3;
      else if (ga > gh) table[b].pts += 3;
      else {
        table[a].pts += 1;
        table[b].pts += 1;
      }
    }
  }
  return Object.values(table).sort(cmpStanding);
}

/** Assign advancing thirds to the third-place slots so none faces a side from its own group. */
function assignThirds(thirdSlotGroups: string[], thirds: { code: string; group: string }[]): (string | null)[] {
  const used = new Array(thirds.length).fill(false);
  const out: (string | null)[] = new Array(thirdSlotGroups.length).fill(null);
  const place = (slot: number): boolean => {
    if (slot === thirdSlotGroups.length) return true;
    for (let i = 0; i < thirds.length; i++) {
      if (used[i] || thirds[i].group === thirdSlotGroups[slot]) continue;
      used[i] = true;
      out[slot] = thirds[i].code;
      if (place(slot + 1)) return true;
      used[i] = false;
      out[slot] = null;
    }
    return false;
  };
  if (!place(0)) {
    // No conflict-free assignment (extremely rare): fill each slot with the next unused third.
    let k = 0;
    for (let s = 0; s < out.length; s++) {
      while (k < thirds.length && used[k]) k++;
      if (k >= thirds.length) break;
      out[s] = thirds[k].code;
      used[k] = true;
    }
  }
  return out;
}

/** Resolve the 16 R32 pairings for this run from group winners/runners-up/best-thirds. */
export function fillR32(
  bracket: Bracket,
  winners: Record<string, string>,
  runners: Record<string, string>,
  thirds: { code: string; group: string }[],
): [string | null, string | null][] {
  const thirdSlotGroups = bracket.r32
    .filter((m) => m.away.seed === "T")
    .map((m) => (m.home.seed === "T" ? "" : m.home.group));
  const assigned = assignThirds(thirdSlotGroups, thirds);
  let t = 0;
  const slot = (ref: SlotRef): string | null =>
    ref.seed === "W" ? winners[ref.group] ?? null : ref.seed === "R" ? runners[ref.group] ?? null : assigned[t++] ?? null;
  return bracket.r32.map((m) => [slot(m.home), slot(m.away)]);
}

/** Credit a knockout match to the winner/loser scoring tallies (unplayed matches only). */
function creditKnockout(
  delta: Record<string, Tally>,
  winner: string,
  loser: string,
  gw: number,
  gl: number,
  isFinal: boolean,
): void {
  const W = delta[winner];
  const L = delta[loser];
  W.W += 1;
  W.KOW += 1;
  W.GF += gw;
  if (gl === 0) W.CS += 1;
  L.L += 1;
  L.GF += gl;
  if (gw === 0) L.CS += 1;
  if (isFinal) W.champion = true;
}

/** Group a flat winners array into adjacent pairs for the next round. */
function pairUp(arr: (string | null)[]): [string | null, string | null][] {
  const out: [string | null, string | null][] = [];
  for (let i = 0; i < arr.length; i += 2) out.push([arr[i], arr[i + 1]]);
  return out;
}

export type TournamentRun = {
  addedByOwner: Record<string, number>;
  reachedSf: Record<string, 1>;
  reachedFinal: Record<string, 1>;
  champion: string | null;
};

type SimContext = {
  nations: Record<string, SimNation>;
  groups: Record<string, string[]>;
  bracket: Bracket;
  weights: Weights;
  lockedGroup: LockedGroup;
  lockedKO: LockedKO;
  scale: number;
  codes: string[];
  groupKeys: string[];
  ownedCodes: string[];
};

/** Play one whole tournament forward. */
export function simulateTournament(ctx: SimContext, rnd: () => number): TournamentRun {
  const { nations, groups, bracket, weights: w, lockedGroup, lockedKO, scale, codes, groupKeys, ownedCodes } = ctx;

  const delta: Record<string, Tally> = {};
  for (const code of codes) delta[code] = blankTally();

  // 1) Group stage → winners, runners-up, and the pool of third-placed teams.
  const winners: Record<string, string> = {};
  const runners: Record<string, string> = {};
  const thirdsPool: { code: string; group: string; pts: number; gd: number; gf: number; tb: number }[] = [];
  for (const g of groupKeys) {
    const ranked = simulateGroup(groups[g], nations, scale, lockedGroup, delta, rnd);
    winners[g] = ranked[0].code;
    runners[g] = ranked[1].code;
    thirdsPool.push({ ...ranked[2], group: g });
  }
  // 2) Best N third-placed teams advance.
  const bestThirds = thirdsPool.sort(cmpStanding).slice(0, bracket.format.bestThirds);

  // 3) Knockout bracket: R32 → R16 → QF → SF → Final. Each round pairs adjacent winners.
  const reachedSf: Record<string, 1> = {};
  const reachedFinal: Record<string, 1> = {};

  const playRound = (pairs: [string | null, string | null][], isFinal = false): (string | null)[] => {
    const next: (string | null)[] = [];
    for (const [home, away] of pairs) {
      if (home == null || away == null) {
        next.push(home ?? away);
        continue;
      }
      const stageLock = lockedKO[pairKey(home, away)];
      if (stageLock) {
        // entered KO result → already in base, not re-credited
        next.push(stageLock.winner);
      } else {
        const o = simulateMatch(home, away, nations, scale, rnd);
        const gw = o.winner === home ? o.gh : o.ga;
        const gl = o.winner === home ? o.ga : o.gh;
        creditKnockout(delta, o.winner, o.loser, gw, gl, isFinal);
        next.push(o.winner);
      }
    }
    return next;
  };

  const r32winners = playRound(fillR32(bracket, winners, runners, bestThirds)); // 16 → reached R16
  const r16winners = playRound(pairUp(r32winners)); // 8 → reached QF
  const qfWinners = playRound(pairUp(r16winners)); // 4 → reached SF
  for (const c of qfWinners) if (c) reachedSf[c] = 1;
  const finalists = playRound(pairUp(qfWinners)); // 2 → reached Final
  for (const c of finalists) if (c) reachedFinal[c] = 1;
  const champion = playRound(pairUp(finalists), true)[0] ?? null; // 1 → champion

  // 4) Sum credited nation points by owner (only drafted nations can score for a manager).
  const addedByOwner: Record<string, number> = {};
  for (const code of ownedCodes) {
    const pts = points(delta[code], w);
    if (pts) {
      const owner = nations[code].ownerId as string;
      addedByOwner[owner] = (addedByOwner[owner] ?? 0) + pts;
    }
  }
  return { addedByOwner, reachedSf, reachedFinal, champion };
}

/* ===========================================================================
 * Layer 4 — orchestration
 * ======================================================================== */

export function simulate(input: SimInput): SimResult {
  const runs = input.runs ?? DEFAULTS.runs;
  const scale = input.strengthScale ?? DEFAULTS.strengthScale;
  const rnd = input.seed != null ? makeRng(input.seed) : Math.random;

  // Key the nation/group maps once and reuse across every run (hot-loop allocation cut).
  const codes = Object.keys(input.nations);
  const groupKeys = Object.keys(input.groups);
  const ownedCodes = codes.filter((c) => input.nations[c].ownerId);
  const ctx: SimContext = {
    nations: input.nations,
    groups: input.groups,
    bracket: input.bracket ?? FULL_BRACKET,
    weights: input.weights,
    lockedGroup: input.lockedGroup ?? {},
    lockedKO: input.lockedKO ?? {},
    scale,
    codes,
    groupKeys,
    ownedCodes,
  };

  const managerIds = input.managers.map((m) => m.membershipId);
  const base: Record<string, number> = {};
  for (const m of input.managers) base[m.membershipId] = m.baseTotal;

  const addedTotal: Record<string, number> = {};
  const winCount: Record<string, number> = {};
  const podiumCount: Record<string, number> = {};
  const finalTotals: Record<string, number[]> = {};
  for (const id of managerIds) {
    addedTotal[id] = 0;
    winCount[id] = 0;
    podiumCount[id] = 0;
    finalTotals[id] = [];
  }

  const reachedSf: Record<string, number> = {};
  const reachedFinal: Record<string, number> = {};
  const champ: Record<string, number> = {};
  for (const c of codes) {
    reachedSf[c] = 0;
    reachedFinal[c] = 0;
    champ[c] = 0;
  }

  for (let r = 0; r < runs; r++) {
    const run = simulateTournament(ctx, rnd);
    for (const c of Object.keys(run.reachedSf)) reachedSf[c] += 1;
    for (const c of Object.keys(run.reachedFinal)) reachedFinal[c] += 1;
    if (run.champion) champ[run.champion] += 1;

    let bestTotal = -Infinity;
    const totals = managerIds.map((id) => {
      const add = run.addedByOwner[id] ?? 0;
      addedTotal[id] += add;
      const total = base[id] + add;
      finalTotals[id].push(total);
      if (total > bestTotal) bestTotal = total;
      return { id, total };
    });

    const leaders = totals.filter((t) => t.total === bestTotal);
    for (const t of leaders) winCount[t.id] += 1 / leaders.length;

    const ranked = [...totals].sort((a, b) => b.total - a.total);
    const podiumCut = ranked[Math.min(2, ranked.length - 1)].total;
    for (const t of ranked) if (t.total >= podiumCut) podiumCount[t.id] += 1;
  }

  const managers: ManagerResult[] = input.managers.map((m) => {
    const id = m.membershipId;
    const sorted = finalTotals[id].sort((a, b) => a - b);
    return {
      membershipId: id,
      winProb: winCount[id] / runs,
      podiumProb: podiumCount[id] / runs,
      expectedPoints: base[id] + addedTotal[id] / runs,
      expectedAdded: addedTotal[id] / runs,
      p10: percentileOfSorted(sorted, 10),
      p90: percentileOfSorted(sorted, 90),
      best: sorted[sorted.length - 1] ?? base[id],
      worst: sorted[0] ?? base[id],
    };
  });

  const nationResults: NationResult[] = codes
    .filter((c) => reachedSf[c] > 0 || reachedFinal[c] > 0 || champ[c] > 0)
    .map((c) => ({
      code: c,
      sfProb: reachedSf[c] / runs,
      finalProb: reachedFinal[c] / runs,
      champProb: champ[c] / runs,
    }));

  return { runs, managers, nations: nationResults };
}

// Monte-Carlo tournament predictor for the 48-team World Cup format.
// Pure & dependency-free, so it runs unchanged in Vitest and inside the Web Worker.
//
//   Layer 1 — primitives:  makeRng, poisson, sigmoid, percentileOfSorted
//   Layer 2 — match model:  expectedGoals, simulateGroupMatch, simulateMatch (KO)
//   Layer 3 — tournament:   simulateGroups, qualifiers, fillBracket, simulateTournament
//   Layer 4 — orchestration: simulate
//
// WHAT THE MODEL IS BASED ON (each nation's `strength`, 20–99, is computed upstream
// in strength.js and passed in here):
//   • expected win %      — strength difference drives Poisson goal expectations and
//                           the shootout coin, so a stronger side wins more often.
//   • tournament form     — strength already folds in a bounded live-form delta from
//                           results entered so far (W/D/L/GF/CS/KO wins).
//   • expert analysis     — strength already folds in the manual per-nation strengthAdj
//                           overlay carried in nations.json.
// The simulator plays the REST of the tournament forward from those strengths: matches
// already entered (passed in `locked`) are taken as fact and their points are assumed to
// be in each manager's `baseTotal`; only UNPLAYED matches are simulated and credited.
//
// Group matches lock reliably (the 6 round-robin pairings are fixed). Knockout matches
// lock by team-pair, so a locked KO result only applies in runs where the simulated
// bracket reproduces that exact pairing — which it does once the group stage is complete
// (the tables, and thus the qualifiers, become deterministic). Before then, lockedKO is
// empty anyway, so the common pre-knockout case is exact; mid-knockout it is best-effort.

import { points } from "./scoring.js";

export const DEFAULTS = { runs: 10000, strengthScale: 40 };
const MATCH = { baseGoals: 1.35, shootoutSharpness: 0.7, fallbackStrength: 50 };

/* ── Layer 1 — primitives ───────────────────────────────────────────────── */

/** Deterministic mulberry32 PRNG → reproducible runs from one seed. */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Knuth's algorithm for a Poisson(lambda) goal count. */
export function poisson(lambda, rnd) {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rnd();
  } while (p > L);
  return k - 1;
}

export const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** Nearest-rank percentile of an already-ascending-sorted array. */
export function percentileOfSorted(sortedAsc, p) {
  const n = sortedAsc.length;
  if (n === 0) return 0;
  const idx = Math.min(n - 1, Math.max(0, Math.round((p / 100) * (n - 1))));
  return sortedAsc[idx];
}

/* ── Layer 2 — match model ──────────────────────────────────────────────── */

/** Poisson goal expectations for both sides from their strength gap. */
function expectedGoals(sh, sa, scale) {
  const diff = sh - sa;
  return [MATCH.baseGoals * Math.exp(diff / scale / 2), MATCH.baseGoals * Math.exp(-diff / scale / 2)];
}

const strengthOf = (nations, code) => nations[code]?.strength ?? MATCH.fallbackStrength;

/** A group-stage match: a draw is a legal outcome. Returns {gh, ga}. */
export function simulateGroupMatch(homeCode, awayCode, nations, scale, rnd) {
  const [lh, la] = expectedGoals(strengthOf(nations, homeCode), strengthOf(nations, awayCode), scale);
  return { gh: poisson(lh, rnd), ga: poisson(la, rnd) };
}

/** A knockout match: penalties (strength-weighted flip) break a draw. */
export function simulateMatch(homeCode, awayCode, nations, scale, rnd) {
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

/** Points one nation earns for a single knockout match (kept for callers/tests). */
export function knockoutSidePoints(won, goalsFor, goalsConceded, w) {
  let pts = 0;
  if (won) pts += w.win + w.ko;
  pts += w.goal * goalsFor;
  if (goalsConceded === 0) pts += w.cs;
  return pts;
}

/* ── Layer 3 — tournament ───────────────────────────────────────────────── */

const blankTally = () => ({ W: 0, D: 0, L: 0, GF: 0, CS: 0, KOW: 0, champion: false });

/** Unordered pair key so an entered result can be looked up regardless of home/away. */
export const pairKey = (a, b) => (a < b ? a + "|" + b : b + "|" + a);

/** Apply a finished score to two scoring tallies (delta) — group-stage flavour (draws allowed). */
function applyGroupScore(homeTally, awayTally, gh, ga) {
  homeTally.GF += gh; awayTally.GF += ga;
  if (ga === 0) homeTally.CS += 1;
  if (gh === 0) awayTally.CS += 1;
  if (gh > ga) { homeTally.W += 1; awayTally.L += 1; }
  else if (ga > gh) { awayTally.W += 1; homeTally.L += 1; }
  else { homeTally.D += 1; awayTally.D += 1; }
}

/**
 * Simulate (or read off) one group's six round-robin matches.
 * @returns ranked array of { code, pts, gd, gf } best-first, plus credits applied to `delta`.
 */
function simulateGroup(codes, nations, scale, locked, delta, rnd) {
  const table = {};
  for (const c of codes) table[c] = { code: c, pts: 0, gd: 0, gf: 0, tb: rnd() };
  for (let i = 0; i < codes.length; i++) {
    for (let j = i + 1; j < codes.length; j++) {
      const a = codes[i], b = codes[j];
      const lk = locked[pairKey(a, b)];
      let gh, ga; // goals for a, b
      if (lk) {
        gh = lk[a]; ga = lk[b]; // entered result — counts toward the table but NOT toward credited points (already in base)
      } else {
        const r = simulateGroupMatch(a, b, nations, scale, rnd);
        gh = r.gh; ga = r.ga;
        applyGroupScore(delta[a], delta[b], gh, ga); // unplayed → credit both sides
      }
      table[a].gf += gh; table[b].gf += ga;
      table[a].gd += gh - ga; table[b].gd += ga - gh;
      if (gh > ga) table[a].pts += 3;
      else if (ga > gh) table[b].pts += 3;
      else { table[a].pts += 1; table[b].pts += 1; }
    }
  }
  return Object.values(table).sort(cmpStanding);
}

/** Group/third-place ranking: points, then goal difference, then goals, then a per-run random tiebreak. */
function cmpStanding(a, b) {
  return b.pts - a.pts || b.gd - a.gd || b.gf - a.gf || b.tb - a.tb;
}

/** Assign advancing thirds to the 8 third-slots so none faces a side from its own group. */
function assignThirds(thirdSlotsGroups, thirds) {
  // thirdSlotsGroups[i] = the group letter of the WINNER occupying third-slot i.
  // thirds = advancing third-place teams [{code, group}] (already best-8, ranked).
  const used = new Array(thirds.length).fill(false);
  const out = new Array(thirdSlotsGroups.length).fill(null);
  const place = (slot) => {
    if (slot === thirdSlotsGroups.length) return true;
    for (let i = 0; i < thirds.length; i++) {
      if (used[i] || thirds[i].group === thirdSlotsGroups[slot]) continue;
      used[i] = true; out[slot] = thirds[i].code;
      if (place(slot + 1)) return true;
      used[i] = false; out[slot] = null;
    }
    return false;
  };
  if (!place(0)) {
    // No conflict-free assignment (extremely rare). Fall back to filling each slot with
    // the next still-unused third, in order — guarantees no third is placed twice and
    // never indexes past the array.
    let k = 0;
    for (let s = 0; s < out.length; s++) {
      while (k < thirds.length && used[k]) k++;
      if (k >= thirds.length) break;
      out[s] = thirds[k].code; used[k] = true;
    }
  }
  return out;
}

/** Resolve the 16 R32 pairings for this run from group winners/runners-up/best-thirds. */
export function fillR32(bracket, winners, runners, thirds) {
  const thirdSlotGroups = bracket.r32.filter((m) => m.away.seed === "T").map((m) => m.home.group);
  const assigned = assignThirds(thirdSlotGroups, thirds);
  let t = 0;
  const slot = (ref) => ref.seed === "W" ? winners[ref.group] : ref.seed === "R" ? runners[ref.group] : assigned[t++];
  return bracket.r32.map((m) => [slot(m.home), slot(m.away)]);
}

/** Credit a knockout match to the winner/loser scoring tallies (unplayed matches only). */
function creditKnockout(delta, winner, loser, gw, gl, isFinal) {
  const W = delta[winner], L = delta[loser];
  W.W += 1; W.KOW += 1; W.GF += gw; if (gl === 0) W.CS += 1;
  L.L += 1; L.GF += gl; if (gw === 0) L.CS += 1;
  if (isFinal) W.champion = true;
}

/**
 * Play one whole tournament forward.
 * @returns { addedByOwner, reachedSf, reachedFinal, champion }  (champion = code)
 */
export function simulateTournament(input, rnd) {
  const { nations, groups, bracket, weights: w, lockedGroup, lockedKO, scale } = input;
  // Hoisted once in simulate() — avoids re-keying the same maps on every one of the ~10k runs.
  const codes = input.codes || Object.keys(nations);
  const groupKeys = input.groupKeys || Object.keys(groups);
  const ownedCodes = input.ownedCodes || codes.filter((c) => nations[c].ownerId);

  const delta = {};
  for (const code of codes) delta[code] = blankTally();

  // 1) Group stage → winners, runners-up, and the pool of third-placed teams.
  const winners = {}, runners = {}, thirdsPool = [];
  for (const g of groupKeys) {
    const ranked = simulateGroup(groups[g], nations, scale, lockedGroup, delta, rnd);
    winners[g] = ranked[0].code;
    runners[g] = ranked[1].code;
    thirdsPool.push({ ...ranked[2], group: g });
  }
  // 2) Best 8 third-placed teams advance.
  const bestThirds = thirdsPool.sort(cmpStanding).slice(0, bracket.format.bestThirds);

  // 3) Knockout bracket: R32 → R16 → QF → SF → Final. Each round pairs adjacent winners.
  const reachedSf = {}, reachedFinal = {};
  let champion = null;

  const playRound = (pairs, isFinal = false) => {
    const next = [];
    for (const [home, away] of pairs) {
      if (home == null || away == null) { next.push(home ?? away); continue; }
      const stageLock = lockedKO && lockedKO[pairKey(home, away)];
      let winner, loser, gw, gl;
      if (stageLock) {
        winner = stageLock.winner; loser = winner === home ? away : home;
        gw = stageLock[winner]; gl = stageLock[loser]; // entered KO result → already in base, not re-credited
      } else {
        const o = simulateMatch(home, away, nations, scale, rnd);
        winner = o.winner; loser = o.loser;
        gw = o.winner === home ? o.gh : o.ga; gl = o.winner === home ? o.ga : o.gh;
        creditKnockout(delta, winner, loser, gw, gl, isFinal);
      }
      next.push(winner);
    }
    return next;
  };

  const r32winners = playRound(fillR32(bracket, winners, runners, bestThirds)); // 16 → reached R16
  const r16winners = playRound(pair(r32winners));                              // 8 → reached QF
  const qfWinners = playRound(pair(r16winners));                               // 4 → reached SF
  for (const c of qfWinners) reachedSf[c] = 1;
  const finalists = playRound(pair(qfWinners));                                // 2 → reached Final
  for (const c of finalists) reachedFinal[c] = 1;
  champion = playRound(pair(finalists), true)[0] ?? null;                      // 1 → champion

  // 4) Sum credited nation points by owner (only drafted nations can score for a manager).
  const addedByOwner = {};
  for (const code of ownedCodes) {
    const pts = points(delta[code], w);
    if (pts) addedByOwner[nations[code].ownerId] = (addedByOwner[nations[code].ownerId] ?? 0) + pts;
  }
  return { addedByOwner, reachedSf, reachedFinal, champion };
}

/** Group a flat winners array into adjacent pairs for the next round. */
function pair(arr) {
  const out = [];
  for (let i = 0; i < arr.length; i += 2) out.push([arr[i], arr[i + 1]]);
  return out;
}

/* ── Layer 4 — orchestration ────────────────────────────────────────────── */

export function simulate(input) {
  const runs = input.runs ?? DEFAULTS.runs;
  const scale = input.strengthScale ?? DEFAULTS.strengthScale;
  const rnd = input.seed != null ? makeRng(input.seed) : Math.random;
  // Key the nation/group maps once and reuse across every run (hot-loop allocation cut).
  const codes = Object.keys(input.nations);
  const groupKeys = Object.keys(input.groups);
  const ownedCodes = codes.filter((c) => input.nations[c].ownerId);
  const sim = { ...input, scale, codes, groupKeys, ownedCodes };

  const managerIds = input.managers.map((m) => m.membershipId);
  const base = {};
  for (const m of input.managers) base[m.membershipId] = m.baseTotal;

  const addedTotal = {}, winCount = {}, podiumCount = {}, finalTotals = {};
  for (const id of managerIds) { addedTotal[id] = 0; winCount[id] = 0; podiumCount[id] = 0; finalTotals[id] = []; }

  const reachedSf = {}, reachedFinal = {}, champ = {};
  for (const c of codes) { reachedSf[c] = 0; reachedFinal[c] = 0; champ[c] = 0; }

  for (let r = 0; r < runs; r++) {
    const run = simulateTournament(sim, rnd);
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

  const managers = input.managers.map((m) => {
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
      distribution: sorted,
    };
  });

  const nationResults = codes
    .filter((c) => reachedSf[c] > 0 || reachedFinal[c] > 0 || champ[c] > 0)
    .map((c) => ({ code: c, sfProb: reachedSf[c] / runs, finalProb: reachedFinal[c] / runs, champProb: champ[c] / runs }));

  return { runs, managers, nations: nationResults };
}

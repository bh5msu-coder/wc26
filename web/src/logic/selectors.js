// Derived state: turn raw data + entered results into everything the UI shows.
// Pure (no DOM), so it's cheap to recompute on every store change.
import { deriveNations } from "./derive.js";
import { liveStrength } from "./strength.js";
import { points } from "./scoring.js";
import { buildStandings, groupStageLeader } from "./standings.js";
import { computePayouts } from "./payouts.js";
import { draftState } from "./draftgen.js";
import { pairKey } from "./simulate.js";

/** Effective picks: user's live draft if present, else the seeded board. */
export function effectivePicks(state) {
  return state.draftPicks && state.draftPicks.length ? state.draftPicks : state.data.seedPicks;
}

// Small reference-keyed LRU. computeDerived is invoked by every subscribed view on
// each store change (most of which don't touch results/picks) and twice by the
// result-entry preview (before/after), so caching on the inputs that actually matter
// — results + draftPicks (data is static) — turns those repeats into no-ops.
// INVARIANT: every writer must REPLACE state.results / state.draftPicks by reference
// (setState with a fresh object), never mutate them in place — the cache keys on
// identity, so an in-place mutation would return stale derived state. All current
// writers (commitResults, commitDraft, importJSON, resetLocal, mergeShared) do this.
const _derivedCache = [];
export function computeDerived(state) {
  for (const e of _derivedCache) {
    if (e.results === state.results && e.draftPicks === state.draftPicks && e.data === state.data) return e.val;
  }
  const val = computeDerivedUncached(state);
  _derivedCache.unshift({ results: state.results, draftPicks: state.draftPicks, data: state.data, val });
  if (_derivedCache.length > 4) _derivedCache.length = 4;
  return val;
}

function computeDerivedUncached(state) {
  const { nations, players, pool, schedule } = state.data;
  const picks = effectivePicks(state);
  const weights = pool.weights;

  const raw = deriveNations(nations, schedule, state.results);
  const catalog = new Map(nations.map((n) => [n.code, n]));

  // enrich each record with catalog facts, live strength, and points
  const byCode = {};
  for (const n of nations) {
    const rec = raw[n.code];
    const merged = { ...n, ...rec, strength: liveStrength(n, rec), prior: liveStrength(n, null) };
    merged.points = points(merged, weights);
    merged.groupPoints = points({ ...(rec.groupOnly || {}), KOW: 0, champion: false }, weights);
    byCode[n.code] = merged;
  }

  const standings = buildStandings(byCode, players, picks, weights);
  const groupLeader = groupStageLeader(byCode, players, picks, weights);
  const payouts = computePayouts(pool, standings, groupLeader);
  const draft = draftState(pool.draftOrder, picks);

  return { byCode, standings, groupLeader, payouts, draft, picks, weights };
}

/** Owner (managerId) of each nation under the current picks. */
export function ownerByCode(picks) {
  const m = {};
  for (const p of picks) m[p.code] = p.managerId;
  return m;
}

/** Winner side of an entered score ("home" | "away" | null for a genuine draw). */
function enteredWinner(hs, as, shootoutWinner) {
  if (hs > as) return "home";
  if (as > hs) return "away";
  return shootoutWinner === "home" || shootoutWinner === "away" ? shootoutWinner : null;
}

/**
 * Build the Monte-Carlo SimInput from live strengths + ownership + standings.
 * Matches already entered become "locked" so the simulator treats them as fact (and
 * does NOT re-credit their points — those are already in each manager's baseTotal),
 * simulating only the unplayed remainder of the tournament.
 */
export function buildSimInput(state, derived, { runs, seed }) {
  const { nations: nationData, players, pool, schedule, bracket } = state.data;
  const owner = ownerByCode(derived.picks);

  const nations = {};
  const groups = {};
  for (const n of nationData) {
    const rec = derived.byCode[n.code] || {};
    nations[n.code] = { code: n.code, strength: rec.strength ?? 50, ownerId: owner[n.code] || null, group: n.group };
    (groups[n.group] = groups[n.group] || []).push(n.code);
  }

  // Split entered results into already-played group vs knockout matches (keyed by the
  // unordered pair so the simulator can look them up regardless of home/away order).
  const lockedGroup = {}, lockedKO = {};
  for (const f of schedule) {
    const sc = state.results[f.id];
    if (!sc || f.home === "TBD" || f.away === "TBD") continue;
    if (!Number.isInteger(sc.hs) || !Number.isInteger(sc.as)) continue;
    const key = pairKey(f.home, f.away);
    if (f.stage === "Group") {
      lockedGroup[key] = { [f.home]: sc.hs, [f.away]: sc.as };
    } else {
      const side = enteredWinner(sc.hs, sc.as, sc.shootoutWinner);
      if (!side) continue; // a KO entered as a draw with no shootout winner is unresolved → let the sim play it
      lockedKO[key] = { winner: side === "home" ? f.home : f.away, [f.home]: sc.hs, [f.away]: sc.as };
    }
  }

  const managers = players.map((p) => {
    const row = derived.standings.find((r) => r.id === p.id);
    return { membershipId: p.id, baseTotal: row ? row.total : 0 };
  });

  return {
    nations, groups, bracket, weights: derived.weights, managers,
    lockedGroup, lockedKO,
    runs, seed, strengthScale: pool.sim?.strengthScale,
  };
}

/** Fixtures whose kickoff day equals `now`'s day (in venue tz-agnostic UTC date). */
export function todaysFixtures(state, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  return state.data.schedule.filter((f) => f.kickoff.slice(0, 10) === today);
}

/** A fixture's live status from results + clock. */
export function fixtureStatus(fixture, results, now = new Date()) {
  if (results[fixture.id]) return "final";
  const k = new Date(fixture.kickoff).getTime();
  const t = now.getTime();
  if (t >= k && t < k + 2 * 60 * 60 * 1000) return "live";
  if (t >= k) return "final"; // kicked off, awaiting entry
  return "upcoming";
}

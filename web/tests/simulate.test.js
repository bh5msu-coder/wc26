import { describe, it, expect } from "vitest";
import {
  makeRng, poisson, sigmoid, percentileOfSorted,
  simulateMatch, simulateGroupMatch, knockoutSidePoints, pairKey,
  simulateTournament, simulate, fillR32,
} from "../src/logic/simulate.js";
import bracket from "../data/bracket.json";

const GROUP_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
const W = { win: 5, draw: 2, goal: 1, cs: 2, ko: 3, champ: 15 };
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/**
 * Build a full 48-team, 12-group field. `strengthFor(code, idx)` lets a test bias the
 * field; owners are assigned round-robin across the given managers.
 */
function buildField({ managers = ["m1", "m2", "m3"], strengthFor = () => 60 } = {}) {
  const nations = {}, groups = {};
  let idx = 0;
  for (const g of GROUP_LETTERS) {
    groups[g] = [];
    for (let i = 0; i < 4; i++) {
      const code = g + (i + 1);
      nations[code] = { code, strength: strengthFor(code, idx), ownerId: managers[idx % managers.length], group: g };
      groups[g].push(code);
      idx++;
    }
  }
  return { nations, groups };
}

const baseInput = (o = {}) => {
  const { nations, groups } = o.field || buildField();
  const managers = (o.managers || ["m1", "m2", "m3"]).map((id) => ({ membershipId: id, baseTotal: o.base ?? 0 }));
  return {
    nations, groups, bracket, weights: W, managers,
    lockedGroup: {}, lockedKO: {}, runs: 1500, seed: 12345, strengthScale: 40, ...o,
  };
};

describe("primitives", () => {
  it("makeRng is deterministic and in [0,1)", () => {
    const a = makeRng(1), b = makeRng(1);
    expect(Array.from({ length: 8 }, () => a())).toEqual(Array.from({ length: 8 }, () => b()));
    const r = makeRng(9);
    for (let i = 0; i < 500; i++) { const x = r(); expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(1); }
  });
  it("poisson mean ≈ lambda; sigmoid bounded/monotone", () => {
    const r = makeRng(7);
    const xs = Array.from({ length: 20000 }, () => poisson(3, r));
    expect(sum(xs) / xs.length).toBeCloseTo(3, 1);
    expect(sigmoid(0)).toBeCloseTo(0.5, 9);
    expect(sigmoid(10)).toBeGreaterThan(0.99);
    expect(sigmoid(1)).toBeGreaterThan(sigmoid(0));
  });
  it("percentileOfSorted boundaries + empty guard", () => {
    const s = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentileOfSorted(s, 0)).toBe(1);
    expect(percentileOfSorted(s, 100)).toBe(10);
    expect(percentileOfSorted([], 50)).toBe(0);
  });
  it("pairKey is order-independent", () => {
    expect(pairKey("ARG", "BRA")).toBe(pairKey("BRA", "ARG"));
  });
});

describe("match model", () => {
  it("knockoutSidePoints arithmetic", () => {
    expect(knockoutSidePoints(true, 2, 0, W)).toBe(5 + 3 + 2 + 2); // win+ko+2goals+cs = 12
    expect(knockoutSidePoints(false, 0, 2, W)).toBe(0);
  });
  it("KO match yields a distinct winner; strong beats weak >85%", () => {
    const nat = { S: { code: "S", strength: 99 }, Wk: { code: "Wk", strength: 1 } };
    const r = makeRng(3);
    for (let i = 0; i < 300; i++) {
      const o = simulateMatch("S", "Wk", nat, 40, r);
      expect(new Set([o.winner, o.loser])).toEqual(new Set(["S", "Wk"]));
    }
    let sw = 0; const T = 2000; const r2 = makeRng(5);
    for (let i = 0; i < T; i++) if (simulateMatch("S", "Wk", nat, 40, r2).winner === "S") sw++;
    expect(sw / T).toBeGreaterThan(0.85);
  });
  it("group match can draw and returns goal counts", () => {
    const nat = { A: { code: "A", strength: 60 }, B: { code: "B", strength: 60 } };
    const r = makeRng(11);
    let draws = 0; const T = 3000;
    for (let i = 0; i < T; i++) { const m = simulateGroupMatch("A", "B", nat, 40, r); expect(m.gh).toBeGreaterThanOrEqual(0); expect(m.ga).toBeGreaterThanOrEqual(0); if (m.gh === m.ga) draws++; }
    expect(draws).toBeGreaterThan(0); // draws are a legal group outcome
  });
});

describe("tournament", () => {
  it("advances exactly 4 SF, 2 finalists, crowns a finalist; only owned credited", () => {
    const input = { ...baseInput(), scale: 40 };
    const run = simulateTournament(input, makeRng(42));
    expect(Object.keys(run.reachedSf)).toHaveLength(4);
    expect(Object.keys(run.reachedFinal)).toHaveLength(2);
    expect(Object.keys(run.reachedFinal)).toContain(run.champion);
    expect(Object.keys(run.addedByOwner).every((id) => ["m1", "m2", "m3"].includes(id))).toBe(true);
  });
  it("fillR32 never pits two teams from the same group against each other", () => {
    // Winners/runners-up are keyed by group letter; best-thirds get assigned to slots.
    // Encode each team's group in its code so we can check every R32 pairing.
    const winners = {}, runners = {};
    for (const g of GROUP_LETTERS) { winners[g] = `${g}-W`; runners[g] = `${g}-R`; }
    const groupOf = (code) => code.split("-")[0];
    // Try several different advancing-thirds sets (which groups' thirds qualify varies).
    const thirdSets = [
      ["A", "B", "C", "D", "E", "F", "G", "H"],
      ["A", "C", "E", "G", "I", "J", "K", "L"],
      ["B", "D", "F", "H", "I", "J", "K", "L"],
    ];
    for (const set of thirdSets) {
      const thirds = set.map((g) => ({ code: `${g}-T`, group: g }));
      const pairs = fillR32(bracket, winners, runners, thirds);
      expect(pairs).toHaveLength(16);
      for (const [home, away] of pairs) {
        expect(home).toBeTruthy();
        expect(away).toBeTruthy();
        expect(groupOf(home)).not.toBe(groupOf(away)); // no same-group R32 tie
      }
      // Every advancing third is placed exactly once.
      const placed = pairs.flat().filter((c) => c.endsWith("-T"));
      expect(new Set(placed).size).toBe(8);
    }
  });
});

describe("simulate orchestration", () => {
  it("is reproducible for a fixed seed", () => {
    expect(simulate(baseInput())).toEqual(simulate(baseInput()));
  });
  it("obeys tournament conservation laws", () => {
    const res = simulate(baseInput());
    expect(sum(res.nations.map((n) => n.champProb))).toBeCloseTo(1, 6);
    expect(sum(res.nations.map((n) => n.finalProb))).toBeCloseTo(2, 6);
    expect(sum(res.nations.map((n) => n.sfProb))).toBeCloseTo(4, 6);
    expect(sum(res.managers.map((m) => m.winProb))).toBeCloseTo(1, 6);
  });
  it("keeps probabilities in [0,1] and percentiles ordered", () => {
    const res = simulate(baseInput({ base: 30 }));
    for (const m of res.managers) {
      for (const p of [m.winProb, m.podiumProb]) { expect(p).toBeGreaterThanOrEqual(0); expect(p).toBeLessThanOrEqual(1); }
      expect(m.worst).toBeLessThanOrEqual(m.p10);
      expect(m.p10).toBeLessThanOrEqual(m.p90);
      expect(m.p90).toBeLessThanOrEqual(m.best);
      expect(m.expectedAdded).toBeGreaterThanOrEqual(0);
    }
  });
  it("gives a stronger team a higher title chance", () => {
    // Make A1 the strongest team in the field, D4 among the weakest.
    const field = buildField({ strengthFor: (code) => (code === "A1" ? 99 : code === "D4" ? 25 : 55) });
    const res = simulate(baseInput({ field }));
    const a1 = res.nations.find((n) => n.code === "A1");
    const d4 = res.nations.find((n) => n.code === "D4");
    expect(a1.champProb).toBeGreaterThan(d4?.champProb ?? 0);
  });
  it("does not re-credit already-entered group matches (locking contract)", () => {
    // Lock every group match 0-0: the group stage is fully played, so the simulator
    // must credit ZERO group points — only the unplayed knockouts may add points.
    const field = buildField();
    const lockedGroup = {};
    for (const g of Object.keys(field.groups)) {
      const cs = field.groups[g];
      for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) lockedGroup[pairKey(cs[i], cs[j])] = { [cs[i]]: 0, [cs[j]]: 0 };
    }
    const lockedRes = simulate(baseInput({ field, lockedGroup, runs: 1000 }));
    const openRes = simulate(baseInput({ field, runs: 1000 }));
    const lockedAdded = sum(lockedRes.managers.map((m) => m.expectedAdded));
    const openAdded = sum(openRes.managers.map((m) => m.expectedAdded));
    // Removing 72 group games' worth of credit must drop the total added points materially.
    expect(lockedAdded).toBeLessThan(openAdded * 0.6);
  });
});

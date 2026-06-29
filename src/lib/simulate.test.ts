import { describe, it, expect } from "vitest";
import {
  makeRng,
  poisson,
  sigmoid,
  percentileOfSorted,
  simulateMatch,
  simulateGroupMatch,
  knockoutSidePoints,
  pairKey,
  fillR32,
  simulate,
  FULL_BRACKET,
  type SimInput,
  type SimNation,
} from "./simulate";
import type { Weights } from "./types";

const WEIGHTS: Weights = { win: 5, draw: 2, goal: 1, cs: 2, ko: 3, champ: 15 };
const GROUP_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Build a full 48-team, 12-group field; owners assigned round-robin across `managers`. */
function buildField(opts: { managers?: string[]; strengthFor?: (code: string, idx: number) => number } = {}) {
  const managers = opts.managers ?? ["m1", "m2", "m3"];
  const strengthFor = opts.strengthFor ?? (() => 60);
  const nations: Record<string, SimNation> = {};
  const groups: Record<string, string[]> = {};
  let idx = 0;
  for (const g of GROUP_LETTERS) {
    groups[g] = [];
    for (let i = 0; i < 4; i++) {
      const code = `${g}${i + 1}`;
      nations[code] = { code, strength: strengthFor(code, idx), ownerId: managers[idx % managers.length], group: g };
      groups[g].push(code);
      idx++;
    }
  }
  return { nations, groups };
}

function baseInput(overrides: Partial<SimInput> = {}): SimInput {
  const { nations, groups } = overrides.nations && overrides.groups
    ? { nations: overrides.nations, groups: overrides.groups }
    : buildField();
  return {
    nations,
    groups,
    weights: WEIGHTS,
    managers: [
      { membershipId: "m1", baseTotal: 40 },
      { membershipId: "m2", baseTotal: 38 },
      { membershipId: "m3", baseTotal: 35 },
    ],
    lockedGroup: {},
    lockedKO: {},
    runs: 1500,
    strengthScale: 40,
    seed: 12345,
    ...overrides,
  };
}

/* ── Layer 1: pure math primitives ─────────────────────────────────────── */

describe("makeRng", () => {
  it("is deterministic for a given seed", () => {
    const a = makeRng(1);
    const b = makeRng(1);
    expect(Array.from({ length: 10 }, () => a())).toEqual(Array.from({ length: 10 }, () => b()));
  });
  it("stays within [0, 1)", () => {
    const r = makeRng(99);
    for (let i = 0; i < 1000; i++) {
      const x = r();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe("poisson", () => {
  it("returns non-negative integers with mean ≈ lambda", () => {
    const r = makeRng(7);
    const samples = Array.from({ length: 20000 }, () => poisson(3, r));
    for (const k of samples.slice(0, 200)) {
      expect(Number.isInteger(k)).toBe(true);
      expect(k).toBeGreaterThanOrEqual(0);
    }
    expect(mean(samples)).toBeCloseTo(3, 1);
  });
});

describe("sigmoid", () => {
  it("maps 0 to 0.5 and is bounded and monotonic", () => {
    expect(sigmoid(0)).toBeCloseTo(0.5, 12);
    expect(sigmoid(-10)).toBeLessThan(0.01);
    expect(sigmoid(10)).toBeGreaterThan(0.99);
    expect(sigmoid(1)).toBeGreaterThan(sigmoid(0));
  });
});

describe("percentileOfSorted", () => {
  const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  it("returns min at p0 and max at p100, clamps, guards empty", () => {
    expect(percentileOfSorted(sorted, 0)).toBe(1);
    expect(percentileOfSorted(sorted, 100)).toBe(10);
    expect(percentileOfSorted(sorted, -20)).toBe(1);
    expect(percentileOfSorted(sorted, 200)).toBe(10);
    expect(percentileOfSorted([], 50)).toBe(0);
  });
});

describe("pairKey", () => {
  it("is order-independent", () => {
    expect(pairKey("ARG", "BRA")).toBe(pairKey("BRA", "ARG"));
  });
});

/* ── Layer 2: match model ──────────────────────────────────────────────── */

describe("knockoutSidePoints", () => {
  it("scores wins, losses, goals and clean sheets", () => {
    expect(knockoutSidePoints(true, 2, 0, WEIGHTS)).toBe(12); // 5+3+2+2
    expect(knockoutSidePoints(true, 3, 1, WEIGHTS)).toBe(11); // 5+3+3
    expect(knockoutSidePoints(false, 0, 2, WEIGHTS)).toBe(0);
    expect(knockoutSidePoints(false, 1, 0, WEIGHTS)).toBe(3); // 1 goal + cs
  });
});

describe("simulateMatch / simulateGroupMatch", () => {
  const nat: Record<string, SimNation> = {
    STRONG: { code: "STRONG", strength: 99, ownerId: "a", group: "A" },
    WEAK: { code: "WEAK", strength: 1, ownerId: "b", group: "A" },
  };
  it("KO match yields a distinct winner; strong beats weak >85%", () => {
    const r = makeRng(5);
    let strongWins = 0;
    const N = 2000;
    for (let i = 0; i < N; i++) {
      const o = simulateMatch("STRONG", "WEAK", nat, 40, r);
      expect(new Set([o.winner, o.loser])).toEqual(new Set(["STRONG", "WEAK"]));
      if (o.winner === "STRONG") strongWins++;
    }
    expect(strongWins / N).toBeGreaterThan(0.85);
  });
  it("group match allows draws and returns goal counts", () => {
    const even: Record<string, SimNation> = {
      A: { code: "A", strength: 60, ownerId: null, group: "A" },
      B: { code: "B", strength: 60, ownerId: null, group: "A" },
    };
    const r = makeRng(11);
    let draws = 0;
    for (let i = 0; i < 3000; i++) {
      const m = simulateGroupMatch("A", "B", even, 40, r);
      expect(m.gh).toBeGreaterThanOrEqual(0);
      expect(m.ga).toBeGreaterThanOrEqual(0);
      if (m.gh === m.ga) draws++;
    }
    expect(draws).toBeGreaterThan(0);
  });
});

/* ── Layer 3: bracket fill ─────────────────────────────────────────────── */

describe("fillR32", () => {
  it("never pits two teams from the same group, and places all 8 thirds once", () => {
    const winners: Record<string, string> = {};
    const runners: Record<string, string> = {};
    for (const g of GROUP_LETTERS) {
      winners[g] = `${g}-W`;
      runners[g] = `${g}-R`;
    }
    const groupOf = (code: string) => code.split("-")[0];
    const thirdSets = [
      ["A", "B", "C", "D", "E", "F", "G", "H"],
      ["A", "C", "E", "G", "I", "J", "K", "L"],
      ["B", "D", "F", "H", "I", "J", "K", "L"],
    ];
    for (const set of thirdSets) {
      const thirds = set.map((g) => ({ code: `${g}-T`, group: g }));
      const pairs = fillR32(FULL_BRACKET, winners, runners, thirds);
      expect(pairs).toHaveLength(16);
      for (const [home, away] of pairs) {
        expect(home).toBeTruthy();
        expect(away).toBeTruthy();
        expect(groupOf(home as string)).not.toBe(groupOf(away as string));
      }
      const placed = pairs.flat().filter((c): c is string => !!c && c.endsWith("-T"));
      expect(new Set(placed).size).toBe(8);
    }
  });
});

/* ── Layer 4: orchestration ────────────────────────────────────────────── */

describe("simulate", () => {
  it("is reproducible for a fixed seed and reports the run count", () => {
    expect(simulate(baseInput())).toEqual(simulate(baseInput()));
    expect(simulate(baseInput({ runs: 800 })).runs).toBe(800);
  });

  it("obeys tournament conservation laws (champ→1, final→2, last-4→4, win→1)", () => {
    const res = simulate(baseInput());
    expect(sum(res.nations.map((n) => n.champProb))).toBeCloseTo(1, 6);
    expect(sum(res.nations.map((n) => n.finalProb))).toBeCloseTo(2, 6);
    expect(sum(res.nations.map((n) => n.sfProb))).toBeCloseTo(4, 6);
    expect(sum(res.managers.map((m) => m.winProb))).toBeCloseTo(1, 6);
  });

  it("keeps probabilities in [0,1], orders percentiles, never lowers a manager below base", () => {
    const res = simulate(baseInput());
    const baseById = new Map(baseInput().managers.map((m) => [m.membershipId, m.baseTotal]));
    for (const m of res.managers) {
      for (const p of [m.winProb, m.podiumProb]) {
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThanOrEqual(1);
      }
      expect(m.expectedAdded).toBeGreaterThanOrEqual(0);
      expect(m.worst).toBeGreaterThanOrEqual(baseById.get(m.membershipId)!);
      expect(m.worst).toBeLessThanOrEqual(m.p10);
      expect(m.p10).toBeLessThanOrEqual(m.p90);
      expect(m.p90).toBeLessThanOrEqual(m.best);
    }
  });

  it("gives a stronger team a higher title chance", () => {
    const field = buildField({ strengthFor: (code) => (code === "A1" ? 99 : code === "D4" ? 25 : 55) });
    const res = simulate(baseInput({ nations: field.nations, groups: field.groups }));
    const a1 = res.nations.find((n) => n.code === "A1")!;
    const d4 = res.nations.find((n) => n.code === "D4");
    expect(a1.champProb).toBeGreaterThan(d4?.champProb ?? 0);
  });

  it("does not re-credit already-entered group matches (locking contract)", () => {
    const field = buildField();
    const lockedGroup: SimInput["lockedGroup"] = {};
    for (const g of Object.keys(field.groups)) {
      const cs = field.groups[g];
      for (let i = 0; i < cs.length; i++)
        for (let j = i + 1; j < cs.length; j++) lockedGroup![pairKey(cs[i], cs[j])] = { [cs[i]]: 0, [cs[j]]: 0 };
    }
    const locked = simulate(baseInput({ nations: field.nations, groups: field.groups, lockedGroup, runs: 1000 }));
    const open = simulate(baseInput({ nations: field.nations, groups: field.groups, runs: 1000 }));
    const lockedAdded = sum(locked.managers.map((m) => m.expectedAdded));
    const openAdded = sum(open.managers.map((m) => m.expectedAdded));
    expect(lockedAdded).toBeLessThan(openAdded * 0.6); // 72 group games removed from the credited pool
  });
});

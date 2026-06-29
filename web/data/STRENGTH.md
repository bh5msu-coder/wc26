# Team strength model — how the projection rates nations

The Monte-Carlo projection (Odds tab) drives every match off a single number per
nation: **strength**, on a 20–99 scale. It is computed in `web/src/logic/strength.js`
and combines three signals, in order of how much they move:

```
liveStrength = clamp( priorStrength + liveFormDelta , 20 , 99 )
priorStrength = clamp( fifaPointsToStrength(fifaPoints) + strengthAdj , 20 , 99 )
```

### 1. FIFA-points base (objective)
`fifaPointsToStrength` maps the FIFA/Coca-Cola ranking points to 20–99 linearly
(≈1300 pts → 20, ≈1880 pts → 95). This is the objective backbone.

### 2. `strengthAdj` — the expert overlay (this file)
FIFA points lag squad quality, trajectory, and tournament pedigree. `strengthAdj`
(in `nations.json`, one integer per nation) is a **bounded nudge** layered on top.
It is deliberately modest so it shapes rather than overrides the ranking.

Rubric (each factor a few points, summed and capped to roughly **−8…+12**):
- **Squad quality vs ranking** — when the talent on the pitch clearly exceeds the
  ranking points. The standout is **Norway (+12)**: a Haaland/Ødegaard core whose
  FIFA points are depressed by years without a major-tournament appearance.
- **Tournament pedigree** — repeated deep runs / recent finals (e.g. Argentina,
  Brazil, Germany, Croatia, Uruguay, Japan's 2022 giant-killing).
- **Trajectory** — young sides trending up (Türkiye, Austria, Ecuador) get a small
  plus; aging cores past their peak (Belgium) get none.
- **Confederation context** — modest credit for sides that consistently
  over-perform their ranking on the big stage.

These are **editable**. As real form, injuries, and squad news land before and
during the tournament, adjust the per-nation value — the projection picks it up on
the next run. Keep them bounded; large swings belong in the FIFA-points base.

### 3. Live form (automatic, in-tournament)
Once results are entered, `liveFormDelta` adds a bounded delta (≈ −12…+14) from each
nation's actual record so far — points-per-game, goals, clean-sheet rate, and
knockout wins, weighted by how many games they've played (so one match barely moves
it, a full group stage moves it fully). This is what makes the odds tighten as the
tournament unfolds; it requires no manual editing.

### What the simulator does with it
`simulate.js` plays the rest of the tournament forward thousands of times: each
group from its current table, then the full Round-of-32 bracket. A stronger nation
scores more (Poisson goal expectation from the strength gap) and wins shootouts more
often. Already-entered results are locked in and never re-simulated.

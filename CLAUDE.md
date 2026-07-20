# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Two apps in one repo

This repository contains **two separate applications** that both implement the same World Cup 2026
draft-pool game. They deploy independently on Vercel and do **not** share code:

- **Root (`src/`)** — the primary app. Next.js 14 App Router + TypeScript + Tailwind + Prisma
  (Postgres) + Auth.js. Multi-pool, authenticated. Deployed as the **`wc26`** Vercel project
  (root directory). This is the app users mean by "the site" (it has the mobile "More" nav sheet,
  login, multiple pools).
- **`web/`** — a framework-free, zero-dependency vanilla-JS static app (its own `package.json`,
  Vite build, own tiny store/router/dom). Single-pool, no backend (optional Supabase sync).
  Deployed as the **`wilboi_world_cup`** Vercel project (root directory = `web`). Documented in
  `web/ARCHITECTURE.md`; has its own `run-wb26wc` skill under `web/.claude/skills`.

**Always confirm which app a request targets.** Bugs/features usually live in one, not both. The
two Monte-Carlo simulators (`src/lib/simulate.ts` and `web/src/logic/simulate.js`) are parallel
ports — fixing one does **not** fix the other.

## Commands

Root app (run from repo root):
- `npm run dev` — Next dev server.
- `npm run build` — `prisma generate`, then (only if `$DATABASE_URL` is set) `prisma db push` +
  seed, then `next build`.
- `npm test` — Vitest, scoped by `vitest.config.ts` to `src/**/*.test.ts` (root only).
- Single test: `npx vitest run src/lib/simulate.test.ts` or add `-t "partial test name"`.
- `npx tsc --noEmit` — typecheck. `npm run lint` — `next lint`.
- DB: `npm run db:push`, `npm run db:seed` (`tsx prisma/seed.ts`), `npm run db:studio`.

`web/` app (run from `web/`): `npm test`, `npm run build` (vite), `npm run dev`, `npm run preview`.
Root `npm test` does **not** run `web/`'s tests — test `web/` separately with `cd web && npm test`.

**CI** (`.github/workflows`, job "Typecheck & test") runs `npm ci` → `npx tsc --noEmit` → `npm test`
**at repo root**, so it only validates the **root** app (tsconfig includes `**/*.ts(x)`; `web/` is
`.js` and excluded). The `web/` app is not covered by CI. Vercel builds both projects on every PR.

**Install gotcha:** `npm ci` runs a `postinstall` that calls `prisma generate` (network). If the
network is blocked, `npm ci --ignore-scripts` gets `node_modules` (typecheck of Prisma-touching
files will then error until `prisma generate` succeeds — those errors are environmental, not real).

## Root app architecture

Data is **global vs per-pool**, and this split matters everywhere:
- **Global, shared across all pools:** `Nation` and `Fixture` rows. A `Nation` carries its live
  cumulative record (`W/D/L/GF/CS/KOW`, `alive`, `champion`, `round`) **and** its `strength` and
  `group` — all updated by results sync, not per pool.
- **Per-pool:** `Pool`, `Membership` (a manager in a pool), `Pick` (draft), and the pool's scoring
  `Weights`. Pools differ only by who drafted what and the weights.

Layers:
- `src/app/**` — App Router pages. Pool routes live under `src/app/pools/[poolId]/{,, draft, squad,
  teams, fixtures, bracket, predictions, scoring}`. Server components fetch data; interactive parts
  are `*Client.tsx` client components.
- `src/server/**` — `"server-only"` data layer. `getPoolView(poolId, userId)` authorizes membership
  and computes standings; `getFixtures()` returns all fixtures. `*-actions.ts` are server actions
  (create/join pool, save scoring, etc.).
- `src/lib/**` — **pure domain logic, no DOM/DB**, unit-tested in isolation: `scoring.ts`,
  `simulate.ts`, `form.ts` (strength model), `results.ts` (sync), `groups.ts`, `types.ts`.
  `db.ts`/`session.ts` are the Prisma client and auth helpers.
- `prisma/` — `schema.prisma`, plus `seed-data.ts` (the canonical nation/fixture/strength-adjust
  data) consumed by `seed.ts`.

### The strength model (spans `form.ts` + `results.ts` + `seed-data.ts`)
A nation's `strength` (20–99) is the single input the predictor uses, and it blends three signals:
`liveStrength = clamp(strengthFromPoints(fifaPoints) + STRENGTH_ADJ[code] + boundedLiveFormDelta)`.
`strengthFromPoints` + `STRENGTH_ADJ` (an expert research overlay in `seed-data.ts`) form the prior;
`results.ts#syncResults` fetches the external football-data API, recomputes each nation's record,
and re-derives `strength` from the record so far. Editing expert judgement = editing `STRENGTH_ADJ`.

### The Monte-Carlo predictor (`src/lib/simulate.ts`)
Simulates the **full 48-team tournament** each run: every group forward from its current table →
derive 12 winners / 12 runners-up / 8 best thirds → fill the `FULL_BRACKET` Round-of-32 topology
(FIFA 2026 rules: winners avoid winners in R32, thirds always face a winner, no same-group ties) →
play R32→Final. Already-entered results are **locked** (`lockedGroup`/`lockedKO`) and never
re-credited (their points are already in each manager's `baseTotal`); only unplayed matches are
simulated and credited. The module is pure and layered (primitives → match → tournament →
orchestration), every layer exported for `simulate.test.ts`. Conservation laws hold each run
(champion→1, final→2, last-4→4, pool-win→1).

**Critical wiring:** the predictions page (`src/app/pools/[poolId]/predictions/page.tsx`) must pass
**all** nations + `groups` + locked fixture results into `simulate`. A prior bug fed only the eight
current quarter-final nations, so any manager without a QF team projected to exactly their current
score — regression-test this by confirming every manager gets non-zero `expectedAdded`.

Scoring (`scoring.ts`): `points(record, weights)` = `win*W + draw*D + goal*GF + cs*CS + ko*KOW +
(champion ? champ : 0)`. A knockout win counts as **both** a win and a KO win. `points` accepts any
structural subset (`Scorable`), so a sim tally can be scored without a full `NationRecord`.

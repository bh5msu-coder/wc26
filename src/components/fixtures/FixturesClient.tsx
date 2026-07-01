"use client";

import * as React from "react";
import { Card, Chip, Flag, LiveDot, SectionLabel } from "@/components/ui/primitives";

export type FxRow = {
  id: string; stage: string; homeCode: string; awayCode: string;
  hs: number | null; as: number | null; status: string; minute: string | null;
  whenLabel: string | null; venue: string | null;
};
type Nat = { code: string; flag: string; ownerId: string | null };

// whenLabel is stored as "<day> · <time>" in ET, e.g. "Jun 11 · 8:00 PM".
// Seed/placeholder rows may carry only a day — fall back gracefully.
function splitWhen(label: string | null): { day: string; time: string | null } {
  if (!label) return { day: "To be scheduled", time: null };
  const idx = label.indexOf(" · ");
  if (idx === -1) return { day: label, time: null };
  return { day: label.slice(0, idx), time: label.slice(idx + 3) };
}

const MS_PER_DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Best-effort midnight timestamp for a fixture day label ("Jun 11", "Today", …). null if unparseable. */
function dayTimestamp(label: string, now: Date): number | null {
  const todayStart = startOfDay(now);
  const l = label.toLowerCase();
  if (l.includes("today")) return todayStart;
  if (l.includes("yesterday")) return todayStart - MS_PER_DAY;
  if (l.includes("tomorrow")) return todayStart + MS_PER_DAY;
  // "Jun 11", "June 11", "Jun. 11"
  const m = label.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})/);
  if (m) {
    const parsed = new Date(`${m[1]} ${m[2]}, ${now.getFullYear()}`);
    if (!Number.isNaN(parsed.getTime())) return startOfDay(parsed);
  }
  return null;
}

/**
 * Group fixtures into day buckets (consecutive same-day rows, which `sort` keeps
 * chronological), then order them most-recent-first: today, then past descending,
 * then future ascending, with any undated/TBD buckets last.
 */
function orderFixtureDays(fixtures: FxRow[]): { label: string; rows: FxRow[] }[] {
  const groups: { label: string; rows: FxRow[] }[] = [];
  for (const fx of fixtures) {
    const label = splitWhen(fx.whenLabel).day;
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.rows.push(fx);
    else groups.push({ label, rows: [fx] });
  }
  const now = new Date();
  const todayStart = startOfDay(now);
  const annotated = groups.map((g, origin) => ({ ...g, ts: dayTimestamp(g.label, now), origin }));
  const pastOrToday = annotated.filter((g) => g.ts != null && g.ts <= todayStart).sort((a, b) => b.ts! - a.ts!);
  const future = annotated.filter((g) => g.ts != null && g.ts > todayStart).sort((a, b) => a.ts! - b.ts!);
  const undated = annotated.filter((g) => g.ts == null).sort((a, b) => a.origin - b.origin);
  return [...pastOrToday, ...future, ...undated].map(({ label, rows }) => ({ label, rows }));
}

function Side({ n, won }: { n?: Nat; won?: boolean }) {
  return (
    <div className="flex items-center gap-2.5" style={{ opacity: won === false ? 0.5 : 1 }}>
      <Flag flag={n?.flag ?? "🏳️"} size={28} />
      <span className="text-[14px] font-bold">{n?.code ?? "TBD"}</span>
      {n?.ownerId && <span className="h-1.5 w-1.5 rounded-full" style={{ background: "var(--accent)" }} title="Drafted in your pool" />}
    </div>
  );
}

function Row({ fx, byCode }: { fx: FxRow; byCode: Map<string, Nat> }) {
  const home = byCode.get(fx.homeCode);
  const away = byCode.get(fx.awayCode);
  const hasScore = fx.hs != null && fx.as != null;
  const homeWon = hasScore ? (fx.hs as number) > (fx.as as number) : undefined;
  const awayWon = hasScore ? (fx.as as number) > (fx.hs as number) : undefined;
  return (
    <div className="flex items-center justify-between border-b py-3 last:border-b-0" style={{ borderColor: "var(--line)" }}>
      <div className="flex flex-col gap-2">
        <Side n={home} won={fx.status === "final" ? homeWon : undefined} />
        <Side n={away} won={fx.status === "final" ? awayWon : undefined} />
      </div>
      <div className="flex items-center gap-3">
        {hasScore && (
          <div className="display text-right" style={{ fontSize: 18, width: 16, fontVariantNumeric: "tabular-nums", lineHeight: 1.5 }}>
            <div style={{ opacity: homeWon === false ? 0.5 : 1 }}>{fx.hs}</div>
            <div style={{ opacity: awayWon === false ? 0.5 : 1 }}>{fx.as}</div>
          </div>
        )}
        <div className="w-[60px] text-right">
          {fx.status === "live" && <Chip tone="live" style={{ fontSize: 10.5 }}><LiveDot /> {fx.minute ?? "LIVE"}</Chip>}
          {fx.status === "final" && <Chip tone="muted" style={{ fontSize: 10.5 }}>FT</Chip>}
          {fx.status === "upcoming" && <div className="text-[11px] font-semibold" style={{ color: "var(--dim)" }}>{splitWhen(fx.whenLabel).time ?? "TBD"}</div>}
          {fx.venue && <div className="mt-1 text-[10px]" style={{ color: "var(--faint)" }}>{fx.venue}</div>}
        </div>
      </div>
    </div>
  );
}

export function FixturesClient({ fixtures, nations, poolName }: { fixtures: FxRow[]; nations: Nat[]; poolName: string }) {
  const byCode = React.useMemo(() => new Map(nations.map((n) => [n.code, n])), [nations]);
  const [mine, setMine] = React.useState(false);

  const isMine = (fx: FxRow) => !!(byCode.get(fx.homeCode)?.ownerId || byCode.get(fx.awayCode)?.ownerId);
  const shown = mine ? fixtures.filter(isMine) : fixtures;

  // Most-recent-first: today's matches at the top (played + still-to-come today),
  // then yesterday, then older; upcoming future days sit at the very bottom.
  const days = React.useMemo(() => orderFixtureDays(shown), [shown]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-[0.22em]" style={{ color: "var(--faint)" }}>{fixtures.length} matches · times in ET</div>
          <h1 className="display" style={{ fontSize: 30 }}>Fixtures</h1>
        </div>
        <div className="flex gap-1 rounded-full p-1" style={{ background: "var(--surface)", border: "1px solid var(--line)" }}>
          {([["all", "All"], ["mine", "My teams"]] as const).map(([k, label]) => {
            const active = (k === "mine") === mine;
            return (
              <button key={k} onClick={() => setMine(k === "mine")} className="rounded-full px-3.5 py-1.5 text-[12px] font-bold" style={{ background: active ? "var(--accent)" : "transparent", color: active ? "var(--accent-ink)" : "var(--dim)" }}>
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {days.map((d) => (
        <div key={d.label}>
          <SectionLabel>{d.label}</SectionLabel>
          <Card style={{ padding: "2px 16px" }}>
            {d.rows.map((fx) => <Row key={fx.id} fx={fx} byCode={byCode} />)}
          </Card>
        </div>
      ))}

      {shown.length === 0 && <SectionLabel>No fixtures for your teams yet.</SectionLabel>}

      <p className="text-[12px]" style={{ color: "var(--faint)" }}>
        A green dot marks a nation drafted in <strong style={{ color: "var(--dim)" }}>{poolName}</strong>.
      </p>
    </div>
  );
}

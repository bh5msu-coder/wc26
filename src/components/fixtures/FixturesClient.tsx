"use client";

import * as React from "react";
import { Card, Chip, Flag, LiveDot, SectionLabel } from "@/components/ui/primitives";

export type FxRow = {
  id: string; stage: string; homeCode: string; awayCode: string;
  hs: number | null; as: number | null; status: string; minute: string | null;
  whenLabel: string | null; venue: string | null;
};
type Nat = { code: string; flag: string; ownerId: string | null };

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
          {fx.status === "upcoming" && <div className="text-[11px] font-semibold" style={{ color: "var(--dim)" }}>{fx.whenLabel ?? "TBD"}</div>}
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

  // group by day label, preserving fixture order
  const days: { label: string; rows: FxRow[] }[] = [];
  for (const fx of shown) {
    const label = fx.whenLabel ?? "To be scheduled";
    const last = days[days.length - 1];
    if (last && last.label === label) last.rows.push(fx);
    else days.push({ label, rows: [fx] });
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="text-[11px] font-extrabold uppercase tracking-[0.22em]" style={{ color: "var(--faint)" }}>{fixtures.length} matches</div>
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

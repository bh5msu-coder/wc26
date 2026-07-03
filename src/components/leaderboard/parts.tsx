import * as React from "react";
import { Avatar, Chip, LiveDot } from "@/components/ui/primitives";
import { Icon } from "@/components/ui/Icon";
import type { PoolView, StandingRow } from "@/lib/types";

export function HeroCard({ pool, liveScore }: { pool: PoolView; liveScore?: string }) {
  const me = pool.standings.find((s) => s.manager.isYou) ?? pool.standings[0];
  const second = pool.standings[1];
  const lead = me.total - (second ? second.total : 0);

  return (
    <div
      className="relative overflow-hidden"
      style={{
        borderRadius: 24, padding: "20px 20px 18px",
        background: "linear-gradient(155deg, #18263b 0%, #111824 70%)",
        border: "1px solid var(--line-strong)", boxShadow: "0 18px 40px rgba(0,0,0,0.35)",
      }}
    >
      <div className="absolute" style={{ top: -60, right: -40, width: 200, height: 200, borderRadius: 999, background: "var(--accent)", opacity: 0.16, filter: "blur(34px)" }} />

      <div className="relative mb-4 flex items-center gap-2">
        <Chip tone="accent"><Icon name="trophy" size={12} /> {me.rank === 1 ? "1ST PLACE" : `RANK ${me.rank}`}</Chip>
        <div className="ml-auto text-[12px] font-semibold" style={{ color: "var(--dim)" }}>{me.alive} alive</div>
      </div>

      <div className="relative flex items-end justify-between">
        <div className="flex items-center gap-3">
          <Avatar name={me.manager.name} color={me.manager.color} size={48} />
          <div>
            <div className="text-[13px] font-semibold" style={{ color: "var(--dim)" }}>Your total</div>
            <div className="text-[18px] font-extrabold">{me.manager.name}</div>
          </div>
        </div>
        <div className="text-right leading-none">
          <div className="display" style={{ fontSize: 64, fontVariantNumeric: "tabular-nums" }}>{me.total}</div>
          <div className="mt-1 text-[11px] font-bold uppercase tracking-[0.1em]" style={{ color: "var(--faint)" }}>points</div>
        </div>
      </div>

      <div className="relative mt-4 flex items-center gap-2 border-t pt-3" style={{ borderColor: "var(--line)" }}>
        <div className="text-[12.5px] font-semibold" style={{ color: "var(--dim)" }}>
          {lead >= 0 ? <><span className="font-extrabold" style={{ color: "var(--accent)" }}>+{lead}</span> clear at the top</> : <><span className="font-extrabold" style={{ color: "var(--neg)" }}>{lead}</span> off the lead</>}
        </div>
        {liveScore && (
          <div className="ml-auto inline-flex items-center gap-2 rounded-full px-3 py-1.5" style={{ background: "var(--chip-bg)", border: "1px solid var(--line)" }}>
            <LiveDot />
            <span className="text-[12px] font-bold">{liveScore}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function StandingRowItem({ row, leader }: { row: StandingRow; leader: number }) {
  const me = row.manager.isYou;
  const gap = leader - row.total;
  const secondary = row.rank === 1 ? "leads" : `−${gap}`;
  return (
    <div
      className="flex items-center gap-3"
      style={{
        padding: "10px 12px", borderRadius: 12,
        background: me ? "rgba(198,255,58,0.08)" : "transparent",
        border: `1px solid ${me ? "rgba(198,255,58,0.28)" : "transparent"}`,
      }}
    >
      <div className="w-5 text-center display" style={{ fontSize: 18, color: row.rank === 1 ? "var(--accent)" : "var(--faint)" }}>{row.rank}</div>
      <Avatar name={row.manager.name} color={row.manager.color} size={34} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-bold">
          {row.manager.name}{me && <span style={{ color: "var(--dim)", fontWeight: 600 }}> · you</span>}
        </div>
        <div className="mt-0.5 text-[11.5px] font-semibold" style={{ color: "var(--faint)" }}>
          {row.alive} alive · {secondary}
        </div>
      </div>
      <div
        className="display text-right"
        style={{ fontSize: 24, width: 44, fontVariantNumeric: "tabular-nums", color: me ? "var(--accent)" : "var(--text)" }}
      >
        {row.total}
      </div>
    </div>
  );
}

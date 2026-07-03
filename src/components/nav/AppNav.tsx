"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Avatar } from "@/components/ui/primitives";

type NavItem = { seg: string; label: string; icon: IconName };
const ITEMS: NavItem[] = [
  { seg: "", label: "Table", icon: "trophy" },
  { seg: "predictions", label: "Odds", icon: "dice" },
  { seg: "fixtures", label: "Fixtures", icon: "calendar" },
  { seg: "squad", label: "Squad", icon: "shield" },
  { seg: "teams", label: "Teams", icon: "users" },
  { seg: "draft", label: "Draft", icon: "swap" },
  { seg: "bracket", label: "Bracket", icon: "ko" },
  { seg: "scoring", label: "Scoring", icon: "info" },
];

export function AppNav({
  poolId, poolName, stageLabel, you, children,
}: {
  poolId: string;
  poolName: string;
  stageLabel: string;
  you: { name: string; color: string };
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const base = `/pools/${poolId}`;
  const isActive = (seg: string) => {
    const href = seg ? `${base}/${seg}` : base;
    return seg ? pathname.startsWith(href) : pathname === base;
  };

  const PRIMARY_SEGS = ["", "predictions", "fixtures", "squad"];
  const primary = PRIMARY_SEGS.map((s) => ITEMS.find((i) => i.seg === s)!);
  const more = ITEMS.filter((i) => !PRIMARY_SEGS.includes(i.seg));
  const moreActive = more.some((i) => isActive(i.seg));
  const [moreOpen, setMoreOpen] = React.useState(false);

  // Sheet behaves like a dialog: Escape closes, page behind doesn't scroll.
  React.useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMoreOpen(false); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [moreOpen]);

  return (
    <div className="min-h-screen md:flex">
      <a href="#main" className="skip-link">Skip to content</a>

      {/* ── Desktop sidebar ── */}
      <aside
        className="sticky top-0 hidden h-screen w-[244px] shrink-0 flex-col justify-between border-r p-5 md:flex"
        style={{ borderColor: "var(--line)", background: "rgba(10,14,21,0.6)" }}
      >
        <div>
          <Link href="/pools" className="mb-7 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-[11px]" style={{ background: "var(--accent)" }}>
              <Icon name="trophy" size={20} color="var(--accent-ink)" />
            </div>
            <div className="display leading-none" style={{ fontSize: 22 }}>WC26</div>
          </Link>

          <div className="mb-1 px-2 text-[10px] font-extrabold uppercase tracking-[0.22em]" style={{ color: "var(--faint)" }}>
            {stageLabel}
          </div>
          <div className="mb-5 px-2 display" style={{ fontSize: 20 }}>{poolName}</div>

          <nav aria-label="Pool sections" className="flex flex-col gap-1">
            {ITEMS.map((it) => {
              const active = isActive(it.seg);
              return (
                <Link
                  key={it.seg}
                  href={it.seg ? `${base}/${it.seg}` : base}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-[12px] px-3 py-2.5 transition-colors ${active ? "" : "hover:bg-white/[0.045]"}`}
                  style={{
                    ...(active ? { background: "var(--surface)" } : {}),
                    border: `1px solid ${active ? "var(--line)" : "transparent"}`,
                    color: active ? "var(--text)" : "var(--dim)",
                  }}
                >
                  <Icon name={it.icon} size={19} color={active ? "var(--accent)" : "var(--faint)"} strokeWidth={active ? 2.1 : 1.7} />
                  <span className="text-[14px] font-bold">{it.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center justify-between rounded-[14px] p-3" style={{ background: "var(--surface)", border: "1px solid var(--line)" }}>
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar name={you.name} color={you.color} size={32} />
            <div className="truncate text-[13px] font-bold">{you.name}</div>
          </div>
          <Link
            href="/api/auth/signout"
            aria-label="Sign out"
            className="-m-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] opacity-60 transition-opacity hover:opacity-100"
          >
            <Icon name="logout" size={18} color="var(--dim)" />
          </Link>
        </div>
      </aside>

      {/* ── Main column ── */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header
          className="sticky top-0 z-30 flex items-center justify-between border-b px-4 py-3 backdrop-blur md:hidden"
          style={{ borderColor: "var(--line)", background: "rgba(10,14,21,0.82)" }}
        >
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-[0.2em]" style={{ color: "var(--faint)" }}>{stageLabel}</div>
            <div className="display" style={{ fontSize: 20 }}>{poolName}</div>
          </div>
          <Avatar name={you.name} color={you.color} size={32} />
        </header>

        <main id="main" className="mx-auto w-full max-w-app flex-1 px-4 pb-28 pt-5 md:px-8 md:pt-8 md:pb-12 lg:px-12 lg:pt-10">
          {children}
        </main>

        {/* Mobile bottom tab bar — 5 primary destinations; the rest live in "More" */}
        <nav
          aria-label="Primary"
          className="fixed inset-x-0 bottom-0 z-30 flex items-stretch border-t pt-1.5 backdrop-blur md:hidden"
          style={{
            borderColor: "var(--line)",
            background: "rgba(10,14,21,0.86)",
            paddingBottom: "max(env(safe-area-inset-bottom), 20px)",
          }}
        >
          {primary.map((it) => {
            const active = isActive(it.seg);
            return (
              <Link
                key={it.seg}
                href={it.seg ? `${base}/${it.seg}` : base}
                onClick={() => setMoreOpen(false)}
                aria-current={active ? "page" : undefined}
                className="relative flex min-h-[48px] flex-1 flex-col items-center justify-center gap-1 py-1"
              >
                {active && <span className="absolute -top-1.5 h-[2.5px] w-7 rounded-full" style={{ background: "var(--accent)" }} />}
                <Icon name={it.icon} size={22} color={active ? "var(--accent)" : "var(--faint)"} strokeWidth={active ? 2.1 : 1.7} />
                <span className="text-[11px] font-bold" style={{ color: active ? "var(--text)" : "var(--faint)" }}>{it.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            aria-label="More sections"
            className="relative flex min-h-[48px] flex-1 flex-col items-center justify-center gap-1 py-1"
          >
            {moreActive && !moreOpen && <span className="absolute -top-1.5 h-[2.5px] w-7 rounded-full" style={{ background: "var(--accent)" }} />}
            <Icon name="grid" size={22} color={moreOpen || moreActive ? "var(--accent)" : "var(--faint)"} strokeWidth={moreOpen || moreActive ? 2.1 : 1.7} />
            <span className="text-[11px] font-bold" style={{ color: moreOpen || moreActive ? "var(--text)" : "var(--faint)" }}>More</span>
          </button>
        </nav>

        {/* Mobile "More" sheet */}
        {moreOpen && (
          <div className="fixed inset-0 z-40 md:hidden" onClick={() => setMoreOpen(false)}>
            <div className="backdrop-enter absolute inset-0" style={{ background: "rgba(0,0,0,0.5)" }} />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="More sections"
              className="sheet-enter absolute inset-x-0 bottom-0 rounded-t-[20px] border-t p-3"
              style={{
                borderColor: "var(--line-strong)",
                background: "var(--surface)",
                paddingBottom: "max(env(safe-area-inset-bottom), 32px)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full" style={{ background: "var(--line-strong)" }} />
              <div className="grid grid-cols-2 gap-2">
                {more.map((it) => {
                  const active = isActive(it.seg);
                  return (
                    <Link
                      key={it.seg}
                      href={it.seg ? `${base}/${it.seg}` : base}
                      onClick={() => setMoreOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className="flex min-h-[48px] items-center gap-3 rounded-[12px] px-3 py-3"
                      style={{ background: active ? "var(--surface-2)" : "var(--chip-bg)", border: `1px solid ${active ? "var(--line-strong)" : "var(--line)"}` }}
                    >
                      <Icon name={it.icon} size={20} color={active ? "var(--accent)" : "var(--faint)"} strokeWidth={active ? 2.1 : 1.7} />
                      <span className="text-[14px] font-bold">{it.label}</span>
                    </Link>
                  );
                })}
              </div>
              <Link
                href="/api/auth/signout"
                onClick={() => setMoreOpen(false)}
                className="mt-2 flex min-h-[48px] items-center justify-center gap-2 rounded-[12px] px-3 py-3"
                style={{ background: "var(--chip-bg)", border: "1px solid var(--line)", color: "var(--dim)" }}
              >
                <Icon name="logout" size={18} color="var(--dim)" /> <span className="text-[14px] font-bold">Sign out</span>
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

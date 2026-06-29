// localStorage-backed user state with schema versioning + JSON export/import.
const KEY = "wb26wc:state";
const SCHEMA = 2;

const DEFAULTS = () => ({
  schemaVersion: SCHEMA,
  results: {},
  draftPicks: null, // null → fall back to the seeded board
  draftSeedVersion: null, // version of the seed the saved picks were tagged against
  currentUserId: null, // null → never chosen (show picker); "" → spectator; else a manager id. LOCAL-only.
  syncPool: null, // { poolId, passcode } when joined to a cloud pool. LOCAL-only (never shared).
  settings: { seed: null, runs: 10000, reducedMotion: "auto" },
  lastSimStamp: null,
});

const migrations = {
  // v1 → v2: introduce per-device identity. Existing installs start unset so the
  // "Who are you?" picker appears once; nothing else changes.
  1: (s) => ({ ...s, schemaVersion: 2, currentUserId: s.currentUserId ?? null }),
};

/** Migrate + fill defaults for a parsed state blob (from storage OR an import). */
function normalize(s) {
  // A string/NaN/missing schemaVersion would skip every migration and stamp the blob
  // as current — coerce to a sane integer floor first so the migration loop runs.
  let v = Number(s.schemaVersion);
  s = { ...s, schemaVersion: Number.isInteger(v) && v >= 1 ? v : 1 };
  while (s.schemaVersion < SCHEMA && migrations[s.schemaVersion]) s = migrations[s.schemaVersion](s);
  // Nested settings merge guarantees a non-null settings object even if the blob
  // carried `settings: null` or omitted keys — callers deref state.settings.* directly.
  return { ...DEFAULTS(), ...s, schemaVersion: SCHEMA, settings: { ...DEFAULTS().settings, ...(s.settings || {}) } };
}

export function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS();
    return normalize(JSON.parse(raw));
  } catch {
    return DEFAULTS();
  }
}

export function save(partial) {
  try {
    const cur = load();
    const next = { ...cur, ...partial, schemaVersion: SCHEMA };
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  } catch {
    return null;
  }
}

export function exportJSON() {
  return JSON.stringify({ ...load(), exportedAt: new Date().toISOString() }, null, 2);
}

export function importJSON(text) {
  const parsed = JSON.parse(text);
  if (typeof parsed !== "object" || parsed == null || Array.isArray(parsed)) throw new Error("Not a valid backup file.");
  // Same migration + settings-merge path as load(), so importing an older-schema or
  // partial backup upgrades it instead of stamping a stale shape as the current version.
  const merged = normalize(parsed);
  localStorage.setItem(KEY, JSON.stringify(merged));
  return merged;
}

export function resetLocal() {
  localStorage.removeItem(KEY);
  return DEFAULTS();
}

// Tier-A sharing: a compact, URL-safe snapshot of the SHARED pool state
// (results + draft) — no backend. Compressed with the browser-native
// CompressionStream (gzip) when available, base64url-encoded. The chosen
// identity (currentUserId) and local preferences are never included.

// Single source of truth for the shared slice: each field declares how to read
// a default and how an INCOMING snapshot merges over the LOCAL copy. Add a field
// here and it automatically flows through sharedSlice / decodeSnapshot / mergeShared.
const SHARED = {
  // Per-match: incoming wins for matches it carries; local-only matches are kept.
  results: { def: () => ({}), pick: (v) => v || {}, merge: (l, i) => ({ ...(l || {}), ...(i || {}) }) },
  // Whole-board: adopt the incoming draft if it has one, else keep local.
  draftPicks: { def: () => null, pick: (v) => v || null, merge: (l, i) => i || l || null },
  // Version tag travels with the picks so the boot guard can validate them.
  draftSeedVersion: { def: () => null, pick: (v) => v ?? null, merge: (l, i) => i ?? l ?? null },
};
export const SHARED_FIELDS = Object.keys(SHARED);

/** Pull only the shared slice of state. */
export function sharedSlice(state) {
  const out = {};
  for (const k of SHARED_FIELDS) out[k] = SHARED[k].pick(state[k]);
  return out;
}

function bytesToB64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

async function gzip(str) {
  const cs = new CompressionStream("gzip");
  const stream = new Blob([str]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function gunzip(bytes) {
  const ds = new DecompressionStream("gzip");
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Response(stream).text();
}

/** Encode the shared slice into a URL-safe token. First char flags the codec. */
export async function encodeSnapshot(state) {
  const json = JSON.stringify({ v: 1, ...sharedSlice(state) });
  if (typeof CompressionStream === "function") {
    return "g" + bytesToB64url(await gzip(json));
  }
  return "r" + bytesToB64url(new TextEncoder().encode(json));
}

/** Decode a token back into a normalized shared-slice object. Throws on malformed input. */
export async function decodeSnapshot(token) {
  if (!token || token.length < 2) throw new Error("Empty share code.");
  const flag = token[0];
  const bytes = b64urlToBytes(token.slice(1));
  const json = flag === "g" ? await gunzip(bytes) : new TextDecoder().decode(bytes);
  const obj = JSON.parse(json);
  if (typeof obj !== "object" || obj == null) throw new Error("Not a valid share code.");
  // Reject a structurally-wrong results map early so downstream code can trust the shape.
  if (obj.results != null && (typeof obj.results !== "object" || Array.isArray(obj.results))) {
    throw new Error("Share code has a malformed results map.");
  }
  const out = {};
  for (const k of SHARED_FIELDS) out[k] = SHARED[k].pick(obj[k]);
  return out;
}

/** Deterministic merge of an incoming shared slice over the local one. */
export function mergeShared(local, incoming, mode) {
  const out = {};
  for (const k of SHARED_FIELDS) {
    const l = local ? local[k] : undefined;
    const i = incoming ? incoming[k] : undefined;
    out[k] = mode === "replace" ? SHARED[k].pick(i) : SHARED[k].merge(l, i);
  }
  return out;
}

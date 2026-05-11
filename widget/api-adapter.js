/**
 * API adapter — translates the public demo endpoint's snake_case wire format
 * into the screener-style column-keyed rows that computeHeatmapRow expects.
 *
 * Keeping the adapter here (instead of forking the math) guarantees the
 * marketing-site demo heatmap stays bit-identical to the in-app screener.
 */

// TEMPORARY: pointed at local Django for testing. REVERT before committing!
// const API_URL = 'https://api.optionsleveling.com/api/public/demo-elasticity/';
const API_URL = 'http://localhost:8000/api/public/demo-elasticity/';
const SNAPSHOT_URL = 'data/elasticity-snapshot.json';

/**
 * Map one wire-format contract into a screener row.
 * IV from the API is decimal form (e.g. 0.28). computeHeatmapRow auto-detects
 * percentage form (`> 5 ? /100 : v`) so passing decimal works.
 */
export function mapApiToRow(c) {
  return {
    'Ticker': c.ticker,
    'Option Type': c.type,
    'Position Type': c.position,
    'Strike': c.strike,
    'Expiration': c.expiration,
    'Current Premium': c.current_premium,
    'Underlying Price': c.underlying_price,
    'Implied Volatility': c.iv,
    'Days Until Expiration': c.days_until_exp,
    'Strike Offset Label': c.strike_offset_label,
  };
}

/**
 * Fetch the static fallback snapshot committed to the repo.
 * Only used when the live endpoint is unreachable.
 */
export async function fetchSnapshot() {
  const res = await fetch(SNAPSHOT_URL, { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Snapshot fetch failed: ${res.status}`);
  }
  return res.json();
}

/**
 * Fetch live data from the public Django endpoint.
 * The endpoint serves a DB-cached row in most cases (server-side TTL ~30min)
 * so this call is cheap for visitors after the first one in any window.
 *
 * Returns { ok, status, data, error, stale }.
 *   ok=true  → data is the parsed JSON payload
 *   stale    → server marked the response with X-Demo-Stale (Polygon outage)
 *   ok=false → status is the HTTP code (or 0 for network error); error is human-readable
 */
export async function fetchLive() {
  try {
    const res = await fetch(API_URL, { cache: 'no-cache' });
    if (res.status === 429) {
      return { ok: false, status: 429, error: 'Rate limited' };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    }
    const stale = res.headers.get('X-Demo-Stale') === 'true';
    const data = await res.json();
    return { ok: true, status: 200, data, stale };
  } catch (err) {
    return { ok: false, status: 0, error: err.message || 'Network error' };
  }
}

/** Format a relative-time string (e.g. "3m ago") from an ISO timestamp. */
export function formatRelativeTime(isoString) {
  if (!isoString) return '';
  const then = new Date(isoString);
  if (isNaN(then.getTime())) return '';
  const seconds = Math.max(0, Math.round((Date.now() - then.getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}

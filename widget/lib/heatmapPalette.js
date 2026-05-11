/**
 * Red→green heatmap palette.
 *
 * Copied verbatim from stocktimus_app/frontend/src/theme/heatmapPalette.js
 * so the marketing-site demo coloring stays identical to the in-app heatmap.
 */

// Ordered from highest to lowest. First match wins.
export const GAIN_PCT_TIERS = [
  { min: 200,  backgroundColor: '#085041', color: '#ffffff' }, // dark green
  { min: 100,  backgroundColor: '#0F6E56', color: '#ffffff' },
  { min: 50,   backgroundColor: '#1D9E75', color: '#ffffff' },
  { min: 20,   backgroundColor: '#5DCAA5', color: '#000000' },
  { min: 0,    backgroundColor: '#9FE1CB', color: '#000000' }, // light green
  { min: -30,  backgroundColor: '#D3D1C7', color: '#000000' }, // gray
  { min: -60,  backgroundColor: '#F09595', color: '#000000' }, // light red
  { min: -Infinity, backgroundColor: '#791F1F', color: '#ffffff' }, // dark red
];

/**
 * Return a {backgroundColor, color} style for a value against a tier table.
 */
export function getColorForValue(value, tiers) {
  if (value == null || Number.isNaN(value)) return {};
  for (const tier of tiers) {
    if (value >= tier.min) {
      return { backgroundColor: tier.backgroundColor, color: tier.color };
    }
  }
  return {};
}

/** Premium-gain % heatmap. */
export function getColorForGainPct(pct) {
  return getColorForValue(pct, GAIN_PCT_TIERS);
}

/** Green-only multiplier gradient (kept for parity; widget uses gain-pct). */
export function getMultiplierColor(value) {
  if (value == null || Number.isNaN(value) || value <= 0) return {};
  if (value < 2)  return { backgroundColor: 'rgba(34, 197, 94, 0.1)' };
  if (value < 4)  return { backgroundColor: 'rgba(34, 197, 94, 0.2)' };
  if (value < 6)  return { backgroundColor: 'rgba(34, 197, 94, 0.3)' };
  if (value < 10) return { backgroundColor: 'rgba(34, 197, 94, 0.4)' };
  if (value < 20) return { backgroundColor: 'rgba(34, 197, 94, 0.5)' };
  return { backgroundColor: 'rgba(34, 197, 94, 0.6)' };
}

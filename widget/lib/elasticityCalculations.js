/**
 * Elasticity Heatmap Calculations
 * Client-side computation of premium gain % for screener-style rows
 * across multiple underlying % change scenarios using Black-Scholes.
 *
 * Copied from stocktimus_app/frontend/src/utils/elasticityCalculations.js.
 * Only difference: the import path for heatmapPalette is local ('./heatmapPalette')
 * instead of cross-directory ('../theme/heatmapPalette'). The math is identical
 * so the marketing-site demo heatmap stays bit-identical to the in-app screener.
 */

import { blackScholes } from './blackScholes.js';
import {
  getColorForGainPct,
  getMultiplierColor,
} from './heatmapPalette.js';

const RISK_FREE_RATE = 0.05;

/**
 * The full superset of scenarios the user can multi-select in the settings
 * panel. Mirrors stocktimus_app/frontend/src/utils/elasticityCalculations.js.
 */
export const ALL_SCENARIOS = [-50, -35, -20, -10, -5, 0, 5, 10, 15, 20, 35, 50, 100, 200, 1000];

/**
 * Default selected scenarios — the subset that's checked on first render and
 * what Reset restores to. Matches the in-app default.
 */
export const DEFAULT_SCENARIOS = [-20, -10, -5, 5, 10, 15, 20, 35, 50, 100, 200];

/**
 * Compute heatmap data for a single contract row across all given scenarios.
 * @param {Object} row - Row keyed by screener-style column names
 * @param {number|null} daysToExit - Fixed days override, or null to use the row's own Days to Gain
 * @param {number[]} scenarios - Array of scenario percentages
 * @param {number|null} daysToExitPercent - Percentage of expiration (0-1), or null
 */
export function computeHeatmapRow(row, daysToExit, scenarios, daysToExitPercent = null) {
  const underlyingPrice = parseFloat(row['Underlying Price']);
  const strike = parseFloat(row['Strike']);
  const daysUntilExp = parseFloat(row['Days Until Expiration']);
  const currentPremium = parseFloat(row['Current Premium']);
  const rawIV = parseFloat(row['Implied Volatility']);
  const optionType = row['Option Type']?.toLowerCase();
  const positionType = row['Position Type']?.toLowerCase();
  const isSell = positionType === 'sell';

  if (!underlyingPrice || !strike || !daysUntilExp || !currentPremium || !optionType ||
      isNaN(underlyingPrice) || isNaN(strike) || isNaN(daysUntilExp) || isNaN(currentPremium)) {
    return {};
  }

  // Guard against very small premiums (avoids infinity).
  if (currentPremium < 0.01) {
    return {};
  }

  // IV: if > 5, assume percentage form and convert to decimal.
  const iv = rawIV > 5 ? rawIV / 100 : rawIV;
  if (!iv || isNaN(iv) || iv <= 0) {
    return {};
  }

  let effectiveDaysToExit;
  if (daysToExitPercent !== null && daysToExitPercent !== undefined) {
    effectiveDaysToExit = Math.max(1, Math.round(daysUntilExp * daysToExitPercent));
  } else if (daysToExit !== null && daysToExit !== undefined) {
    effectiveDaysToExit = daysToExit;
  } else {
    effectiveDaysToExit = parseFloat(row['Days to Gain']) || Math.max(1, Math.round(daysUntilExp * 0.35));
  }

  const timeToTarget = Math.max((daysUntilExp - effectiveDaysToExit) / 365, 0.0001);
  const result = {};

  for (const scenarioPct of scenarios) {
    const simulatedStock = underlyingPrice * (1 + scenarioPct / 100);
    if (simulatedStock <= 0) {
      result[scenarioPct] = { premiumGain: null, multiplier: null, simulatedStock: null, projectedPremium: null };
      continue;
    }

    const projectedPremium = blackScholes(
      simulatedStock, strike, timeToTarget, RISK_FREE_RATE, iv, optionType
    );

    let premiumGain = 0;
    if (currentPremium > 0) {
      if (isSell) {
        premiumGain = ((currentPremium - projectedPremium) / currentPremium) * 100;
      } else {
        premiumGain = ((projectedPremium - currentPremium) / currentPremium) * 100;
      }
    }

    const multiplier = scenarioPct !== 0
      ? premiumGain / Math.abs(scenarioPct)
      : null;

    result[scenarioPct] = { premiumGain, multiplier, simulatedStock, projectedPremium };
  }

  return result;
}

/**
 * Get heatmap cell color based on display mode.
 * Marketing widget always uses 'premiumGain'.
 */
export function getHeatmapCellColor(value, displayMode) {
  if (displayMode === 'multiplier') {
    return getMultiplierColor(value);
  }
  return getColorForGainPct(value);
}

/**
 * Format premium gain percentage.
 *   < 1000: 1 decimal (e.g., 345.2%)
 *   ≥ 1000: no decimals, commas (e.g., 12,345%)
 */
export function formatPremiumGain(value) {
  if (value == null || isNaN(value)) return '--';
  const num = Number(value);
  const abs = Math.abs(num);
  if (abs < 1000) {
    return `${num.toFixed(1)}%`;
  }
  const formatted = Math.round(num).toLocaleString('en-US');
  return `${formatted}%`;
}

/** Format a scenario column header label (e.g., "-20%", "+10%", "0%"). */
export function formatScenarioLabel(scenarioPct) {
  if (scenarioPct === 0) return '0%';
  return scenarioPct > 0 ? `+${scenarioPct}%` : `${scenarioPct}%`;
}

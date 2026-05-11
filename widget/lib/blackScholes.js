/**
 * Black-Scholes option pricing model implementation
 * Ported from Python backend (contracts/utils/options_analysis.py)
 *
 * Copied verbatim from stocktimus_app/frontend/src/utils/blackScholes.js
 * so the marketing-site demo math stays bit-identical to the in-app screener.
 */

/**
 * Normal cumulative distribution function
 * @param {number} x - Input value
 * @returns {number} CDF value
 */
function normCDF(x) {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;

  // Save the sign of x
  const sign = x >= 0 ? 1 : -1;
  x = Math.abs(x) / Math.sqrt(2);

  // A&S formula 7.1.26
  const t = 1.0 / (1.0 + p * x);
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);

  return 0.5 * (1.0 + sign * y);
}

/**
 * Black-Scholes call option price calculation
 */
export function blackScholesCall(S, K, T, r, sigma) {
  if (T <= 0 || sigma <= 0 || S <= 0 || K <= 0) {
    return Math.max(S - K, 0);
  }
  if (S / K > 1000 || K / S > 1000) {
    return Math.max(S - K, 0);
  }
  try {
    const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * Math.sqrt(T));
    const d2 = d1 - sigma * Math.sqrt(T);
    if (isNaN(d1) || isNaN(d2) || !isFinite(d1) || !isFinite(d2)) {
      return Math.max(S - K, 0);
    }
    const callPrice = S * normCDF(d1) - K * Math.exp(-r * T) * normCDF(d2);
    if (isNaN(callPrice) || !isFinite(callPrice) || callPrice < 0) {
      return Math.max(S - K, 0);
    }
    return callPrice;
  } catch (error) {
    return Math.max(S - K, 0);
  }
}

/**
 * Black-Scholes put option price calculation
 */
export function blackScholesPut(S, K, T, r, sigma) {
  if (T <= 0 || sigma <= 0 || S <= 0 || K <= 0) {
    return Math.max(K - S, 0);
  }
  if (S / K > 1000 || K / S > 1000) {
    return Math.max(K - S, 0);
  }
  try {
    const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * Math.sqrt(T));
    const d2 = d1 - sigma * Math.sqrt(T);
    if (isNaN(d1) || isNaN(d2) || !isFinite(d1) || !isFinite(d2)) {
      return Math.max(K - S, 0);
    }
    const putPrice = K * Math.exp(-r * T) * normCDF(-d2) - S * normCDF(-d1);
    if (isNaN(putPrice) || !isFinite(putPrice) || putPrice < 0) {
      return Math.max(K - S, 0);
    }
    return putPrice;
  } catch (error) {
    return Math.max(K - S, 0);
  }
}

/**
 * Dispatcher by option type.
 */
export function blackScholes(S, K, T, r, sigma, optionType) {
  if (optionType === 'call') {
    return blackScholesCall(S, K, T, r, sigma);
  } else if (optionType === 'put') {
    return blackScholesPut(S, K, T, r, sigma);
  } else {
    throw new Error(`Invalid option type: ${optionType}`);
  }
}

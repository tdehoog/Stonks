const RISK_FREE_RATE = 0.042;

export function normPdf(x) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

/**
 * Standard normal cumulative distribution function (Abramowitz & Stegun 7.1.26)
 */
export function normCdf(x) {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const poly = ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t;
  const erf = 1 - poly * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * erf);
}

export function yearsToExpiry(expiryISO, nowMs = Date.now()) {
  if (!expiryISO) return 30 / 365.25;
  // US equity/options expire at 16:00 ET (~21:00 UTC)
  const expMs = Date.parse(`${expiryISO}T21:00:00Z`);
  if (Number.isNaN(expMs)) return 30 / 365.25;
  const diffYears = (expMs - nowMs) / (365.25 * 86400 * 1000);
  return Math.max(diffYears, 0);
}

export function daysToExpiry(expiryISO, nowMs = Date.now()) {
  if (!expiryISO) return 30;
  const expMs = Date.parse(`${expiryISO}T21:00:00Z`);
  if (Number.isNaN(expMs)) return 30;
  return Math.max(0, Math.ceil((expMs - nowMs) / 86400000));
}

export function blackScholesPrice(type, S, K, T, r = RISK_FREE_RATE, sigma = 0.3) {
  const optType = String(type || 'CALL').toUpperCase();
  const isCall = optType === 'CALL' || optType === 'C';
  const intrinsic = isCall ? Math.max(0, S - K) : Math.max(0, K - S);

  if (S <= 0 || K <= 0) {
    return {
      price: 0,
      delta: 0,
      gamma: 0,
      theta: 0,
      vega: 0,
      rho: 0,
      intrinsic: 0,
      timeValue: 0,
    };
  }

  if (T <= 1e-6 || sigma <= 1e-6) {
    return {
      price: Number(intrinsic.toFixed(4)),
      delta: isCall ? (S > K ? 1 : 0) : S < K ? -1 : 0,
      gamma: 0,
      theta: 0,
      vega: 0,
      rho: 0,
      intrinsic: Number(intrinsic.toFixed(4)),
      timeValue: 0,
    };
  }

  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const pdfD1 = normPdf(d1);
  const discK = K * Math.exp(-r * T);

  let price;
  let delta;
  let theta;
  let rho;

  if (isCall) {
    const cdfD1 = normCdf(d1);
    const cdfD2 = normCdf(d2);
    price = S * cdfD1 - discK * cdfD2;
    delta = cdfD1;
    theta = (-(S * pdfD1 * sigma) / (2 * sqrtT) - r * discK * cdfD2) / 365;
    rho = (K * T * Math.exp(-r * T) * cdfD2) / 100;
  } else {
    const cdfNegD1 = normCdf(-d1);
    const cdfNegD2 = normCdf(-d2);
    price = discK * cdfNegD2 - S * cdfNegD1;
    delta = normCdf(d1) - 1;
    theta = (-(S * pdfD1 * sigma) / (2 * sqrtT) + r * discK * cdfNegD2) / 365;
    rho = (-K * T * Math.exp(-r * T) * cdfNegD2) / 100;
  }

  const gamma = pdfD1 / (S * sigma * sqrtT);
  const vega = (S * pdfD1 * sqrtT) / 100;
  const clampedPrice = Math.max(intrinsic, price);
  const timeValue = Math.max(0, clampedPrice - intrinsic);

  return {
    price: Number(clampedPrice.toFixed(4)),
    delta: Number(delta.toFixed(5)),
    gamma: Number(gamma.toFixed(5)),
    theta: Number(theta.toFixed(5)),
    vega: Number(vega.toFixed(5)),
    rho: Number(rho.toFixed(5)),
    intrinsic: Number(intrinsic.toFixed(4)),
    timeValue: Number(timeValue.toFixed(4)),
  };
}

export function impliedVolatility(type, marketPrice, S, K, T, r = RISK_FREE_RATE) {
  if (S <= 0 || K <= 0 || T <= 1e-6 || !Number.isFinite(marketPrice) || marketPrice <= 0) {
    return 0.25;
  }
  const optType = String(type || 'CALL').toUpperCase();
  const isCall = optType === 'CALL' || optType === 'C';
  const intrinsic = isCall
    ? Math.max(0, S - K * Math.exp(-r * T))
    : Math.max(0, K * Math.exp(-r * T) - S);

  if (marketPrice <= intrinsic + 1e-4) {
    return 0.08;
  }

  let low = 0.05;
  let high = 3.0;
  let sigma = 0.3;

  // Check bounds
  const minVal = blackScholesPrice(optType, S, K, T, r, low).price;
  const maxVal = blackScholesPrice(optType, S, K, T, r, high).price;
  if (marketPrice <= minVal) return low;
  if (marketPrice >= maxVal) return high;

  // Hybrid Newton-Raphson + bisection
  for (let i = 0; i < 32; i++) {
    const res = blackScholesPrice(optType, S, K, T, r, sigma);
    const diff = res.price - marketPrice;
    if (Math.abs(diff) < 1e-4) break;

    if (diff > 0) {
      high = sigma;
    } else {
      low = sigma;
    }

    const vegaRaw = res.vega * 100;
    if (vegaRaw > 1e-5) {
      const newton = sigma - diff / vegaRaw;
      if (newton > low && newton < high) {
        sigma = newton;
        continue;
      }
    }
    sigma = 0.5 * (low + high);
  }

  return Number(Math.min(3.0, Math.max(0.05, sigma)).toFixed(4));
}

export function formatContractSymbol(underlying, expiryISO, optionType, strike) {
  const code = String(optionType).toUpperCase().startsWith('P') ? 'P' : 'C';
  return `${String(underlying).toUpperCase()}_${expiryISO}_${code}_${Number(strike).toFixed(2)}`;
}

export function parseContractSymbol(contractSymbol) {
  const parts = String(contractSymbol || '').trim().toUpperCase().split('_');
  if (parts.length !== 4) return null;
  const [underlying, expiry, cp, strikeStr] = parts;
  const strike = Number(strikeStr);
  if (!underlying || !/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !['C', 'P'].includes(cp) || !Number.isFinite(strike)) {
    return null;
  }
  return {
    underlying,
    expiry,
    optionType: cp === 'C' ? 'CALL' : 'PUT',
    strike,
  };
}

function getStrikeStep(spot) {
  if (spot < 15) return 0.5;
  if (spot < 50) return 1;
  if (spot < 150) return 2.5;
  if (spot < 400) return 5;
  if (spot < 1000) return 10;
  return 25;
}

function getSyntheticExpiries() {
  const expiries = [];
  const seen = new Set();
  const base = new Date();
  // Next 4 Fridays
  const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()));
  const day = d.getUTCDay();
  const daysToFriday = (5 - day + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + daysToFriday);

  for (let i = 0; i < 4; i++) {
    const iso = d.toISOString().slice(0, 10);
    if (!seen.has(iso)) {
      seen.add(iso);
      expiries.push(iso);
    }
    d.setUTCDate(d.getUTCDate() + 7);
  }

  // Add ~45d and ~75d Fridays
  for (const extraWeeks of [3, 7]) {
    const m = new Date(d.getTime() + extraWeeks * 7 * 86400 * 1000);
    const iso = m.toISOString().slice(0, 10);
    if (!seen.has(iso)) {
      seen.add(iso);
      expiries.push(iso);
    }
  }
  return expiries;
}

export function generateSyntheticOptionChain(
  symbol,
  spotPrice,
  currency = 'USD',
  baseVol = 0.28,
  expiryFilter = null
) {
  const expiries = getSyntheticExpiries();
  const selectedExpiry =
    expiryFilter && expiries.includes(expiryFilter) ? expiryFilter : expiries[0];

  const S = Math.max(1, Number(spotPrice) || 100);
  const step = getStrikeStep(S);
  const centerStrike = Math.round(S / step) * step;
  const strikes = [];
  for (let i = -7; i <= 7; i++) {
    const k = Number((centerStrike + i * step).toFixed(2));
    if (k > 0) strikes.push(k);
  }

  const T = Math.max(yearsToExpiry(selectedExpiry), 1 / 365);
  const dte = daysToExpiry(selectedExpiry);

  const rows = strikes.map((strike) => {
    const moneyness = (strike - S) / S;
    // Realistic volatility smile / skew
    const ivCall = Math.min(1.5, Math.max(0.12, baseVol + 0.35 * moneyness * moneyness - 0.08 * moneyness));
    const ivPut = Math.min(1.5, Math.max(0.12, ivCall + (moneyness < 0 ? 0.025 : 0.005)));

    const cBs = blackScholesPrice('CALL', S, strike, T, RISK_FREE_RATE, ivCall);
    const pBs = blackScholesPrice('PUT', S, strike, T, RISK_FREE_RATE, ivPut);

    const cSpread = Math.max(0.02, Number((cBs.price * 0.024).toFixed(2)));
    const pSpread = Math.max(0.02, Number((pBs.price * 0.024).toFixed(2)));

    const cBid = Number(Math.max(0.01, cBs.price - cSpread / 2).toFixed(2));
    const cAsk = Number((cBid + cSpread).toFixed(2));
    const pBid = Number(Math.max(0.01, pBs.price - pSpread / 2).toFixed(2));
    const pAsk = Number((pBid + pSpread).toFixed(2));

    const atmFactor = Math.exp(-Math.abs(moneyness) * 14);
    const cVol = Math.max(5, Math.round(420 * atmFactor));
    const pVol = Math.max(5, Math.round(360 * atmFactor));

    return {
      strike,
      expiry: selectedExpiry,
      dte,
      call: {
        contractSymbol: formatContractSymbol(symbol, selectedExpiry, 'CALL', strike),
        type: 'CALL',
        strike,
        expiry: selectedExpiry,
        dte,
        last: Number(cBs.price.toFixed(2)),
        change: 0,
        bid: cBid,
        ask: cAsk,
        mid: Number(((cBid + cAsk) / 2).toFixed(2)),
        volume: cVol,
        openInterest: cVol * 4,
        itm: S > strike,
        iv: Number((ivCall * 100).toFixed(2)),
        delta: cBs.delta,
        gamma: cBs.gamma,
        theta: cBs.theta,
        vega: cBs.vega,
        rho: cBs.rho,
        source: 'BS-MODEL',
      },
      put: {
        contractSymbol: formatContractSymbol(symbol, selectedExpiry, 'PUT', strike),
        type: 'PUT',
        strike,
        expiry: selectedExpiry,
        dte,
        last: Number(pBs.price.toFixed(2)),
        change: 0,
        bid: pBid,
        ask: pAsk,
        mid: Number(((pBid + pAsk) / 2).toFixed(2)),
        volume: pVol,
        openInterest: pVol * 4,
        itm: S < strike,
        iv: Number((ivPut * 100).toFixed(2)),
        delta: pBs.delta,
        gamma: pBs.gamma,
        theta: pBs.theta,
        vega: pBs.vega,
        rho: pBs.rho,
        source: 'BS-MODEL',
      },
    };
  });

  return {
    symbol: symbol.toUpperCase(),
    underlyingPrice: S,
    currency,
    source: 'BS-MODEL',
    expiries: expiries.map((d) => ({ value: d, label: d })),
    selectedExpiry,
    rows,
  };
}

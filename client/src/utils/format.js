export function currencySymbol(currency = 'USD') {
  if (currency === 'EUR') return '€';
  if (currency === 'GBP') return '£';
  if (currency === 'GBp' || currency === 'GBX') return 'GBp ';
  if (currency === 'JPY' || currency === 'CNY') return '¥';
  if (currency === 'CHF') return 'CHF ';
  if (currency === 'CAD') return 'C$';
  if (currency === 'AUD') return 'A$';
  if (currency === 'HKD') return 'HK$';
  if (currency === 'KRW') return '₩';
  if (currency === 'INR') return '₹';
  if (currency === 'SEK' || currency === 'NOK' || currency === 'DKK') return 'kr ';
  if (currency === 'USD') return '$';
  return `${currency} `;
}

export function formatMoney(val, currency = 'USD', decimals = 2) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '--';
  const num = Number(val);
  const abs = Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const sym = currencySymbol(currency);
  return num < 0 ? `-${sym}${abs}` : `${sym}${abs}`;
}

export function formatSignedMoney(val, currency = 'USD', decimals = 2) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '--';
  const num = Number(val);
  const abs = Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const sym = currencySymbol(currency);
  if (num > 0) return `+${sym}${abs}`;
  if (num < 0) return `-${sym}${abs}`;
  return `${sym}${abs}`;
}

export function formatPrice(val, currency = 'USD') {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '--';
  const num = Number(val);
  const decimals = Math.abs(num) > 0 && Math.abs(num) < 2 ? 4 : 2;
  return formatMoney(num, currency, decimals);
}

export function formatPct(val, withSign = true) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '--';
  const num = Number(val);
  const abs = Math.abs(num).toFixed(2);
  if (!withSign) return `${num.toFixed(2)}%`;
  if (num > 0) return `+${abs}%`;
  if (num < 0) return `-${abs}%`;
  return `0.00%`;
}

export function formatCompact(num) {
  if (num === null || num === undefined || !Number.isFinite(Number(num))) return '--';
  const n = Number(num);
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString('en-US');
}

function normCdf(x) {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
    t;
  const erf = 1 - poly * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * erf);
}

export function bsPriceClient(type, S, K, T, r = 0.042, sigma = 0.3) {
  const isCall = String(type).toUpperCase().startsWith('C');
  const intrinsic = isCall ? Math.max(0, S - K) : Math.max(0, K - S);
  if (S <= 0 || K <= 0) return 0;
  if (T <= 1e-5 || sigma <= 1e-5) return intrinsic;
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const discK = K * Math.exp(-r * T);
  if (isCall) {
    return Math.max(intrinsic, S * normCdf(d1) - discK * normCdf(d2));
  }
  return Math.max(intrinsic, discK * normCdf(-d2) - S * normCdf(-d1));
}

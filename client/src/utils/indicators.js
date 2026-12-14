export function computeSMA(candles, period = 20) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) sum -= candles[i - period].close;
    if (i >= period - 1) {
      out.push({ time: candles[i].time, value: Number((sum / period).toFixed(4)) });
    }
  }
  return out;
}

export function computeEMA(candles, period = 50) {
  if (!candles.length) return [];
  const k = 2 / (period + 1);
  const out = [];
  let ema = candles[0].close;
  for (let i = 0; i < candles.length; i++) {
    ema = candles[i].close * k + ema * (1 - k);
    if (i >= Math.min(period - 1, 5)) {
      out.push({ time: candles[i].time, value: Number(ema.toFixed(4)) });
    }
  }
  return out;
}

export function computeVWAP(candles) {
  const out = [];
  let cumPV = 0;
  let cumV = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const tp = (c.high + c.low + c.close) / 3;
    const vol = c.volume > 0 ? c.volume : 1;
    cumPV += tp * vol;
    cumV += vol;
    out.push({ time: c.time, value: Number((cumPV / cumV).toFixed(4)) });
  }
  return out;
}

export function computeBollinger(candles, period = 20, mult = 2) {
  const upper = [];
  const lower = [];
  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = candles[j].close - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / period);
    upper.push({ time: candles[i].time, value: Number((mean + mult * std).toFixed(4)) });
    lower.push({ time: candles[i].time, value: Number((mean - mult * std).toFixed(4)) });
  }
  return { upper, lower };
}

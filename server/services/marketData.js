import {
  blackScholesPrice,
  daysToExpiry,
  formatContractSymbol,
  generateSyntheticOptionChain,
  impliedVolatility,
  parseContractSymbol,
  yearsToExpiry,
} from './blackScholes.js';

const NASDAQ_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Origin: 'https://www.nasdaq.com',
  Referer: 'https://www.nasdaq.com/',
};

const YAHOO_HEADERS = {
  'User-Agent': 'Mozilla/5.0',
  Accept: 'application/json, text/plain, */*',
};

const QUOTE_TTL_OPEN_MS = Number(process.env.QUOTE_TTL_OPEN_MS || 10_000);
const QUOTE_TTL_CLOSED_MS = Number(process.env.QUOTE_TTL_CLOSED_MS || 60_000);
const UPSTREAM_MAX_CONCURRENCY = Math.max(1, Number(process.env.UPSTREAM_MAX_CONCURRENCY || 4));
const UPSTREAM_MIN_INTERVAL_MS = Math.max(0, Number(process.env.UPSTREAM_MIN_INTERVAL_MS || 120));

const TTL = {
  QUOTE: QUOTE_TTL_OPEN_MS,
  SUMMARY: 120_000,
  CHART: 30_000,
  OPTIONS: 45_000,
  MOVERS: 60_000,
  SEARCH: 120_000,
  NEWS: 120_000,
  FX: 120_000,
};

const cache = new Map();
const lastGood = new Map();
const inflight = new Map();

const metrics = {
  cacheHits: 0,
  staleFallbacks: 0,
};

function createProviderState() {
  return {
    active: 0,
    queue: [],
    lastRequestAt: 0,
    backoffUntil: 0,
    consecutiveRateLimits: 0,
    requests: 0,
    rateLimitHits: 0,
    errors: 0,
  };
}

const providerStates = {
  nasdaq: createProviderState(),
  yahoo: createProviderState(),
};

export class RateLimitError extends Error {
  constructor(provider, retryAfterMs) {
    super(`Upstream rate limit (${provider}), retrying in ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = 'RateLimitError';
    this.provider = provider;
    this.retryAfterMs = retryAfterMs;
  }
}

let testProviderOverride = null;

export function setMarketDataTestOverride(overrides) {
  testProviderOverride = overrides;
}

export function clearMarketCache() {
  cache.clear();
  lastGood.clear();
  inflight.clear();
  metrics.cacheHits = 0;
  metrics.staleFallbacks = 0;
  providerStates.nasdaq = createProviderState();
  providerStates.yahoo = createProviderState();
}

function getLocalDayAndMinutes(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hour = Number(map.hour === '24' ? 0 : map.hour);
  const minute = Number(map.minute || 0);
  const weekday = map.weekday;
  return {
    isWeekday: weekday !== 'Sat' && weekday !== 'Sun',
    minutes: hour * 60 + minute,
  };
}

export function getDynamicQuoteTtl(symbol, now = new Date()) {
  const sym = String(symbol || '').trim().toUpperCase();
  const openMs = QUOTE_TTL_OPEN_MS;
  const closedMs = QUOTE_TTL_CLOSED_MS;

  if (/-USD$|-EUR$|-GBP$/i.test(sym)) {
    return openMs;
  }
  if (/=X$/i.test(sym)) {
    const ny = getLocalDayAndMinutes(now, 'America/New_York');
    return ny.isWeekday ? openMs : closedMs;
  }
  if (isPlainUsSymbol(sym) || ['^GSPC', '^IXIC', '^DJI'].includes(sym)) {
    const ny = getLocalDayAndMinutes(now, 'America/New_York');
    return ny.isWeekday && ny.minutes >= 240 && ny.minutes <= 1200 ? openMs : closedMs;
  }
  if (/\.(AS|DE|PA|L|SW|CO|MI|MC|BR|LS|VI|ST|OL|HE)$/i.test(sym) || ['^AEX', '^FTSE', '^GDAXI', '^FCHI'].includes(sym)) {
    const eu = getLocalDayAndMinutes(now, 'Europe/Berlin');
    return eu.isWeekday && eu.minutes >= 450 && eu.minutes <= 1080 ? openMs : closedMs;
  }
  if (/\.(T|HK|KS|TW|AX|SI)$/i.test(sym) || sym === '^N225') {
    const asia = getLocalDayAndMinutes(now, 'Asia/Tokyo');
    return asia.isWeekday && asia.minutes >= 510 && asia.minutes <= 1020 ? openMs : closedMs;
  }

  const ny = getLocalDayAndMinutes(now, 'America/New_York');
  const eu = getLocalDayAndMinutes(now, 'Europe/Berlin');
  const asia = getLocalDayAndMinutes(now, 'Asia/Tokyo');
  const anyOpen =
    (ny.isWeekday && ny.minutes >= 240 && ny.minutes <= 1200) ||
    (eu.isWeekday && eu.minutes >= 450 && eu.minutes <= 1080) ||
    (asia.isWeekday && asia.minutes >= 510 && asia.minutes <= 1020);
  return anyOpen ? openMs : closedMs;
}

export function isQuoteFresh(symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  const hit = cache.get(`quote:${sym}`);
  return Boolean(hit && hit.expiresAt > Date.now());
}

export function getCachedQuote(symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  const hit = cache.get(`quote:${sym}`);
  if (hit?.value) return hit.value;
  return lastGood.get(`quote:${sym}`) || null;
}

export function getMarketDataStats() {
  const now = Date.now();
  const formatProvider = (name) => {
    const s = providerStates[name];
    return {
      requests: s.requests,
      rateLimitHits: s.rateLimitHits,
      errors: s.errors,
      backoffRemainingSec: s.backoffUntil > now ? Math.ceil((s.backoffUntil - now) / 1000) : 0,
    };
  };
  return {
    cacheEntries: cache.size,
    lastGoodEntries: lastGood.size,
    cacheHits: metrics.cacheHits,
    staleFallbacks: metrics.staleFallbacks,
    providers: {
      nasdaq: formatProvider('nasdaq'),
      yahoo: formatProvider('yahoo'),
    },
  };
}

function drainProviderQueue(provider) {
  const state = providerStates[provider] || providerStates.yahoo;
  while (state.active < UPSTREAM_MAX_CONCURRENCY && state.queue.length > 0) {
    const job = state.queue.shift();
    state.active += 1;
    Promise.resolve()
      .then(async () => {
        if (Date.now() < state.backoffUntil) {
          throw new RateLimitError(provider, state.backoffUntil - Date.now());
        }
        const waitMs = state.lastRequestAt + UPSTREAM_MIN_INTERVAL_MS - Date.now();
        if (waitMs > 0) {
          await new Promise((r) => setTimeout(r, waitMs));
        }
        if (Date.now() < state.backoffUntil) {
          throw new RateLimitError(provider, state.backoffUntil - Date.now());
        }
        state.lastRequestAt = Date.now();
        return await job.fn();
      })
      .then(job.resolve, job.reject)
      .finally(() => {
        state.active -= 1;
        drainProviderQueue(provider);
      });
  }
}

function scheduleProviderRequest(provider, fn) {
  const state = providerStates[provider] || providerStates.yahoo;
  if (Date.now() < state.backoffUntil) {
    return Promise.reject(new RateLimitError(provider, state.backoffUntil - Date.now()));
  }
  return new Promise((resolve, reject) => {
    state.queue.push({ fn, resolve, reject });
    drainProviderQueue(provider);
  });
}

async function cachedFetch(key, ttlMs, fetcher) {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now) {
    metrics.cacheHits += 1;
    return hit.value;
  }
  if (inflight.has(key)) {
    return inflight.get(key);
  }
  const p = (async () => {
    try {
      const value = await fetcher();
      cache.set(key, { value, expiresAt: Date.now() + ttlMs });
      lastGood.set(key, value);
      return value;
    } catch (err) {
      if (lastGood.has(key)) {
        metrics.staleFallbacks += 1;
        const staleValue = lastGood.get(key);
        const cooldownMs = Math.min(Math.max(ttlMs, 10_000), 30_000);
        cache.set(key, { value: staleValue, expiresAt: Date.now() + cooldownMs });
        return staleValue;
      }
      throw err;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

async function fetchJson(url, headers, timeoutMs = 6000, provider = 'yahoo') {
  const state = providerStates[provider] || providerStates.yahoo;
  return scheduleProviderRequest(provider, async () => {
    state.requests += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (res.status === 429) {
        const retryHeader = Number(res.headers?.get?.('retry-after'));
        const expBackoff = Math.min(
          300_000,
          30_000 * 2 ** Math.min(state.consecutiveRateLimits, 4)
        );
        const backoffMs =
          Number.isFinite(retryHeader) && retryHeader > 0
            ? Math.min(300_000, retryHeader * 1000)
            : expBackoff;
        state.consecutiveRateLimits += 1;
        state.rateLimitHits += 1;
        state.backoffUntil = Date.now() + backoffMs;
        throw new RateLimitError(provider, backoffMs);
      }
      if (!res.ok) {
        state.errors += 1;
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      state.consecutiveRateLimits = 0;
      return await res.json();
    } catch (err) {
      if (!(err instanceof RateLimitError)) {
        state.errors += 1;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  });
}

export function parseNum(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const s = String(val).trim();
  if (!s || s === '--' || s === 'N/A' || s === 'NA' || s === 'null') return null;
  const cleaned = s.replace(/[$,%\s,]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseHighLow(val) {
  if (!val || typeof val !== 'string') return { high: null, low: null };
  const parts = val.split('/');
  if (parts.length !== 2) return { high: null, low: null };
  return {
    high: parseNum(parts[0]),
    low: parseNum(parts[1]),
  };
}

function isPlainUsSymbol(symbol) {
  return /^[A-Z]{1,6}$/.test(symbol);
}

const KNOWN_ETFS = new Set([
  'SPY', 'QQQ', 'IWM', 'DIA', 'VOO', 'VTI', 'VEA', 'VWO', 'GLD', 'SLV',
  'TLT', 'HYG', 'XLF', 'XLK', 'XLE', 'XLV', 'SOXL', 'SOXS', 'TQQQ', 'SQQQ',
  'ARKK', 'SMH', 'EEM', 'UVXY', 'SHY', 'IEF', 'USO',
]);

async function fetchNasdaqInfoAndSummary(symbol) {
  const firstClass = KNOWN_ETFS.has(symbol) ? 'etf' : 'stocks';
  const secondClass = firstClass === 'stocks' ? 'etf' : 'stocks';

  let assetClass = firstClass;
  let infoJson = await fetchJson(
    `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/info?assetclass=${firstClass}`,
    NASDAQ_HEADERS,
    6000,
    'nasdaq'
  );
  if (!infoJson || !infoJson.data || !infoJson.data.primaryData) {
    infoJson = await fetchJson(
      `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/info?assetclass=${secondClass}`,
      NASDAQ_HEADERS,
      6000,
      'nasdaq'
    );
    assetClass = secondClass;
  }

  if (!infoJson || !infoJson.data || !infoJson.data.primaryData) {
    return null;
  }

  let summaryData = null;
  try {
    summaryData = await cachedFetch(`nasdaq:summary:${symbol}:${assetClass}`, TTL.SUMMARY, async () => {
      const sJson = await fetchJson(
        `https://api.nasdaq.com/api/quote/${encodeURIComponent(symbol)}/summary?assetclass=${assetClass}`,
        NASDAQ_HEADERS,
        6000,
        'nasdaq'
      );
      return sJson?.data?.summaryData || null;
    });
  } catch {
    summaryData = null;
  }

  const d = infoJson.data;
  const p = d.primaryData || {};
  const sec = d.secondaryData || {};

  let price = parseNum(p.lastSalePrice);
  let change = parseNum(p.netChange);
  let changePercent = parseNum(p.percentageChange);
  if (price === null && sec.lastSalePrice) {
    price = parseNum(sec.lastSalePrice);
    change = parseNum(sec.netChange);
    changePercent = parseNum(sec.percentageChange);
  }
  if (price === null) return null;

  const prevCloseFromSummary = parseNum(summaryData?.PreviousClose?.value);
  const prevClose =
    prevCloseFromSummary !== null
      ? prevCloseFromSummary
      : change !== null
        ? Number((price - change).toFixed(4))
        : price;

  const todayHL = parseHighLow(summaryData?.TodayHighLow?.value);
  const w52HL = parseHighLow(summaryData?.FiftTwoWeekHighLow?.value);

  let bid = parseNum(p.bidPrice);
  let ask = parseNum(p.askPrice);
  if (bid === null || bid <= 0 || ask === null || ask <= 0 || bid > ask) {
    const halfSpread = Math.max(0.01, Number((price * 0.00025).toFixed(4)));
    bid = Number(Math.max(0.01, price - halfSpread).toFixed(4));
    ask = Number((price + halfSpread).toFixed(4));
  }

  return {
    symbol,
    name: d.companyName || symbol,
    exchange: d.exchange || 'NASDAQ',
    currency: 'USD',
    assetClass,
    price,
    change: change !== null ? change : Number((price - prevClose).toFixed(4)),
    changePercent:
      changePercent !== null
        ? changePercent
        : prevClose > 0
          ? Number((((price - prevClose) / prevClose) * 100).toFixed(4))
          : 0,
    previousClose: prevClose,
    open: prevClose,
    high: todayHL.high ?? price,
    low: todayHL.low ?? price,
    week52High: w52HL.high ?? price,
    week52Low: w52HL.low ?? price,
    volume: parseNum(p.volume) ?? parseNum(summaryData?.ShareVolume?.value) ?? 0,
    marketCap: parseNum(summaryData?.MarketCap?.value) ?? null,
    bid,
    ask,
    bidSize: parseNum(p.bidSize) ?? 100,
    askSize: parseNum(p.askSize) ?? 100,
    sector: summaryData?.Sector?.value || null,
    industry: summaryData?.Industry?.value || null,
    marketStatus: d.marketStatus || 'Regular Session',
    lastTradeTime: p.lastTradeTimestamp || '',
    isRealTime: Boolean(p.isRealTime),
    source: 'NASDAQ',
  };
}

async function fetchYahooQuote(symbol) {
  const json = await fetchJson(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1m&range=1d`,
    YAHOO_HEADERS,
    6000,
    'yahoo'
  );
  const result = json?.chart?.result?.[0];
  if (!result || !result.meta) {
    throw new Error(`Ticker ${symbol} not found`);
  }
  const m = result.meta;
  const price = Number(m.regularMarketPrice ?? m.chartPreviousClose ?? 0);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error(`No valid quote for ${symbol}`);
  }
  const prevClose = Number(m.chartPreviousClose ?? m.previousClose ?? price);
  const change = Number((price - prevClose).toFixed(4));
  const changePercent =
    typeof m.regularMarketChangePercent === 'number'
      ? Number(m.regularMarketChangePercent.toFixed(4))
      : prevClose > 0
        ? Number(((change / prevClose) * 100).toFixed(4))
        : 0;

  const q = result.indicators?.quote?.[0] || {};
  const opens = (q.open || []).filter((v) => typeof v === 'number');
  const halfSpread = Math.max(price < 2 ? 0.0005 : 0.01, Number((price * 0.0003).toFixed(4)));

  return {
    symbol: m.symbol || symbol,
    name: m.longName || m.shortName || symbol,
    exchange: m.fullExchangeName || m.exchangeName || 'GLOBAL',
    currency: m.currency || 'USD',
    assetClass: (m.instrumentType || 'EQUITY').toLowerCase(),
    price,
    change,
    changePercent,
    previousClose: prevClose,
    open: opens[0] ?? prevClose,
    high: m.regularMarketDayHigh ?? price,
    low: m.regularMarketDayLow ?? price,
    week52High: m.fiftyTwoWeekHigh ?? price,
    week52Low: m.fiftyTwoWeekLow ?? price,
    volume: m.regularMarketVolume ?? 0,
    marketCap: null,
    bid: Number(Math.max(0.0001, price - halfSpread).toFixed(4)),
    ask: Number((price + halfSpread).toFixed(4)),
    bidSize: 100,
    askSize: 100,
    sector: null,
    industry: null,
    marketStatus: m.exchangeTimezoneName || 'Market Data',
    lastTradeTime: m.regularMarketTime
      ? new Date(m.regularMarketTime * 1000).toISOString()
      : '',
    isRealTime: true,
    source: 'YAHOO',
  };
}

export async function getQuote(symbol) {
  const sym = String(symbol || '').trim().toUpperCase();
  if (!sym) throw new Error('Empty symbol provided');

  if (testProviderOverride?.getQuote) {
    return testProviderOverride.getQuote(sym);
  }

  return cachedFetch(`quote:${sym}`, getDynamicQuoteTtl(sym), async () => {
    if (isPlainUsSymbol(sym)) {
      try {
        const nasdaqQuote = await fetchNasdaqInfoAndSummary(sym);
        if (nasdaqQuote) return nasdaqQuote;
      } catch {
        // Fallback to Yahoo
      }
    }
    return await fetchYahooQuote(sym);
  });
}

export async function getBatchQuotes(symbols = []) {
  const clean = [...new Set(symbols.map((s) => String(s).trim().toUpperCase()).filter(Boolean))];
  const results = {};
  const chunkSize = 6;
  for (let i = 0; i < clean.length; i += chunkSize) {
    const chunk = clean.slice(i, i + chunkSize);
    const settled = await Promise.allSettled(chunk.map((sym) => getQuote(sym)));
    settled.forEach((res, idx) => {
      if (res.status === 'fulfilled' && res.value) {
        results[chunk[idx]] = res.value;
      }
    });
  }
  return results;
}

export async function getFxRate(fromCurrency, toCurrency) {
  const rawFrom = String(fromCurrency || 'USD').trim();
  if (rawFrom === 'GBp' || rawFrom === 'GBX') {
    const gbpRate = await getFxRate('GBP', toCurrency);
    return Number((gbpRate / 100).toFixed(6));
  }
  const from = rawFrom.toUpperCase();
  const to = String(toCurrency || 'USD').trim().toUpperCase();
  if (from === to) return 1.0;

  if (testProviderOverride?.getFxRate) {
    return testProviderOverride.getFxRate(from, to);
  }

  const eurUsd = await cachedFetch('fx:EURUSD', TTL.FX, async () => {
    try {
      const q = await fetchYahooQuote('EURUSD=X');
      return q.price > 0 ? q.price : 1.08;
    } catch {
      return 1.08;
    }
  });

  if (from === 'EUR' && to === 'USD') return eurUsd;
  if (from === 'USD' && to === 'EUR') return Number((1 / eurUsd).toFixed(6));

  // Generic pair fallback via Yahoo
  try {
    const pair = `${from}${to}=X`;
    const q = await cachedFetch(`fx:${pair}`, TTL.FX, () => fetchYahooQuote(pair));
    return q.price > 0 ? q.price : 1.0;
  } catch {
    return 1.0;
  }
}

const RANGE_DEFAULTS = {
  '1d': '5m',
  '5d': '15m',
  '1mo': '1h',
  '3mo': '1d',
  '1y': '1d',
  '5y': '1wk',
};

export async function getChart(symbol, range = '1d', interval) {
  const sym = String(symbol || '').trim().toUpperCase();
  const safeRange = RANGE_DEFAULTS[range] ? range : '1d';
  const safeInterval = interval || RANGE_DEFAULTS[safeRange];

  if (testProviderOverride?.getChart) {
    return testProviderOverride.getChart(sym, safeRange, safeInterval);
  }

  return cachedFetch(`chart:${sym}:${safeRange}:${safeInterval}`, TTL.CHART, async () => {
    const fetchYahooChartRaw = async (r, iv) => {
      const json = await fetchJson(
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${encodeURIComponent(iv)}&range=${encodeURIComponent(r)}`,
        YAHOO_HEADERS,
        6000,
        'yahoo'
      );
      return json?.chart?.result?.[0] || null;
    };

    let result = await fetchYahooChartRaw(safeRange, safeInterval);
    if (!result) throw new Error(`No chart data for ${sym}`);

    const extractCandles = (res) => {
      const timestamps = res.timestamp || [];
      const q = res.indicators?.quote?.[0] || {};
      const opens = q.open || [];
      const highs = q.high || [];
      const lows = q.low || [];
      const closes = q.close || [];
      const volumes = q.volume || [];

      const byTime = new Map();
      for (let i = 0; i < timestamps.length; i++) {
        const t = Number(timestamps[i]);
        const o = opens[i];
        const h = highs[i];
        const l = lows[i];
        const c = closes[i];
        if (
          !Number.isFinite(t) ||
          typeof o !== 'number' ||
          typeof h !== 'number' ||
          typeof l !== 'number' ||
          typeof c !== 'number'
        ) {
          continue;
        }
        byTime.set(t, {
          time: t,
          open: Number(o.toFixed(4)),
          high: Number(h.toFixed(4)),
          low: Number(l.toFixed(4)),
          close: Number(c.toFixed(4)),
          volume: typeof volumes[i] === 'number' ? volumes[i] : 0,
        });
      }
      return [...byTime.values()].sort((a, b) => a.time - b.time);
    };

    let candles = extractCandles(result);
    if (safeRange === '1d' && candles.length < 10) {
      try {
        const fallbackRes = await fetchYahooChartRaw('5d', '15m');
        if (fallbackRes) {
          const fbCandles = extractCandles(fallbackRes);
          if (fbCandles.length > candles.length) {
            candles = fbCandles;
            result = fallbackRes;
          }
        }
      } catch {
        // keep whatever candles we got
      }
    }

    // Enrich 1D chart latest bar if live quote is slightly fresher
    if (safeRange === '1d' && candles.length > 0 && isPlainUsSymbol(sym)) {
      try {
        const live = await getQuote(sym);
        const last = candles[candles.length - 1];
        if (live && live.price > 0 && Math.abs(live.price - last.close) / last.close < 0.15) {
          last.close = Number(live.price.toFixed(4));
          last.high = Math.max(last.high, last.close);
          last.low = Math.min(last.low, last.close);
        }
      } catch {
        // ignore enrichment errors
      }
    }

    return {
      symbol: result.meta?.symbol || sym,
      currency: result.meta?.currency || 'USD',
      range: safeRange,
      interval: safeInterval,
      previousClose: result.meta?.chartPreviousClose ?? result.meta?.previousClose ?? null,
      candles,
    };
  });
}

function parseNasdaqExpiryLabel(label) {
  if (!label || typeof label !== 'string') return null;
  const parsed = Date.parse(`${label.trim()} UTC`);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function parseOccFromUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const match = url.match(/(\d{6})([cp])(\d{8})/i);
  if (!match) return null;
  const [, yymmdd, cp, strikeRaw] = match;
  const expiry = `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
  const strike = Number(strikeRaw) / 1000;
  return {
    expiry,
    type: cp.toUpperCase() === 'C' ? 'CALL' : 'PUT',
    strike,
  };
}

export async function getOptionChain(symbol, expiryFilter = null) {
  const sym = String(symbol || '').trim().toUpperCase();
  if (!sym) throw new Error('Empty symbol for options chain');

  if (testProviderOverride?.getOptionChain) {
    return testProviderOverride.getOptionChain(sym, expiryFilter);
  }

  const cacheKey = `options:${sym}:${expiryFilter || 'DEFAULT'}`;
  return cachedFetch(cacheKey, TTL.OPTIONS, async () => {
    const quote = await getQuote(sym);
    const spotPrice = quote.price;
    const currency = quote.currency || 'USD';

    if (isPlainUsSymbol(sym)) {
      const assetClass = quote.assetClass === 'etf' || KNOWN_ETFS.has(sym) ? 'etf' : 'stocks';
      let dateParams = '';
      let targetExpiryDate = null;
      if (expiryFilter) {
        if (expiryFilter.includes('|')) {
          const [from, to] = expiryFilter.split('|');
          dateParams = `&fromdate=${encodeURIComponent(from)}&todate=${encodeURIComponent(to)}`;
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(expiryFilter)) {
          dateParams = `&fromdate=${encodeURIComponent(expiryFilter)}&todate=${encodeURIComponent(expiryFilter)}`;
          targetExpiryDate = expiryFilter;
        }
      }

      try {
        const [chainJson, greeksJson] = await Promise.all([
          fetchJson(
            `https://api.nasdaq.com/api/quote/${encodeURIComponent(sym)}/option-chain?assetclass=${assetClass}&limit=120&money=all${dateParams}`,
            NASDAQ_HEADERS,
            7000,
            'nasdaq'
          ),
          fetchJson(
            `https://api.nasdaq.com/api/quote/${encodeURIComponent(sym)}/option-chain/greeks?assetclass=${assetClass}&limit=120&money=all${dateParams}`,
            NASDAQ_HEADERS,
            7000,
            'nasdaq'
          ).catch(() => null),
        ]);

        const rawRows = chainJson?.data?.table?.rows || [];
        if (rawRows.length > 0) {
          // Index Greeks by expiry+strike
          const greeksMap = new Map();
          const greekRows = greeksJson?.data?.table?.rows || [];
          for (const g of greekRows) {
            const occ = parseOccFromUrl(g.url);
            const strikeKey = Number(g.strike).toFixed(2);
            const key = occ ? `${occ.expiry}|${occ.strike.toFixed(2)}` : strikeKey;
            if (occ && occ.type === 'CALL') {
              greeksMap.set(key, g);
            } else if (!greeksMap.has(strikeKey)) {
              greeksMap.set(strikeKey, g);
            }
          }

          // Collect monthly filters from Nasdaq
          const filterOptions = (chainJson?.data?.filterlist?.fromdate?.filter || [])
            .filter((f) => f?.value && f.value.includes('|'))
            .slice(0, 8);

          const groupedByExpiry = new Map();
          let currentExpiry = targetExpiryDate;

          for (const r of rawRows) {
            if (r.strike === null || r.strike === undefined) {
              const parsedExp = parseNasdaqExpiryLabel(r.expirygroup);
              if (parsedExp) currentExpiry = parsedExp;
              continue;
            }
            const occ = parseOccFromUrl(r.drillDownURL);
            const expISO = occ?.expiry || currentExpiry;
            const strike = parseNum(r.strike);
            if (!expISO || strike === null) continue;

            if (!groupedByExpiry.has(expISO)) {
              groupedByExpiry.set(expISO, []);
            }

            const T = Math.max(yearsToExpiry(expISO), 1 / 365);
            const dte = daysToExpiry(expISO);
            const gMatch =
              greeksMap.get(`${expISO}|${strike.toFixed(2)}`) ||
              greeksMap.get(strike.toFixed(2));

            const buildLeg = (type) => {
              const isCall = type === 'CALL';
              const rawLast = parseNum(isCall ? r.c_Last : r.p_Last);
              const rawBid = parseNum(isCall ? r.c_Bid : r.p_Bid);
              const rawAsk = parseNum(isCall ? r.c_Ask : r.p_Ask);
              const rawChange = parseNum(isCall ? r.c_Change : r.p_Change) ?? 0;
              const rawVol = parseNum(isCall ? r.c_Volume : r.p_Volume) ?? 0;
              const rawOi = parseNum(isCall ? r.c_Openinterest : r.p_Openinterest) ?? 0;

              let bid = rawBid;
              let ask = rawAsk;
              let last = rawLast;

              // Calculate mid/mark price, falling back to BS if completely illiquid
              let mid =
                bid !== null && ask !== null && ask > 0
                  ? Number(((bid + ask) / 2).toFixed(2))
                  : last !== null && last > 0
                    ? last
                    : ask !== null && ask > 0
                      ? Number((ask * 0.5).toFixed(2))
                      : null;

              const rawIv = Number(isCall ? gMatch?.cIV : gMatch?.pIV);
              let ivDecimal = Number.isFinite(rawIv) && rawIv > 0.01 ? (rawIv > 3 ? rawIv / 100 : rawIv) : null;

              if (!ivDecimal && mid !== null && mid > 0) {
                ivDecimal = impliedVolatility(type, mid, spotPrice, strike, T);
              }
              if (!ivDecimal) {
                const moneyness = Math.abs((strike - spotPrice) / spotPrice);
                ivDecimal = Number(Math.min(1.2, 0.28 + 0.35 * moneyness).toFixed(4));
              }

              const bs = blackScholesPrice(type, spotPrice, strike, T, 0.042, ivDecimal);
              if (mid === null || mid <= 0) {
                mid = Math.max(0.01, Number(bs.price.toFixed(2)));
              }
              if (bid === null || bid < 0) bid = Number(Math.max(0.01, mid - Math.max(0.01, mid * 0.03)).toFixed(2));
              if (ask === null || ask <= 0 || ask < bid) {
                ask = Number((bid + Math.max(0.02, mid * 0.05)).toFixed(2));
              }
              if (last === null) last = mid;

              const gDelta = Number(isCall ? gMatch?.cDelta : gMatch?.pDelta);
              const gGamma = Number(isCall ? gMatch?.cGamma : gMatch?.pGamma);
              const gTheta = Number(isCall ? gMatch?.cTheta : gMatch?.pTheta);
              const gVega = Number(isCall ? gMatch?.cVega : gMatch?.pVega);
              const gRho = Number(isCall ? gMatch?.cRho : gMatch?.pRho);

              return {
                contractSymbol: formatContractSymbol(sym, expISO, type, strike),
                type,
                strike,
                expiry: expISO,
                dte,
                last,
                change: rawChange,
                bid,
                ask,
                mid,
                volume: rawVol,
                openInterest: rawOi,
                itm: isCall ? spotPrice > strike : spotPrice < strike,
                iv: Number((ivDecimal * 100).toFixed(2)),
                delta: Number.isFinite(gDelta) && gDelta !== 0 ? gDelta : bs.delta,
                gamma: Number.isFinite(gGamma) && gGamma !== 0 ? gGamma : bs.gamma,
                theta: Number.isFinite(gTheta) && gTheta !== 0 ? gTheta : bs.theta,
                vega: Number.isFinite(gVega) && gVega !== 0 ? gVega : bs.vega,
                rho: Number.isFinite(gRho) && gRho !== 0 ? gRho : bs.rho,
                source: 'NASDAQ',
              };
            };

            groupedByExpiry.get(expISO).push({
              strike,
              expiry: expISO,
              dte,
              call: buildLeg('CALL'),
              put: buildLeg('PUT'),
            });
          }

          const exactExpiries = [...groupedByExpiry.keys()].sort();
          if (exactExpiries.length > 0) {
            const selectedExpiry =
              targetExpiryDate && groupedByExpiry.has(targetExpiryDate)
                ? targetExpiryDate
                : exactExpiries[0];

            const expiries = [
              ...exactExpiries.map((d) => ({ value: d, label: d })),
              ...filterOptions
                .filter((f) => !exactExpiries.some((d) => f.value.startsWith(d.slice(0, 7))))
                .map((f) => ({ value: f.value, label: f.label })),
            ];

            return {
              symbol: sym,
              underlyingPrice: spotPrice,
              currency,
              source: 'NASDAQ',
              expiries,
              selectedExpiry,
              rows: (groupedByExpiry.get(selectedExpiry) || []).sort((a, b) => a.strike - b.strike),
            };
          }
        }
      } catch {
        // Fallback to Black-Scholes synthetic chain
      }
    }

    // EU / Non-US / fallback synthetic Black-Scholes option chain
    return generateSyntheticOptionChain(sym, spotPrice, currency, 0.28, expiryFilter);
  });
}

export async function getOptionQuote(contractSymbol) {
  const parsed = parseContractSymbol(contractSymbol);
  if (!parsed) {
    throw new Error(`Invalid option contract symbol: ${contractSymbol}`);
  }
  if (testProviderOverride?.getOptionQuote) {
    return testProviderOverride.getOptionQuote(contractSymbol, parsed);
  }

  const underlyingQuote = await getQuote(parsed.underlying);
  const spotPrice = underlyingQuote.price;
  const currency = underlyingQuote.currency || 'USD';

  try {
    const chain = await getOptionChain(parsed.underlying, parsed.expiry);
    const matchRow = chain.rows.find((r) => Math.abs(r.strike - parsed.strike) < 0.01);
    if (matchRow) {
      const leg = parsed.optionType === 'CALL' ? matchRow.call : matchRow.put;
      return {
        ...leg,
        underlying: parsed.underlying,
        underlyingPrice: spotPrice,
        currency,
      };
    }
  } catch {
    // Fallback to BS mark
  }

  // Fallback direct Black-Scholes valuation using live underlying price
  const T = yearsToExpiry(parsed.expiry);
  const bs = blackScholesPrice(parsed.optionType, spotPrice, parsed.strike, T, 0.042, 0.30);
  const mid = Math.max(0.01, Number(bs.price.toFixed(2)));
  const halfSpread = Math.max(0.01, Number((mid * 0.025).toFixed(2)));
  return {
    contractSymbol: formatContractSymbol(parsed.underlying, parsed.expiry, parsed.optionType, parsed.strike),
    underlying: parsed.underlying,
    underlyingPrice: spotPrice,
    type: parsed.optionType,
    strike: parsed.strike,
    expiry: parsed.expiry,
    dte: daysToExpiry(parsed.expiry),
    last: mid,
    bid: Number(Math.max(0.01, mid - halfSpread).toFixed(2)),
    ask: Number((mid + halfSpread).toFixed(2)),
    mid,
    iv: 30.0,
    delta: bs.delta,
    gamma: bs.gamma,
    theta: bs.theta,
    vega: bs.vega,
    rho: bs.rho,
    currency,
    source: 'BS-MODEL',
  };
}

export async function searchSymbols(query) {
  const q = String(query || '').trim();
  if (!q) return [];
  return cachedFetch(`search:${q.toUpperCase()}`, TTL.SEARCH, async () => {
    const json = await fetchJson(
      `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=12&newsCount=0`,
      YAHOO_HEADERS,
      6000,
      'yahoo'
    );
    return (json?.quotes || [])
      .filter((item) => item.symbol && item.quoteType !== 'OPTION')
      .map((item) => ({
        symbol: item.symbol,
        name: item.longname || item.shortname || item.symbol,
        exchange: item.exchDisp || item.exchange || '',
        type: item.typeDisp || item.quoteType || 'Equity',
        currency: item.currency || '',
        sector: item.sector || '',
      }));
  });
}

export async function getNews(symbol = 'SPY') {
  const q = String(symbol || 'SPY').trim().toUpperCase();
  return cachedFetch(`news:${q}`, TTL.NEWS, async () => {
    const json = await fetchJson(
      `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=0&newsCount=12`,
      YAHOO_HEADERS,
      6000,
      'yahoo'
    );
    return (json?.news || []).map((n) => ({
      id: n.uuid,
      title: n.title,
      publisher: n.publisher,
      link: n.link,
      publishedAt: n.providerPublishTime ? new Date(n.providerPublishTime * 1000).toISOString() : null,
      relatedTickers: n.relatedTickers || [],
    }));
  });
}

export async function getMarketMovers() {
  return cachedFetch('movers:us', TTL.MOVERS, async () => {
    const json = await fetchJson(
      'https://api.nasdaq.com/api/marketmovers?assetclass=stocks',
      NASDAQ_HEADERS,
      7000,
      'nasdaq'
    );
    const s = json?.data?.STOCKS || {};
    const mapRows = (rows = [], isActive = false) =>
      rows.slice(0, 12).map((r) => ({
        symbol: r.symbol,
        name: r.name,
        price: parseNum(r.lastSalePrice),
        change: parseNum(r.lastSaleChange),
        changePercent: isActive ? null : parseNum(r.change),
        volumeText: isActive ? r.change : null,
        direction: r.deltaIndicator === 'down' ? 'down' : 'up',
      }));

    return {
      gainers: mapRows(s.MostAdvanced?.table?.rows, false),
      losers: mapRows(s.MostDeclined?.table?.rows, false),
      active: mapRows(s.MostActiveByShareVolume?.table?.rows, true),
      nasdaq100: mapRows(s.Nasdaq100Movers?.table?.rows, false),
      updatedAt: new Date().toISOString(),
    };
  });
}

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearMarketCache,
  getChart,
  getDynamicQuoteTtl,
  getMarketDataStats,
  getQuote,
  setMarketDataTestOverride,
} from '../services/marketData.js';
import { getHubStats, stopQuoteHub, subscribeQuotes } from '../services/quoteHub.js';

const originalFetch = globalThis.fetch;

describe('Market Data Caching, 429 Backoff & Quote Hub', () => {
  beforeEach(() => {
    clearMarketCache();
    setMarketDataTestOverride(null);
    stopQuoteHub();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setMarketDataTestOverride(null);
    clearMarketCache();
    stopQuoteHub();
  });

  it('computes dynamic quote TTL based on exchange market hours', () => {
    // Wednesday 15:00 UTC -> 10:00 ET (US Open), 16:00 CET (EU Open), 00:00 JST (Asia Closed)
    const wedUsOpen = new Date('2026-12-16T15:00:00Z');
    assert.equal(getDynamicQuoteTtl('AAPL', wedUsOpen), 10_000);
    assert.equal(getDynamicQuoteTtl('SAP.DE', wedUsOpen), 10_000);
    assert.equal(getDynamicQuoteTtl('7203.T', wedUsOpen), 60_000);

    // Sunday 15:00 UTC -> US/EU/FX closed, Crypto 24/7 open
    const sunday = new Date('2026-12-13T15:00:00Z');
    assert.equal(getDynamicQuoteTtl('AAPL', sunday), 60_000);
    assert.equal(getDynamicQuoteTtl('SAP.DE', sunday), 60_000);
    assert.equal(getDynamicQuoteTtl('EURUSD=X', sunday), 60_000);
    assert.equal(getDynamicQuoteTtl('BTC-USD', sunday), 10_000);
  });

  it('triggers exponential backoff and serves lastGood fallback on upstream HTTP 429', async () => {
    let fetchCalls = 0;
    let return429 = false;

    globalThis.fetch = async (url) => {
      fetchCalls += 1;
      if (return429) {
        return {
          ok: false,
          status: 429,
          headers: new Map([['retry-after', '45']]),
          json: async () => ({}),
        };
      }
      const symMatch = String(url).match(/\/chart\/([^?]+)/);
      const sym = symMatch ? decodeURIComponent(symMatch[1]) : 'SAP.DE';
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          chart: {
            result: [
              {
                meta: {
                  symbol: sym,
                  longName: `${sym} Corp`,
                  fullExchangeName: 'XETRA',
                  currency: 'EUR',
                  regularMarketPrice: 245.5,
                  chartPreviousClose: 242.0,
                },
                timestamp: [1700000000, 1700000300],
                indicators: {
                  quote: [
                    {
                      open: [243.0, 244.0],
                      high: [245.0, 246.0],
                      low: [242.0, 243.5],
                      close: [244.0, 245.5],
                      volume: [1000, 1200],
                    },
                  ],
                },
              },
            ],
          },
        }),
      };
    };

    // Initial successful fetch populates cache & lastGood
    const q1 = await getQuote('SAP.DE');
    assert.equal(q1.price, 245.5);
    assert.equal(fetchCalls, 1);

    // Second immediate call hits fresh cache without fetching
    const q2 = await getQuote('SAP.DE');
    assert.equal(q2.price, 245.5);
    assert.equal(fetchCalls, 1);
    assert.equal(getMarketDataStats().cacheHits, 1);

    // Also populate a chart in lastGood via range '1d', then trigger 429 on range '5d' and new symbol
    const chart1 = await getChart('SAP.DE', '1d', '5m');
    assert.equal(chart1.candles.length, 2);

    return429 = true;
    await assert.rejects(() => getQuote('MC.PA'), /Upstream rate limit \(yahoo\)/);
    const statsAfter429 = getMarketDataStats();
    assert.equal(statsAfter429.providers.yahoo.rateLimitHits, 1);
    assert.ok(statsAfter429.providers.yahoo.backoffRemainingSec > 0);
    const callsAtBackoff = fetchCalls;

    // Subsequent call during backoff is blocked locally without calling fetch!
    await assert.rejects(() => getQuote('SIE.DE'), /Upstream rate limit \(yahoo\)/);
    assert.equal(fetchCalls, callsAtBackoff);
  });

  it('deduplicates overlapping client subscriptions in QuoteHub and serves warm cache', async () => {
    let fetchCalls = 0;
    globalThis.fetch = async (url) => {
      fetchCalls += 1;
      const isYahoo = String(url).includes('yahoo.com');
      if (isYahoo) {
        const symMatch = String(url).match(/\/chart\/([^?]+)/);
        const sym = symMatch ? decodeURIComponent(symMatch[1]) : 'UNKNOWN';
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          json: async () => ({
            chart: {
              result: [
                {
                  meta: {
                    symbol: sym,
                    longName: sym,
                    fullExchangeName: 'GLOBAL',
                    currency: 'USD',
                    regularMarketPrice: 150,
                    chartPreviousClose: 148,
                  },
                  indicators: { quote: [{ open: [149] }] },
                },
              ],
            },
          }),
        };
      }
      // Nasdaq info + summary
      if (String(url).includes('/summary')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ data: { summaryData: {} } }) };
      }
      const symMatch = String(url).match(/\/quote\/([^/]+)\/info/);
      const sym = symMatch ? decodeURIComponent(symMatch[1]) : 'AAPL';
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        json: async () => ({
          data: {
            companyName: sym,
            exchange: 'NASDAQ',
            primaryData: { lastSalePrice: '$150.00', netChange: '+2.00', percentageChange: '+1.35%' },
          },
        }),
      };
    };

    const receivedA = [];
    const receivedB = [];

    const unsubA = subscribeQuotes(['SAP.DE', 'AZN.L'], (evt, payload) => {
      receivedA.push({ evt, payload });
    });

    await new Promise((r) => setTimeout(r, 400));
    const callsAfterA = fetchCalls;
    assert.equal(callsAfterA, 2);

    // Client B overlaps on SAP.DE (warm-cached) and adds MC.PA (1 new fetch)
    const unsubB = subscribeQuotes(['SAP.DE', 'MC.PA'], (evt, payload) => {
      receivedB.push({ evt, payload });
    });

    await new Promise((r) => setTimeout(r, 400));

    const stats = getHubStats();
    assert.equal(stats.connectedClients, 2);
    assert.equal(stats.trackedSymbols, 3); // SAP.DE, AZN.L, MC.PA
    assert.ok(receivedA.length >= 1);
    assert.ok(receivedB.length >= 1);
    assert.equal(fetchCalls, 3); // Only MC.PA was fetched; SAP.DE came warm from cache!

    unsubA();
    assert.equal(getHubStats().connectedClients, 1);
    assert.equal(getHubStats().trackedSymbols, 2); // SAP.DE, MC.PA remain

    unsubB();
    assert.equal(getHubStats().connectedClients, 0);
    assert.equal(getHubStats().trackedSymbols, 0);
  });
});

process.env.STONKS_DB_PATH = ':memory:';

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getDb, resetDbForTests } from '../db.js';
import { blackScholesPrice, impliedVolatility } from '../services/blackScholes.js';
import { setMarketDataTestOverride } from '../services/marketData.js';
import {
  checkPendingOrders,
  computePortfolio,
  placeOrder,
  settleExpiredOptions,
} from '../services/tradingEngine.js';

let mockPrices = {};
let mockOptions = {};
let mockFx = { EURUSD: 1.1 };

function createUser(username, baseCurrency = 'USD', cash = 10000) {
  const db = getDb();
  const res = db
    .prepare(
      `INSERT INTO users (username, email, password_hash, base_currency, starting_cash, cash, realized_pnl, is_benchmark)
       VALUES (?, ?, 'hash', ?, ?, ?, 0, 0)`
    )
    .run(username, `${username}@test.local`, baseCurrency, cash, cash);
  return Number(res.lastInsertRowid);
}

describe('Black-Scholes & Trading Engine', () => {
  beforeEach(() => {
    resetDbForTests();
    mockPrices = {
      AAPL: { symbol: 'AAPL', price: 200, bid: 200, ask: 200, currency: 'USD', changePercent: 0 },
      TSLA: { symbol: 'TSLA', price: 300, bid: 300, ask: 300, currency: 'USD', changePercent: 0 },
      NVDA: { symbol: 'NVDA', price: 100, bid: 100, ask: 100, currency: 'USD', changePercent: 0 },
    };
    mockOptions = {
      'AAPL_2027-06-18_C_200.00': {
        contractSymbol: 'AAPL_2027-06-18_C_200.00',
        underlying: 'AAPL',
        underlyingPrice: 200,
        type: 'CALL',
        strike: 200,
        expiry: '2027-06-18',
        dte: 180,
        last: 15,
        bid: 15,
        ask: 15,
        mid: 15,
        iv: 28,
        delta: 0.55,
        gamma: 0.01,
        theta: -0.04,
        vega: 0.25,
        currency: 'USD',
      },
    };
    mockFx = { EURUSD: 1.1 };

    setMarketDataTestOverride({
      getQuote: async (sym) => {
        const q = mockPrices[sym];
        if (!q) throw new Error(`No mock quote for ${sym}`);
        return q;
      },
      getOptionQuote: async (contractSymbol) => {
        const o = mockOptions[contractSymbol];
        if (!o) throw new Error(`No mock option for ${contractSymbol}`);
        return o;
      },
      getFxRate: async (from, to) => {
        if (from === to) return 1.0;
        if (from === 'EUR' && to === 'USD') return mockFx.EURUSD;
        if (from === 'USD' && to === 'EUR') return 1 / mockFx.EURUSD;
        return 1.0;
      },
    });
    getDb();
  });

  afterEach(() => {
    setMarketDataTestOverride(null);
    resetDbForTests();
  });

  it('satisfies Black-Scholes put-call parity, Greeks bounds, and IV roundtrip', () => {
    const S = 340;
    const K = 350;
    const T = 0.5;
    const r = 0.042;
    const sigma = 0.32;

    const call = blackScholesPrice('CALL', S, K, T, r, sigma);
    const put = blackScholesPrice('PUT', S, K, T, r, sigma);

    const lhs = call.price - put.price;
    const rhs = S - K * Math.exp(-r * T);
    assert.ok(Math.abs(lhs - rhs) < 0.01, `Put-call parity mismatch: ${lhs} vs ${rhs}`);

    assert.ok(call.delta > 0 && call.delta < 1);
    assert.ok(put.delta < 0 && put.delta > -1);
    assert.ok(call.theta < 0);
    assert.ok(put.theta < 0);
    assert.ok(call.gamma > 0 && call.vega > 0);

    const solvedIv = impliedVolatility('CALL', call.price, S, K, T, r);
    assert.ok(Math.abs(solvedIv - sigma) < 0.002, `IV roundtrip mismatch: ${solvedIv} vs ${sigma}`);
  });

  it('handles Stock Long Buy + Partial Sell + Full Sell with exact cash & P&L', async () => {
    const uid = createUser('longtrader', 'USD', 10000);

    // Buy 20 AAPL @ 200 -> notional 4000, comm 1.00 -> cash = 5999
    await placeOrder(uid, {
      symbol: 'AAPL',
      asset_type: 'STOCK',
      side: 'BUY',
      order_type: 'MARKET',
      quantity: 20,
    });

    let pf = await computePortfolio(uid);
    assert.equal(pf.summary.cash, 5999);
    assert.equal(pf.positions.length, 1);
    assert.equal(pf.positions[0].quantity, 20);

    // Price rises to 220 -> unrealized +400, netEquity 10399
    mockPrices.AAPL = { ...mockPrices.AAPL, price: 220, bid: 220, ask: 220 };
    pf = await computePortfolio(uid);
    assert.equal(pf.summary.unrealizedPnl, 400);
    assert.equal(pf.summary.netEquity, 10399);

    // Partial sell 10 AAPL @ 220 -> proceeds 2200 - 1 = 2199, realized +198 (open comm -1 + 200 -1)
    await placeOrder(uid, {
      symbol: 'AAPL',
      asset_type: 'STOCK',
      side: 'SELL',
      order_type: 'MARKET',
      quantity: 10,
    });
    pf = await computePortfolio(uid);
    assert.equal(pf.summary.cash, 8198);
    assert.equal(pf.positions[0].quantity, 10);
    assert.equal(pf.summary.realizedPnl, 198);
    assert.equal(pf.summary.unrealizedPnl, 200);
    assert.equal(pf.summary.netEquity, 10398);

    // Full sell remaining 10 AAPL @ 220
    await placeOrder(uid, {
      symbol: 'AAPL',
      asset_type: 'STOCK',
      side: 'SELL',
      order_type: 'MARKET',
      quantity: 10,
    });
    pf = await computePortfolio(uid);
    assert.equal(pf.positions.length, 0);
    assert.equal(pf.summary.cash, 10397);
    assert.equal(pf.summary.realizedPnl, 397);
    assert.equal(pf.summary.netEquity, 10397);
  });

  it('handles Short Sell + Price Drop + Buy to Cover profit', async () => {
    const uid = createUser('shorttrader', 'USD', 10000);

    // Short 10 TSLA @ 300 -> proceeds 3000 - 1 comm -> cash = 12999
    await placeOrder(uid, {
      symbol: 'TSLA',
      asset_type: 'STOCK',
      side: 'SELL',
      order_type: 'MARKET',
      quantity: 10,
    });

    let pf = await computePortfolio(uid);
    assert.equal(pf.summary.cash, 12999);
    assert.equal(pf.positions[0].quantity, -10);
    assert.equal(pf.summary.netEquity, 9999);

    // TSLA drops to 250 -> unrealized +500, equity 10499
    mockPrices.TSLA = { ...mockPrices.TSLA, price: 250, bid: 250, ask: 250 };
    pf = await computePortfolio(uid);
    assert.equal(pf.summary.unrealizedPnl, 500);
    assert.equal(pf.summary.netEquity, 10499);

    // Cover 10 TSLA @ 250 -> cash = 12999 - 2500 - 1 = 10498
    await placeOrder(uid, {
      symbol: 'TSLA',
      asset_type: 'STOCK',
      side: 'BUY',
      order_type: 'MARKET',
      quantity: 10,
    });
    pf = await computePortfolio(uid);
    assert.equal(pf.positions.length, 0);
    assert.equal(pf.summary.cash, 10498);
    assert.equal(pf.summary.realizedPnl, 498);
  });

  it('rejects orders exceeding 2x buying power margin requirement', async () => {
    const uid = createUser('margincheck', 'USD', 10000);
    // Attempt to buy 250 shares of NVDA @ 100 = $25,000 (> $20,000 2x buying power)
    await assert.rejects(
      () =>
        placeOrder(uid, {
          symbol: 'NVDA',
          asset_type: 'STOCK',
          side: 'BUY',
          order_type: 'MARKET',
          quantity: 250,
        }),
      /Insufficient margin/
    );
  });

  it('queues and executes Pending Limit and Stop orders when price crosses trigger', async () => {
    const uid = createUser('limittrader', 'USD', 10000);

    // Queue BUY LIMIT 10 NVDA @ 90 (currently 100)
    const { order: limOrder } = await placeOrder(uid, {
      symbol: 'NVDA',
      asset_type: 'STOCK',
      side: 'BUY',
      order_type: 'LIMIT',
      quantity: 10,
      limit_price: 90,
    });
    assert.equal(limOrder.status, 'PENDING');

    // Market still 100 -> should not fill
    let filled = await checkPendingOrders();
    assert.equal(filled.length, 0);

    // Market drops to 89 -> should fill at 89
    mockPrices.NVDA = { ...mockPrices.NVDA, price: 89, bid: 89, ask: 89 };
    filled = await checkPendingOrders();
    assert.equal(filled.length, 1);
    assert.equal(filled[0].filled_price, 89);

    // Queue STOP SELL 10 NVDA @ 85
    const { order: stopOrder } = await placeOrder(uid, {
      symbol: 'NVDA',
      asset_type: 'STOCK',
      side: 'SELL',
      order_type: 'STOP',
      quantity: 10,
      stop_price: 85,
    });
    assert.equal(stopOrder.status, 'PENDING');

    // Price drops to 84 -> triggers stop sell
    mockPrices.NVDA = { ...mockPrices.NVDA, price: 84, bid: 84, ask: 84 };
    filled = await checkPendingOrders();
    assert.equal(filled.length, 1);
    assert.equal(filled[0].filled_price, 84);

    const pf = await computePortfolio(uid);
    assert.equal(pf.positions.length, 0);
  });

  it('handles Options BTO Call, STC profit, and ITM/OTM Expiration Settlement', async () => {
    const uid = createUser('optionstrader', 'USD', 10000);

    // Buy 2 contracts AAPL_2027-06-18_C_200.00 @ $15.00 -> cost 2*15*100 = 3000, comm = 1.30
    await placeOrder(uid, {
      symbol: 'AAPL_2027-06-18_C_200.00',
      asset_type: 'OPTION',
      underlying: 'AAPL',
      option_type: 'CALL',
      strike: 200,
      expiry: '2027-06-18',
      side: 'BUY',
      order_type: 'MARKET',
      quantity: 2,
    });

    let pf = await computePortfolio(uid);
    assert.equal(pf.summary.cash, 6998.7);
    assert.equal(pf.positions[0].multiplier, 100);

    // Option rises to $22 -> sell 1 contract for profit
    mockOptions['AAPL_2027-06-18_C_200.00'] = {
      ...mockOptions['AAPL_2027-06-18_C_200.00'],
      bid: 22,
      ask: 22,
      mid: 22,
      last: 22,
    };
    await placeOrder(uid, {
      symbol: 'AAPL_2027-06-18_C_200.00',
      asset_type: 'OPTION',
      underlying: 'AAPL',
      option_type: 'CALL',
      strike: 200,
      expiry: '2027-06-18',
      side: 'SELL',
      order_type: 'MARKET',
      quantity: 1,
    });

    pf = await computePortfolio(uid);
    assert.equal(pf.positions[0].quantity, 1);
    // Cash: 6998.70 + 2200 - 1.00 = 9197.70
    assert.equal(pf.summary.cash, 9197.7);

    // Also buy 1 OTM Put strike 180 expiring 2027-06-18 @ $2.00 to verify OTM expiration
    mockOptions['AAPL_2027-06-18_P_180.00'] = {
      contractSymbol: 'AAPL_2027-06-18_P_180.00',
      underlying: 'AAPL',
      underlyingPrice: 200,
      type: 'PUT',
      strike: 180,
      expiry: '2027-06-18',
      dte: 180,
      last: 2,
      bid: 2,
      ask: 2,
      mid: 2,
      iv: 28,
      delta: -0.2,
      gamma: 0.01,
      theta: -0.02,
      vega: 0.15,
      currency: 'USD',
    };
    await placeOrder(uid, {
      symbol: 'AAPL_2027-06-18_P_180.00',
      asset_type: 'OPTION',
      underlying: 'AAPL',
      option_type: 'PUT',
      strike: 180,
      expiry: '2027-06-18',
      side: 'BUY',
      order_type: 'MARKET',
      quantity: 1,
    });
    // Cash after buying 1 put @ $2*100 + $1 comm = 9197.70 - 201 = 8996.70

    // Test ITM + OTM expiration settlement: set AAPL spot to 230 and pass future date override
    mockPrices.AAPL = { ...mockPrices.AAPL, price: 230, bid: 230, ask: 230 };
    const settled = await settleExpiredOptions('2027-06-20');
    const userSettled = settled.filter((s) => s.userId === uid);
    assert.equal(userSettled.length, 2);
    const settledCall = userSettled.find((s) => s.symbol === 'AAPL_2027-06-18_C_200.00');
    const settledPut = userSettled.find((s) => s.symbol === 'AAPL_2027-06-18_P_180.00');
    assert.equal(settledCall.intrinsic, 30);
    assert.equal(settledPut.intrinsic, 0);

    pf = await computePortfolio(uid);
    assert.equal(pf.positions.length, 0);
    // Remaining 1 call settled at $30 * 100 = $3000, put at $0 -> cash = 8996.70 + 3000 = 11996.70
    assert.equal(pf.summary.cash, 11996.7);
  });

  it('converts USD trades accurately for EUR base_currency accounts', async () => {
    const uid = createUser('eurtrader', 'EUR', 10000);
    // EURUSD = 1.10 -> USDEUR = 1 / 1.10
    const usdToEur = 1 / 1.1;

    // Buy 10 NVDA @ $100 -> cost USD = $1000 -> EUR = 1000 / 1.10 = €909.0909
    await placeOrder(uid, {
      symbol: 'NVDA',
      asset_type: 'STOCK',
      side: 'BUY',
      order_type: 'MARKET',
      quantity: 10,
    });

    let pf = await computePortfolio(uid);
    const expectedCash = Number((10000 - 1000 * usdToEur - 1.0).toFixed(2));
    assert.ok(Math.abs(pf.summary.cash - expectedCash) < 0.05);

    // NVDA rises to $110 (+$100 USD -> +€90.91 EUR)
    mockPrices.NVDA = { ...mockPrices.NVDA, price: 110, bid: 110, ask: 110 };
    pf = await computePortfolio(uid);
    assert.ok(Math.abs(pf.summary.unrealizedPnl - 100 * usdToEur) < 0.1);
  });
});

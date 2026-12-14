import { Router } from 'express';
import { optionalAuth } from '../middleware/auth.js';
import {
  getBatchQuotes,
  getChart,
  getFxRate,
  getMarketMovers,
  getNews,
  getOptionChain,
  getQuote,
  searchSymbols,
} from '../services/marketData.js';
import { tradingEvents } from '../services/tradingEngine.js';

const router = Router();

router.get('/quote/:symbol', async (req, res) => {
  try {
    const quote = await getQuote(req.params.symbol);
    res.json(quote);
  } catch (err) {
    res.status(404).json({ error: err.message || 'Quote not found' });
  }
});

router.get('/quotes', async (req, res) => {
  try {
    const raw = String(req.query.symbols || '');
    const symbols = raw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
      .slice(0, 30);
    const quotes = await getBatchQuotes(symbols);
    res.json({ quotes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/chart/:symbol', async (req, res) => {
  try {
    const range = String(req.query.range || '1d');
    const interval = req.query.interval ? String(req.query.interval) : undefined;
    const data = await getChart(req.params.symbol, range, interval);
    res.json(data);
  } catch (err) {
    res.status(404).json({ error: err.message || 'Chart data not found' });
  }
});

router.get('/options/:symbol', async (req, res) => {
  try {
    const expiry = req.query.expiry ? String(req.query.expiry) : null;
    const chain = await getOptionChain(req.params.symbol, expiry);
    res.json(chain);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to load options chain' });
  }
});

router.get('/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ results: [] });
    const results = await searchSymbols(q);
    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: err.message, results: [] });
  }
});

router.get('/news', async (req, res) => {
  try {
    const symbol = String(req.query.symbol || 'SPY').trim();
    const news = await getNews(symbol);
    res.json({ news });
  } catch (err) {
    res.status(500).json({ error: err.message, news: [] });
  }
});

router.get('/movers', async (_req, res) => {
  try {
    const movers = await getMarketMovers();
    res.json(movers);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/fx', async (req, res) => {
  try {
    const from = req.query.from ? String(req.query.from).trim() : null;
    const to = req.query.to ? String(req.query.to).trim() : null;
    const [eurUsd, usdEur] = await Promise.all([
      getFxRate('EUR', 'USD'),
      getFxRate('USD', 'EUR'),
    ]);
    if (from && to) {
      const rate = await getFxRate(from, to);
      return res.json({ from, to, rate, EURUSD: eurUsd, USDEUR: usdEur });
    }
    res.json({ EURUSD: eurUsd, USDEUR: usdEur });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/stream', optionalAuth, async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const rawSymbols = String(req.query.symbols || 'AAPL,NVDA,MSFT,SPY,SAP.DE,AZN.L,7203.T');
  const symbols = rawSymbols
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 25);

  const sendEvent = (event, payload) => {
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // ignore broken pipe
    }
  };

  // Initial snapshot
  try {
    const quotes = await getBatchQuotes(symbols);
    sendEvent('quotes', { quotes, timestamp: Date.now() });
  } catch {
    // ignore
  }

  const quoteTimer = setInterval(async () => {
    try {
      const quotes = await getBatchQuotes(symbols);
      sendEvent('quotes', { quotes, timestamp: Date.now() });
    } catch {
      // ignore
    }
  }, 5_000);

  const pingTimer = setInterval(() => {
    try {
      res.write(`: ping\n\n`);
    } catch {
      // ignore
    }
  }, 20_000);

  const userId = req.user?.id || null;
  const onOrderFilled = (evt) => {
    if (userId && evt.userId === userId) {
      sendEvent('order_filled', { order: evt.order });
    }
  };
  tradingEvents.on('order_filled', onOrderFilled);

  req.on('close', () => {
    clearInterval(quoteTimer);
    clearInterval(pingTimer);
    tradingEvents.off('order_filled', onOrderFilled);
    res.end();
  });
});

export default router;

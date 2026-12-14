import { Router } from 'express';
import { getDb, plainAll } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import {
  cancelOrder,
  closePosition,
  computePortfolio,
  placeOrder,
} from '../services/tradingEngine.js';

const router = Router();
router.use(requireAuth);

router.post('/orders', async (req, res) => {
  try {
    const result = await placeOrder(req.user.id, req.body || {});
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message || 'Order could not be processed' });
  }
});

router.get('/orders', (req, res) => {
  try {
    const db = getDb();
    const status = req.query.status ? String(req.query.status).toUpperCase() : 'ALL';
    const orders =
      status === 'PENDING'
        ? plainAll(
            db
              .prepare(
                `SELECT * FROM orders WHERE user_id = ? AND status = 'PENDING' ORDER BY id DESC`
              )
              .all(req.user.id)
          )
        : plainAll(
            db
              .prepare(`SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 200`)
              .all(req.user.id)
          );
    res.json({ orders });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/orders/:id', (req, res) => {
  try {
    const order = cancelOrder(req.user.id, Number(req.params.id));
    res.json({ order });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/portfolio', async (req, res) => {
  try {
    const portfolio = await computePortfolio(req.user.id);
    res.json(portfolio);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/positions/close', async (req, res) => {
  try {
    const symbol = String(req.body?.symbol || '').trim();
    if (!symbol) return res.status(400).json({ error: 'Missing symbol' });
    const result = await closePosition(req.user.id, symbol);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/transactions', (req, res) => {
  try {
    const db = getDb();
    const transactions = plainAll(
      db
        .prepare(`SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 300`)
        .all(req.user.id)
    );
    res.json({ transactions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/equity-history', (req, res) => {
  try {
    const db = getDb();
    const snapshots = plainAll(
      db
        .prepare(`SELECT equity, cash, recorded_at FROM equity_snapshots WHERE user_id = ? ORDER BY id ASC`)
        .all(req.user.id)
    );
    res.json({ snapshots });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;

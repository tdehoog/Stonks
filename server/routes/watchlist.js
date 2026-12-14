import { Router } from 'express';
import { getDb, plainAll } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', (req, res) => {
  const db = getDb();
  const rows = plainAll(
    db
      .prepare(`SELECT symbol, sort_order FROM watchlists WHERE user_id = ? ORDER BY sort_order ASC, id ASC`)
      .all(req.user.id)
  );
  res.json({ symbols: rows.map((r) => r.symbol) });
});

router.post('/', (req, res) => {
  const sym = String(req.body?.symbol || '').trim().toUpperCase();
  if (!sym) return res.status(400).json({ error: 'Invalid symbol' });
  const db = getDb();
  const maxOrder = db
    .prepare(`SELECT COALESCE(MAX(sort_order), 0) AS m FROM watchlists WHERE user_id = ?`)
    .get(req.user.id).m;
  db.prepare(
    `INSERT OR IGNORE INTO watchlists (user_id, symbol, sort_order) VALUES (?, ?, ?)`
  ).run(req.user.id, sym, maxOrder + 1);
  const rows = plainAll(
    db
      .prepare(`SELECT symbol FROM watchlists WHERE user_id = ? ORDER BY sort_order ASC, id ASC`)
      .all(req.user.id)
  );
  res.json({ symbols: rows.map((r) => r.symbol) });
});

router.delete('/:symbol', (req, res) => {
  const sym = String(req.params.symbol || '').trim().toUpperCase();
  const db = getDb();
  db.prepare(`DELETE FROM watchlists WHERE user_id = ? AND symbol = ?`).run(req.user.id, sym);
  const rows = plainAll(
    db
      .prepare(`SELECT symbol FROM watchlists WHERE user_id = ? ORDER BY sort_order ASC, id ASC`)
      .all(req.user.id)
  );
  res.json({ symbols: rows.map((r) => r.symbol) });
});

export default router;

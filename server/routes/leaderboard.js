import { Router } from 'express';
import { getDb, plainAll } from '../db.js';
import { optionalAuth } from '../middleware/auth.js';
import { computePortfolio } from '../services/tradingEngine.js';

const router = Router();

router.get('/', optionalAuth, async (req, res) => {
  try {
    const db = getDb();
    const users = plainAll(
      db.prepare(`SELECT id, username, is_benchmark FROM users ORDER BY id ASC`).all()
    );
    const settled = await Promise.allSettled(users.map((u) => computePortfolio(u.id)));
    const entries = settled
      .filter((r) => r.status === 'fulfilled' && r.value)
      .map((r) => {
        const pf = r.value;
        return {
          id: pf.user.id,
          username: pf.user.username,
          baseCurrency: pf.user.baseCurrency,
          startingCash: pf.summary.startingCash,
          equity: pf.summary.netEquity,
          returnBase: pf.summary.totalReturnBase,
          returnPct: pf.summary.totalReturnPct,
          realizedPnl: pf.summary.realizedPnl,
          unrealizedPnl: pf.summary.unrealizedPnl,
          openPositionsCount: pf.positions.length,
          totalTrades: pf.summary.totalTrades,
          winRate: pf.summary.winRate,
          isBenchmark: pf.user.isBenchmark,
          isCurrentUser: req.user ? pf.user.id === req.user.id : false,
        };
      })
      .sort((a, b) => b.returnPct - a.returnPct)
      .map((entry, idx) => ({
        rank: idx + 1,
        ...entry,
      }));

    res.json({ leaderboard: entries, updatedAt: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to load leaderboard' });
  }
});

export default router;

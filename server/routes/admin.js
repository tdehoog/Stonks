import fs from 'node:fs';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import {
  getAppSettings,
  getDb,
  plain,
  plainAll,
  seedDefaultWatchlist,
  setSetting,
} from '../db.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { getMarketDataStats } from '../services/marketData.js';
import { getHubStats } from '../services/quoteHub.js';
import { getTlsConfig } from '../services/tls.js';
import { adjustUserCash, computePortfolio, resetAccount } from '../services/tradingEngine.js';

const router = Router();
router.use(requireAuth, requireAdmin);

async function buildUserSummary(userRow) {
  try {
    const pf = await computePortfolio(userRow.id);
    return {
      id: pf.user.id,
      username: pf.user.username,
      email: pf.user.email,
      baseCurrency: pf.user.baseCurrency,
      startingCash: pf.summary.startingCash,
      cash: pf.summary.cash,
      netEquity: pf.summary.netEquity,
      realizedPnl: pf.summary.realizedPnl,
      unrealizedPnl: pf.summary.unrealizedPnl,
      totalReturnPct: pf.summary.totalReturnPct,
      openPositionsCount: pf.positions.length,
      totalTrades: pf.summary.totalTrades,
      isAdmin: Boolean(userRow.is_admin),
      isBenchmark: Boolean(userRow.is_benchmark),
      createdAt: userRow.created_at,
    };
  } catch {
    return {
      id: userRow.id,
      username: userRow.username,
      email: userRow.email,
      baseCurrency: userRow.base_currency,
      startingCash: userRow.starting_cash,
      cash: userRow.cash,
      netEquity: userRow.cash,
      realizedPnl: userRow.realized_pnl,
      unrealizedPnl: 0,
      totalReturnPct: 0,
      openPositionsCount: 0,
      totalTrades: 0,
      isAdmin: Boolean(userRow.is_admin),
      isBenchmark: Boolean(userRow.is_benchmark),
      createdAt: userRow.created_at,
    };
  }
}

router.get('/settings', (_req, res) => {
  res.json(getAppSettings());
});

router.get('/tls', (_req, res) => {
  const cfg = getTlsConfig();
  res.json({
    httpsEnabled: cfg.enabled,
    httpsPort: cfg.port,
    redirectHttp: cfg.redirectHttp,
    certExists: fs.existsSync(cfg.certPath) && fs.existsSync(cfg.keyPath),
    caAvailable: fs.existsSync(cfg.caPath),
    san: cfg.san,
  });
});

router.get('/tls/ca', (_req, res) => {
  const cfg = getTlsConfig();
  if (!fs.existsSync(cfg.caPath)) {
    return res.status(404).json({ error: 'No local CA certificate available.' });
  }
  res.setHeader('Content-Type', 'application/x-x509-ca-cert');
  res.setHeader('Content-Disposition', 'attachment; filename="stonks-local-ca.crt"');
  res.send(fs.readFileSync(cfg.caPath));
});

router.get('/market-stats', (_req, res) => {
  res.json({
    ...getMarketDataStats(),
    hub: getHubStats(),
  });
});

router.patch('/settings', (req, res) => {
  try {
    const body = req.body || {};
    if (typeof body.allowRegistration === 'boolean') {
      setSetting('allow_registration', body.allowRegistration ? 'true' : 'false');
    }
    if (typeof body.allowDemo === 'boolean') {
      setSetting('allow_demo', body.allowDemo ? 'true' : 'false');
    }
    if (body.defaultStartingCash !== undefined) {
      const cash = Number(body.defaultStartingCash);
      if (!Number.isFinite(cash) || cash < 100 || cash > 100_000_000) {
        return res.status(400).json({
          error: 'Default starting capital must be between 100 and 100,000,000.',
        });
      }
      setSetting('default_starting_cash', String(Number(cash.toFixed(2))));
    }
    res.json(getAppSettings());
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to update settings' });
  }
});

router.get('/users', async (_req, res) => {
  try {
    const db = getDb();
    const users = plainAll(
      db
        .prepare(
          `SELECT id, username, email, base_currency, starting_cash, cash, realized_pnl, is_benchmark, is_admin, created_at
           FROM users
           ORDER BY is_benchmark ASC, is_admin DESC, id ASC`
        )
        .all()
    );
    const enriched = await Promise.all(users.map((u) => buildUserSummary(u)));
    res.json({ users: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to load users' });
  }
});

router.post('/users', async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const baseCurrency = String(req.body?.base_currency || 'USD').toUpperCase();
    const isAdmin = Boolean(req.body?.is_admin);
    const defaultCash = getAppSettings().defaultStartingCash;
    const startingCash =
      req.body?.starting_cash !== undefined && req.body?.starting_cash !== ''
        ? Number(req.body.starting_cash)
        : defaultCash;

    if (username.length < 3 || username.length > 24 || !/^[a-zA-Z0-9_-]+$/.test(username)) {
      return res.status(400).json({
        error: 'Username must be 3-24 characters (letters, numbers, _ or -).',
      });
    }
    if (!email.includes('@') || email.length < 5) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }
    if (!['USD', 'EUR'].includes(baseCurrency)) {
      return res.status(400).json({ error: 'Please select USD or EUR as base currency.' });
    }
    if (!Number.isFinite(startingCash) || startingCash < 0 || startingCash > 100_000_000) {
      return res.status(400).json({ error: 'Starting capital must be between 0 and 100,000,000.' });
    }

    const db = getDb();
    const dup = plain(
      db
        .prepare(`SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)`)
        .get(username, email)
    );
    if (dup) {
      return res.status(409).json({ error: 'Username or email is already registered.' });
    }

    const hash = await bcrypt.hash(password, 10);
    const cleanCash = Number(startingCash.toFixed(2));
    const info = db
      .prepare(
        `INSERT INTO users (username, email, password_hash, base_currency, starting_cash, cash, realized_pnl, is_benchmark, is_admin)
         VALUES (?, ?, ?, ?, ?, ?, 0.0, 0, ?)`
      )
      .run(username, email, hash, baseCurrency, cleanCash, cleanCash, isAdmin ? 1 : 0);

    const userId = Number(info.lastInsertRowid);
    seedDefaultWatchlist(userId, db);
    db.prepare(`INSERT INTO equity_snapshots (user_id, equity, cash) VALUES (?, ?, ?)`).run(
      userId,
      cleanCash,
      cleanCash
    );

    const created = plain(
      db
        .prepare(
          `SELECT id, username, email, base_currency, starting_cash, cash, realized_pnl, is_benchmark, is_admin, created_at
           FROM users WHERE id = ?`
        )
        .get(userId)
    );
    const summary = await buildUserSummary(created);
    res.status(201).json({ user: summary });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to create user' });
  }
});

router.patch('/users/:id', async (req, res) => {
  try {
    const targetId = Number(req.params.id);
    const db = getDb();
    const target = plain(db.prepare(`SELECT * FROM users WHERE id = ?`).get(targetId));
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (target.is_benchmark) {
      return res.status(400).json({ error: 'Benchmark accounts cannot be modified.' });
    }

    const updates = {};
    if (req.body?.is_admin !== undefined) {
      const nextAdmin = Boolean(req.body.is_admin);
      if (targetId === req.user.id && !nextAdmin) {
        return res.status(400).json({
          error: 'You cannot remove your own administrator privileges.',
        });
      }
      updates.is_admin = nextAdmin ? 1 : 0;
    }

    if (req.body?.username !== undefined) {
      const uname = String(req.body.username || '').trim();
      if (uname.length < 3 || uname.length > 24 || !/^[a-zA-Z0-9_-]+$/.test(uname)) {
        return res.status(400).json({
          error: 'Username must be 3-24 characters (letters, numbers, _ or -).',
        });
      }
      const dup = plain(
        db
          .prepare(`SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?`)
          .get(uname, targetId)
      );
      if (dup) return res.status(409).json({ error: 'Username is already in use.' });
      updates.username = uname;
    }

    if (req.body?.email !== undefined) {
      const mail = String(req.body.email || '').trim().toLowerCase();
      if (!mail.includes('@') || mail.length < 5) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }
      const dup = plain(
        db
          .prepare(`SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?`)
          .get(mail, targetId)
      );
      if (dup) return res.status(409).json({ error: 'Email is already in use.' });
      updates.email = mail;
    }

    if (req.body?.base_currency !== undefined) {
      const cur = String(req.body.base_currency || '').toUpperCase();
      if (!['USD', 'EUR'].includes(cur)) {
        return res.status(400).json({ error: 'Please select USD or EUR as base currency.' });
      }
      updates.base_currency = cur;
    }

    const keys = Object.keys(updates);
    if (keys.length > 0) {
      const setClause = keys.map((k) => `${k} = ?`).join(', ');
      db.prepare(`UPDATE users SET ${setClause} WHERE id = ?`).run(
        ...keys.map((k) => updates[k]),
        targetId
      );
    }

    const refreshed = plain(
      db
        .prepare(
          `SELECT id, username, email, base_currency, starting_cash, cash, realized_pnl, is_benchmark, is_admin, created_at
           FROM users WHERE id = ?`
        )
        .get(targetId)
    );
    const summary = await buildUserSummary(refreshed);
    res.json({ user: summary });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to update user' });
  }
});

router.post('/users/:id/password', async (req, res) => {
  try {
    const targetId = Number(req.params.id);
    const password = String(req.body?.password || '');
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const db = getDb();
    const target = plain(db.prepare(`SELECT id, is_benchmark FROM users WHERE id = ?`).get(targetId));
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (target.is_benchmark) {
      return res.status(400).json({ error: 'Benchmark accounts cannot be modified.' });
    }

    const hash = await bcrypt.hash(password, 10);
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hash, targetId);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to reset password' });
  }
});

router.post('/users/:id/cash', async (req, res) => {
  try {
    const targetId = Number(req.params.id);
    const mode = String(req.body?.mode || 'ADD').toUpperCase();
    const amount = Number(req.body?.amount);
    const adjustStartingCash = req.body?.adjust_starting_cash !== false;

    const db = getDb();
    const target = plain(db.prepare(`SELECT id, is_benchmark FROM users WHERE id = ?`).get(targetId));
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (target.is_benchmark) {
      return res.status(400).json({ error: 'Benchmark accounts cannot be modified.' });
    }

    const portfolio = await adjustUserCash(targetId, { mode, amount, adjustStartingCash });
    res.json({ portfolio });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Failed to adjust cash balance' });
  }
});

router.post('/users/:id/reset', async (req, res) => {
  try {
    const targetId = Number(req.params.id);
    const db = getDb();
    const target = plain(db.prepare(`SELECT id, is_benchmark FROM users WHERE id = ?`).get(targetId));
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (target.is_benchmark) {
      return res.status(400).json({ error: 'Benchmark accounts cannot be reset.' });
    }
    const portfolio = await resetAccount(targetId);
    res.json({ portfolio });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to reset user account' });
  }
});

router.delete('/users/:id', (req, res) => {
  try {
    const targetId = Number(req.params.id);
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'You cannot delete your own active account.' });
    }
    const db = getDb();
    const target = plain(db.prepare(`SELECT id, is_benchmark FROM users WHERE id = ?`).get(targetId));
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (target.is_benchmark) {
      return res.status(400).json({ error: 'Benchmark accounts cannot be deleted.' });
    }
    db.prepare(`DELETE FROM users WHERE id = ?`).run(targetId);
    res.json({ ok: true, deletedId: targetId });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to delete user' });
  }
});

export default router;

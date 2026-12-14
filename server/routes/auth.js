import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { getAppSettings, getDb, plain, seedDefaultWatchlist } from '../db.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { computePortfolio, resetAccount } from '../services/tradingEngine.js';

const router = Router();

router.get('/config', (_req, res) => {
  res.json(getAppSettings());
});

router.post('/register', async (req, res) => {
  try {
    const settings = getAppSettings();
    if (!settings.allowRegistration) {
      return res.status(403).json({
        error: 'Self-registration is currently disabled by the administrator.',
      });
    }

    const username = String(req.body?.username || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const baseCurrency = String(req.body?.base_currency || 'USD').toUpperCase();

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

    const db = getDb();
    const dup = plain(
      db
        .prepare(`SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)`)
        .get(username, email)
    );
    if (dup) {
      return res.status(409).json({
        error: 'Username or email is already registered.',
      });
    }

    const hash = await bcrypt.hash(password, 10);
    const startingCash = settings.defaultStartingCash;

    const info = db
      .prepare(
        `INSERT INTO users (username, email, password_hash, base_currency, starting_cash, cash, realized_pnl, is_benchmark)
         VALUES (?, ?, ?, ?, ?, ?, 0.0, 0)`
      )
      .run(username, email, hash, baseCurrency, startingCash, startingCash);

    const userId = Number(info.lastInsertRowid);
    seedDefaultWatchlist(userId, db);
    db.prepare(`INSERT INTO equity_snapshots (user_id, equity, cash) VALUES (?, ?, ?)`).run(
      userId,
      startingCash,
      startingCash
    );

    const user = plain(
      db
        .prepare(
          `SELECT id, username, email, base_currency, starting_cash, cash, realized_pnl, is_benchmark
           FROM users WHERE id = ?`
        )
        .get(userId)
    );
    const token = signToken(user);
    const portfolio = await computePortfolio(userId);

    res.status(201).json({ token, user: portfolio.user, portfolio });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Registration failed' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const identifier = String(
      req.body?.identifier || req.body?.email || req.body?.username || ''
    ).trim();
    const password = String(req.body?.password || '');

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Please enter username/email and password.' });
    }

    const db = getDb();
    const user = plain(
      db
        .prepare(
          `SELECT * FROM users WHERE (LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)) AND is_benchmark = 0`
        )
        .get(identifier, identifier)
    );
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const token = signToken(user);
    const portfolio = await computePortfolio(user.id);
    res.json({ token, user: portfolio.user, portfolio });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Sign in failed' });
  }
});

router.post('/demo', async (req, res) => {
  try {
    const settings = getAppSettings();
    if (!settings.allowDemo) {
      return res.status(403).json({
        error: 'Demo accounts are currently disabled by the administrator.',
      });
    }

    const baseCurrency =
      String(req.body?.base_currency || 'USD').toUpperCase() === 'EUR' ? 'EUR' : 'USD';
    const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
    const username = `TRADER_${suffix}`;
    const email = `trader_${suffix.toLowerCase()}@demo.stonks`;
    const hash = await bcrypt.hash(crypto.randomBytes(12).toString('hex'), 8);
    const startingCash = settings.defaultStartingCash;

    const db = getDb();
    const info = db
      .prepare(
        `INSERT INTO users (username, email, password_hash, base_currency, starting_cash, cash, realized_pnl, is_benchmark)
         VALUES (?, ?, ?, ?, ?, ?, 0.0, 0)`
      )
      .run(username, email, hash, baseCurrency, startingCash, startingCash);

    const userId = Number(info.lastInsertRowid);
    seedDefaultWatchlist(userId, db);
    db.prepare(`INSERT INTO equity_snapshots (user_id, equity, cash) VALUES (?, ?, ?)`).run(
      userId,
      startingCash,
      startingCash
    );

    const user = plain(
      db.prepare(`SELECT id, username, base_currency FROM users WHERE id = ?`).get(userId)
    );
    const token = signToken(user);
    const portfolio = await computePortfolio(userId);
    res.status(201).json({ token, user: portfolio.user, portfolio });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to create demo account' });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  try {
    const portfolio = await computePortfolio(req.user.id);
    res.json(portfolio);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/reset', requireAuth, async (req, res) => {
  try {
    const portfolio = await resetAccount(req.user.id);
    res.json({ portfolio });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Account reset failed' });
  }
});

router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const currentPassword = String(req.body?.current_password || '');
    const newPassword = String(req.body?.new_password || '');
    if (!currentPassword || newPassword.length < 6) {
      return res.status(400).json({
        error: 'Current password and a new password (min 6 characters) are required.',
      });
    }

    const db = getDb();
    const row = plain(
      db.prepare(`SELECT id, password_hash FROM users WHERE id = ?`).get(req.user.id)
    );
    if (!row) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const valid = await bcrypt.compare(currentPassword, row.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const hash = await bcrypt.hash(newPassword, 10);
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hash, req.user.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to change password' });
  }
});

export default router;

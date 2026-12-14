import jwt from 'jsonwebtoken';
import { getDb, plain } from '../db.js';

const JWT_SECRET =
  process.env.JWT_SECRET || 'stonks-terminal-dev-secret-2026';

export function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      base_currency: user.base_currency,
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

function extractToken(req) {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  if (req.query && typeof req.query.token === 'string' && req.query.token) {
    return req.query.token.trim();
  }
  return null;
}

export function requireAuth(req, res, next) {
  const token = extractToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
  }
  try {
    const payload = verifyToken(token);
    const db = getDb();
    const user = plain(
      db
        .prepare(
          `SELECT id, username, email, base_currency, starting_cash, cash, realized_pnl, is_benchmark, is_admin, created_at
           FROM users WHERE id = ?`
        )
        .get(payload.id)
    );
    if (!user) {
      return res.status(401).json({ error: 'User not found.' });
    }
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
  }
}

export function optionalAuth(req, _res, next) {
  const token = extractToken(req);
  if (!token) {
    req.user = null;
    return next();
  }
  try {
    const payload = verifyToken(token);
    const db = getDb();
    const user = plain(
      db
        .prepare(
          `SELECT id, username, email, base_currency, starting_cash, cash, realized_pnl, is_benchmark, is_admin, created_at
           FROM users WHERE id = ?`
        )
        .get(payload.id)
    );
    req.user = user || null;
  } catch {
    req.user = null;
  }
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user || !req.user.is_admin) {
    return res.status(403).json({ error: 'Administrator privileges required.' });
  }
  next();
}

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_WATCHLIST = [
  'AAPL',
  'NVDA',
  'MSFT',
  'TSLA',
  'SPY',
  'SAP.DE',
  'MC.PA',
  'AZN.L',
  'ASML.AS',
  '7203.T',
  'BTC-USD',
];

let dbInstance = null;

export function plain(row) {
  return row ? { ...row } : null;
}

export function plainAll(rows) {
  return Array.isArray(rows) ? rows.map((r) => ({ ...r })) : [];
}

function getNextMonthlyFridayISO(minDaysOut = 35) {
  const target = new Date(Date.now() + minDaysOut * 86400 * 1000);
  // Move to upcoming Friday (day 5)
  const day = target.getUTCDay();
  const diff = (5 - day + 7) % 7;
  target.setUTCDate(target.getUTCDate() + diff);
  return target.toISOString().slice(0, 10);
}

function initSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      base_currency TEXT NOT NULL DEFAULT 'USD' CHECK (base_currency IN ('USD', 'EUR')),
      starting_cash REAL NOT NULL DEFAULT 10000.0,
      cash REAL NOT NULL DEFAULT 10000.0,
      realized_pnl REAL NOT NULL DEFAULT 0.0,
      is_benchmark INTEGER NOT NULL DEFAULT 0,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      symbol TEXT NOT NULL,
      asset_type TEXT NOT NULL DEFAULT 'STOCK' CHECK (asset_type IN ('STOCK', 'OPTION')),
      underlying TEXT NOT NULL,
      option_type TEXT CHECK (option_type IN ('CALL', 'PUT')),
      strike REAL,
      expiry TEXT,
      multiplier INTEGER NOT NULL DEFAULT 1,
      quantity REAL NOT NULL,
      avg_price REAL NOT NULL,
      avg_fx_rate REAL NOT NULL DEFAULT 1.0,
      quote_currency TEXT NOT NULL DEFAULT 'USD',
      opened_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, symbol)
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      symbol TEXT NOT NULL,
      asset_type TEXT NOT NULL DEFAULT 'STOCK' CHECK (asset_type IN ('STOCK', 'OPTION')),
      underlying TEXT NOT NULL,
      option_type TEXT CHECK (option_type IN ('CALL', 'PUT')),
      strike REAL,
      expiry TEXT,
      multiplier INTEGER NOT NULL DEFAULT 1,
      side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
      order_type TEXT NOT NULL CHECK (order_type IN ('MARKET', 'LIMIT', 'STOP', 'STOP_LIMIT')),
      quantity REAL NOT NULL,
      limit_price REAL,
      stop_price REAL,
      take_profit REAL,
      stop_loss REAL,
      filled_price REAL,
      commission REAL NOT NULL DEFAULT 0.0,
      fx_rate REAL NOT NULL DEFAULT 1.0,
      quote_currency TEXT NOT NULL DEFAULT 'USD',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'FILLED', 'CANCELLED', 'REJECTED')),
      note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      filled_at TEXT
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
      symbol TEXT NOT NULL,
      asset_type TEXT NOT NULL DEFAULT 'STOCK',
      action TEXT NOT NULL CHECK (action IN ('BUY', 'SELL', 'SHORT', 'COVER', 'EXPIRE', 'RESET', 'FEE', 'DEPOSIT', 'WITHDRAW')),
      quantity REAL NOT NULL,
      price REAL NOT NULL,
      multiplier INTEGER NOT NULL DEFAULT 1,
      fx_rate REAL NOT NULL DEFAULT 1.0,
      quote_currency TEXT NOT NULL DEFAULT 'USD',
      gross_amount_base REAL NOT NULL,
      commission REAL NOT NULL DEFAULT 0.0,
      realized_pnl REAL NOT NULL DEFAULT 0.0,
      cash_after REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS watchlists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      symbol TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      added_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, symbol)
    );

    CREATE TABLE IF NOT EXISTS equity_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      equity REAL NOT NULL,
      cash REAL NOT NULL,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_positions_user ON positions(user_id);
    CREATE INDEX IF NOT EXISTS idx_orders_user_status ON orders(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_snapshots_user ON equity_snapshots(user_id, id);
  `);

  // Idempotent migrations for pre-existing databases
  const userCols = db.prepare(`PRAGMA table_info(users)`).all();
  if (!userCols.some((c) => c.name === 'is_admin')) {
    db.exec(`ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0`);
  }

  const txTable = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'transactions'`)
    .get();
  if (txTable?.sql && !txTable.sql.includes("'DEPOSIT'")) {
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE transactions_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
          symbol TEXT NOT NULL,
          asset_type TEXT NOT NULL DEFAULT 'STOCK',
          action TEXT NOT NULL CHECK (action IN ('BUY', 'SELL', 'SHORT', 'COVER', 'EXPIRE', 'RESET', 'FEE', 'DEPOSIT', 'WITHDRAW')),
          quantity REAL NOT NULL,
          price REAL NOT NULL,
          multiplier INTEGER NOT NULL DEFAULT 1,
          fx_rate REAL NOT NULL DEFAULT 1.0,
          quote_currency TEXT NOT NULL DEFAULT 'USD',
          gross_amount_base REAL NOT NULL,
          commission REAL NOT NULL DEFAULT 0.0,
          realized_pnl REAL NOT NULL DEFAULT 0.0,
          cash_after REAL NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO transactions_new (id, user_id, order_id, symbol, asset_type, action, quantity, price, multiplier, fx_rate, quote_currency, gross_amount_base, commission, realized_pnl, cash_after, created_at)
        SELECT id, user_id, order_id, symbol, asset_type, action, quantity, price, multiplier, fx_rate, quote_currency, gross_amount_base, commission, realized_pnl, cash_after, created_at FROM transactions;
        DROP TABLE transactions;
        ALTER TABLE transactions_new RENAME TO transactions;
        CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id, id DESC);
      `);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  }
}

export function getSetting(key, fallback = null, db = getDb()) {
  const row = db.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key);
  return row ? row.value : fallback;
}

export function setSetting(key, value, db = getDb()) {
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(key, String(value));
}

export function getAppSettings(db = getDb()) {
  const allowRegRaw = getSetting('allow_registration', 'true', db);
  const allowDemoRaw = getSetting('allow_demo', 'true', db);
  const startCashRaw = Number(getSetting('default_starting_cash', '10000', db));
  return {
    allowRegistration: allowRegRaw !== 'false',
    allowDemo: allowDemoRaw !== 'false',
    defaultStartingCash:
      Number.isFinite(startCashRaw) && startCashRaw > 0 ? Number(startCashRaw.toFixed(2)) : 10000,
  };
}

function seedDefaultSettings(db) {
  const allowReg = process.env.ALLOW_REGISTRATION === 'false' ? 'false' : 'true';
  const allowDemo = process.env.ALLOW_DEMO === 'false' ? 'false' : 'true';
  const envStartCash = Number(process.env.DEFAULT_STARTING_CASH);
  const startCash =
    Number.isFinite(envStartCash) && envStartCash > 0 ? String(envStartCash) : '10000';

  const stmt = db.prepare(
    `INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)`
  );
  stmt.run('allow_registration', allowReg);
  stmt.run('allow_demo', allowDemo);
  stmt.run('default_starting_cash', startCash);
}

function seedInitialAdmin(db) {
  const existingAdmin = db
    .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE is_admin = 1`)
    .get();
  if (existingAdmin && existingAdmin.cnt > 0) return;

  const username = String(process.env.ADMIN_USERNAME || 'admin').trim() || 'admin';
  const email =
    String(process.env.ADMIN_EMAIL || 'admin@stonks.local').trim().toLowerCase() ||
    'admin@stonks.local';
  const envPassword = String(process.env.ADMIN_PASSWORD || '').trim();
  const baseCurrency =
    String(process.env.ADMIN_CURRENCY || 'USD').toUpperCase() === 'EUR' ? 'EUR' : 'USD';
  const startingCash = getAppSettings(db).defaultStartingCash;

  const existingUser = plain(
    db
      .prepare(
        `SELECT id, username, email FROM users
         WHERE is_benchmark = 0 AND (LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?))`
      )
      .get(username, email)
  );

  let passwordDisplay = '(configured via ADMIN_PASSWORD)';
  if (existingUser) {
    if (envPassword.length >= 6) {
      const hash = bcrypt.hashSync(envPassword, 10);
      db.prepare(`UPDATE users SET is_admin = 1, password_hash = ? WHERE id = ?`).run(
        hash,
        existingUser.id
      );
    } else {
      db.prepare(`UPDATE users SET is_admin = 1 WHERE id = ?`).run(existingUser.id);
      passwordDisplay = '(existing user password unchanged)';
    }
  } else {
    const generated = envPassword.length >= 6 ? null : crypto.randomBytes(12).toString('base64url');
    const password = envPassword.length >= 6 ? envPassword : generated;
    if (generated) {
      passwordDisplay = generated;
    }
    const hash = bcrypt.hashSync(password, 10);
    const info = db
      .prepare(
        `INSERT INTO users (username, email, password_hash, base_currency, starting_cash, cash, realized_pnl, is_benchmark, is_admin)
         VALUES (?, ?, ?, ?, ?, ?, 0.0, 0, 1)`
      )
      .run(username, email, hash, baseCurrency, startingCash, startingCash);
    const userId = Number(info.lastInsertRowid);
    seedDefaultWatchlist(userId, db);
    db.prepare(`INSERT INTO equity_snapshots (user_id, equity, cash) VALUES (?, ?, ?)`).run(
      userId,
      startingCash,
      startingCash
    );
  }

  if (process.env.STONKS_SILENT_INIT !== '1' && process.env.STONKS_DB_PATH !== ':memory:') {
    console.log('==========================================================');
    console.log('STONKS // TERMINAL — INITIAL ADMIN ACCOUNT READY');
    console.log(`  Username : ${username}`);
    console.log(`  Email    : ${email}`);
    console.log(`  Password : ${passwordDisplay}`);
    console.log('  Please sign in and change this password in F3: PORT.');
    console.log('==========================================================');
  }
}

export function seedDefaultWatchlist(userId, db = getDb()) {
  const stmt = db.prepare(
    `INSERT OR IGNORE INTO watchlists (user_id, symbol, sort_order) VALUES (?, ?, ?)`
  );
  DEFAULT_WATCHLIST.forEach((sym, idx) => {
    stmt.run(userId, sym, idx);
  });
}

function seedBenchmarks(db) {
  const existing = db
    .prepare(`SELECT COUNT(*) AS cnt FROM users WHERE is_benchmark = 1`)
    .get();
  if (existing && existing.cnt > 0) return;

  const dummyHash = bcrypt.hashSync('benchmark-locked-account', 8);
  const optExpiry = getNextMonthlyFridayISO(40);
  const optSymbol = `SPY_${optExpiry}_C_710.00`;

  const insertUser = db.prepare(`
    INSERT INTO users (username, email, password_hash, base_currency, starting_cash, cash, realized_pnl, is_benchmark)
    VALUES (?, ?, ?, ?, 10000.0, ?, ?, 1)
  `);
  const insertPos = db.prepare(`
    INSERT INTO positions (user_id, symbol, asset_type, underlying, option_type, strike, expiry, multiplier, quantity, avg_price, avg_fx_rate, quote_currency)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertTx = db.prepare(`
    INSERT INTO transactions (user_id, symbol, asset_type, action, quantity, price, multiplier, fx_rate, quote_currency, gross_amount_base, commission, realized_pnl, cash_after)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertSnap = db.prepare(`
    INSERT INTO equity_snapshots (user_id, equity, cash, recorded_at)
    VALUES (?, ?, ?, ?)
  `);

  const nowMinusDays = (days) =>
    new Date(Date.now() - days * 86400 * 1000).toISOString().replace('T', ' ').slice(0, 19);

  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. SPY_BENCHMARK
    const spyCash = 270.0;
    const u1 = insertUser.run('SPY_BENCHMARK', 'spy@benchmark.stonks', dummyHash, 'USD', spyCash, 0.0).lastInsertRowid;
    insertPos.run(u1, 'SPY', 'STOCK', 'SPY', null, null, null, 1, 14, 695.0, 1.0, 'USD');
    insertTx.run(u1, 'SPY', 'STOCK', 'BUY', 14, 695.0, 1, 1.0, 'USD', 9730.0, 1.0, 0.0, spyCash);
    insertSnap.run(u1, 10000.0, 10000.0, nowMinusDays(7));
    insertSnap.run(u1, 10085.0, spyCash, nowMinusDays(3));
    seedDefaultWatchlist(u1, db);

    // 2. GLOBAL_EU_DESK
    const euCash = 420.0;
    const u2 = insertUser.run('GLOBAL_EU_DESK', 'eu@benchmark.stonks', dummyHash, 'USD', euCash, 142.5).lastInsertRowid;
    insertPos.run(u2, 'SAP.DE', 'STOCK', 'SAP.DE', null, null, null, 1, 14, 240.0, 1.08, 'EUR');
    insertPos.run(u2, 'ASML.AS', 'STOCK', 'ASML.AS', null, null, null, 1, 3, 720.0, 1.08, 'EUR');
    insertPos.run(u2, 'MC.PA', 'STOCK', 'MC.PA', null, null, null, 1, 5, 620.0, 1.08, 'EUR');
    insertTx.run(u2, 'SAP.DE', 'STOCK', 'BUY', 14, 240.0, 1, 1.08, 'EUR', 3628.8, 2.5, 0.0, 6371.2);
    insertTx.run(u2, 'ASML.AS', 'STOCK', 'BUY', 3, 720.0, 1, 1.08, 'EUR', 2332.8, 2.5, 0.0, 4038.4);
    insertTx.run(u2, 'MC.PA', 'STOCK', 'BUY', 5, 620.0, 1, 1.08, 'EUR', 3348.0, 2.5, 0.0, euCash);
    insertSnap.run(u2, 10000.0, 10000.0, nowMinusDays(7));
    insertSnap.run(u2, 10190.0, euCash, nowMinusDays(2));
    seedDefaultWatchlist(u2, db);

    // 3. QUANT_DESK
    const quantCash = 3984.0;
    const u3 = insertUser.run('QUANT_DESK', 'quant@benchmark.stonks', dummyHash, 'USD', quantCash, 315.4).lastInsertRowid;
    insertPos.run(u3, 'NVDA', 'STOCK', 'NVDA', null, null, null, 1, 12, 172.0, 1.0, 'USD');
    insertPos.run(u3, 'MSFT', 'STOCK', 'MSFT', null, null, null, 1, 8, 460.0, 1.0, 'USD');
    insertPos.run(u3, 'AAPL', 'STOCK', 'AAPL', null, null, null, 1, 6, 332.0, 1.0, 'USD');
    insertPos.run(u3, 'TSLA', 'STOCK', 'TSLA', null, null, null, 1, -4, 430.0, 1.0, 'USD');
    insertTx.run(u3, 'NVDA', 'STOCK', 'BUY', 12, 172.0, 1, 1.0, 'USD', 2064.0, 1.0, 0.0, 7936.0);
    insertTx.run(u3, 'MSFT', 'STOCK', 'BUY', 8, 460.0, 1, 1.0, 'USD', 3680.0, 1.0, 0.0, 4256.0);
    insertTx.run(u3, 'AAPL', 'STOCK', 'BUY', 6, 332.0, 1, 1.0, 'USD', 1992.0, 1.0, 0.0, 2264.0);
    insertTx.run(u3, 'TSLA', 'STOCK', 'SHORT', 4, 430.0, 1, 1.0, 'USD', 1720.0, 1.0, 0.0, quantCash);
    insertSnap.run(u3, 10000.0, 10000.0, nowMinusDays(7));
    insertSnap.run(u3, 10315.4, quantCash, nowMinusDays(1));
    seedDefaultWatchlist(u3, db);

    // 4. OPT_STRATEGIST
    const optCash = 2495.0;
    const u4 = insertUser.run('OPT_STRATEGIST', 'opt@benchmark.stonks', dummyHash, 'USD', optCash, -85.0).lastInsertRowid;
    insertPos.run(u4, 'AAPL', 'STOCK', 'AAPL', null, null, null, 1, 15, 335.0, 1.0, 'USD');
    insertPos.run(u4, optSymbol, 'OPTION', 'SPY', 'CALL', 710.0, optExpiry, 100, 2, 12.4, 1.0, 'USD');
    insertTx.run(u4, 'AAPL', 'STOCK', 'BUY', 15, 335.0, 1, 1.0, 'USD', 5025.0, 1.0, 0.0, 4975.0);
    insertTx.run(u4, optSymbol, 'OPTION', 'BUY', 2, 12.4, 100, 1.0, 'USD', 2480.0, 1.3, 0.0, optCash);
    insertSnap.run(u4, 10000.0, 10000.0, nowMinusDays(7));
    insertSnap.run(u4, 10120.0, optCash, nowMinusDays(1));
    seedDefaultWatchlist(u4, db);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getDb() {
  if (dbInstance) return dbInstance;

  const dbPath =
    process.env.STONKS_DB_PATH || path.join(PROJECT_ROOT, 'data', 'stonks.db');

  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);
  initSchema(db);
  seedDefaultSettings(db);
  seedBenchmarks(db);
  seedInitialAdmin(db);
  dbInstance = db;
  return dbInstance;
}

export function resetDbForTests() {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
  }
}

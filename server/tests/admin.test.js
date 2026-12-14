process.env.STONKS_DB_PATH = ':memory:';
process.env.STONKS_SILENT_INIT = '1';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getDb, resetDbForTests } from '../db.js';
import { createApp } from '../index.js';
import { setMarketDataTestOverride } from '../services/marketData.js';

let server;
let baseUrl;

async function api(route, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

describe('Admin User Management & Self-Hosting Controls', () => {
  beforeEach(async () => {
    resetDbForTests();
    process.env.STONKS_DB_PATH = ':memory:';
    process.env.ADMIN_USERNAME = 'admin';
    process.env.ADMIN_EMAIL = 'admin@stonks.local';
    process.env.ADMIN_PASSWORD = 'AdminSecret123';

    setMarketDataTestOverride({
      getQuote: async (sym) => ({
        symbol: sym,
        price: 100,
        bid: 100,
        ask: 100,
        currency: 'USD',
        changePercent: 0,
      }),
      getFxRate: async () => 1.0,
    });

    getDb();
    const app = createApp();
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
    setMarketDataTestOverride(null);
    resetDbForTests();
  });

  it('creates an initial admin account on boot and signs in idempotently', async () => {
    const db = getDb();
    const admins = db.prepare(`SELECT id, username, is_admin FROM users WHERE is_admin = 1`).all();
    assert.equal(admins.length, 1);
    assert.equal(admins[0].username, 'admin');

    const login = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'admin', password: 'AdminSecret123' },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.isAdmin, true);
    assert.ok(login.data.token);
  });

  it('safely migrates a pre-existing DB without is_admin or DEPOSIT/WITHDRAW constraint', async () => {
    resetDbForTests();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stonks-mig-'));
    const dbFile = path.join(tmpDir, 'legacy.db');

    const legacy = new DatabaseSync(dbFile);
    legacy.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        base_currency TEXT NOT NULL DEFAULT 'USD' CHECK (base_currency IN ('USD', 'EUR')),
        starting_cash REAL NOT NULL DEFAULT 10000.0,
        cash REAL NOT NULL DEFAULT 10000.0,
        realized_pnl REAL NOT NULL DEFAULT 0.0,
        is_benchmark INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        order_id INTEGER,
        symbol TEXT NOT NULL,
        asset_type TEXT NOT NULL DEFAULT 'STOCK',
        action TEXT NOT NULL CHECK (action IN ('BUY', 'SELL', 'SHORT', 'COVER', 'EXPIRE', 'RESET', 'FEE')),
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
      INSERT INTO users (username, email, password_hash) VALUES ('oldtrader', 'old@example.com', 'hash');
      INSERT INTO transactions (user_id, symbol, action, quantity, price, gross_amount_base, cash_after)
      VALUES (1, 'AAPL', 'BUY', 1, 100, 100, 9900);
    `);
    legacy.close();

    process.env.STONKS_DB_PATH = dbFile;
    const migratedDb = getDb();
    const cols = migratedDb.prepare(`PRAGMA table_info(users)`).all();
    assert.ok(cols.some((c) => c.name === 'is_admin'));

    const oldUser = migratedDb
      .prepare(`SELECT is_admin FROM users WHERE username = 'oldtrader'`)
      .get();
    assert.equal(oldUser.is_admin, 0);

    const adminUser = migratedDb
      .prepare(`SELECT is_admin FROM users WHERE username = 'admin'`)
      .get();
    assert.equal(adminUser.is_admin, 1);

    // Verify DEPOSIT transaction constraint works post-migration
    migratedDb
      .prepare(
        `INSERT INTO transactions (user_id, symbol, action, quantity, price, gross_amount_base, cash_after)
         VALUES (1, 'CASH', 'DEPOSIT', 1, 500, 500, 10400)`
      )
      .run();
    const txCount = migratedDb
      .prepare(`SELECT COUNT(*) AS cnt FROM transactions WHERE user_id = 1`)
      .get().cnt;
    assert.equal(txCount, 2);

    resetDbForTests();
    process.env.STONKS_DB_PATH = ':memory:';
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces self-registration and demo toggles while allowing admin user creation', async () => {
    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'admin', password: 'AdminSecret123' },
    });
    const adminToken = adminLogin.data.token;

    // Disable registration and demo
    const patchRes = await api('/api/admin/settings', {
      method: 'PATCH',
      token: adminToken,
      body: { allowRegistration: false, allowDemo: false, defaultStartingCash: 25000 },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.allowRegistration, false);
    assert.equal(patchRes.data.allowDemo, false);
    assert.equal(patchRes.data.defaultStartingCash, 25000);

    const cfg = await api('/api/auth/config');
    assert.equal(cfg.status, 200);
    assert.equal(cfg.data.allowRegistration, false);

    // Public register blocked (403)
    const regBlocked = await api('/api/auth/register', {
      method: 'POST',
      body: { username: 'newguy', email: 'new@example.com', password: 'password1' },
    });
    assert.equal(regBlocked.status, 403);

    // Public demo blocked (403)
    const demoBlocked = await api('/api/auth/demo', {
      method: 'POST',
      body: { base_currency: 'USD' },
    });
    assert.equal(demoBlocked.status, 403);

    // Admin creates user (201) using new defaultStartingCash
    const created = await api('/api/admin/users', {
      method: 'POST',
      token: adminToken,
      body: {
        username: 'deskuser',
        email: 'desk@example.com',
        password: 'UserPass123',
        base_currency: 'USD',
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.user.startingCash, 25000);
    assert.equal(created.data.user.isAdmin, false);
  });

  it('blocks non-admin access to all /api/admin endpoints with 403', async () => {
    const reg = await api('/api/auth/register', {
      method: 'POST',
      body: { username: 'regular', email: 'regular@example.com', password: 'Password123' },
    });
    assert.equal(reg.status, 201);
    const userToken = reg.data.token;

    const listRes = await api('/api/admin/users', { token: userToken });
    assert.equal(listRes.status, 403);

    const setRes = await api('/api/admin/settings', {
      method: 'PATCH',
      token: userToken,
      body: { allowRegistration: false },
    });
    assert.equal(setRes.status, 403);
  });

  it('supports admin password reset and user self-service password change', async () => {
    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'admin', password: 'AdminSecret123' },
    });
    const adminToken = adminLogin.data.token;

    const created = await api('/api/admin/users', {
      method: 'POST',
      token: adminToken,
      body: {
        username: 'pwuser',
        email: 'pw@example.com',
        password: 'InitialPass1',
      },
    });
    const uid = created.data.user.id;

    // Admin resets password
    const resetPw = await api(`/api/admin/users/${uid}/password`, {
      method: 'POST',
      token: adminToken,
      body: { password: 'AdminChanged2' },
    });
    assert.equal(resetPw.status, 200);

    // Old password fails, new password succeeds
    const oldLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'pwuser', password: 'InitialPass1' },
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'pwuser', password: 'AdminChanged2' },
    });
    assert.equal(newLogin.status, 200);

    // User self-service password change
    const selfChange = await api('/api/auth/change-password', {
      method: 'POST',
      token: newLogin.data.token,
      body: { current_password: 'AdminChanged2', new_password: 'SelfUpdated3' },
    });
    assert.equal(selfChange.status, 200);

    const finalLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'pwuser', password: 'SelfUpdated3' },
    });
    assert.equal(finalLogin.status, 200);
  });

  it('adjusts virtual cash (ADD, REMOVE, SET) and records DEPOSIT/WITHDRAW ledger entries', async () => {
    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'admin', password: 'AdminSecret123' },
    });
    const adminToken = adminLogin.data.token;

    const created = await api('/api/admin/users', {
      method: 'POST',
      token: adminToken,
      body: {
        username: 'cashuser',
        email: 'cash@example.com',
        password: 'CashPass123',
        starting_cash: 10000,
      },
    });
    const uid = created.data.user.id;

    // ADD 5000 with adjust_starting_cash = true
    const addRes = await api(`/api/admin/users/${uid}/cash`, {
      method: 'POST',
      token: adminToken,
      body: { mode: 'ADD', amount: 5000, adjust_starting_cash: true },
    });
    assert.equal(addRes.status, 200);
    assert.equal(addRes.data.portfolio.summary.cash, 15000);
    assert.equal(addRes.data.portfolio.summary.startingCash, 15000);

    // REMOVE 2000 with adjust_starting_cash = false
    const remRes = await api(`/api/admin/users/${uid}/cash`, {
      method: 'POST',
      token: adminToken,
      body: { mode: 'REMOVE', amount: 2000, adjust_starting_cash: false },
    });
    assert.equal(remRes.status, 200);
    assert.equal(remRes.data.portfolio.summary.cash, 13000);
    assert.equal(remRes.data.portfolio.summary.startingCash, 15000);

    // SET to 20000 with adjust_starting_cash = true
    const setRes = await api(`/api/admin/users/${uid}/cash`, {
      method: 'POST',
      token: adminToken,
      body: { mode: 'SET', amount: 20000, adjust_starting_cash: true },
    });
    assert.equal(setRes.status, 200);
    assert.equal(setRes.data.portfolio.summary.cash, 20000);
    assert.equal(setRes.data.portfolio.summary.startingCash, 22000);

    const txs = getDb()
      .prepare(`SELECT action, price FROM transactions WHERE user_id = ? ORDER BY id ASC`)
      .all(uid);
    assert.deepEqual(
      txs.map((t) => ({ action: t.action, price: t.price })),
      [
        { action: 'DEPOSIT', price: 5000 },
        { action: 'WITHDRAW', price: 2000 },
        { action: 'DEPOSIT', price: 7000 },
      ]
    );
  });

  it('supports admin account reset and user deletion with self/benchmark protections', async () => {
    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'admin', password: 'AdminSecret123' },
    });
    const adminToken = adminLogin.data.token;
    const adminId = adminLogin.data.user.id;

    // Self-delete rejected
    const selfDel = await api(`/api/admin/users/${adminId}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(selfDel.status, 400);

    // Benchmark delete rejected
    const benchmark = getDb()
      .prepare(`SELECT id FROM users WHERE is_benchmark = 1 LIMIT 1`)
      .get();
    const benchDel = await api(`/api/admin/users/${benchmark.id}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(benchDel.status, 400);

    // Create, reset, and delete trader
    const created = await api('/api/admin/users', {
      method: 'POST',
      token: adminToken,
      body: {
        username: 'tempuser',
        email: 'temp@example.com',
        password: 'TempPass123',
      },
    });
    const uid = created.data.user.id;

    const resetRes = await api(`/api/admin/users/${uid}/reset`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(resetRes.status, 200);

    const delRes = await api(`/api/admin/users/${uid}`, {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.deletedId, uid);

    const checkGone = getDb().prepare(`SELECT id FROM users WHERE id = ?`).get(uid);
    assert.equal(checkGone, undefined);
  });
});

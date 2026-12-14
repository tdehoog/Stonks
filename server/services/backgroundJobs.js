import { getDb, plainAll } from '../db.js';
import {
  checkPendingOrders,
  computePortfolio,
  recordEquitySnapshot,
  settleExpiredOptions,
} from './tradingEngine.js';

let started = false;
const timers = [];

export function startBackgroundJobs() {
  if (started) return;
  started = true;

  // Match pending Limit / Stop / Stop-Limit orders every 5s
  const orderTimer = setInterval(async () => {
    try {
      await checkPendingOrders();
    } catch {
      // prevent unhandled timer crash
    }
  }, 5_000);

  // Settle expired option contracts every 60s
  const expiryTimer = setInterval(async () => {
    try {
      await settleExpiredOptions();
    } catch {
      // ignore
    }
  }, 60_000);

  // Snapshot equity curves every 5 minutes for active accounts
  const snapshotTimer = setInterval(async () => {
    try {
      const db = getDb();
      const users = plainAll(db.prepare(`SELECT id FROM users`).all());
      for (const u of users) {
        try {
          const pf = await computePortfolio(u.id);
          recordEquitySnapshot(u.id, pf.summary.netEquity, pf.summary.cash, false);
        } catch {
          // ignore per-user errors
        }
      }
    } catch {
      // ignore
    }
  }, 5 * 60_000);

  orderTimer.unref();
  expiryTimer.unref();
  snapshotTimer.unref();
  timers.push(orderTimer, expiryTimer, snapshotTimer);
}

export function stopBackgroundJobs() {
  for (const t of timers) clearInterval(t);
  timers.length = 0;
  started = false;
}

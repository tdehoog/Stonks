import { getBatchQuotes, getCachedQuote, isQuoteFresh } from './marketData.js';

const HUB_TICK_MS = 5_000;

const clients = new Set();
const symbolRefs = new Map();
let pollTimer = null;
let polling = false;

async function runPollTick() {
  if (polling || clients.size === 0) return;
  const dueSymbols = [];
  for (const sym of symbolRefs.keys()) {
    if (!isQuoteFresh(sym)) {
      dueSymbols.push(sym);
    }
  }
  if (dueSymbols.length === 0) return;

  polling = true;
  try {
    const updated = await getBatchQuotes(dueSymbols);
    const updatedKeys = Object.keys(updated);
    if (updatedKeys.length === 0) return;

    const timestamp = Date.now();
    for (const client of clients) {
      const subset = {};
      let count = 0;
      for (const sym of client.symbols) {
        if (updated[sym]) {
          subset[sym] = updated[sym];
          count += 1;
        }
      }
      if (count > 0) {
        try {
          client.sendEvent('quotes', { quotes: subset, timestamp });
        } catch {
          // ignore broken stream write
        }
      }
    }
  } catch {
    // ignore transient poll failures
  } finally {
    polling = false;
  }
}

function ensureTimer() {
  if (pollTimer) return;
  pollTimer = setInterval(runPollTick, HUB_TICK_MS);
  pollTimer.unref?.();
}

export function stopQuoteHub() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  clients.clear();
  symbolRefs.clear();
  polling = false;
}

export function getHubStats() {
  return {
    connectedClients: clients.size,
    trackedSymbols: symbolRefs.size,
  };
}

export function subscribeQuotes(symbols, sendEvent) {
  const normalized = [
    ...new Set((symbols || []).map((s) => String(s || '').trim().toUpperCase()).filter(Boolean)),
  ].slice(0, 25);

  const client = {
    symbols: new Set(normalized),
    sendEvent,
  };
  clients.add(client);

  const warmQuotes = {};
  const missingSymbols = [];
  for (const sym of client.symbols) {
    symbolRefs.set(sym, (symbolRefs.get(sym) || 0) + 1);
    const cached = getCachedQuote(sym);
    if (cached) {
      warmQuotes[sym] = cached;
    } else {
      missingSymbols.push(sym);
    }
  }

  if (Object.keys(warmQuotes).length > 0) {
    try {
      client.sendEvent('quotes', { quotes: warmQuotes, timestamp: Date.now() });
    } catch {
      // ignore
    }
  }

  if (missingSymbols.length > 0) {
    getBatchQuotes(missingSymbols)
      .then((fetched) => {
        if (!clients.has(client)) return;
        if (fetched && Object.keys(fetched).length > 0) {
          client.sendEvent('quotes', { quotes: fetched, timestamp: Date.now() });
        }
      })
      .catch(() => {});
  }

  ensureTimer();

  let unsubscribed = false;
  return function unsubscribe() {
    if (unsubscribed) return;
    unsubscribed = true;
    clients.delete(client);
    for (const sym of client.symbols) {
      const next = (symbolRefs.get(sym) || 0) - 1;
      if (next <= 0) {
        symbolRefs.delete(sym);
      } else {
        symbolRefs.set(sym, next);
      }
    }
    if (clients.size === 0 && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}

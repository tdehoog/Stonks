import { EventEmitter } from 'node:events';
import { getDb, plain, plainAll } from '../db.js';
import { blackScholesPrice, daysToExpiry, parseContractSymbol, yearsToExpiry } from './blackScholes.js';
import { getBatchQuotes, getFxRate, getOptionQuote, getQuote } from './marketData.js';

export const tradingEvents = new EventEmitter();

export function calculateCommission(assetType, quantity) {
  const qty = Math.abs(Number(quantity) || 0);
  if (assetType === 'OPTION') {
    return Number(Math.max(1.0, 0.65 * qty).toFixed(2));
  }
  return Number(Math.max(1.0, 0.005 * qty).toFixed(2));
}

function positionMarginRequirement(pos, markPrice, spotPrice, fxRate) {
  const absQty = Math.abs(pos.quantity);
  const mult = pos.multiplier || 1;
  if (pos.asset_type === 'STOCK') {
    return 0.5 * absQty * markPrice * mult * fxRate;
  }
  // OPTION
  if (pos.quantity > 0) {
    // Long option: 100% of market value
    return absQty * markPrice * mult * fxRate;
  }
  // Short option collateral
  const underlyingVal = (spotPrice || pos.strike || markPrice) * mult * absQty * fxRate;
  const optVal = absQty * markPrice * mult * fxRate;
  return Math.max(0.2 * underlyingVal, optVal + 0.1 * (pos.strike || 0) * mult * absQty * fxRate);
}

export async function computePortfolio(userId) {
  const db = getDb();
  const user = plain(
    db
      .prepare(
        `SELECT id, username, email, base_currency, starting_cash, cash, realized_pnl, is_benchmark, is_admin, created_at
         FROM users WHERE id = ?`
      )
      .get(userId)
  );
  if (!user) throw new Error('User not found');

  const rawPositions = plainAll(
    db.prepare(`SELECT * FROM positions WHERE user_id = ? ORDER BY asset_type, symbol`).all(userId)
  );

  const stockSymbols = [...new Set(rawPositions.map((p) => p.underlying))];
  const quotes = stockSymbols.length ? await getBatchQuotes(stockSymbols) : {};

  // Preload live option quotes for option positions
  const optionQuotes = {};
  const optionPositions = rawPositions.filter((p) => p.asset_type === 'OPTION');
  if (optionPositions.length > 0) {
    const settled = await Promise.allSettled(
      optionPositions.map((p) => getOptionQuote(p.symbol))
    );
    settled.forEach((res, idx) => {
      if (res.status === 'fulfilled' && res.value) {
        optionQuotes[optionPositions[idx].symbol] = res.value;
      }
    });
  }

  // Preload FX rates
  const currencies = [...new Set(rawPositions.map((p) => p.quote_currency))];
  const fxRates = { [user.base_currency]: 1.0 };
  for (const cur of currencies) {
    if (!fxRates[cur]) {
      fxRates[cur] = await getFxRate(cur, user.base_currency);
    }
  }

  let totalMarketValueBase = 0;
  let totalCostBasisBase = 0;
  let totalUnrealizedBase = 0;
  let totalMarginUsed = 0;
  let netDelta = 0;
  let netTheta = 0;
  let netGamma = 0;
  let netVega = 0;

  const enrichedPositions = rawPositions.map((pos) => {
    const mult = pos.multiplier || (pos.asset_type === 'OPTION' ? 100 : 1);
    const fxRate = fxRates[pos.quote_currency] || pos.avg_fx_rate || 1.0;
    const underlyingQuote = quotes[pos.underlying] || null;
    const spotPrice = underlyingQuote?.price ?? pos.avg_price;

    let markPrice = pos.avg_price;
    let delta = pos.quantity > 0 ? 1 : -1;
    let gamma = 0;
    let theta = 0;
    let vega = 0;
    let iv = null;
    let dte = null;
    let itm = false;

    if (pos.asset_type === 'STOCK') {
      markPrice = underlyingQuote?.price ?? pos.avg_price;
      netDelta += pos.quantity;
    } else {
      const optQ = optionQuotes[pos.symbol];
      if (optQ) {
        markPrice = optQ.mid ?? optQ.last ?? pos.avg_price;
        delta = optQ.delta ?? 0;
        gamma = optQ.gamma ?? 0;
        theta = optQ.theta ?? 0;
        vega = optQ.vega ?? 0;
        iv = optQ.iv ?? null;
        dte = optQ.dte ?? daysToExpiry(pos.expiry);
      } else {
        const T = yearsToExpiry(pos.expiry);
        const bs = blackScholesPrice(pos.option_type, spotPrice, pos.strike, T, 0.042, 0.3);
        markPrice = bs.price;
        delta = bs.delta;
        gamma = bs.gamma;
        theta = bs.theta;
        vega = bs.vega;
        iv = 30.0;
        dte = daysToExpiry(pos.expiry);
      }
      itm =
        pos.option_type === 'CALL' ? spotPrice > pos.strike : spotPrice < pos.strike;
      netDelta += pos.quantity * mult * delta;
      netGamma += pos.quantity * mult * gamma;
      netTheta += pos.quantity * mult * theta;
      netVega += pos.quantity * mult * vega;
    }

    const marketValueBase = pos.quantity * markPrice * mult * fxRate;
    const costBasisBase = pos.quantity * pos.avg_price * mult * pos.avg_fx_rate;
    const unrealizedPnlBase = marketValueBase - costBasisBase;
    const absCost = Math.abs(costBasisBase);
    const unrealizedPnlPct = absCost > 0 ? (unrealizedPnlBase / absCost) * 100 : 0;

    const marginReq = positionMarginRequirement(pos, markPrice, spotPrice, fxRate);

    totalMarketValueBase += marketValueBase;
    totalCostBasisBase += costBasisBase;
    totalUnrealizedBase += unrealizedPnlBase;
    totalMarginUsed += marginReq;

    return {
      ...pos,
      markPrice: Number(markPrice.toFixed(4)),
      spotPrice: Number((spotPrice || 0).toFixed(4)),
      fxRate: Number(fxRate.toFixed(6)),
      marketValueBase: Number(marketValueBase.toFixed(2)),
      costBasisBase: Number(costBasisBase.toFixed(2)),
      unrealizedPnlBase: Number(unrealizedPnlBase.toFixed(2)),
      unrealizedPnlPct: Number(unrealizedPnlPct.toFixed(2)),
      marginReq: Number(marginReq.toFixed(2)),
      delta: Number((delta || 0).toFixed(4)),
      gamma: Number((gamma || 0).toFixed(4)),
      theta: Number((theta || 0).toFixed(4)),
      vega: Number((vega || 0).toFixed(4)),
      iv,
      dte,
      itm,
      dayChangePct: underlyingQuote?.changePercent ?? 0,
    };
  });

  const netEquity = Number((user.cash + totalMarketValueBase).toFixed(2));
  const totalReturnBase = Number((netEquity - user.starting_cash).toFixed(2));
  const totalReturnPct =
    user.starting_cash > 0
      ? Number(((totalReturnBase / user.starting_cash) * 100).toFixed(2))
      : 0;
  const availableMargin = Number(Math.max(0, netEquity - totalMarginUsed).toFixed(2));
  const buyingPower = Number((availableMargin * 2).toFixed(2));
  const optionBuyingPower = availableMargin;

  // Trade statistics
  const closingTxs = plainAll(
    db
      .prepare(
        `SELECT realized_pnl FROM transactions
         WHERE user_id = ? AND action IN ('SELL', 'COVER', 'EXPIRE')`
      )
      .all(userId)
  );
  const allTradesCount = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM transactions WHERE user_id = ? AND action NOT IN ('RESET', 'FEE', 'DEPOSIT', 'WITHDRAW')`
    )
    .get(userId).cnt;

  const wins = closingTxs.filter((t) => t.realized_pnl > 0).length;
  const winRate =
    closingTxs.length > 0 ? Number(((wins / closingTxs.length) * 100).toFixed(1)) : 0;
  const bestTrade =
    closingTxs.length > 0
      ? Number(Math.max(...closingTxs.map((t) => t.realized_pnl)).toFixed(2))
      : 0;
  const worstTrade =
    closingTxs.length > 0
      ? Number(Math.min(...closingTxs.map((t) => t.realized_pnl)).toFixed(2))
      : 0;

  return {
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      baseCurrency: user.base_currency,
      startingCash: user.starting_cash,
      isBenchmark: Boolean(user.is_benchmark),
      isAdmin: Boolean(user.is_admin),
    },
    summary: {
      cash: Number(user.cash.toFixed(2)),
      marketValue: Number(totalMarketValueBase.toFixed(2)),
      netEquity,
      startingCash: user.starting_cash,
      realizedPnl: Number(user.realized_pnl.toFixed(2)),
      unrealizedPnl: Number(totalUnrealizedBase.toFixed(2)),
      totalReturnBase,
      totalReturnPct,
      marginUsed: Number(totalMarginUsed.toFixed(2)),
      availableMargin,
      buyingPower,
      optionBuyingPower,
      netDelta: Number(netDelta.toFixed(2)),
      netGamma: Number(netGamma.toFixed(3)),
      netTheta: Number(netTheta.toFixed(2)),
      netVega: Number(netVega.toFixed(2)),
      totalTrades: allTradesCount,
      closedTrades: closingTxs.length,
      winRate,
      bestTrade,
      worstTrade,
    },
    positions: enrichedPositions,
  };
}

export function recordEquitySnapshot(userId, equity, cash, force = false) {
  const db = getDb();
  if (!force) {
    const last = plain(
      db
        .prepare(
          `SELECT recorded_at FROM equity_snapshots WHERE user_id = ? ORDER BY id DESC LIMIT 1`
        )
        .get(userId)
    );
    if (last) {
      const lastMs = Date.parse(`${last.recorded_at.replace(' ', 'T')}Z`);
      if (!Number.isNaN(lastMs) && Date.now() - lastMs < 55_000) {
        return;
      }
    }
  }
  db.prepare(
    `INSERT INTO equity_snapshots (user_id, equity, cash) VALUES (?, ?, ?)`
  ).run(userId, Number(equity.toFixed(2)), Number(cash.toFixed(2)));
}

function executeFillAtomic(db, params) {
  const {
    userId,
    symbol,
    assetType,
    underlying,
    optionType,
    strike,
    expiry,
    multiplier,
    side,
    orderType,
    quantity,
    limitPrice,
    stopPrice,
    takeProfit,
    stopLoss,
    fillPrice,
    fxRate,
    quoteCurrency,
    existingOrderId = null,
    note = null,
  } = params;

  const commission = calculateCommission(assetType, quantity);
  const signedQty = side === 'BUY' ? quantity : -quantity;

  db.exec('BEGIN IMMEDIATE');
  try {
    const user = plain(db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId));
    if (!user) throw new Error('User not found');

    const existingPos = plain(
      db
        .prepare(`SELECT * FROM positions WHERE user_id = ? AND symbol = ?`)
        .get(userId, symbol)
    );

    const grossNotionalBase = quantity * fillPrice * multiplier * fxRate;
    const cashDelta =
      side === 'BUY' ? -grossNotionalBase - commission : grossNotionalBase - commission;
    const newCash = Number((user.cash + cashDelta).toFixed(4));

    let realizedDelta = 0;
    let txAction = side;

    if (!existingPos) {
      txAction = side === 'BUY' ? 'BUY' : 'SHORT';
      realizedDelta = -commission;
      db.prepare(
        `INSERT INTO positions (user_id, symbol, asset_type, underlying, option_type, strike, expiry, multiplier, quantity, avg_price, avg_fx_rate, quote_currency)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        userId,
        symbol,
        assetType,
        underlying,
        optionType || null,
        strike ?? null,
        expiry || null,
        multiplier,
        signedQty,
        fillPrice,
        fxRate,
        quoteCurrency
      );
    } else if (existingPos.quantity * signedQty > 0) {
      // Adding in same direction
      txAction = side === 'BUY' ? 'BUY' : 'SHORT';
      realizedDelta = -commission;
      const absOld = Math.abs(existingPos.quantity);
      const absAdd = Math.abs(signedQty);
      const absNew = absOld + absAdd;
      const newQty = existingPos.quantity + signedQty;
      const newAvgPrice = (absOld * existingPos.avg_price + absAdd * fillPrice) / absNew;
      const newCostBase =
        absOld * existingPos.avg_price * existingPos.avg_fx_rate +
        absAdd * fillPrice * fxRate;
      const newAvgFx = newAvgPrice > 0 ? newCostBase / (absNew * newAvgPrice) : fxRate;

      db.prepare(
        `UPDATE positions SET quantity = ?, avg_price = ?, avg_fx_rate = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(newQty, newAvgPrice, newAvgFx, existingPos.id);
    } else {
      // Reducing, closing, or flipping
      const absOld = Math.abs(existingPos.quantity);
      const absOrder = Math.abs(signedQty);
      const closedQty = Math.min(absOld, absOrder);

      if (existingPos.quantity > 0) {
        // Closing long via SELL
        txAction = 'SELL';
        const grossPnl =
          (fillPrice * fxRate - existingPos.avg_price * existingPos.avg_fx_rate) *
          closedQty *
          multiplier;
        realizedDelta = grossPnl - commission;
      } else {
        // Covering short via BUY
        txAction = 'COVER';
        const grossPnl =
          (existingPos.avg_price * existingPos.avg_fx_rate - fillPrice * fxRate) *
          closedQty *
          multiplier;
        realizedDelta = grossPnl - commission;
      }

      const remainingQty = existingPos.quantity + signedQty;
      if (Math.abs(remainingQty) < 1e-8) {
        db.prepare(`DELETE FROM positions WHERE id = ?`).run(existingPos.id);
      } else if (absOrder < absOld) {
        db.prepare(
          `UPDATE positions SET quantity = ?, updated_at = datetime('now') WHERE id = ?`
        ).run(remainingQty, existingPos.id);
      } else {
        // Flip direction
        db.prepare(
          `UPDATE positions SET quantity = ?, avg_price = ?, avg_fx_rate = ?, updated_at = datetime('now') WHERE id = ?`
        ).run(remainingQty, fillPrice, fxRate, existingPos.id);
      }
    }

    const newRealized = Number((user.realized_pnl + realizedDelta).toFixed(4));
    db.prepare(`UPDATE users SET cash = ?, realized_pnl = ? WHERE id = ?`).run(
      newCash,
      newRealized,
      userId
    );

    let orderId = existingOrderId;
    if (orderId) {
      db.prepare(
        `UPDATE orders SET filled_price = ?, commission = ?, fx_rate = ?, status = 'FILLED', filled_at = datetime('now') WHERE id = ?`
      ).run(fillPrice, commission, fxRate, orderId);
    } else {
      const info = db
        .prepare(
          `INSERT INTO orders (user_id, symbol, asset_type, underlying, option_type, strike, expiry, multiplier, side, order_type, quantity, limit_price, stop_price, take_profit, stop_loss, filled_price, commission, fx_rate, quote_currency, status, note, filled_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FILLED', ?, datetime('now'))`
        )
        .run(
          userId,
          symbol,
          assetType,
          underlying,
          optionType || null,
          strike ?? null,
          expiry || null,
          multiplier,
          side,
          orderType,
          quantity,
          limitPrice ?? null,
          stopPrice ?? null,
          takeProfit ?? null,
          stopLoss ?? null,
          fillPrice,
          commission,
          fxRate,
          quoteCurrency,
          note
        );
      orderId = Number(info.lastInsertRowid);
    }

    db.prepare(
      `INSERT INTO transactions (user_id, order_id, symbol, asset_type, action, quantity, price, multiplier, fx_rate, quote_currency, gross_amount_base, commission, realized_pnl, cash_after)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      userId,
      orderId,
      symbol,
      assetType,
      txAction,
      quantity,
      fillPrice,
      multiplier,
      fxRate,
      quoteCurrency,
      Number(grossNotionalBase.toFixed(2)),
      commission,
      Number(realizedDelta.toFixed(2)),
      Number(newCash.toFixed(2))
    );

    // Bracket child orders if opening/adding
    const isExpanding = !existingPos || existingPos.quantity * signedQty > 0;
    if (isExpanding) {
      const closeSide = side === 'BUY' ? 'SELL' : 'BUY';
      if (takeProfit && Number(takeProfit) > 0) {
        db.prepare(
          `INSERT INTO orders (user_id, symbol, asset_type, underlying, option_type, strike, expiry, multiplier, side, order_type, quantity, limit_price, fx_rate, quote_currency, status, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'LIMIT', ?, ?, ?, ?, 'PENDING', ?)`
        ).run(
          userId,
          symbol,
          assetType,
          underlying,
          optionType || null,
          strike ?? null,
          expiry || null,
          multiplier,
          closeSide,
          quantity,
          Number(takeProfit),
          fxRate,
          quoteCurrency,
          `Bracket TP for order #${orderId}`
        );
      }
      if (stopLoss && Number(stopLoss) > 0) {
        db.prepare(
          `INSERT INTO orders (user_id, symbol, asset_type, underlying, option_type, strike, expiry, multiplier, side, order_type, quantity, stop_price, fx_rate, quote_currency, status, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'STOP', ?, ?, ?, ?, 'PENDING', ?)`
        ).run(
          userId,
          symbol,
          assetType,
          underlying,
          optionType || null,
          strike ?? null,
          expiry || null,
          multiplier,
          closeSide,
          quantity,
          Number(stopLoss),
          fxRate,
          quoteCurrency,
          `Bracket SL for order #${orderId}`
        );
      }
    }

    db.exec('COMMIT');
    const order = plain(db.prepare(`SELECT * FROM orders WHERE id = ?`).get(orderId));
    return order;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

async function validateMarginForOrder(userId, params) {
  const {
    symbol,
    assetType,
    underlying,
    strike,
    multiplier,
    side,
    quantity,
    refPrice,
    fxRate,
    spotPrice,
  } = params;

  const portfolio = await computePortfolio(userId);
  const commission = calculateCommission(assetType, quantity);
  const existing = portfolio.positions.find((p) => p.symbol === symbol);
  const signedQty = side === 'BUY' ? quantity : -quantity;

  // Compute existing position margin vs projected position margin
  const oldQty = existing ? existing.quantity : 0;
  const newQty = oldQty + signedQty;

  // Reducing or closing strictly reduces risk/margin
  if (existing && Math.abs(newQty) <= Math.abs(oldQty) && oldQty * signedQty < 0) {
    return { ok: true, portfolio };
  }

  const oldMargin = existing ? existing.marginReq : 0;
  const projectedPos = {
    asset_type: assetType,
    quantity: newQty,
    strike,
    multiplier,
  };
  const newMargin =
    Math.abs(newQty) < 1e-8
      ? 0
      : positionMarginRequirement(projectedPos, refPrice, spotPrice, fxRate);

  const otherMargin = portfolio.summary.marginUsed - oldMargin;
  const projectedMarginUsed = otherMargin + newMargin;
  const projectedEquity = portfolio.summary.netEquity - commission;

  if (projectedMarginUsed > projectedEquity + 0.01) {
    const needed = projectedMarginUsed.toFixed(2);
    const available = Math.max(0, projectedEquity - otherMargin).toFixed(2);
    throw new Error(
      `Insufficient margin/buying power (${portfolio.user.baseCurrency}): required ${needed}, available ${available}.`
    );
  }
  return { ok: true, portfolio };
}

export async function placeOrder(userId, input) {
  const db = getDb();
  const assetType = String(input.asset_type || 'STOCK').toUpperCase();
  if (!['STOCK', 'OPTION'].includes(assetType)) {
    throw new Error('Invalid asset_type (use STOCK or OPTION)');
  }

  const side = String(input.side || '').toUpperCase();
  if (!['BUY', 'SELL'].includes(side)) {
    throw new Error('Invalid order side (BUY or SELL)');
  }

  const orderType = String(input.order_type || 'MARKET').toUpperCase();
  if (!['MARKET', 'LIMIT', 'STOP', 'STOP_LIMIT'].includes(orderType)) {
    throw new Error('Invalid order type');
  }

  const quantity = Number(input.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Quantity must be greater than 0');
  }
  if (assetType === 'OPTION' && !Number.isInteger(quantity)) {
    throw new Error('Option contracts must be whole numbers');
  }

  const limitPrice =
    input.limit_price !== undefined && input.limit_price !== null && input.limit_price !== ''
      ? Number(input.limit_price)
      : null;
  const stopPrice =
    input.stop_price !== undefined && input.stop_price !== null && input.stop_price !== ''
      ? Number(input.stop_price)
      : null;
  const takeProfit =
    input.take_profit !== undefined && input.take_profit !== null && input.take_profit !== ''
      ? Number(input.take_profit)
      : null;
  const stopLoss =
    input.stop_loss !== undefined && input.stop_loss !== null && input.stop_loss !== ''
      ? Number(input.stop_loss)
      : null;

  if (['LIMIT', 'STOP_LIMIT'].includes(orderType) && (!limitPrice || limitPrice <= 0)) {
    throw new Error('Limit price is required for LIMIT / STOP_LIMIT orders');
  }
  if (['STOP', 'STOP_LIMIT'].includes(orderType) && (!stopPrice || stopPrice <= 0)) {
    throw new Error('Stop price is required for STOP / STOP_LIMIT orders');
  }

  let symbol = String(input.symbol || '').trim().toUpperCase();
  let underlying = String(input.underlying || symbol).trim().toUpperCase();
  let optionType = input.option_type ? String(input.option_type).toUpperCase() : null;
  let strike = input.strike !== undefined && input.strike !== null ? Number(input.strike) : null;
  let expiry = input.expiry ? String(input.expiry).trim() : null;
  const multiplier = assetType === 'OPTION' ? 100 : 1;

  let quote;
  let spotPrice;
  if (assetType === 'OPTION') {
    if (!symbol.includes('_')) {
      if (!underlying || !expiry || !optionType || !strike) {
        throw new Error('Incomplete option parameters (underlying, expiry, type, strike)');
      }
      const cp = optionType.startsWith('P') ? 'P' : 'C';
      symbol = `${underlying}_${expiry}_${cp}_${Number(strike).toFixed(2)}`;
    }
    const parsed = parseContractSymbol(symbol);
    if (!parsed) throw new Error(`Invalid option contract: ${symbol}`);
    underlying = parsed.underlying;
    optionType = parsed.optionType;
    strike = parsed.strike;
    expiry = parsed.expiry;

    const todayISO = new Date().toISOString().slice(0, 10);
    if (expiry < todayISO) {
      throw new Error(`Option contract ${symbol} has already expired (${expiry})`);
    }
    quote = await getOptionQuote(symbol);
    spotPrice = quote.underlyingPrice;
  } else {
    quote = await getQuote(symbol);
    underlying = quote.symbol;
    symbol = quote.symbol;
    spotPrice = quote.price;
  }

  const user = plain(db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId));
  if (!user) throw new Error('User not found');

  const quoteCurrency = quote.currency || 'USD';
  const fxRate = await getFxRate(quoteCurrency, user.base_currency);

  const bid = quote.bid && quote.bid > 0 ? quote.bid : quote.price || quote.mid || quote.last;
  const ask = quote.ask && quote.ask > 0 ? quote.ask : quote.price || quote.mid || quote.last;
  const marketFillPrice = side === 'BUY' ? ask : bid;
  if (!marketFillPrice || marketFillPrice <= 0) {
    throw new Error(`No valid market price available for ${symbol}`);
  }

  // Determine immediate execution vs pending
  let executeNow = false;
  let execPrice = marketFillPrice;

  if (orderType === 'MARKET') {
    executeNow = true;
    execPrice = marketFillPrice;
  } else if (orderType === 'LIMIT') {
    if (side === 'BUY' && ask <= limitPrice) {
      executeNow = true;
      execPrice = ask;
    } else if (side === 'SELL' && bid >= limitPrice) {
      executeNow = true;
      execPrice = bid;
    }
  } else if (orderType === 'STOP') {
    if (side === 'BUY' && ask >= stopPrice) {
      executeNow = true;
      execPrice = ask;
    } else if (side === 'SELL' && bid <= stopPrice) {
      executeNow = true;
      execPrice = bid;
    }
  } else if (orderType === 'STOP_LIMIT') {
    if (side === 'BUY' && ask >= stopPrice && ask <= limitPrice) {
      executeNow = true;
      execPrice = ask;
    } else if (side === 'SELL' && bid <= stopPrice && bid >= limitPrice) {
      executeNow = true;
      execPrice = bid;
    }
  }

  const refPrice = executeNow ? execPrice : limitPrice || stopPrice || marketFillPrice;
  await validateMarginForOrder(userId, {
    symbol,
    assetType,
    underlying,
    strike,
    multiplier,
    side,
    quantity,
    refPrice,
    fxRate,
    spotPrice,
  });

  if (executeNow) {
    const filledOrder = executeFillAtomic(db, {
      userId,
      symbol,
      assetType,
      underlying,
      optionType,
      strike,
      expiry,
      multiplier,
      side,
      orderType,
      quantity,
      limitPrice,
      stopPrice,
      takeProfit,
      stopLoss,
      fillPrice: Number(execPrice.toFixed(4)),
      fxRate,
      quoteCurrency,
    });

    const updatedPortfolio = await computePortfolio(userId);
    recordEquitySnapshot(
      userId,
      updatedPortfolio.summary.netEquity,
      updatedPortfolio.summary.cash,
      true
    );

    tradingEvents.emit('order_filled', { userId, order: filledOrder });
    return { order: filledOrder, portfolio: updatedPortfolio };
  }

  // Insert as PENDING
  const info = db
    .prepare(
      `INSERT INTO orders (user_id, symbol, asset_type, underlying, option_type, strike, expiry, multiplier, side, order_type, quantity, limit_price, stop_price, take_profit, stop_loss, fx_rate, quote_currency, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`
    )
    .run(
      userId,
      symbol,
      assetType,
      underlying,
      optionType || null,
      strike ?? null,
      expiry || null,
      multiplier,
      side,
      orderType,
      quantity,
      limitPrice ?? null,
      stopPrice ?? null,
      takeProfit ?? null,
      stopLoss ?? null,
      fxRate,
      quoteCurrency
    );

  const pendingOrder = plain(
    db.prepare(`SELECT * FROM orders WHERE id = ?`).get(Number(info.lastInsertRowid))
  );
  const portfolio = await computePortfolio(userId);
  return { order: pendingOrder, portfolio };
}

export async function closePosition(userId, symbol) {
  const db = getDb();
  const sym = String(symbol || '').trim().toUpperCase();
  const pos = plain(
    db.prepare(`SELECT * FROM positions WHERE user_id = ? AND symbol = ?`).get(userId, sym)
  );
  if (!pos) throw new Error(`No open position found for ${sym}`);

  return placeOrder(userId, {
    symbol: pos.symbol,
    asset_type: pos.asset_type,
    underlying: pos.underlying,
    option_type: pos.option_type,
    strike: pos.strike,
    expiry: pos.expiry,
    side: pos.quantity > 0 ? 'SELL' : 'BUY',
    order_type: 'MARKET',
    quantity: Math.abs(pos.quantity),
  });
}

export function cancelOrder(userId, orderId) {
  const db = getDb();
  const order = plain(
    db.prepare(`SELECT * FROM orders WHERE id = ? AND user_id = ?`).get(orderId, userId)
  );
  if (!order) throw new Error('Order not found');
  if (order.status !== 'PENDING') {
    throw new Error(`Order #${orderId} cannot be cancelled (status: ${order.status})`);
  }
  db.prepare(`UPDATE orders SET status = 'CANCELLED' WHERE id = ?`).run(orderId);
  return plain(db.prepare(`SELECT * FROM orders WHERE id = ?`).get(orderId));
}

export async function checkPendingOrders() {
  const db = getDb();
  const pending = plainAll(
    db.prepare(`SELECT * FROM orders WHERE status = 'PENDING' ORDER BY id ASC`).all()
  );
  if (pending.length === 0) return [];

  const stockSyms = [...new Set(pending.filter((o) => o.asset_type === 'STOCK').map((o) => o.symbol))];
  const stockQuotes = stockSyms.length ? await getBatchQuotes(stockSyms) : {};

  const filled = [];
  for (const order of pending) {
    try {
      let quote;
      let spotPrice;
      if (order.asset_type === 'OPTION') {
        quote = await getOptionQuote(order.symbol);
        spotPrice = quote.underlyingPrice;
      } else {
        quote = stockQuotes[order.symbol];
        spotPrice = quote?.price;
      }
      if (!quote) continue;

      const bid = quote.bid && quote.bid > 0 ? quote.bid : quote.price || quote.mid;
      const ask = quote.ask && quote.ask > 0 ? quote.ask : quote.price || quote.mid;
      if (!bid || !ask) continue;

      let shouldFill = false;
      let fillPrice = null;

      if (order.order_type === 'LIMIT') {
        if (order.side === 'BUY' && ask <= order.limit_price) {
          shouldFill = true;
          fillPrice = ask;
        } else if (order.side === 'SELL' && bid >= order.limit_price) {
          shouldFill = true;
          fillPrice = bid;
        }
      } else if (order.order_type === 'STOP') {
        if (order.side === 'BUY' && ask >= order.stop_price) {
          shouldFill = true;
          fillPrice = ask;
        } else if (order.side === 'SELL' && bid <= order.stop_price) {
          shouldFill = true;
          fillPrice = bid;
        }
      } else if (order.order_type === 'STOP_LIMIT') {
        if (order.side === 'BUY' && ask >= order.stop_price && ask <= order.limit_price) {
          shouldFill = true;
          fillPrice = ask;
        } else if (order.side === 'SELL' && bid <= order.stop_price && bid >= order.limit_price) {
          shouldFill = true;
          fillPrice = bid;
        }
      }

      if (!shouldFill || !fillPrice) continue;

      const user = plain(db.prepare(`SELECT * FROM users WHERE id = ?`).get(order.user_id));
      if (!user) continue;
      const fxRate = await getFxRate(order.quote_currency, user.base_currency);

      try {
        await validateMarginForOrder(order.user_id, {
          symbol: order.symbol,
          assetType: order.asset_type,
          underlying: order.underlying,
          strike: order.strike,
          multiplier: order.multiplier,
          side: order.side,
          quantity: order.quantity,
          refPrice: fillPrice,
          fxRate,
          spotPrice,
        });
      } catch (marginErr) {
        db.prepare(`UPDATE orders SET status = 'REJECTED', note = ? WHERE id = ?`).run(
          marginErr.message,
          order.id
        );
        continue;
      }

      const filledOrder = executeFillAtomic(db, {
        userId: order.user_id,
        symbol: order.symbol,
        assetType: order.asset_type,
        underlying: order.underlying,
        optionType: order.option_type,
        strike: order.strike,
        expiry: order.expiry,
        multiplier: order.multiplier,
        side: order.side,
        orderType: order.order_type,
        quantity: order.quantity,
        limitPrice: order.limit_price,
        stopPrice: order.stop_price,
        takeProfit: order.take_profit,
        stopLoss: order.stop_loss,
        fillPrice: Number(fillPrice.toFixed(4)),
        fxRate,
        quoteCurrency: order.quote_currency,
        existingOrderId: order.id,
        note: order.note,
      });

      const pf = await computePortfolio(order.user_id);
      recordEquitySnapshot(order.user_id, pf.summary.netEquity, pf.summary.cash, true);
      tradingEvents.emit('order_filled', { userId: order.user_id, order: filledOrder });
      filled.push(filledOrder);
    } catch {
      // Ignore transient errors for a single pending order
    }
  }
  return filled;
}

export async function settleExpiredOptions(todayOverride = null) {
  const db = getDb();
  const todayISO = todayOverride || new Date().toISOString().slice(0, 10);
  const expired = plainAll(
    db
      .prepare(
        `SELECT * FROM positions WHERE asset_type = 'OPTION' AND expiry < ?`
      )
      .all(todayISO)
  );
  if (expired.length === 0) return [];

  const underlyings = [...new Set(expired.map((p) => p.underlying))];
  const quotes = await getBatchQuotes(underlyings);
  const settled = [];

  for (const pos of expired) {
    try {
      const uq = quotes[pos.underlying];
      const spot = uq?.price ?? pos.strike;
      const intrinsic =
        pos.option_type === 'CALL'
          ? Math.max(0, spot - pos.strike)
          : Math.max(0, pos.strike - spot);

      const user = plain(db.prepare(`SELECT * FROM users WHERE id = ?`).get(pos.user_id));
      if (!user) continue;
      const fxRate = await getFxRate(pos.quote_currency, user.base_currency);
      const mult = pos.multiplier || 100;

      db.exec('BEGIN IMMEDIATE');
      try {
        const freshUser = plain(db.prepare(`SELECT * FROM users WHERE id = ?`).get(pos.user_id));
        const grossSettleBase = pos.quantity * intrinsic * mult * fxRate;
        const costBasisBase = pos.quantity * pos.avg_price * mult * pos.avg_fx_rate;
        const realizedDelta = grossSettleBase - costBasisBase;
        const newCash = Number((freshUser.cash + grossSettleBase).toFixed(4));
        const newRealized = Number((freshUser.realized_pnl + realizedDelta).toFixed(4));

        db.prepare(`UPDATE users SET cash = ?, realized_pnl = ? WHERE id = ?`).run(
          newCash,
          newRealized,
          pos.user_id
        );
        db.prepare(`DELETE FROM positions WHERE id = ?`).run(pos.id);
        db.prepare(
          `INSERT INTO transactions (user_id, symbol, asset_type, action, quantity, price, multiplier, fx_rate, quote_currency, gross_amount_base, commission, realized_pnl, cash_after)
           VALUES (?, ?, 'OPTION', 'EXPIRE', ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        ).run(
          pos.user_id,
          pos.symbol,
          Math.abs(pos.quantity),
          Number(intrinsic.toFixed(4)),
          mult,
          fxRate,
          pos.quote_currency,
          Number(grossSettleBase.toFixed(2)),
          Number(realizedDelta.toFixed(2)),
          Number(newCash.toFixed(2))
        );
        db.exec('COMMIT');
        settled.push({ symbol: pos.symbol, userId: pos.user_id, intrinsic, realizedDelta });
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    } catch {
      // skip
    }
  }
  return settled;
}

export async function resetAccount(userId) {
  const db = getDb();
  const user = plain(db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId));
  if (!user) throw new Error('User not found');

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`DELETE FROM positions WHERE user_id = ?`).run(userId);
    db.prepare(`UPDATE orders SET status = 'CANCELLED' WHERE user_id = ? AND status = 'PENDING'`).run(
      userId
    );
    db.prepare(`UPDATE users SET cash = ?, realized_pnl = 0.0 WHERE id = ?`).run(
      user.starting_cash,
      userId
    );
    db.prepare(
      `INSERT INTO transactions (user_id, symbol, asset_type, action, quantity, price, multiplier, fx_rate, quote_currency, gross_amount_base, commission, realized_pnl, cash_after)
       VALUES (?, 'ACCOUNT', 'STOCK', 'RESET', 1, ?, 1, 1.0, ?, ?, 0, 0, ?)`
    ).run(userId, user.starting_cash, user.base_currency, user.starting_cash, user.starting_cash);
    db.prepare(`DELETE FROM equity_snapshots WHERE user_id = ?`).run(userId);
    db.prepare(`INSERT INTO equity_snapshots (user_id, equity, cash) VALUES (?, ?, ?)`).run(
      userId,
      user.starting_cash,
      user.starting_cash
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return computePortfolio(userId);
}

export async function adjustUserCash(userId, { mode = 'ADD', amount, adjustStartingCash = true }) {
  const db = getDb();
  const op = String(mode || 'ADD').toUpperCase();
  if (!['ADD', 'REMOVE', 'SET'].includes(op)) {
    throw new Error('Invalid cash adjustment mode (use ADD, REMOVE, or SET)');
  }
  const numAmount = Number(amount);
  if (!Number.isFinite(numAmount) || (op === 'SET' ? numAmount < 0 : numAmount <= 0)) {
    throw new Error(
      op === 'SET' ? 'Amount must be 0 or greater' : 'Amount must be greater than 0'
    );
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const user = plain(db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId));
    if (!user) throw new Error('User not found');
    if (user.is_benchmark) throw new Error('Benchmark accounts cannot be modified');

    let delta = 0;
    if (op === 'ADD') delta = numAmount;
    else if (op === 'REMOVE') delta = -numAmount;
    else delta = numAmount - user.cash;

    const newCash = Number((user.cash + delta).toFixed(2));
    const newStartingCash = adjustStartingCash
      ? Number(Math.max(0, user.starting_cash + delta).toFixed(2))
      : user.starting_cash;

    db.prepare(`UPDATE users SET cash = ?, starting_cash = ? WHERE id = ?`).run(
      newCash,
      newStartingCash,
      userId
    );

    if (Math.abs(delta) > 1e-6) {
      db.prepare(
        `INSERT INTO transactions (user_id, symbol, asset_type, action, quantity, price, multiplier, fx_rate, quote_currency, gross_amount_base, commission, realized_pnl, cash_after)
         VALUES (?, 'CASH', 'STOCK', ?, 1, ?, 1, 1.0, ?, ?, 0, 0, ?)`
      ).run(
        userId,
        delta >= 0 ? 'DEPOSIT' : 'WITHDRAW',
        Number(Math.abs(delta).toFixed(2)),
        user.base_currency,
        Number(Math.abs(delta).toFixed(2)),
        newCash
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const pf = await computePortfolio(userId);
  recordEquitySnapshot(userId, pf.summary.netEquity, pf.summary.cash, true);
  return pf;
}

import React, { useEffect, useMemo, useState } from 'react';
import { Layers, LogIn, ShieldCheck, UserPlus, Zap } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatCompact, formatMoney, formatPrice } from '../utils/format.js';

export default function OrderTicket({
  symbol,
  quote,
  fxRates,
  user,
  portfolio,
  selectedOption,
  externalLimitPrice,
  onClearOption,
  onOpenOptionsTab,
  onOrderComplete,
  onOrderFilled,
  onOpenAuth,
  onQuickDemo,
  authConfig,
  onToast,
}) {
  const [assetType, setAssetType] = useState('STOCK');
  const [side, setSide] = useState('BUY');
  const [orderType, setOrderType] = useState('MARKET');
  const [quantity, setQuantity] = useState('5');
  const [limitPrice, setLimitPrice] = useState('');
  const [stopPrice, setStopPrice] = useState('');
  const [showBracket, setShowBracket] = useState(false);
  const [takeProfit, setTakeProfit] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [pairFxRate, setPairFxRate] = useState(1.0);
  const [submitting, setSubmitting] = useState(false);

  // Switch to OPTION mode when user clicks an option contract
  useEffect(() => {
    if (selectedOption) {
      setAssetType('OPTION');
      if (selectedOption.defaultSide) setSide(selectedOption.defaultSide);
      const px =
        (selectedOption.defaultSide === 'SELL' ? selectedOption.bid : selectedOption.ask) ||
        selectedOption.mid ||
        selectedOption.last;
      if (px) setLimitPrice(String(px));
      setQuantity('1');
    }
  }, [selectedOption]);

  // Pre-fill limit price when clicking orderbook level
  useEffect(() => {
    if (externalLimitPrice) {
      setOrderType('LIMIT');
      setLimitPrice(String(externalLimitPrice));
    }
  }, [externalLimitPrice]);

  // Reset limit/stop defaults when active ticker changes
  useEffect(() => {
    if (assetType === 'STOCK' && quote?.price) {
      setLimitPrice(String(quote.price));
      setStopPrice(String(quote.price));
    }
  }, [symbol]); // eslint-disable-line react-hooks/exhaustive-deps

  const allowRegistration = authConfig?.allowRegistration !== false;
  const allowDemo = authConfig?.allowDemo !== false;
  const compactCap = formatCompact(authConfig?.defaultStartingCash ?? 10000);
  const baseCur = user?.baseCurrency || 'USD';
  const quoteCur =
    assetType === 'OPTION'
      ? selectedOption?.currency || quote?.currency || 'USD'
      : quote?.currency || 'USD';

  useEffect(() => {
    if (quoteCur === baseCur) {
      setPairFxRate(1.0);
      return;
    }
    if (quoteCur === 'EUR' && baseCur === 'USD') {
      setPairFxRate(fxRates?.EURUSD || 1.08);
      return;
    }
    if (quoteCur === 'USD' && baseCur === 'EUR') {
      setPairFxRate(fxRates?.USDEUR || 0.926);
      return;
    }
    let cancelled = false;
    apiFetch(`/api/market/fx?from=${encodeURIComponent(quoteCur)}&to=${encodeURIComponent(baseCur)}`)
      .then((res) => {
        if (!cancelled && Number.isFinite(res?.rate) && res.rate > 0) {
          setPairFxRate(res.rate);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [quoteCur, baseCur, fxRates]);

  const fxRate = useMemo(() => {
    if (quoteCur === baseCur) return 1.0;
    if (quoteCur === 'EUR' && baseCur === 'USD') return fxRates?.EURUSD || 1.08;
    if (quoteCur === 'USD' && baseCur === 'EUR') return fxRates?.USDEUR || 0.926;
    return pairFxRate || 1.0;
  }, [quoteCur, baseCur, fxRates, pairFxRate]);

  const activeBid =
    assetType === 'OPTION'
      ? selectedOption?.bid || selectedOption?.mid || 0
      : quote?.bid || quote?.price || 0;
  const activeAsk =
    assetType === 'OPTION'
      ? selectedOption?.ask || selectedOption?.mid || 0
      : quote?.ask || quote?.price || 0;

  const estPrice =
    orderType === 'LIMIT' || orderType === 'STOP_LIMIT'
      ? Number(limitPrice) || (side === 'BUY' ? activeAsk : activeBid)
      : orderType === 'STOP'
        ? Number(stopPrice) || (side === 'BUY' ? activeAsk : activeBid)
        : side === 'BUY'
          ? activeAsk
          : activeBid;

  const qtyNum = Math.max(0, Number(quantity) || 0);
  const multiplier = assetType === 'OPTION' ? 100 : 1;
  const notionalQuote = qtyNum * estPrice * multiplier;
  const notionalBase = notionalQuote * fxRate;
  const commission =
    qtyNum > 0
      ? assetType === 'OPTION'
        ? Math.max(1.0, Number((0.65 * qtyNum).toFixed(2)))
        : Math.max(1.0, Number((0.005 * qtyNum).toFixed(2)))
      : 0;

  // Existing position context for smart action label
  const targetSymbol =
    assetType === 'OPTION' && selectedOption ? selectedOption.contractSymbol : symbol;
  const existingPos = (portfolio?.positions || []).find((p) => p.symbol === targetSymbol);

  const actionLabel = useMemo(() => {
    const q = existingPos?.quantity || 0;
    if (assetType === 'OPTION') {
      if (side === 'BUY') return q < 0 ? 'BUY TO CLOSE (BTC)' : 'BUY TO OPEN (BTO)';
      return q > 0 ? 'SELL TO CLOSE (STC)' : 'SELL TO OPEN (STO)';
    }
    if (side === 'BUY') return q < 0 ? 'BUY TO COVER' : 'BUY TO OPEN (LONG)';
    return q > 0 ? 'SELL TO CLOSE (LONG)' : 'SELL SHORT';
  }, [assetType, side, existingPos]);

  const handleQuickAlloc = (val) => {
    if (assetType === 'OPTION') {
      setQuantity(String(val));
      return;
    }
    const bp = portfolio?.summary?.buyingPower ?? 10000;
    const priceInBase = estPrice * fxRate;
    if (priceInBase <= 0) return;
    const shares = Math.max(1, Math.floor((bp * val) / priceInBase));
    setQuantity(String(shares));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth('register');
      return;
    }
    if (assetType === 'OPTION' && !selectedOption) {
      onToast('Select an option contract from the chain first.', 'error');
      onOpenOptionsTab?.();
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        symbol: targetSymbol,
        asset_type: assetType,
        underlying: assetType === 'OPTION' ? selectedOption.underlying : symbol,
        option_type: assetType === 'OPTION' ? selectedOption.type : undefined,
        strike: assetType === 'OPTION' ? selectedOption.strike : undefined,
        expiry: assetType === 'OPTION' ? selectedOption.expiry : undefined,
        side,
        order_type: orderType,
        quantity: Number(quantity),
        limit_price: ['LIMIT', 'STOP_LIMIT'].includes(orderType) ? Number(limitPrice) : undefined,
        stop_price: ['STOP', 'STOP_LIMIT'].includes(orderType) ? Number(stopPrice) : undefined,
        take_profit: showBracket && takeProfit ? Number(takeProfit) : undefined,
        stop_loss: showBracket && stopLoss ? Number(stopLoss) : undefined,
      };
      const res = await apiFetch('/api/trade/orders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const o = res.order;
      if (o.status === 'FILLED') {
        if (onOrderFilled) {
          onOrderFilled(o);
        } else {
          onToast(
            `ORDER FILLED: ${o.side} ${o.quantity}× ${o.symbol} @ ${formatPrice(o.filled_price, o.quote_currency)}`,
            'success'
          );
        }
      } else {
        onToast(
          `ORDER WORKING (${o.order_type}): ${o.side} ${o.quantity}× ${o.symbol}`,
          'info'
        );
      }
      onOrderComplete(res.portfolio);
    } catch (err) {
      onToast(err.message || 'Order failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // Compact payoff preview data for option
  const optionPayoff = useMemo(() => {
    if (assetType !== 'OPTION' || !selectedOption) return null;
    const K = selectedOption.strike;
    const prem = estPrice || selectedOption.mid || 1;
    const isCall = selectedOption.type === 'CALL';
    const isLong = side === 'BUY';
    const breakeven = isCall ? K + prem : K - prem;

    const minS = K * 0.82;
    const maxS = K * 1.18;
    const pts = [];
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i <= 24; i++) {
      const s = minS + ((maxS - minS) * i) / 24;
      const intr = isCall ? Math.max(0, s - K) : Math.max(0, K - s);
      const pnl = (isLong ? intr - prem : prem - intr) * 100 * Math.max(1, qtyNum);
      minY = Math.min(minY, pnl);
      maxY = Math.max(maxY, pnl);
      pts.push({ s, pnl });
    }
    const spanY = Math.max(1, maxY - minY);
    const svgPts = pts
      .map((p, idx) => {
        const x = (idx / 24) * 260;
        const y = 52 - ((p.pnl - minY) / spanY) * 44;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    const zeroY = 52 - ((0 - minY) / spanY) * 44;
    return { breakeven, svgPts, zeroY };
  }, [assetType, selectedOption, estPrice, side, qtyNum]);

  return (
    <section className="panel order-ticket-panel" data-tour="order-ticket" aria-label="Order entry ticket">
      <div className="panel-header">
        <span>ORDER TICKET</span>
        <span className="text-cyan" style={{ fontSize: 10 }}>
          {assetType === 'OPTION' && selectedOption ? selectedOption.contractSymbol : symbol}
        </span>
      </div>

      <form className="ticket-body" onSubmit={handleSubmit}>
        <div className="segmented">
          <button
            id="ticket-mode-stock"
            type="button"
            className={`seg-btn ${assetType === 'STOCK' ? 'active' : ''}`}
            onClick={() => {
              setAssetType('STOCK');
              onClearOption?.();
            }}
          >
            EQUITY
          </button>
          <button
            id="ticket-mode-option"
            type="button"
            className={`seg-btn ${assetType === 'OPTION' ? 'active' : ''}`}
            onClick={() => {
              setAssetType('OPTION');
              if (!selectedOption) onOpenOptionsTab?.();
            }}
          >
            OPTION (100×)
          </button>
        </div>

        {assetType === 'OPTION' && (
          <div className="summary-box" style={{ borderColor: selectedOption ? 'var(--amber)' : 'var(--border)' }}>
            {selectedOption ? (
              <>
                <div className="summary-row">
                  <span className="text-amber" style={{ fontWeight: 700 }}>
                    {selectedOption.underlying} {selectedOption.expiry} ${selectedOption.strike}{' '}
                    {selectedOption.type}
                  </span>
                  <span className="badge badge-cyan">{selectedOption.dte} DTE</span>
                </div>
                <div className="summary-row text-secondary">
                  <span>
                    IV: {selectedOption.iv}% | Δ: {selectedOption.delta}
                  </span>
                  <span>Θ: {selectedOption.theta}/d</span>
                </div>
              </>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span className="text-muted">No contract selected</span>
                <button
                  type="button"
                  className="btn btn-amber btn-xs"
                  onClick={onOpenOptionsTab}
                >
                  <Layers size={11} /> Select Contract
                </button>
              </div>
            )}
          </div>
        )}

        <div className="segmented">
          <button
            id="order-side-buy"
            type="button"
            className={`seg-btn ${side === 'BUY' ? 'buy-active' : ''}`}
            onClick={() => setSide('BUY')}
          >
            BUY
          </button>
          <button
            id="order-side-sell"
            type="button"
            className={`seg-btn ${side === 'SELL' ? 'sell-active' : ''}`}
            onClick={() => setSide('SELL')}
          >
            SELL / SHORT
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <div className="field-group">
            <label className="field-label" htmlFor="order-type-select">
              ORDER TYPE
            </label>
            <select
              id="order-type-select"
              className="terminal-select"
              value={orderType}
              onChange={(e) => setOrderType(e.target.value)}
            >
              <option value="MARKET">MARKET</option>
              <option value="LIMIT">LIMIT</option>
              <option value="STOP">STOP</option>
              <option value="STOP_LIMIT">STOP-LIMIT</option>
            </select>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="order-qty-input">
              {assetType === 'OPTION' ? 'CONTRACTS' : 'SHARES'}
            </label>
            <input
              id="order-qty-input"
              type="number"
              min="1"
              step={assetType === 'OPTION' ? '1' : 'any'}
              className="terminal-input num"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              required
            />
          </div>
        </div>

        <div className="quick-alloc">
          {assetType === 'OPTION'
            ? [1, 2, 5, 10].map((n) => (
                <button
                  key={n}
                  type="button"
                  className="chip-btn"
                  onClick={() => handleQuickAlloc(n)}
                >
                  {n} CTR
                </button>
              ))
            : [
                { label: '10%', pct: 0.1 },
                { label: '25%', pct: 0.25 },
                { label: '50%', pct: 0.5 },
                { label: 'MAX', pct: 0.95 },
              ].map((b) => (
                <button
                  key={b.label}
                  type="button"
                  className="chip-btn"
                  onClick={() => handleQuickAlloc(b.pct)}
                >
                  {b.label}
                </button>
              ))}
        </div>

        {['LIMIT', 'STOP_LIMIT'].includes(orderType) && (
          <div className="field-group">
            <label className="field-label" htmlFor="order-limit-input">
              LIMIT PRICE ({quoteCur})
            </label>
            <input
              id="order-limit-input"
              type="number"
              step="0.01"
              min="0.01"
              className="terminal-input num"
              value={limitPrice}
              onChange={(e) => setLimitPrice(e.target.value)}
              required
            />
          </div>
        )}

        {['STOP', 'STOP_LIMIT'].includes(orderType) && (
          <div className="field-group">
            <label className="field-label" htmlFor="order-stop-input">
              STOP PRICE ({quoteCur})
            </label>
            <input
              id="order-stop-input"
              type="number"
              step="0.01"
              min="0.01"
              className="terminal-input num"
              value={stopPrice}
              onChange={(e) => setStopPrice(e.target.value)}
              required
            />
          </div>
        )}

        <div>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 10.5,
              fontFamily: 'var(--font-mono)',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={showBracket}
              onChange={(e) => setShowBracket(e.target.checked)}
            />
            <ShieldCheck size={12} color="var(--cyan)" />
            Bracket Order (TP / SL)
          </label>
          {showBracket && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 5 }}>
              <input
                type="number"
                step="0.01"
                placeholder="Take Profit"
                className="terminal-input num"
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
              />
              <input
                type="number"
                step="0.01"
                placeholder="Stop Loss"
                className="terminal-input num"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
              />
            </div>
          )}
        </div>

        <div className="summary-box">
          <div className="summary-row">
            <span className="text-muted">ACTION</span>
            <span className={side === 'BUY' ? 'text-up' : 'text-down'} style={{ fontWeight: 700 }}>
              {actionLabel}
            </span>
          </div>
          <div className="summary-row">
            <span className="text-muted">EST. FILL</span>
            <span className="num">{formatPrice(estPrice, quoteCur)}</span>
          </div>
          <div className="summary-row">
            <span className="text-muted">EST. NOTIONAL</span>
            <span className="num">
              {formatMoney(notionalBase, baseCur)}
              {quoteCur !== baseCur && ` (${formatMoney(notionalQuote, quoteCur)})`}
            </span>
          </div>
          {quoteCur !== baseCur && (
            <div className="summary-row">
              <span className="text-muted">LIVE FX ({quoteCur}→{baseCur})</span>
              <span className="num">{fxRate.toFixed(4)}</span>
            </div>
          )}
          <div className="summary-row">
            <span className="text-muted">COMMISSION</span>
            <span className="num">{formatMoney(commission, baseCur)}</span>
          </div>
          {user && (
            <div className="summary-row">
              <span className="text-muted">
                {assetType === 'OPTION' ? 'OPTION BUYING POWER' : 'BUYING POWER (2×)'}
              </span>
              <span className="num text-cyan">
                {formatMoney(
                  assetType === 'OPTION'
                    ? portfolio?.summary?.optionBuyingPower ?? 0
                    : portfolio?.summary?.buyingPower ?? 0,
                  baseCur
                )}
              </span>
            </div>
          )}
        </div>

        {optionPayoff && (
          <div className="summary-box" style={{ padding: 6 }}>
            <div className="summary-row" style={{ marginBottom: 2 }}>
              <span className="text-muted">EXPIRATION PAYOFF</span>
              <span className="text-amber">
                BE: {formatPrice(optionPayoff.breakeven, quoteCur)}
              </span>
            </div>
            <svg viewBox="0 0 260 58" style={{ width: '100%', height: 54, background: '#040608' }}>
              <line
                x1="0"
                y1={optionPayoff.zeroY}
                x2="260"
                y2={optionPayoff.zeroY}
                stroke="#323e50"
                strokeDasharray="3 3"
              />
              <polyline
                fill="none"
                stroke="var(--amber)"
                strokeWidth="1.8"
                points={optionPayoff.svgPts}
              />
            </svg>
          </div>
        )}

        {user ? (
          <button
            id="submit-order-btn"
            type="submit"
            disabled={submitting || (assetType === 'OPTION' && !selectedOption)}
            className={`btn ${side === 'BUY' ? 'btn-buy' : 'btn-sell'}`}
            style={{ width: '100%', padding: '9px 12px', fontSize: 12 }}
          >
            {submitting
              ? 'ROUTING ORDER...'
              : `${side === 'BUY' ? 'SUBMIT BUY ORDER' : 'SUBMIT SELL ORDER'} (${orderType})`}
          </button>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {allowRegistration ? (
              <button
                id="ticket-register-cta"
                type="button"
                className="btn btn-amber"
                onClick={() => onOpenAuth('register')}
              >
                <UserPlus size={13} /> Create Account (${compactCap} / €{compactCap})
              </button>
            ) : (
              <button
                id="ticket-login-cta"
                type="button"
                className="btn btn-amber"
                onClick={() => onOpenAuth('login')}
              >
                <LogIn size={13} /> Sign In to Trade
              </button>
            )}
            {allowDemo && (
              <button
                id="ticket-demo-cta"
                type="button"
                className="btn"
                onClick={onQuickDemo}
              >
                <Zap size={13} color="var(--cyan)" /> 1-Click Demo Trader
              </button>
            )}
          </div>
        )}
      </form>
    </section>
  );
}

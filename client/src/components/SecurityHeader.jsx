import React from 'react';
import { Layers, Star } from 'lucide-react';
import { formatCompact, formatPct, formatPrice, formatSignedMoney } from '../utils/format.js';

export default function SecurityHeader({
  symbol,
  quote,
  inWatchlist,
  onToggleWatchlist,
  onOpenOptionsLab,
}) {
  const cur = quote?.currency || 'USD';
  const chg = quote?.change ?? 0;
  const pct = quote?.changePercent ?? 0;
  const isUp = chg >= 0;

  return (
    <section className="security-header" data-tour="security-header" aria-label="Active security quote header">
      <div className="sec-identity">
        <div className="sec-title-row">
          <h1 id="active-symbol-heading" className="sec-ticker" style={{ margin: 0 }}>
            {symbol}
          </h1>
          <span className="sec-exchange-badge">{quote?.exchange || 'MKT'}</span>
          <span className="badge">{quote?.source || 'LIVE'}</span>
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => onToggleWatchlist(symbol)}
            title={inWatchlist ? 'Remove from watchlist' : 'Add to watchlist'}
          >
            <Star
              size={11}
              fill={inWatchlist ? 'var(--amber)' : 'none'}
              color={inWatchlist ? 'var(--amber)' : 'currentColor'}
            />
          </button>
          <button
            id="header-open-options-btn"
            type="button"
            className="btn btn-xs"
            onClick={onOpenOptionsLab}
            title="Open Options Chain & Payoff Lab (F2)"
          >
            <Layers size={11} /> OPTIONS
          </button>
        </div>
        <div className="sec-name">{quote?.name || 'Loading market data...'}</div>
      </div>

      <div className="sec-price-block">
        <span id="active-symbol-price" className={`sec-price num ${isUp ? 'text-up' : 'text-down'}`}>
          {quote ? formatPrice(quote.price, cur) : '--'}
        </span>
        <span className={`sec-delta num ${isUp ? 'text-up' : 'text-down'}`}>
          {quote ? `${formatSignedMoney(chg, cur)} (${formatPct(pct)})` : '--'}
        </span>
      </div>

      <div className="sec-metrics">
        <div className="sec-metric">
          <span className="sec-metric-label">BID × ASK</span>
          <span className="sec-metric-val">
            <span className="text-up">{quote ? formatPrice(quote.bid, cur) : '--'}</span>
            {' / '}
            <span className="text-down">{quote ? formatPrice(quote.ask, cur) : '--'}</span>
          </span>
        </div>
        <div className="sec-metric">
          <span className="sec-metric-label">DAY RANGE</span>
          <span className="sec-metric-val">
            {quote ? `${formatPrice(quote.low, cur)} – ${formatPrice(quote.high, cur)}` : '--'}
          </span>
        </div>
        <div className="sec-metric">
          <span className="sec-metric-label">52W RANGE</span>
          <span className="sec-metric-val">
            {quote
              ? `${formatPrice(quote.week52Low, cur)} – ${formatPrice(quote.week52High, cur)}`
              : '--'}
          </span>
        </div>
        <div className="sec-metric">
          <span className="sec-metric-label">VOLUME</span>
          <span className="sec-metric-val">{quote ? formatCompact(quote.volume) : '--'}</span>
        </div>
        <div className="sec-metric">
          <span className="sec-metric-label">MKT CAP</span>
          <span className="sec-metric-val">
            {quote?.marketCap ? formatCompact(quote.marketCap) : '--'}
          </span>
        </div>
      </div>
    </section>
  );
}

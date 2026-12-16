import React from 'react';
import { formatPct, formatPrice } from '../utils/format.js';

const TAPE_SYMBOLS = [
  { sym: '^GSPC', label: 'S&P 500' },
  { sym: '^IXIC', label: 'NASDAQ' },
  { sym: '^FTSE', label: 'FTSE 100' },
  { sym: '^GDAXI', label: 'DAX' },
  { sym: '^N225', label: 'NIKKEI' },
  { sym: 'AAPL', label: 'AAPL' },
  { sym: 'NVDA', label: 'NVDA' },
  { sym: 'SAP.DE', label: 'SAP.DE' },
  { sym: 'ASML.AS', label: 'ASML.AS' },
  { sym: 'EURUSD=X', label: 'EUR/USD' },
  { sym: 'BTC-USD', label: 'BTC' },
];

export default function TickerTape({ quotes, activeSymbol, onSelectSymbol }) {
  return (
    <div className="ticker-tape" data-tour="ticker-tape" aria-label="Live market ticker tape">
      {TAPE_SYMBOLS.map(({ sym, label }) => {
        const q = quotes[sym];
        const pct = q?.changePercent ?? 0;
        const isUp = pct >= 0;
        return (
          <div
            key={sym}
            className="tape-item"
            onClick={() => onSelectSymbol(sym)}
            style={{
              outline: activeSymbol === sym ? '1px solid var(--amber)' : 'none',
            }}
          >
            <span className="tape-sym">{label}</span>
            <span className="num">
              {q ? formatPrice(q.price, q.currency) : '--'}
            </span>
            <span className={`num ${isUp ? 'text-up' : 'text-down'}`}>
              {q ? formatPct(pct) : '--'}
            </span>
          </div>
        );
      })}
    </div>
  );
}

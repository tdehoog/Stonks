import React, { useEffect, useState } from 'react';
import { apiFetch } from '../utils/api.js';
import { formatPct, formatPrice } from '../utils/format.js';

const HEATMAP_TICKERS = [
  'AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META',
  'TSLA', 'JPM', 'SAP.DE', 'MC.PA', 'ASML.AS', 'AZN.L',
  '7203.T', '0700.HK', 'SPY', 'BTC-USD',
];

export default function MarketMoversView({ movers, quotes, onSelectSymbol, onEnsureQuotes }) {
  const [news, setNews] = useState([]);

  useEffect(() => {
    onEnsureQuotes?.(HEATMAP_TICKERS);
    apiFetch('/api/market/news?symbol=SPY')
      .then((res) => setNews(res.news || []))
      .catch(() => {});
  }, [onEnsureQuotes]);

  return (
    <div className="full-view" aria-label="Market movers, heatmap, and news">
      <div className="panel-header" style={{ border: '1px solid var(--border)' }}>
        <span>F6 // MARKET MOVERS, SECTOR HEATMAP &amp; MARKET NEWS</span>
        <span className="badge badge-green">NASDAQ LIVE FEED</span>
      </div>

      <div className="panel" style={{ border: '1px solid var(--border)' }}>
        <div className="panel-header">
          <span>CORE WATCHLIST HEATMAP (CLICK TILE TO TRADE)</span>
        </div>
        <div className="heatmap-grid">
          {HEATMAP_TICKERS.map((sym) => {
            const q = quotes[sym];
            const pct = q?.changePercent ?? 0;
            const bg =
              pct >= 1.5
                ? 'rgba(0, 210, 106, 0.25)'
                : pct > 0
                  ? 'rgba(0, 210, 106, 0.10)'
                  : pct <= -1.5
                    ? 'rgba(255, 59, 59, 0.25)'
                    : pct < 0
                      ? 'rgba(255, 59, 59, 0.10)'
                      : 'var(--bg-elevated)';
            return (
              <div
                key={sym}
                className="heatmap-tile"
                style={{ background: bg }}
                onClick={() => onSelectSymbol(sym)}
              >
                <span className="text-amber" style={{ fontWeight: 700 }}>{sym}</span>
                <span className="num">{q ? formatPrice(q.price, q.currency) : '--'}</span>
                <span className={`num ${pct >= 0 ? 'text-up' : 'text-down'}`} style={{ fontWeight: 700 }}>
                  {q ? formatPct(pct) : '--'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="three-col-split">
        <div className="panel" style={{ border: '1px solid var(--border)' }}>
          <div className="panel-header">
            <span className="text-up">TOP GAINERS</span>
          </div>
          <div className="panel-scroll" style={{ maxHeight: 280 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th className="left">SYMBOL</th>
                  <th>LAST</th>
                  <th>%</th>
                </tr>
              </thead>
              <tbody>
                {(movers?.gainers || []).map((m) => (
                  <tr key={m.symbol} className="row-clickable" onClick={() => onSelectSymbol(m.symbol)}>
                    <td className="left text-amber" style={{ fontWeight: 700 }}>{m.symbol}</td>
                    <td className="num">{formatPrice(m.price, 'USD')}</td>
                    <td className="num text-up">{formatPct(m.changePercent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel" style={{ border: '1px solid var(--border)' }}>
          <div className="panel-header">
            <span className="text-down">TOP LOSERS</span>
          </div>
          <div className="panel-scroll" style={{ maxHeight: 280 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th className="left">SYMBOL</th>
                  <th>LAST</th>
                  <th>%</th>
                </tr>
              </thead>
              <tbody>
                {(movers?.losers || []).map((m) => (
                  <tr key={m.symbol} className="row-clickable" onClick={() => onSelectSymbol(m.symbol)}>
                    <td className="left text-amber" style={{ fontWeight: 700 }}>{m.symbol}</td>
                    <td className="num">{formatPrice(m.price, 'USD')}</td>
                    <td className="num text-down">{formatPct(m.changePercent)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="panel" style={{ border: '1px solid var(--border)' }}>
          <div className="panel-header">
            <span className="text-cyan">MOST ACTIVE (VOLUME)</span>
          </div>
          <div className="panel-scroll" style={{ maxHeight: 280 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th className="left">SYMBOL</th>
                  <th>LAST</th>
                  <th>CHG</th>
                </tr>
              </thead>
              <tbody>
                {(movers?.active || []).map((m) => (
                  <tr key={m.symbol} className="row-clickable" onClick={() => onSelectSymbol(m.symbol)}>
                    <td className="left text-amber" style={{ fontWeight: 700 }}>{m.symbol}</td>
                    <td className="num">{formatPrice(m.price, 'USD')}</td>
                    <td className={`num ${m.direction === 'down' ? 'text-down' : 'text-up'}`}>
                      {m.change >= 0 ? `+${m.change}` : m.change}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="panel" style={{ border: '1px solid var(--border)' }}>
        <div className="panel-header">
          <span>LIVE MARKET NEWS WIRE</span>
        </div>
        <div style={{ padding: 8, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 6 }}>
          {news.map((n, idx) => (
            <a
              key={n.id || idx}
              href={n.link}
              target="_blank"
              rel="noreferrer"
              style={{
                padding: 8,
                background: '#07090d',
                border: '1px solid var(--border)',
                borderRadius: 2,
                textDecoration: 'none',
                color: 'var(--text-primary)',
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>{n.title}</div>
              <div className="mono text-muted" style={{ fontSize: 10 }}>
                {n.publisher} • {n.publishedAt ? new Date(n.publishedAt).toLocaleString('en-US') : ''}
              </div>
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}

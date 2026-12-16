import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatPct, formatPrice } from '../utils/format.js';

const GLOBAL_REGIONS = {
  US: ['AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA', 'JPM', 'SPY', 'QQQ'],
  EU: ['SAP.DE', 'MC.PA', 'ASML.AS', 'SIE.DE', 'OR.PA', 'AIR.PA', 'NOVO-B.CO', 'NESN.SW', 'ADYEN.AS', 'SHELL.AS'],
  UK: ['AZN.L', 'SHEL.L', 'HSBA.L', 'ULVR.L', 'BP.L', 'GSK.L', 'RIO.L', 'BARC.L'],
  ASIA: ['7203.T', '6758.T', '9984.T', '0700.HK', '9988.HK', '1299.HK', '005930.KS', '2330.TW'],
  'IDX/FX': ['^GSPC', '^IXIC', '^DJI', '^FTSE', '^GDAXI', '^FCHI', '^N225', '^AEX', 'EURUSD=X', 'GBPUSD=X', 'BTC-USD', 'ETH-USD'],
};

const REGION_KEYS = Object.keys(GLOBAL_REGIONS);

export default function WatchlistPanel({
  watchlist,
  quotes,
  movers,
  activeSymbol,
  onSelectSymbol,
  onAddWatchlist,
  onRemoveWatchlist,
  onEnsureQuotes,
  isAuthenticated,
}) {
  const [tab, setTab] = useState('WATCH');
  const [region, setRegion] = useState('US');
  const [addInput, setAddInput] = useState('');
  const [acResults, setAcResults] = useState([]);
  const [acLoading, setAcLoading] = useState(false);
  const [acOpen, setAcOpen] = useState(false);
  const [acIndex, setAcIndex] = useState(-1);

  const prevPricesRef = useRef({});
  const searchWrapRef = useRef(null);
  const [flashes, setFlashes] = useState({});

  const listSymbols = tab === 'WATCH' ? watchlist : tab === 'GLOBAL' ? GLOBAL_REGIONS[region] || [] : [];

  useEffect(() => {
    if (tab === 'GLOBAL' && listSymbols.length > 0) {
      onEnsureQuotes?.(listSymbols);
    }
  }, [tab, region, listSymbols, onEnsureQuotes]);

  useEffect(() => {
    const nextFlashes = {};
    let changed = false;
    for (const sym of listSymbols) {
      const price = quotes[sym]?.price;
      const prev = prevPricesRef.current[sym];
      if (price && prev && price !== prev) {
        nextFlashes[sym] = price > prev ? 'flash-up' : 'flash-down';
        changed = true;
      }
      if (price) prevPricesRef.current[sym] = price;
    }
    if (changed) {
      setFlashes(nextFlashes);
      const t = setTimeout(() => setFlashes({}), 750);
      return () => clearTimeout(t);
    }
  }, [quotes, listSymbols]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) {
        setAcOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (tab !== 'WATCH') return;
    const clean = addInput.trim();
    if (!clean) {
      setAcResults([]);
      setAcLoading(false);
      setAcOpen(false);
      setAcIndex(-1);
      return;
    }

    let cancelled = false;
    setAcLoading(true);
    setAcOpen(true);
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/market/search?q=${encodeURIComponent(clean)}`);
        if (!cancelled) {
          setAcResults(res.results || []);
          setAcIndex(-1);
        }
      } catch {
        if (!cancelled) setAcResults([]);
      } finally {
        if (!cancelled) setAcLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [addInput, tab]);

  const pickAutocompleteItem = (sym) => {
    const clean = String(sym || '').trim().toUpperCase();
    if (!clean) return;
    onAddWatchlist(clean);
    onSelectSymbol(clean);
    setAddInput('');
    setAcResults([]);
    setAcOpen(false);
    setAcIndex(-1);
  };

  const handleAdd = (e) => {
    e.preventDefault();
    if (acOpen && acIndex >= 0 && acResults[acIndex]) {
      pickAutocompleteItem(acResults[acIndex].symbol);
      return;
    }
    const sym = addInput.trim().toUpperCase();
    if (!sym) return;
    pickAutocompleteItem(sym);
  };

  const handleKeyDown = (e) => {
    if (!acOpen || acResults.length === 0) {
      if (e.key === 'Escape') setAcOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAcIndex((prev) => (prev + 1) % acResults.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAcIndex((prev) => (prev <= 0 ? acResults.length - 1 : prev - 1));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setAcOpen(false);
      setAcIndex(-1);
    }
  };

  return (
    <aside className="panel" data-tour="watchlist" aria-label="Watchlist and global markets monitor">
      <div className="panel-header">
        <span>MARKET MONITOR</span>
        <div style={{ display: 'flex', gap: 3 }}>
          {['WATCH', 'GLOBAL', 'MOVERS'].map((t) => (
            <button
              key={t}
              type="button"
              className={`chip-btn ${tab === t ? 'active' : ''}`}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {tab === 'WATCH' && (
        <div ref={searchWrapRef} className="watchlist-search-wrap">
          <form
            onSubmit={handleAdd}
            style={{
              display: 'flex',
              gap: 4,
              padding: '5px 8px',
              borderBottom: '1px solid var(--border)',
              background: '#080a0e',
            }}
          >
            <input
              id="watchlist-add-input"
              className="terminal-input"
              style={{ fontSize: 11, padding: '3px 6px' }}
              placeholder="+ Search or add ticker (e.g. Toyota, SAP)..."
              value={addInput}
              onChange={(e) => setAddInput(e.target.value)}
              onFocus={() => {
                if (addInput.trim()) setAcOpen(true);
              }}
              onKeyDown={handleKeyDown}
              autoComplete="off"
            />
            <button
              type="submit"
              className="btn btn-xs"
              title={isAuthenticated ? 'Add to watchlist' : 'Add to local watchlist'}
            >
              <Plus size={11} />
            </button>
          </form>

          {acOpen && addInput.trim() && (
            <div className="watchlist-autocomplete">
              {acLoading ? (
                <div className="mono text-muted" style={{ padding: '7px 8px', fontSize: 10.5 }}>
                  Searching...
                </div>
              ) : acResults.length === 0 ? (
                <div className="mono text-muted" style={{ padding: '7px 8px', fontSize: 10.5 }}>
                  No matching tickers
                </div>
              ) : (
                acResults.map((item, idx) => (
                  <div
                    key={item.symbol}
                    className={`watchlist-ac-item ${idx === acIndex ? 'active' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickAutocompleteItem(item.symbol);
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span className="mono text-amber" style={{ fontWeight: 700 }}>
                        {item.symbol}
                      </span>
                      <span className="badge">{item.exchange || item.type}</span>
                    </div>
                    <div
                      className="text-secondary"
                      style={{
                        fontSize: 10,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.name}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'GLOBAL' && (
        <div
          style={{
            display: 'flex',
            gap: 3,
            padding: '5px 8px',
            borderBottom: '1px solid var(--border)',
            background: '#080a0e',
            flexWrap: 'wrap',
          }}
        >
          {REGION_KEYS.map((r) => (
            <button
              key={r}
              type="button"
              className={`chip-btn ${region === r ? 'cyan-active' : ''}`}
              onClick={() => setRegion(r)}
            >
              {r}
            </button>
          ))}
        </div>
      )}

      <div className="panel-scroll">
        {tab === 'MOVERS' ? (
          <div>
            <div
              style={{
                padding: '4px 9px',
                fontSize: 10,
                color: 'var(--green)',
                fontFamily: 'var(--font-mono)',
                fontWeight: 700,
                background: '#080b10',
                borderBottom: '1px solid var(--border)',
              }}
            >
              TOP GAINERS (NASDAQ LIVE)
            </div>
            {(movers?.gainers || []).slice(0, 7).map((m) => (
              <div
                key={`g-${m.symbol}`}
                className={`watchlist-row ${activeSymbol === m.symbol ? 'active' : ''}`}
                onClick={() => onSelectSymbol(m.symbol)}
              >
                <div>
                  <div className="text-amber" style={{ fontWeight: 700 }}>{m.symbol}</div>
                  <div className="text-muted" style={{ fontSize: 9.5, maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {m.name}
                  </div>
                </div>
                <div className="num">{formatPrice(m.price, 'USD')}</div>
                <div className="num text-up">{formatPct(m.changePercent)}</div>
              </div>
            ))}

            <div
              style={{
                padding: '4px 9px',
                fontSize: 10,
                color: 'var(--red)',
                fontFamily: 'var(--font-mono)',
                fontWeight: 700,
                background: '#080b10',
                borderTop: '1px solid var(--border)',
                borderBottom: '1px solid var(--border)',
              }}
            >
              TOP LOSERS (NASDAQ LIVE)
            </div>
            {(movers?.losers || []).slice(0, 7).map((m) => (
              <div
                key={`l-${m.symbol}`}
                className={`watchlist-row ${activeSymbol === m.symbol ? 'active' : ''}`}
                onClick={() => onSelectSymbol(m.symbol)}
              >
                <div>
                  <div className="text-amber" style={{ fontWeight: 700 }}>{m.symbol}</div>
                  <div className="text-muted" style={{ fontSize: 9.5, maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {m.name}
                  </div>
                </div>
                <div className="num">{formatPrice(m.price, 'USD')}</div>
                <div className="num text-down">{formatPct(m.changePercent)}</div>
              </div>
            ))}
          </div>
        ) : (
          listSymbols.map((sym) => {
            const q = quotes[sym];
            const pct = q?.changePercent ?? 0;
            const isUp = pct >= 0;
            return (
              <div
                key={sym}
                className={`watchlist-row ${activeSymbol === sym ? 'active' : ''} ${flashes[sym] || ''}`}
                onClick={() => onSelectSymbol(sym)}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <span className="text-amber" style={{ fontWeight: 700 }}>{sym}</span>
                    {tab === 'WATCH' && watchlist.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveWatchlist(sym);
                        }}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          color: 'var(--text-muted)',
                          cursor: 'pointer',
                          padding: 0,
                          display: 'inline-flex',
                        }}
                        title="Remove from watchlist"
                      >
                        <Trash2 size={10} />
                      </button>
                    )}
                  </div>
                  <div
                    className="text-muted"
                    style={{
                      fontSize: 9.5,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {q?.name || 'Loading...'}
                  </div>
                </div>
                <div className="num" style={{ fontWeight: 600 }}>
                  {q ? formatPrice(q.price, q.currency) : '--'}
                </div>
                <div
                  className={`num ${isUp ? 'text-up' : 'text-down'}`}
                  style={{ minWidth: 58, textAlign: 'right', fontWeight: 600 }}
                >
                  {q ? formatPct(pct) : '--'}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

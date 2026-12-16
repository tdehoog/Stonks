import React, { useMemo } from 'react';
import { formatPrice } from '../utils/format.js';

export default function OrderBookDepth({ quote, onPickPrice }) {
  const cur = quote?.currency || 'USD';
  const bid = quote?.bid || quote?.price || 0;
  const ask = quote?.ask || quote?.price || 0;
  const spread = Math.max(0, ask - bid);
  const mid = (bid + ask) / 2 || 1;
  const bps = ((spread / mid) * 10000).toFixed(1);

  const levels = useMemo(() => {
    if (!bid || !ask) return { asks: [], bids: [] };
    const tick = mid < 5 ? 0.01 : mid < 50 ? 0.02 : mid < 300 ? 0.05 : 0.1;
    const baseSize = Math.max(100, (quote?.bidSize || 5) * 100);
    const asks = [];
    const bids = [];
    for (let i = 4; i >= 0; i--) {
      const p = Number((ask + i * tick).toFixed(4));
      const sz = Math.round(baseSize * (1 + i * 0.45 + ((i * 7) % 3) * 0.2));
      asks.push({ price: p, size: sz, widthPct: Math.min(95, 22 + i * 16) });
    }
    for (let i = 0; i < 5; i++) {
      const p = Number(Math.max(0.01, bid - i * tick).toFixed(4));
      const sz = Math.round(baseSize * (1 + i * 0.42 + ((i * 5) % 3) * 0.2));
      bids.push({ price: p, size: sz, widthPct: Math.min(95, 22 + i * 16) });
    }
    return { asks, bids };
  }, [bid, ask, mid, quote?.bidSize]);

  return (
    <section className="panel orderbook-panel" data-tour="orderbook" aria-label="Order book depth">
      <div className="panel-header">
        <span>ORDER BOOK (L1/L2)</span>
        <span className="text-muted" style={{ fontSize: 9.5 }}>
          CLICK PRICE → LIMIT
        </span>
      </div>

      <div className="panel-scroll" style={{ padding: '2px 0' }}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '56px 1fr 56px',
            padding: '2px 9px',
            fontFamily: 'var(--font-mono)',
            fontSize: 9.5,
            color: 'var(--text-muted)',
            borderBottom: '1px solid var(--border)',
          }}
        >
          <span>LEVEL</span>
          <span style={{ textAlign: 'right' }}>PRICE</span>
          <span style={{ textAlign: 'right' }}>SIZE</span>
        </div>

        {levels.asks.map((lv, idx) => (
          <div
            key={`a-${idx}`}
            className="depth-row"
            onClick={() => onPickPrice?.(lv.price)}
          >
            <div className="depth-bar ask" style={{ width: `${lv.widthPct}%` }} />
            <span className="text-muted">ASK {5 - idx}</span>
            <span className="text-down" style={{ textAlign: 'right', fontWeight: 600 }}>
              {formatPrice(lv.price, cur)}
            </span>
            <span style={{ textAlign: 'right', zIndex: 1 }}>{lv.size}</span>
          </div>
        ))}

        <div className="spread-bar">
          <span>SPREAD</span>
          <span className="text-amber">
            {formatPrice(spread, cur)} ({bps} bps)
          </span>
        </div>

        {levels.bids.map((lv, idx) => (
          <div
            key={`b-${idx}`}
            className="depth-row"
            onClick={() => onPickPrice?.(lv.price)}
          >
            <div className="depth-bar bid" style={{ width: `${lv.widthPct}%` }} />
            <span className="text-muted">BID {idx + 1}</span>
            <span className="text-up" style={{ textAlign: 'right', fontWeight: 600 }}>
              {formatPrice(lv.price, cur)}
            </span>
            <span style={{ textAlign: 'right', zIndex: 1 }}>{lv.size}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

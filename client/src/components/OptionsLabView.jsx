import React, { useMemo, useState } from 'react';
import { bsPriceClient, formatMoney, formatPct, formatPrice, formatSignedMoney } from '../utils/format.js';
import OptionChain from './OptionChain.jsx';

export default function OptionsLabView({
  symbol,
  quote,
  selectedOption,
  onSelectOption,
  onPlaceOptionOrder,
}) {
  const [side, setSide] = useState('BUY');
  const [contracts, setContracts] = useState(1);
  const [dteDays, setDteDays] = useState(null);
  const [ivShock, setIvShock] = useState(0);
  const [spotOffsetPct, setSpotOffsetPct] = useState(0);

  const activeOpt = selectedOption;
  const spot = quote?.price || activeOpt?.underlyingPrice || 100;
  const cur = activeOpt?.currency || quote?.currency || 'USD';

  const sim = useMemo(() => {
    if (!activeOpt) return null;
    const K = activeOpt.strike;
    const baseIv = Math.max(0.08, (activeOpt.iv || 30) / 100);
    const simIv = Math.max(0.05, Math.min(2.5, baseIv + ivShock / 100));
    const maxDte = Math.max(1, activeOpt.dte || 30);
    const currentDte = dteDays === null ? maxDte : Math.min(maxDte, Math.max(0, dteDays));
    const T = currentDte / 365.25;
    const entryPrice = side === 'BUY' ? activeOpt.ask || activeOpt.mid : activeOpt.bid || activeOpt.mid;

    const minS = spot * 0.75;
    const maxS = spot * 1.25;
    const points = [];
    let minPnl = Infinity;
    let maxPnl = -Infinity;

    for (let i = 0; i <= 40; i++) {
      const s = minS + ((maxS - minS) * i) / 40;
      const theoNow = bsPriceClient(activeOpt.type, s, K, T, 0.042, simIv);
      const intrExp =
        activeOpt.type === 'CALL' ? Math.max(0, s - K) : Math.max(0, K - s);
      const sign = side === 'BUY' ? 1 : -1;
      const pnlNow = sign * (theoNow - entryPrice) * 100 * contracts;
      const pnlExp = sign * (intrExp - entryPrice) * 100 * contracts;
      minPnl = Math.min(minPnl, pnlNow, pnlExp);
      maxPnl = Math.max(maxPnl, pnlNow, pnlExp);
      points.push({ s, pnlNow, pnlExp });
    }

    const span = Math.max(10, maxPnl - minPnl);
    const toY = (v) => 150 - ((v - minPnl) / span) * 130;
    const toX = (i) => 20 + (i / 40) * 440;

    const expPts = points.map((p, i) => `${toX(i).toFixed(1)},${toY(p.pnlExp).toFixed(1)}`).join(' ');
    const nowPts = points.map((p, i) => `${toX(i).toFixed(1)},${toY(p.pnlNow).toFixed(1)}`).join(' ');
    const zeroY = toY(0);

    const targetS = spot * (1 + spotOffsetPct / 100);
    const targetTheo = bsPriceClient(activeOpt.type, targetS, K, T, 0.042, simIv);
    const targetPnl =
      (side === 'BUY' ? 1 : -1) * (targetTheo - entryPrice) * 100 * contracts;
    const breakeven =
      activeOpt.type === 'CALL' ? K + entryPrice : K - entryPrice;

    return {
      maxDte,
      currentDte,
      simIvPct: (simIv * 100).toFixed(1),
      entryPrice,
      expPts,
      nowPts,
      zeroY,
      targetS,
      targetTheo,
      targetPnl,
      breakeven,
      spotX: toX(((spot - minS) / (maxS - minS)) * 40),
    };
  }, [activeOpt, spot, side, contracts, dteDays, ivShock, spotOffsetPct]);

  return (
    <div className="full-view" aria-label="Options Chain and Black-Scholes Payoff Lab">
      <div className="panel-header" style={{ border: '1px solid var(--border)' }}>
        <span>F2 // OPTIONS CHAIN &amp; BLACK-SCHOLES PAYOFF LAB — {symbol}</span>
        <span className="text-secondary">
          SPOT: <strong className="text-amber">{formatPrice(spot, cur)}</strong>
        </span>
      </div>

      <div className="two-col-split" data-tour="options-lab" style={{ flex: 1, minHeight: 520 }}>
        <div className="panel" style={{ border: '1px solid var(--border)' }}>
          <div className="panel-header">
            <span>LIVE OPTIONS CHAIN ({symbol}) — CLICK BID/ASK TO ANALYZE</span>
          </div>
          <OptionChain
            symbol={symbol}
            selectedContractSymbol={activeOpt?.contractSymbol}
            onSelectOption={(opt) => {
              setDteDays(null);
              setIvShock(0);
              setSpotOffsetPct(0);
              if (opt.defaultSide) setSide(opt.defaultSide);
              onSelectOption(opt);
            }}
          />
        </div>

        <div className="panel" style={{ border: '1px solid var(--border)' }}>
          <div className="panel-header">
            <span>GREEKS &amp; SCENARIO PAYOFF LAB</span>
            {activeOpt && <span className="badge badge-amber">{activeOpt.contractSymbol}</span>}
          </div>

          {!activeOpt || !sim ? (
            <div style={{ padding: 24, color: 'var(--text-muted)' }} className="mono">
              Click a Bid or Ask cell in the options chain on the left to inspect full Greeks,
              Implied Volatility, and the interactive Black-Scholes payoff curve.
            </div>
          ) : (
            <div className="panel-scroll" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                <div className="kpi-card">
                  <span className="kpi-label">DELTA (Δ)</span>
                  <span className="kpi-value" style={{ fontSize: 15 }}>{activeOpt.delta.toFixed(3)}</span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">GAMMA (Γ)</span>
                  <span className="kpi-value" style={{ fontSize: 15 }}>{activeOpt.gamma.toFixed(4)}</span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">THETA (Θ/day)</span>
                  <span className="kpi-value text-down" style={{ fontSize: 15 }}>{activeOpt.theta.toFixed(3)}</span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">VEGA (ν/1%)</span>
                  <span className="kpi-value" style={{ fontSize: 15 }}>{activeOpt.vega.toFixed(3)}</span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">IMPLIED VOL</span>
                  <span className="kpi-value text-cyan" style={{ fontSize: 15 }}>{activeOpt.iv.toFixed(1)}%</span>
                </div>
                <div className="kpi-card">
                  <span className="kpi-label">BREAKEVEN</span>
                  <span className="kpi-value text-amber" style={{ fontSize: 15 }}>{formatPrice(sim.breakeven, cur)}</span>
                </div>
              </div>

              <div className="summary-box">
                <div className="summary-row" style={{ marginBottom: 4 }}>
                  <span className="text-amber">PAYOFF CURVE (CYAN = T+0 • AMBER = EXPIRATION)</span>
                  <span className={sim.targetPnl >= 0 ? 'text-up' : 'text-down'}>
                    SCENARIO P&amp;L: {formatSignedMoney(sim.targetPnl, cur)}
                  </span>
                </div>
                <svg viewBox="0 0 480 170" style={{ width: '100%', height: 170, background: '#040608' }}>
                  <line x1="20" y1={sim.zeroY} x2="460" y2={sim.zeroY} stroke="#323e50" strokeDasharray="4 3" />
                  <line x1={sim.spotX} y1="10" x2={sim.spotX} y2="160" stroke="#475569" strokeDasharray="2 3" />
                  <polyline fill="none" stroke="var(--amber)" strokeWidth="2" points={sim.expPts} />
                  <polyline fill="none" stroke="var(--cyan)" strokeWidth="2" points={sim.nowPts} />
                </svg>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="field-group">
                  <div className="field-label">
                    <span>TARGET UNDERLYING {symbol}</span>
                    <span className="text-amber">
                      {formatPrice(sim.targetS, cur)} ({formatPct(spotOffsetPct)})
                    </span>
                  </div>
                  <input
                    type="range"
                    min="-20"
                    max="20"
                    step="0.5"
                    value={spotOffsetPct}
                    onChange={(e) => setSpotOffsetPct(Number(e.target.value))}
                  />
                </div>

                <div className="field-group">
                  <div className="field-label">
                    <span>DAYS TO EXPIRATION (DTE)</span>
                    <span className="text-cyan">{sim.currentDte} / {sim.maxDte} days</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max={sim.maxDte}
                    step="1"
                    value={sim.currentDte}
                    onChange={(e) => setDteDays(Number(e.target.value))}
                  />
                </div>

                <div className="field-group">
                  <div className="field-label">
                    <span>IV SHOCK</span>
                    <span>{sim.simIvPct}% ({ivShock >= 0 ? `+${ivShock}` : ivShock}%)</span>
                  </div>
                  <input
                    type="range"
                    min="-25"
                    max="50"
                    step="1"
                    value={ivShock}
                    onChange={(e) => setIvShock(Number(e.target.value))}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
                <button
                  type="button"
                  className={`seg-btn ${side === 'BUY' ? 'buy-active' : ''}`}
                  onClick={() => setSide('BUY')}
                >
                  BUY ({formatPrice(activeOpt.ask, cur)})
                </button>
                <button
                  type="button"
                  className={`seg-btn ${side === 'SELL' ? 'sell-active' : ''}`}
                  onClick={() => setSide('SELL')}
                >
                  SELL ({formatPrice(activeOpt.bid, cur)})
                </button>
                <input
                  type="number"
                  min="1"
                  className="terminal-input num"
                  value={contracts}
                  onChange={(e) => setContracts(Math.max(1, Number(e.target.value) || 1))}
                />
              </div>

              <button
                type="button"
                className={`btn ${side === 'BUY' ? 'btn-buy' : 'btn-sell'}`}
                onClick={() =>
                  onPlaceOptionOrder?.({
                    symbol: activeOpt.contractSymbol,
                    asset_type: 'OPTION',
                    underlying: activeOpt.underlying,
                    option_type: activeOpt.type,
                    strike: activeOpt.strike,
                    expiry: activeOpt.expiry,
                    side,
                    order_type: 'MARKET',
                    quantity: contracts,
                  })
                }
              >
                EXECUTE ORDER: {side} {contracts}× {activeOpt.contractSymbol} (
                {formatMoney(sim.entryPrice * 100 * contracts, cur)})
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

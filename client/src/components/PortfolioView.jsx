import React, { useEffect, useRef, useState } from 'react';
import { AreaSeries, ColorType, createChart } from 'lightweight-charts';
import { KeyRound, RotateCcw, X } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatMoney, formatPct, formatPrice, formatSignedMoney } from '../utils/format.js';

export default function PortfolioView({
  user,
  portfolio,
  authConfig,
  onSelectSymbol,
  onClosePosition,
  onResetAccount,
  onOpenAuth,
  onToast,
}) {
  const chartContainerRef = useRef(null);
  const [snapshots, setSnapshots] = useState([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPwSaving(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      onToast?.('Password updated successfully.', 'success');
      setPwModalOpen(false);
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      onToast?.(err.message || 'Failed to change password', 'error');
    } finally {
      setPwSaving(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    apiFetch('/api/trade/equity-history')
      .then((res) => {
        if (!cancelled) setSnapshots(res.snapshots || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, portfolio?.summary?.netEquity]);

  useEffect(() => {
    const el = chartContainerRef.current;
    if (!el || !user) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0a0c10' },
        textColor: '#9aa7b8',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: '#141a24' },
        horzLines: { color: '#141a24' },
      },
      rightPriceScale: { borderColor: '#222a36' },
      timeScale: { borderColor: '#222a36', timeVisible: true, secondsVisible: false },
      width: el.clientWidth || 600,
      height: 210,
    });

    const area = chart.addSeries(AreaSeries, {
      lineColor: '#ff9900',
      topColor: 'rgba(255, 153, 0, 0.28)',
      bottomColor: 'rgba(255, 153, 0, 0.02)',
      lineWidth: 2,
    });

    const pointsMap = new Map();
    for (const s of snapshots) {
      const ts = Math.floor(Date.parse(`${s.recorded_at.replace(' ', 'T')}Z`) / 1000);
      if (Number.isFinite(ts)) {
        pointsMap.set(ts, s.equity);
      }
    }
    const nowTs = Math.floor(Date.now() / 1000);
    if (portfolio?.summary?.netEquity !== undefined) {
      pointsMap.set(nowTs, portfolio.summary.netEquity);
    }
    const sorted = [...pointsMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([time, value]) => ({ time, value }));

    if (sorted.length === 1) {
      sorted.unshift({ time: sorted[0].time - 3600, value: user.startingCash });
    }
    area.setData(sorted);
    chart.timeScale().fitContent();

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          chart.applyOptions({ width: entry.contentRect.width });
        }
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [snapshots, user, portfolio?.summary?.netEquity]);

  const allowRegistration = authConfig?.allowRegistration !== false;
  const defaultCap = authConfig?.defaultStartingCash ?? 10000;

  if (!user) {
    return (
      <div className="full-view">
        <div className="panel" style={{ padding: 24, border: '1px solid var(--border)' }}>
          <h2 className="text-amber mono" style={{ marginTop: 0 }}>
            F3 // PORTFOLIO &amp; RISK ANALYTICS
          </h2>
          <p className="text-secondary">
            {allowRegistration
              ? `Create a free paper account or use the 1-Click Demo Trader to trade with ${formatMoney(defaultCap, 'USD', 0)} or ${formatMoney(defaultCap, 'EUR', 0)} initial capital and track your live equity curve and portfolio Greeks.`
              : 'Sign in with your trader account to track your positions, live equity curve, and portfolio Greeks.'}
          </p>
          <div>
            {allowRegistration ? (
              <button type="button" className="btn btn-amber" onClick={() => onOpenAuth('register')}>
                Create Account ({formatMoney(defaultCap, 'USD', 0)} / {formatMoney(defaultCap, 'EUR', 0)})
              </button>
            ) : (
              <button type="button" className="btn btn-amber" onClick={() => onOpenAuth('login')}>
                Sign In to Terminal
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const s = portfolio?.summary || {};
  const cur = user.baseCurrency || 'USD';
  const positions = portfolio?.positions || [];

  return (
    <div className="full-view" aria-label="Portfolio and risk overview">
      <div className="panel-header" style={{ border: '1px solid var(--border)' }}>
        <span>F3 // PORTFOLIO &amp; RISK MONITOR — {user.username} ({cur})</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {confirmReset ? (
            <>
              <span className="text-red">CONFIRM RESET TO {formatMoney(user.startingCash, cur)}?</span>
              <button
                type="button"
                className="btn btn-sell btn-xs"
                onClick={() => {
                  setConfirmReset(false);
                  onResetAccount();
                }}
              >
                YES, RESET
              </button>
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => setConfirmReset(false)}
              >
                CANCEL
              </button>
            </>
          ) : (
            <>
              <button
                id="change-password-btn"
                type="button"
                className="btn btn-xs"
                onClick={() => setPwModalOpen(true)}
              >
                <KeyRound size={11} /> CHANGE PASSWORD
              </button>
              <button
                id="reset-account-btn"
                type="button"
                className="btn btn-danger-outline btn-xs"
                onClick={() => setConfirmReset(true)}
              >
                <RotateCcw size={11} /> RESET ACCOUNT
              </button>
            </>
          )}
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">NET EQUITY (NLV)</span>
          <span className="kpi-value text-amber">{formatMoney(s.netEquity, cur)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">TOTAL RETURN</span>
          <span className={`kpi-value ${(s.totalReturnBase ?? 0) >= 0 ? 'text-up' : 'text-down'}`}>
            {formatSignedMoney(s.totalReturnBase, cur)} ({formatPct(s.totalReturnPct)})
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">CASH BALANCE</span>
          <span className="kpi-value">{formatMoney(s.cash, cur)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">BUYING POWER (2× MARGIN)</span>
          <span className="kpi-value text-cyan">{formatMoney(s.buyingPower, cur)}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">REALIZED / UNREALIZED P&amp;L</span>
          <span className="kpi-value" style={{ fontSize: 13 }}>
            <span className={(s.realizedPnl ?? 0) >= 0 ? 'text-up' : 'text-down'}>
              {formatSignedMoney(s.realizedPnl, cur)}
            </span>
            {' / '}
            <span className={(s.unrealizedPnl ?? 0) >= 0 ? 'text-up' : 'text-down'}>
              {formatSignedMoney(s.unrealizedPnl, cur)}
            </span>
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">WIN RATE / TRADES</span>
          <span className="kpi-value" style={{ fontSize: 15 }}>
            {s.winRate ?? 0}% <span className="text-muted">({s.totalTrades ?? 0} trades)</span>
          </span>
        </div>
      </div>

      <div className="two-col-split">
        <div className="panel" style={{ border: '1px solid var(--border)' }}>
          <div className="panel-header">
            <span>EQUITY CURVE ({cur})</span>
            <span className="text-secondary">INITIAL: {formatMoney(user.startingCash, cur)}</span>
          </div>
          <div ref={chartContainerRef} style={{ width: '100%', height: 215 }} />
        </div>

        <div className="panel" style={{ border: '1px solid var(--border)' }}>
          <div className="panel-header">
            <span>PORTFOLIO GREEKS &amp; MARGIN TELEMETRY</span>
          </div>
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }} className="mono">
            <div className="summary-row">
              <span className="text-muted">POSITIONS MARKET VALUE</span>
              <span>{formatMoney(s.marketValue, cur)}</span>
            </div>
            <div className="summary-row">
              <span className="text-muted">MARGIN USED</span>
              <span>{formatMoney(s.marginUsed, cur)}</span>
            </div>
            <div className="summary-row">
              <span className="text-muted">OPTION BUYING POWER</span>
              <span className="text-cyan">{formatMoney(s.optionBuyingPower, cur)}</span>
            </div>
            <div className="summary-row">
              <span className="text-muted">PORTFOLIO NET DELTA (Δ)</span>
              <span>{s.netDelta ?? 0}</span>
            </div>
            <div className="summary-row">
              <span className="text-muted">PORTFOLIO NET THETA (Θ/day)</span>
              <span className={(s.netTheta ?? 0) >= 0 ? 'text-up' : 'text-down'}>
                {s.netTheta ?? 0}
              </span>
            </div>
            <div className="summary-row">
              <span className="text-muted">BEST / WORST TRADE</span>
              <span>
                <span className="text-up">{formatSignedMoney(s.bestTrade, cur)}</span> /{' '}
                <span className="text-down">{formatSignedMoney(s.worstTrade, cur)}</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="panel" style={{ border: '1px solid var(--border)' }}>
        <div className="panel-header">
          <span>OPEN POSITIONS ({positions.length})</span>
        </div>
        {positions.length === 0 ? (
          <div style={{ padding: 16, color: 'var(--text-muted)' }} className="mono">
            No open positions.
          </div>
        ) : (
          <div className="panel-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="left">SYMBOL</th>
                  <th className="left">POSITION</th>
                  <th>QTY</th>
                  <th>AVG COST</th>
                  <th>MARK</th>
                  <th>MKT VALUE ({cur})</th>
                  <th>UNREAL. P&amp;L ({cur})</th>
                  <th>P&amp;L %</th>
                  <th>Δ / Θ</th>
                  <th>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((p) => (
                  <tr key={p.symbol} className="row-clickable" onClick={() => onSelectSymbol(p.underlying)}>
                    <td className="left text-amber" style={{ fontWeight: 700 }}>{p.symbol}</td>
                    <td className="left">
                      <span className={`badge ${p.quantity > 0 ? 'badge-green' : 'badge-red'}`}>
                        {p.asset_type} {p.quantity > 0 ? 'LONG' : 'SHORT'}
                      </span>
                    </td>
                    <td className="num">{p.quantity}</td>
                    <td className="num">{formatPrice(p.avg_price, p.quote_currency)}</td>
                    <td className="num">{formatPrice(p.markPrice, p.quote_currency)}</td>
                    <td className="num">{formatMoney(p.marketValueBase, cur)}</td>
                    <td className={`num ${p.unrealizedPnlBase >= 0 ? 'text-up' : 'text-down'}`}>
                      {formatSignedMoney(p.unrealizedPnlBase, cur)}
                    </td>
                    <td className={`num ${p.unrealizedPnlPct >= 0 ? 'text-up' : 'text-down'}`}>
                      {formatPct(p.unrealizedPnlPct)}
                    </td>
                    <td className="num text-secondary">
                      {p.delta?.toFixed(2)} / {p.theta?.toFixed(2)}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="btn btn-danger-outline btn-xs"
                        onClick={() => onClosePosition(p.symbol)}
                      >
                        CLOSE POSITION
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pwModalOpen && (
        <div className="modal-backdrop" onClick={() => setPwModalOpen(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <span>CHANGE PASSWORD — {user.username}</span>
              <button type="button" className="btn btn-xs" onClick={() => setPwModalOpen(false)}>
                <X size={12} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleChangePassword}>
              <div className="field-group">
                <label className="field-label" htmlFor="self-current-pw">
                  CURRENT PASSWORD
                </label>
                <input
                  id="self-current-pw"
                  type="password"
                  className="terminal-input"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="self-new-pw">
                  NEW PASSWORD
                </label>
                <input
                  id="self-new-pw"
                  type="password"
                  className="terminal-input"
                  placeholder="Minimum 6 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>
              <button type="submit" disabled={pwSaving} className="btn btn-amber">
                {pwSaving ? 'UPDATING...' : 'UPDATE PASSWORD'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

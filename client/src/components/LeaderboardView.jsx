import React, { useEffect, useState } from 'react';
import { RefreshCw, Trophy } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatMoney, formatPct, formatSignedMoney } from '../utils/format.js';

export default function LeaderboardView() {
  const [entries, setEntries] = useState([]);
  const [updatedAt, setUpdatedAt] = useState('');
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/leaderboard');
      setEntries(res.leaderboard || []);
      setUpdatedAt(res.updatedAt || '');
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="full-view" aria-label="Competitive trader leaderboard">
      <div className="panel-header" style={{ border: '1px solid var(--border)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Trophy size={13} /> F5 // PERFORMANCE LEADERBOARD — LIVE MARK-TO-MARKET
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {updatedAt && (
            <span className="text-muted" style={{ fontSize: 10 }}>
              UPDATED: {new Date(updatedAt).toLocaleTimeString('en-US')}
            </span>
          )}
          <button type="button" className="btn btn-xs" onClick={load}>
            <RefreshCw size={11} /> REFRESH
          </button>
        </div>
      </div>

      <div className="panel" style={{ border: '1px solid var(--border)', flex: 1 }}>
        {loading && entries.length === 0 ? (
          <div style={{ padding: 20 }} className="mono text-muted">
            CALCULATING LIVE MARK-TO-MARKET RANKINGS...
          </div>
        ) : (
          <div className="panel-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="center">RANK</th>
                  <th className="left">TRADER</th>
                  <th className="left">TYPE</th>
                  <th>INITIAL CAPITAL</th>
                  <th>NET EQUITY</th>
                  <th>NET P&amp;L</th>
                  <th>RETURN %</th>
                  <th>WIN RATE</th>
                  <th>POSITIONS</th>
                  <th>TRADES</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => (
                  <tr
                    key={e.id}
                    style={{
                      background: e.isCurrentUser ? 'rgba(255, 153, 0, 0.14)' : undefined,
                    }}
                  >
                    <td className="center" style={{ fontWeight: 700 }}>
                      {e.rank === 1 ? '🥇 #1' : e.rank === 2 ? '🥈 #2' : e.rank === 3 ? '🥉 #3' : `#${e.rank}`}
                    </td>
                    <td className="left">
                      <span className={e.isCurrentUser ? 'text-amber' : 'text-primary'} style={{ fontWeight: 700 }}>
                        {e.username}
                      </span>{' '}
                      {e.isCurrentUser && <span className="badge badge-amber">YOU</span>}
                    </td>
                    <td className="left">
                      <span className={`badge ${e.isBenchmark ? 'badge-cyan' : 'badge-green'}`}>
                        {e.isBenchmark ? 'BENCHMARK' : 'LIVE TRADER'}
                      </span>
                    </td>
                    <td className="num">{formatMoney(e.startingCash, e.baseCurrency)}</td>
                    <td className="num" style={{ fontWeight: 700 }}>
                      {formatMoney(e.equity, e.baseCurrency)}
                    </td>
                    <td className={`num ${e.returnBase >= 0 ? 'text-up' : 'text-down'}`}>
                      {formatSignedMoney(e.returnBase, e.baseCurrency)}
                    </td>
                    <td
                      className={`num ${e.returnPct >= 0 ? 'text-up' : 'text-down'}`}
                      style={{ fontWeight: 700, fontSize: 12 }}
                    >
                      {formatPct(e.returnPct)}
                    </td>
                    <td className="num">{e.winRate}%</td>
                    <td className="num">{e.openPositionsCount}</td>
                    <td className="num">{e.totalTrades}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

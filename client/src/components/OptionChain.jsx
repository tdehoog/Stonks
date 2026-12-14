import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../utils/api.js';
import { formatPrice } from '../utils/format.js';

export default function OptionChain({
  symbol,
  selectedContractSymbol,
  onSelectOption,
  compact = false,
}) {
  const [chain, setChain] = useState(null);
  const [expiry, setExpiry] = useState('');
  const [moneyFilter, setMoneyFilter] = useState('ATM');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setExpiry('');
  }, [symbol]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const qs = expiry ? `?expiry=${encodeURIComponent(expiry)}` : '';
        const data = await apiFetch(`/api/market/options/${encodeURIComponent(symbol)}${qs}`);
        if (!cancelled) {
          setChain(data);
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Failed to load options chain');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [symbol, expiry]);

  const filteredRows = useMemo(() => {
    if (!chain?.rows) return [];
    const spot = chain.underlyingPrice || 0;
    const rows = chain.rows;
    if (moneyFilter === 'ALL') return rows;
    if (moneyFilter === 'ITM') {
      return rows.filter((r) => r.call.itm || r.put.itm);
    }
    if (moneyFilter === 'OTM') {
      return rows.filter((r) => !r.call.itm || !r.put.itm);
    }
    // ATM: closest 12 strikes around spot
    return [...rows]
      .sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot))
      .slice(0, compact ? 10 : 16)
      .sort((a, b) => a.strike - b.strike);
  }, [chain, moneyFilter, compact]);

  const cur = chain?.currency || 'USD';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          padding: '5px 8px',
          background: '#080b10',
          borderBottom: '1px solid var(--border)',
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          <span className="text-muted mono" style={{ fontSize: 10 }}>
            EXPIRY:
          </span>
          {(chain?.expiries || []).slice(0, 7).map((exp) => {
            const active =
              (expiry && expiry === exp.value) || (!expiry && chain?.selectedExpiry === exp.value);
            return (
              <button
                key={exp.value}
                type="button"
                className={`chip-btn ${active ? 'active' : ''}`}
                onClick={() => setExpiry(exp.value)}
              >
                {exp.label}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span
            className={`badge ${chain?.source === 'NASDAQ' ? 'badge-green' : 'badge-cyan'}`}
          >
            {chain?.source === 'NASDAQ' ? 'LIVE NASDAQ OPTIONS' : 'BS-MODEL (SYNTH)'}
          </span>
          {['ATM', 'ALL', 'ITM', 'OTM'].map((f) => (
            <button
              key={f}
              type="button"
              className={`chip-btn ${moneyFilter === f ? 'cyan-active' : ''}`}
              onClick={() => setMoneyFilter(f)}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      <div className="panel-scroll" style={{ flex: 1 }}>
        {loading && !chain ? (
          <div style={{ padding: 16, textAlign: 'center', color: 'var(--text-muted)' }} className="mono">
            LOADING OPTIONS CHAIN FOR {symbol}...
          </div>
        ) : error ? (
          <div style={{ padding: 16, textAlign: 'center', color: 'var(--red)' }} className="mono">
            {error}
          </div>
        ) : (
          <table className="data-table opt-table">
            <thead>
              <tr>
                <th className="call-head">C IV%</th>
                <th className="call-head">C Δ</th>
                <th className="call-head">C VOL</th>
                <th className="call-head">C BID</th>
                <th className="call-head">C ASK</th>
                <th className="strike-col">STRIKE</th>
                <th className="put-head">P BID</th>
                <th className="put-head">P ASK</th>
                <th className="put-head">P VOL</th>
                <th className="put-head">P Δ</th>
                <th className="put-head">P IV%</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => {
                const pick = (leg, defaultSide) =>
                  onSelectOption?.({
                    ...leg,
                    underlying: chain.symbol,
                    underlyingPrice: chain.underlyingPrice,
                    currency: cur,
                    defaultSide,
                  });

                return (
                  <tr key={`${row.expiry}-${row.strike}`}>
                    <td className={row.call.itm ? 'opt-itm' : ''}>{row.call.iv.toFixed(1)}%</td>
                    <td className={row.call.itm ? 'opt-itm' : ''}>{row.call.delta.toFixed(2)}</td>
                    <td className={row.call.itm ? 'opt-itm' : ''}>{row.call.volume}</td>
                    <td
                      className={`opt-clickable ${row.call.itm ? 'opt-itm' : ''} ${
                        selectedContractSymbol === row.call.contractSymbol ? 'opt-selected' : ''
                      }`}
                      onClick={() => pick(row.call, 'SELL')}
                      title="Click Bid to sell Call"
                    >
                      {formatPrice(row.call.bid, cur)}
                    </td>
                    <td
                      className={`opt-clickable text-up ${row.call.itm ? 'opt-itm' : ''} ${
                        selectedContractSymbol === row.call.contractSymbol ? 'opt-selected' : ''
                      }`}
                      onClick={() => pick(row.call, 'BUY')}
                      title="Click Ask to buy Call"
                    >
                      {formatPrice(row.call.ask, cur)}
                    </td>

                    <td className="strike-col">{formatPrice(row.strike, cur)}</td>

                    <td
                      className={`opt-clickable ${row.put.itm ? 'opt-itm' : ''} ${
                        selectedContractSymbol === row.put.contractSymbol ? 'opt-selected' : ''
                      }`}
                      onClick={() => pick(row.put, 'SELL')}
                      title="Click Bid to sell Put"
                    >
                      {formatPrice(row.put.bid, cur)}
                    </td>
                    <td
                      className={`opt-clickable text-down ${row.put.itm ? 'opt-itm' : ''} ${
                        selectedContractSymbol === row.put.contractSymbol ? 'opt-selected' : ''
                      }`}
                      onClick={() => pick(row.put, 'BUY')}
                      title="Click Ask to buy Put"
                    >
                      {formatPrice(row.put.ask, cur)}
                    </td>
                    <td className={row.put.itm ? 'opt-itm' : ''}>{row.put.volume}</td>
                    <td className={row.put.itm ? 'opt-itm' : ''}>{row.put.delta.toFixed(2)}</td>
                    <td className={row.put.itm ? 'opt-itm' : ''}>{row.put.iv.toFixed(1)}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

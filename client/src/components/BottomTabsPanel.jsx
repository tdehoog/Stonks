import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatMoney, formatPct, formatPrice, formatSignedMoney } from '../utils/format.js';
import OptionChain from './OptionChain.jsx';

export default function BottomTabsPanel({
  activeTab,
  onTabChange,
  symbol,
  user,
  portfolio,
  orders = [],
  transactions = [],
  selectedOption,
  onSelectOption,
  onSelectSymbol,
  onClosePosition,
  onCancelOrder,
}) {
  const [news, setNews] = useState([]);
  const [newsLoading, setNewsLoading] = useState(false);

  useEffect(() => {
    if (activeTab !== 'NEWS') return;
    let cancelled = false;
    const loadNews = async () => {
      setNewsLoading(true);
      try {
        const res = await apiFetch(`/api/market/news?symbol=${encodeURIComponent(symbol)}`);
        if (!cancelled) setNews(res.news || []);
      } catch {
        if (!cancelled) setNews([]);
      } finally {
        if (!cancelled) setNewsLoading(false);
      }
    };
    loadNews();
    return () => {
      cancelled = true;
    };
  }, [activeTab, symbol]);

  const baseCur = user?.baseCurrency || 'USD';
  const positions = portfolio?.positions || [];
  const pendingOrders = orders.filter((o) => o.status === 'PENDING');

  const tabs = [
    { id: 'OPTIONS', label: `OPTIONS CHAIN (${symbol})` },
    { id: 'POSITIONS', label: `POSITIONS (${positions.length})` },
    { id: 'ORDERS', label: `WORKING ORDERS (${pendingOrders.length})` },
    { id: 'TX', label: `EXECUTIONS (${transactions.length})` },
    { id: 'NEWS', label: 'NEWS WIRE' },
  ];

  return (
    <section className="panel bottom-tabs-panel" data-tour="bottom-tabs" aria-label="Market workspace tabs">
      <div className="tabs-bar">
        <div className="tab-list">
          {tabs.map((t) => (
            <button
              key={t.id}
              id={`bottom-tab-${t.id}`}
              type="button"
              className={`tab-btn ${activeTab === t.id ? 'active' : ''}`}
              onClick={() => onTabChange(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        {user && (
          <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
            CASH: <strong className="text-primary">{formatMoney(portfolio?.summary?.cash, baseCur)}</strong>
            {' | '}
            TOTAL P&amp;L:{' '}
            <strong
              className={
                (portfolio?.summary?.totalReturnBase ?? 0) >= 0 ? 'text-up' : 'text-down'
              }
            >
              {formatSignedMoney(portfolio?.summary?.totalReturnBase, baseCur)}
            </strong>
          </div>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {activeTab === 'OPTIONS' && (
          <OptionChain
            symbol={symbol}
            selectedContractSymbol={selectedOption?.contractSymbol}
            onSelectOption={onSelectOption}
            compact
          />
        )}

        {activeTab === 'POSITIONS' && (
          <div className="panel-scroll">
            {!user ? (
              <div style={{ padding: 18, color: 'var(--text-muted)' }} className="mono">
                Sign in or open a free paper account ($10,000 / €10,000) to view open positions.
              </div>
            ) : positions.length === 0 ? (
              <div style={{ padding: 18, color: 'var(--text-muted)' }} className="mono">
                No open positions. Use the Order Ticket on the right to place a trade.
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th className="left">SYMBOL</th>
                    <th className="left">SIDE</th>
                    <th>QTY</th>
                    <th>AVG COST</th>
                    <th>MARK</th>
                    <th>MKT VALUE ({baseCur})</th>
                    <th>UNREAL. P&amp;L</th>
                    <th>P&amp;L %</th>
                    <th>ACTION</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.map((p) => (
                    <tr
                      key={p.symbol}
                      className="row-clickable"
                      onClick={() => onSelectSymbol(p.underlying)}
                    >
                      <td className="left text-amber" style={{ fontWeight: 700 }}>
                        {p.symbol}
                      </td>
                      <td className="left">
                        <span className={`badge ${p.quantity > 0 ? 'badge-green' : 'badge-red'}`}>
                          {p.asset_type === 'OPTION'
                            ? `${p.quantity > 0 ? 'LONG' : 'SHORT'} ${p.option_type}`
                            : p.quantity > 0
                              ? 'LONG'
                              : 'SHORT'}
                        </span>
                      </td>
                      <td className="num">{p.quantity}</td>
                      <td className="num">{formatPrice(p.avg_price, p.quote_currency)}</td>
                      <td className="num">{formatPrice(p.markPrice, p.quote_currency)}</td>
                      <td className="num">{formatMoney(p.marketValueBase, baseCur)}</td>
                      <td className={`num ${p.unrealizedPnlBase >= 0 ? 'text-up' : 'text-down'}`}>
                        {formatSignedMoney(p.unrealizedPnlBase, baseCur)}
                      </td>
                      <td className={`num ${p.unrealizedPnlPct >= 0 ? 'text-up' : 'text-down'}`}>
                        {formatPct(p.unrealizedPnlPct)}
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-xs"
                          onClick={() => onClosePosition(p.symbol)}
                        >
                          CLOSE
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'ORDERS' && (
          <div className="panel-scroll">
            {pendingOrders.length === 0 ? (
              <div style={{ padding: 18, color: 'var(--text-muted)' }} className="mono">
                No working Limit or Stop orders.
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th className="left">ID</th>
                    <th className="left">SYMBOL</th>
                    <th className="left">SIDE</th>
                    <th className="left">TYPE</th>
                    <th>QTY</th>
                    <th>LIMIT / STOP</th>
                    <th className="left">NOTE</th>
                    <th>CANCEL</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingOrders.map((o) => (
                    <tr key={o.id}>
                      <td className="left text-muted">#{o.id}</td>
                      <td className="left text-amber" style={{ fontWeight: 700 }}>
                        {o.symbol}
                      </td>
                      <td className={`left ${o.side === 'BUY' ? 'text-up' : 'text-down'}`}>
                        {o.side}
                      </td>
                      <td className="left">{o.order_type}</td>
                      <td className="num">{o.quantity}</td>
                      <td className="num">
                        {o.limit_price ? `L:${formatPrice(o.limit_price, o.quote_currency)} ` : ''}
                        {o.stop_price ? `S:${formatPrice(o.stop_price, o.quote_currency)}` : ''}
                      </td>
                      <td className="left text-muted">{o.note || '--'}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-xs"
                          onClick={() => onCancelOrder(o.id)}
                        >
                          <X size={10} /> CANCEL
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'TX' && (
          <div className="panel-scroll">
            {transactions.length === 0 ? (
              <div style={{ padding: 18, color: 'var(--text-muted)' }} className="mono">
                No executed trades yet.
              </div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th className="left">TIME (UTC)</th>
                    <th className="left">ACTION</th>
                    <th className="left">SYMBOL</th>
                    <th>QTY</th>
                    <th>FILL PRICE</th>
                    <th>COMMISSION</th>
                    <th>REALIZED P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.slice(0, 40).map((tx) => (
                    <tr key={tx.id}>
                      <td className="left text-muted">{tx.created_at}</td>
                      <td className="left">
                        <span
                          className={`badge ${
                            tx.action === 'BUY' || tx.action === 'COVER' || tx.action === 'DEPOSIT'
                              ? 'badge-green'
                              : tx.action === 'SELL' || tx.action === 'SHORT' || tx.action === 'WITHDRAW'
                                ? 'badge-red'
                                : 'badge-amber'
                          }`}
                        >
                          {tx.action}
                        </span>
                      </td>
                      <td className="left text-amber">{tx.symbol}</td>
                      <td className="num">{tx.quantity}</td>
                      <td className="num">{formatPrice(tx.price, tx.quote_currency)}</td>
                      <td className="num">{formatMoney(tx.commission, baseCur)}</td>
                      <td className={`num ${tx.realized_pnl >= 0 ? 'text-up' : 'text-down'}`}>
                        {formatSignedMoney(tx.realized_pnl, baseCur)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'NEWS' && (
          <div className="panel-scroll" style={{ padding: 8 }}>
            {newsLoading ? (
              <div className="mono text-muted" style={{ padding: 10 }}>
                LOADING NEWS FOR {symbol}...
              </div>
            ) : news.length === 0 ? (
              <div className="mono text-muted" style={{ padding: 10 }}>
                No recent news found for {symbol}.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {news.map((item, i) => (
                  <a
                    key={item.id || i}
                    href={item.link}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '6px 8px',
                      background: '#07090d',
                      border: '1px solid var(--border)',
                      borderRadius: 2,
                      textDecoration: 'none',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 12 }}>{item.title}</div>
                      <div className="mono text-muted" style={{ fontSize: 10, marginTop: 2 }}>
                        {item.publisher} •{' '}
                        {item.publishedAt
                          ? new Date(item.publishedAt).toLocaleString('en-US')
                          : ''}
                      </div>
                    </div>
                    <span className="badge badge-cyan" style={{ alignSelf: 'center' }}>
                      READ →
                    </span>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

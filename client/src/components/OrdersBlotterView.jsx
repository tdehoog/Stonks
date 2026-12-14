import React from 'react';
import { Download, X } from 'lucide-react';
import { formatMoney, formatPrice, formatSignedMoney } from '../utils/format.js';

export default function OrdersBlotterView({
  user,
  orders = [],
  transactions = [],
  onCancelOrder,
  onSelectSymbol,
}) {
  const cur = user?.baseCurrency || 'USD';
  const pending = orders.filter((o) => o.status === 'PENDING');

  const downloadCsv = () => {
    const header = 'id,created_at,action,symbol,asset_type,quantity,price,commission,realized_pnl,cash_after\n';
    const rows = transactions
      .map(
        (t) =>
          `${t.id},"${t.created_at}",${t.action},"${t.symbol}",${t.asset_type},${t.quantity},${t.price},${t.commission},${t.realized_pnl},${t.cash_after}`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stonks-executions-${user?.username || 'export'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="full-view" aria-label="Order blotter and execution history">
      <div className="panel-header" style={{ border: '1px solid var(--border)' }}>
        <span>F4 // ORDER BLOTTER &amp; EXECUTION HISTORY</span>
        {transactions.length > 0 && (
          <button type="button" className="btn btn-xs" onClick={downloadCsv}>
            <Download size={11} /> EXPORT CSV
          </button>
        )}
      </div>

      <div className="panel" style={{ border: '1px solid var(--border)' }}>
        <div className="panel-header">
          <span>WORKING ORDERS ({pending.length})</span>
        </div>
        <div className="panel-scroll" style={{ maxHeight: 240 }}>
          {pending.length === 0 ? (
            <div style={{ padding: 14, color: 'var(--text-muted)' }} className="mono">
              No working orders.
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th className="left">ID</th>
                  <th className="left">SYMBOL</th>
                  <th className="left">SIDE</th>
                  <th className="left">ORDER TYPE</th>
                  <th>QTY</th>
                  <th>LIMIT</th>
                  <th>STOP</th>
                  <th className="left">NOTE</th>
                  <th>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((o) => (
                  <tr key={o.id}>
                    <td className="left text-muted">#{o.id}</td>
                    <td
                      className="left text-amber row-clickable"
                      style={{ fontWeight: 700 }}
                      onClick={() => onSelectSymbol(o.underlying)}
                    >
                      {o.symbol}
                    </td>
                    <td className={`left ${o.side === 'BUY' ? 'text-up' : 'text-down'}`}>{o.side}</td>
                    <td className="left">{o.order_type}</td>
                    <td className="num">{o.quantity}</td>
                    <td className="num">{o.limit_price ? formatPrice(o.limit_price, o.quote_currency) : '--'}</td>
                    <td className="num">{o.stop_price ? formatPrice(o.stop_price, o.quote_currency) : '--'}</td>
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
      </div>

      <div className="panel" style={{ border: '1px solid var(--border)', flex: 1 }}>
        <div className="panel-header">
          <span>ALL ORDERS ({orders.length})</span>
        </div>
        <div className="panel-scroll" style={{ maxHeight: 340 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th className="left">ID</th>
                <th className="left">CREATED</th>
                <th className="left">SYMBOL</th>
                <th className="left">SIDE</th>
                <th className="left">TYPE</th>
                <th>QTY</th>
                <th>FILL PRICE</th>
                <th>COMMISSION</th>
                <th className="left">STATUS</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="left text-muted">#{o.id}</td>
                  <td className="left text-muted">{o.created_at}</td>
                  <td
                    className="left text-amber row-clickable"
                    onClick={() => onSelectSymbol(o.underlying)}
                  >
                    {o.symbol}
                  </td>
                  <td className={`left ${o.side === 'BUY' ? 'text-up' : 'text-down'}`}>{o.side}</td>
                  <td className="left">{o.order_type}</td>
                  <td className="num">{o.quantity}</td>
                  <td className="num">
                    {o.filled_price ? formatPrice(o.filled_price, o.quote_currency) : '--'}
                  </td>
                  <td className="num">{formatMoney(o.commission, cur)}</td>
                  <td className="left">
                    <span
                      className={`badge ${
                        o.status === 'FILLED'
                          ? 'badge-green'
                          : o.status === 'PENDING'
                            ? 'badge-amber'
                            : 'badge-red'
                      }`}
                    >
                      {o.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel" style={{ border: '1px solid var(--border)' }}>
        <div className="panel-header">
          <span>EXECUTION LEDGER ({transactions.length})</span>
        </div>
        <div className="panel-scroll" style={{ maxHeight: 280 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th className="left">TIME</th>
                <th className="left">ACTION</th>
                <th className="left">SYMBOL</th>
                <th>QTY</th>
                <th>PRICE</th>
                <th>GROSS ({cur})</th>
                <th>COMMISSION</th>
                <th>REALIZED P&amp;L</th>
                <th>CASH AFTER</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((t) => (
                <tr key={t.id}>
                  <td className="left text-muted">{t.created_at}</td>
                  <td className="left">{t.action}</td>
                  <td className="left text-amber">{t.symbol}</td>
                  <td className="num">{t.quantity}</td>
                  <td className="num">{formatPrice(t.price, t.quote_currency)}</td>
                  <td className="num">{formatMoney(t.gross_amount_base, cur)}</td>
                  <td className="num">{formatMoney(t.commission, cur)}</td>
                  <td className={`num ${t.realized_pnl >= 0 ? 'text-up' : 'text-down'}`}>
                    {formatSignedMoney(t.realized_pnl, cur)}
                  </td>
                  <td className="num">{formatMoney(t.cash_after, cur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

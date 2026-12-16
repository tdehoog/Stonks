import React from 'react';
import { GraduationCap, X } from 'lucide-react';

export default function HelpModal({ onClose, onStartTutorial }) {
  const rows = [
    ['AAPL / SAP.DE / AZN.L / 7203.T / BTC-USD', 'Load any global equity, ETF, index, FX pair, or crypto directly on the terminal'],
    ['NVDA OPT / AAPL CHAIN', 'Open the live Options Chain & Black-Scholes Payoff Lab for that ticker'],
    ['MKT / OPT / PORT / ORD / RANK / MOVE', 'Switch directly between the 6 terminal workspaces (ADMIN for administrators)'],
    ['TOUR / TUTORIAL', 'Start the interactive 12-step guided tour of the terminal'],
    ['Alt+1 .. Alt+6', 'Keyboard shortcuts for F1: MKT through F6: MOVE (Alt+7 for F7: ADMIN)'],
    ['/ (slash)', 'Focus the CMD> command bar'],
    ['Order book click', 'Auto-populate a Limit price directly from the order book'],
    ['Options chain Bid / Ask click', 'Load the option contract directly into the Order Ticket (STC/STO or BTO/BTC)'],
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box wide" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <span>STONKS // TERMINAL COMMANDS &amp; TRADING RULES</span>
          <button type="button" className="btn btn-xs" onClick={onClose}>
            <X size={12} />
          </button>
        </div>

        <div className="modal-body">
          <table className="data-table">
            <thead>
              <tr>
                <th className="left">COMMAND / SHORTCUT</th>
                <th className="left">ACTION</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([cmd, desc]) => (
                <tr key={cmd}>
                  <td className="left text-amber" style={{ fontWeight: 700 }}>{cmd}</td>
                  <td className="left text-secondary" style={{ whiteSpace: 'normal' }}>{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="summary-box text-secondary" style={{ lineHeight: 1.5 }}>
            <div>
              <strong className="text-amber">SIMULATION RULES:</strong> Initial paper capital of $10,000 or €10,000.
              Equities support Long and Short positions with 2× intraday buying power (50% margin).
              Options (100× multiplier) use live Nasdaq option pricing for US tickers and Black-Scholes
              valuation for international equities.
            </div>
            <div>
              <strong className="text-cyan">COMMISSIONS:</strong> Equities $1.00 min or $0.005/share •
              Options $1.00 min or $0.65/contract. Working Limit and Stop orders are matched every 5
              seconds against live market quotes.
            </div>
          </div>

          {onStartTutorial && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                id="help-start-tutorial-btn"
                type="button"
                className="btn btn-amber"
                onClick={onStartTutorial}
              >
                <GraduationCap size={13} /> Start Interactive Tour
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

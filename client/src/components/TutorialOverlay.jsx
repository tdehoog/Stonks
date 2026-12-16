import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, GraduationCap, X } from 'lucide-react';

const TOUR_STEPS = [
  {
    id: 'welcome',
    target: null,
    view: 'MKT',
    placement: 'center',
    badge: 'INTRO',
    title: 'Welcome to STONKS // TERMINAL',
    what: 'This terminal lets beginners learn investing, day trading, and options in an institutional Bloomberg-style workspace. You trade with virtual paper capital ($10,000 USD or €10,000 EUR) on real live market quotes.',
    how: 'Because everything runs as a simulation, you take zero financial risk. Step through each highlighted panel below — and you can reopen this tour anytime via TOUR.',
    tip: 'Keyboard shortcuts during the tour: → / Enter (Next), ← (Prev), or Esc (Close).',
  },
  {
    id: 'command-bar',
    target: '[data-tour="command-bar"]',
    view: 'MKT',
    placement: 'bottom',
    badge: 'NAVIGATION',
    title: 'Command Bar (CMD>) — Find Any Security',
    what: 'The command and search bar of the terminal. Instantly open US equities, European & Asian stocks, ETFs, FX pairs, or crypto.',
    how: 'Type a company name or ticker symbol (e.g. AAPL, NVDA, SAP.DE, AZN.L, ASML.AS, 7203.T, or BTC-USD) and pick a match or press GO. You can also run commands like NVDA OPT, PORT, RANK, or TOUR.',
    tip: 'Shortcut: press / (slash) from any screen to jump straight into the CMD> bar.',
  },
  {
    id: 'ticker-tape',
    target: '[data-tour="ticker-tape"]',
    view: 'MKT',
    placement: 'bottom',
    badge: 'MARKETS',
    title: 'Live Ticker Tape — Global Markets at a Glance',
    what: 'This scrolling ticker tape tracks major global market indices (S&P 500, NASDAQ, FTSE 100, DAX, Nikkei) alongside actively traded equities and crypto.',
    how: 'Green means the price is trading higher than yesterday’s close; red means lower. Click any ticker in the tape to load it straight into the main workspace.',
    tip: 'Check major indices here first to gauge broad market sentiment before entering a trade.',
  },
  {
    id: 'watchlist',
    target: '[data-tour="watchlist"]',
    view: 'MKT',
    placement: 'right',
    badge: 'MARKETS',
    title: 'Market Monitor — Watchlist, Global & Movers',
    what: 'Follow live quotes on the left. Switch tabs at the top between your personal WATCH list, GLOBAL exchanges (US, XETRA, LSE, Euronext, TSE, FX & Crypto), and top market MOVERS.',
    how: 'Click any row to load that security. Use + Search or add ticker at the top of WATCH to track additional stocks or assets.',
    tip: 'Prices flash briefly green or red whenever a fresh live quote streams in.',
  },
  {
    id: 'security-header',
    target: '[data-tour="security-header"]',
    view: 'MKT',
    placement: 'bottom',
    badge: 'QUOTES',
    title: 'Quote Header & Key Metrics (Bid vs Ask)',
    what: 'Displays the live last price, daily dollar & percentage change, day range, 52-week range, volume, and market cap for the selected ticker.',
    how: 'Watch BID × ASK: ASK (red) is the price you pay when buying immediately; BID (green) is the price you receive when selling immediately. The gap between them is the spread.',
    tip: 'Click the star icon to pin a ticker to your watchlist, or click OPTIONS to jump to the Options Lab.',
  },
  {
    id: 'price-chart',
    target: '[data-tour="price-chart"]',
    view: 'MKT',
    placement: 'bottom',
    badge: 'CHART',
    title: 'Candlestick Chart & Technical Indicators',
    what: 'Visualizes price action with OHLC candlesticks and trading volume bars below. Each candle summarizes one interval: open, high, low, and close.',
    how: 'Green candles closed higher than they opened; red candles closed lower. Switch timeframes (1D through 5Y) or toggle overlays like SMA20, EMA50, VWAP, and Bollinger Bands (BB).',
    tip: 'Once you hold a position or working order, your entry and trigger price lines appear directly on the chart.',
  },
  {
    id: 'orderbook',
    target: '[data-tour="orderbook"]',
    view: 'MKT',
    placement: 'left',
    badge: 'TRADING',
    title: 'Order Book (L1/L2) & Spread',
    what: 'Shows live market supply and demand around the current price: sellers on top (ASK levels in red), buyers below (BID levels in green), and the spread in the middle.',
    how: 'Rather wait for a better entry instead of paying the market price? Click any price row in the order book to automatically fill it as a Limit order.',
    tip: 'A tight spread (just a few basis points) signals strong liquidity and lower execution cost.',
  },
  {
    id: 'order-ticket',
    target: '[data-tour="order-ticket"]',
    view: 'MKT',
    placement: 'left',
    badge: 'TRADING',
    title: 'Order Ticket — Equities, Shorting & Order Types',
    what: 'Your execution desk for EQUITY or OPTION (100×) trades. Go long with BUY (profit when price rises) or SELL / SHORT (profit when price falls).',
    how: 'Choose an order type: MARKET fills immediately at Bid/Ask; LIMIT waits for your target price; STOP protects downside; and Bracket Orders let you pre-set Take-Profit and Stop-Loss levels.',
    tip: 'Equities include 2× intraday buying power, with live notional, FX conversion, and commission estimates shown below.',
  },
  {
    id: 'bottom-tabs',
    target: '[data-tour="bottom-tabs"]',
    view: 'MKT',
    bottomTab: 'OPTIONS',
    placement: 'top',
    badge: 'WORKSPACE',
    title: 'Bottom Workspace — Option Chain, Positions & News',
    what: 'Manage everything tied to the active symbol and your account across five tabs: OPTION CHAIN, POSITIONS, WORKING ORDERS, EXECUTIONS, and NEWS WIRE.',
    how: 'Track live unrealized P&L and close trades in 1 click under POSITIONS, cancel pending orders in WORKING ORDERS, or scan headlines in NEWS WIRE.',
    tip: 'Click any Bid or Ask cell in OPTION CHAIN to load that option contract directly into the Order Ticket.',
  },
  {
    id: 'fn-tabs',
    target: '[data-tour="fn-tabs"]',
    view: 'MKT',
    placement: 'bottom',
    badge: 'WORKSPACES',
    title: 'Terminal Workspaces (F1 through F6)',
    what: 'Jump between all six specialized terminal screens across the top bar — plus F7 ADMIN when signed in as an administrator.',
    how: 'F1 MKT is the trading cockpit. F2 OPT opens the Options Lab. F3 PORT shows your equity curve & allocation. F4 ORD lists order history & CSV export. F5 RANK is the leaderboard, and F6 MOVE shows market movers & heatmap.',
    tip: 'Shortcuts: press Alt+1 through Alt+6 to switch workspaces instantly.',
  },
  {
    id: 'options-lab',
    target: '[data-tour="options-lab"]',
    view: 'OPT',
    placement: 'bottom-right-float',
    badge: 'OPTIONS',
    title: 'Options Lab (F2 OPT) — Calls, Puts & Payoff Lab',
    what: 'An option contract controls 100 shares (100× multiplier): a CALL gives the right to buy (bullish), while a PUT gives the right to sell (bearish) at a fixed Strike before expiration.',
    how: 'Click any Bid or Ask in the left option chain to inspect live Greeks on the right: Delta (Δ) tracks sensitivity to a $1 move, Theta (Θ) shows daily time decay, and sliders simulate payoff scenarios.',
    tip: 'Options carry strong leverage: high upside potential, though out-of-the-money contracts expire worthless at expiration.',
  },
  {
    id: 'account-area',
    target: '[data-tour="account-area"]',
    view: 'MKT',
    placement: 'bottom',
    badge: 'START',
    title: 'Register & Start Trading with $10K / €10K',
    what: 'Manage your paper trading account here and keep an eye on live Net Equity (EQ) and total percentage return from anywhere in the terminal.',
    how: 'New here? Click Register ($10K) to open a free USD or EUR account, or launch 1-Click Demo Trader in the Order Ticket. Place your first trade, monitor your equity curve on F3 PORT, and climb F5 RANK.',
    tip: 'Ready to trade? You can restart this interactive tour anytime via the TOUR button at the top right.',
  },
];

export default function TutorialOverlay({
  onClose,
  onNavigateView,
  onNavigateBottomTab,
}) {
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState(null);
  const [cardSize, setCardSize] = useState({ width: 390, height: 290 });
  const cardRef = useRef(null);

  const step = TOUR_STEPS[stepIndex];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TOUR_STEPS.length - 1;

  // Switch workspace view / tab for the active step
  useEffect(() => {
    if (step.view) {
      onNavigateView?.(step.view);
    }
    if (step.bottomTab) {
      onNavigateBottomTab?.(step.bottomTab);
    }
  }, [stepIndex, step.view, step.bottomTab, onNavigateView, onNavigateBottomTab]);

  // Measure target element bounding rect after view settles
  useEffect(() => {
    let rafId = null;
    let timerId = null;

    const measure = () => {
      if (!step.target) {
        setRect(null);
        return;
      }
      const el = document.querySelector(step.target);
      if (!el) {
        setRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setRect({
          top: r.top,
          left: r.left,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        });
      } else {
        setRect(null);
      }
    };

    rafId = requestAnimationFrame(() => {
      timerId = setTimeout(measure, 90);
    });

    const onResizeOrScroll = () => measure();
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) clearTimeout(timerId);
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [stepIndex, step.target]);

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const pad = 4;
  const gap = 12;
  const spotGap = 8;

  // Spotlight cutout box clamped inside viewport (clamp each edge, not just size)
  let spotlightStyle = null;
  if (rect) {
    const sTop = Math.max(2, rect.top - pad);
    const sLeft = Math.max(2, rect.left - pad);
    const sRight = Math.min(vw - 2, rect.right + pad);
    const sBottom = Math.min(vh - 2, rect.bottom + pad);
    spotlightStyle = {
      top: sTop,
      left: sLeft,
      width: Math.max(0, sRight - sLeft),
      height: Math.max(0, sBottom - sTop),
    };
  }

  // Determine effective card width so side placement can clear wide panels without overlap
  const defaultCardW = Math.min(390, vw - 24);
  const measuredH = Math.min(cardSize.height || 340, vh - 24);
  let effectiveCardW = defaultCardW;
  let isCompact = false;

  if (rect && spotlightStyle && step.placement !== 'center' && step.placement !== 'bottom-right-float') {
    const sTop = spotlightStyle.top;
    const sLeft = spotlightStyle.left;
    const sRight = sLeft + spotlightStyle.width;
    const sBottom = sTop + spotlightStyle.height;

    const availBelow = vh - 12 - (sBottom + spotGap);
    const availAbove = sTop - spotGap - 12;
    const availRight = vw - 12 - (sRight + spotGap);
    const availLeft = sLeft - spotGap - 12;

    const fitsFull =
      availBelow >= measuredH ||
      availAbove >= measuredH ||
      availRight >= defaultCardW ||
      availLeft >= defaultCardW;

    if (!fitsFull) {
      const bestSideW = Math.max(availRight, availLeft);
      if (bestSideW >= 260) {
        effectiveCardW = Math.floor(Math.min(defaultCardW, bestSideW));
        isCompact = effectiveCardW < 340;
      }
    }
  }

  // Measure rendered card size so clamping stays exact (re-run if width changes)
  useLayoutEffect(() => {
    if (cardRef.current) {
      const cr = cardRef.current.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0) {
        setCardSize((prev) =>
          Math.abs(prev.width - cr.width) > 2 || Math.abs(prev.height - cr.height) > 2
            ? { width: cr.width, height: cr.height }
            : prev
        );
      }
    }
  }, [stepIndex, effectiveCardW]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        if (isLast) onClose();
        else setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setStepIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isLast, onClose]);

  // Compute smart clamped card position
  const cardW = effectiveCardW;
  const cardH = measuredH;

  let left = (vw - cardW) / 2;
  let top = (vh - cardH) / 2;

  if (rect && step.placement !== 'center') {
    if (step.placement === 'bottom-right-float') {
      left = vw - cardW - 18;
      top = vh - cardH - 18;
    } else if (step.placement === 'bottom') {
      left = rect.left + rect.width / 2 - cardW / 2;
      if (rect.bottom + gap + cardH <= vh - 12) {
        top = rect.bottom + gap;
      } else if (rect.top - gap - cardH >= 12) {
        top = rect.top - gap - cardH;
      } else {
        top = vh - cardH - 16;
      }
    } else if (step.placement === 'top') {
      left = rect.left + rect.width / 2 - cardW / 2;
      if (rect.top - gap - cardH >= 12) {
        top = rect.top - gap - cardH;
      } else if (rect.bottom + gap + cardH <= vh - 12) {
        top = rect.bottom + gap;
      } else {
        top = 16;
      }
    } else if (step.placement === 'right') {
      top = rect.top + Math.min(28, rect.height * 0.15);
      if (rect.right + gap + cardW <= vw - 12) {
        left = rect.right + gap;
      } else if (rect.left - gap - cardW >= 12) {
        left = rect.left - gap - cardW;
      } else {
        left = vw - cardW - 16;
      }
    } else if (step.placement === 'left') {
      top = Math.min(rect.top, vh - cardH - 16);
      if (rect.left - gap - cardW >= 12) {
        left = rect.left - gap - cardW;
      } else if (rect.right + gap + cardW <= vw - 12) {
        left = rect.right + gap;
      } else {
        left = 16;
      }
    }
  }

  const clampX = (x) => Math.max(12, Math.min(vw - cardW - 12, x));
  const clampY = (y) => Math.max(12, Math.min(vh - cardH - 12, y));
  let clampedLeft = clampX(left);
  let clampedTop = clampY(top);

  // If the card would cover the highlighted element, try alternative spots
  // against spotlight edges and choose the one with the smallest overlap area.
  if (rect && spotlightStyle && step.placement !== 'center' && step.placement !== 'bottom-right-float') {
    const s = spotlightStyle;
    const sTop = s.top;
    const sLeft = s.left;
    const sRight = sLeft + s.width;
    const sBottom = sTop + s.height;
    const overlap = (x, y) => {
      const w = Math.min(x + cardW, sRight) - Math.max(x, sLeft);
      const h = Math.min(y + cardH, sBottom) - Math.max(y, sTop);
      return w > 0 && h > 0 ? w * h : 0;
    };
    if (overlap(clampedLeft, clampedTop) > 0) {
      const midX = sLeft + s.width / 2 - cardW / 2;
      const midY = sTop + s.height / 2 - cardH / 2;
      const candidates = [
        [clampedLeft, clampedTop],
        [midX, sBottom + spotGap],
        [midX, sTop - spotGap - cardH],
        [sRight + spotGap, midY],
        [sLeft - spotGap - cardW, midY],
        [sRight + spotGap, sTop],
        [sLeft - spotGap - cardW, sTop],
      ].map(([x, y]) => [clampX(x), clampY(y)]);
      let best = candidates[0];
      let bestArea = overlap(best[0], best[1]);
      for (const c of candidates) {
        const a = overlap(c[0], c[1]);
        if (a < bestArea) {
          best = c;
          bestArea = a;
        }
      }
      [clampedLeft, clampedTop] = best;
    }
  }

  return (
    <div
      className={`tour-backdrop ${spotlightStyle ? 'with-spotlight' : 'centered'}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Tour step ${stepIndex + 1} of ${TOUR_STEPS.length}: ${step.title}`}
    >
      {spotlightStyle && <div className="tour-spotlight" style={spotlightStyle} />}

      <div
        ref={cardRef}
        id="tutorial-overlay-card"
        className={`tour-card${isCompact ? ' tour-card-compact' : ''}`}
        style={{
          width: `${effectiveCardW}px`,
          left: `${Math.round(clampedLeft)}px`,
          top: `${Math.round(clampedTop)}px`,
        }}
      >
        <div className="panel-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <GraduationCap size={13} />
            <span>
              TOUR // STEP {stepIndex + 1} OF {TOUR_STEPS.length}
            </span>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="badge badge-cyan">{step.badge}</span>
            <button
              id="tour-close-btn"
              type="button"
              className="btn btn-xs"
              onClick={onClose}
              title="Close tour (Esc)"
            >
              <X size={12} />
            </button>
          </div>
        </div>

        <div className="tour-card-body">
          <div className="tour-progress-dots" aria-label="Tour progress">
            {TOUR_STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                className={`tour-dot ${
                  idx === stepIndex ? 'active' : idx < stepIndex ? 'done' : ''
                }`}
                onClick={() => setStepIndex(idx)}
                title={`Step ${idx + 1}: ${s.title}`}
                aria-label={`Go to step ${idx + 1}: ${s.title}`}
              />
            ))}
          </div>

          <h2 className="tour-title">{step.title}</h2>

          <div className="tour-block">
            <span className="tour-section-label text-amber">WHAT IS THIS?</span>
            <p className="tour-copy">{step.what}</p>
          </div>

          <div className="tour-block">
            <span className="tour-section-label text-cyan">HOW DOES IT WORK?</span>
            <p className="tour-copy">{step.how}</p>
          </div>

          {step.tip && (
            <div className="tour-tip-box">
              <strong className="text-amber">TIP:</strong> {step.tip}
            </div>
          )}

          <div className="tour-footer">
            <button
              id="tour-skip-btn"
              type="button"
              className="btn btn-xs"
              onClick={onClose}
            >
              Skip
            </button>

            <div style={{ display: 'flex', gap: 6 }}>
              <button
                id="tour-prev-btn"
                type="button"
                className="btn btn-xs"
                disabled={isFirst}
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft size={12} /> Prev
              </button>
              <button
                id="tour-next-btn"
                type="button"
                className="btn btn-amber btn-xs"
                onClick={() => {
                  if (isLast) onClose();
                  else setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
                }}
              >
                {isLast ? 'Finish' : 'Next'}
                {!isLast && <ChevronRight size={12} />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

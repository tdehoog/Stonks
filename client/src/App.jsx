import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, getStoredToken, setStoredToken } from './utils/api.js';
import { formatPrice } from './utils/format.js';
import TopBar from './components/TopBar.jsx';
import TickerTape from './components/TickerTape.jsx';
import WatchlistPanel from './components/WatchlistPanel.jsx';
import SecurityHeader from './components/SecurityHeader.jsx';
import PriceChart from './components/PriceChart.jsx';
import OrderBookDepth from './components/OrderBookDepth.jsx';
import OrderTicket from './components/OrderTicket.jsx';
import BottomTabsPanel from './components/BottomTabsPanel.jsx';
import OptionsLabView from './components/OptionsLabView.jsx';
import PortfolioView from './components/PortfolioView.jsx';
import OrdersBlotterView from './components/OrdersBlotterView.jsx';
import LeaderboardView from './components/LeaderboardView.jsx';
import MarketMoversView from './components/MarketMoversView.jsx';
import AdminView from './components/AdminView.jsx';
import AuthModal from './components/AuthModal.jsx';
import HelpModal from './components/HelpModal.jsx';
import TutorialOverlay from './components/TutorialOverlay.jsx';

const DEFAULT_WATCHLIST = [
  'AAPL',
  'NVDA',
  'MSFT',
  'TSLA',
  'SPY',
  'SAP.DE',
  'MC.PA',
  'AZN.L',
  'ASML.AS',
  '7203.T',
  'BTC-USD',
];

const EXTRA_BENCHMARKS = [
  '^GSPC',
  '^IXIC',
  '^FTSE',
  '^GDAXI',
  '^N225',
  'AMZN',
  'META',
  'GOOGL',
  'JPM',
  'EURUSD=X',
  'GBPUSD=X',
  'ETH-USD',
];

export default function App() {
  const [activeView, setActiveView] = useState('MKT');
  const [activeSymbol, setActiveSymbol] = useState('AAPL');
  const [bottomTab, setBottomTab] = useState('OPTIONS');
  const [watchlist, setWatchlist] = useState(DEFAULT_WATCHLIST);
  const [quotes, setQuotes] = useState({});
  const [movers, setMovers] = useState(null);
  const [fxRates, setFxRates] = useState({ EURUSD: 1.08, USDEUR: 0.926 });
  const [sseConnected, setSseConnected] = useState(false);

  const [user, setUser] = useState(null);
  const [portfolio, setPortfolio] = useState(null);
  const [orders, setOrders] = useState([]);
  const [transactions, setTransactions] = useState([]);

  const [selectedOption, setSelectedOption] = useState(null);
  const [externalLimitPrice, setExternalLimitPrice] = useState(null);
  const [authModalMode, setAuthModalMode] = useState(null);
  const [authConfig, setAuthConfig] = useState({
    allowRegistration: true,
    allowDemo: true,
    defaultStartingCash: 10000,
  });
  const [helpOpen, setHelpOpen] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [toasts, setToasts] = useState([]);

  const startTutorial = useCallback(() => {
    setHelpOpen(false);
    setAuthModalMode(null);
    setTutorialOpen(true);
  }, []);

  const commandInputRef = useRef(null);
  const notifiedOrderIdsRef = useRef(new Set());

  const addToast = useCallback((message, type = 'info') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const notifyOrderFilled = useCallback(
    (order, customMessage) => {
      if (!order) return;
      if (order.id !== undefined && order.id !== null) {
        if (notifiedOrderIdsRef.current.has(order.id)) return;
        notifiedOrderIdsRef.current.add(order.id);
        if (notifiedOrderIdsRef.current.size > 200) {
          const oldest = notifiedOrderIdsRef.current.values().next().value;
          notifiedOrderIdsRef.current.delete(oldest);
        }
      }
      const msg =
        customMessage ||
        `ORDER FILLED: ${order.side} ${order.quantity}× ${order.symbol} @ ${formatPrice(
          order.filled_price,
          order.quote_currency
        )}`;
      addToast(msg, 'success');
    },
    [addToast]
  );

  const refreshAccountData = useCallback(async () => {
    const token = getStoredToken();
    if (!token) return;
    try {
      const [pf, ordRes, txRes, wlRes] = await Promise.all([
        apiFetch('/api/trade/portfolio'),
        apiFetch('/api/trade/orders?status=ALL'),
        apiFetch('/api/trade/transactions'),
        apiFetch('/api/watchlist'),
      ]);
      setUser(pf.user);
      setPortfolio(pf);
      setOrders(ordRes.orders || []);
      setTransactions(txRes.transactions || []);
      if (wlRes?.symbols?.length) {
        setWatchlist(wlRes.symbols);
      }
    } catch (err) {
      if (
        String(err.message).includes('401') ||
        String(err.message).toLowerCase().includes('session') ||
        String(err.message).toLowerCase().includes('authentication')
      ) {
        setStoredToken('');
        setUser(null);
        setPortfolio(null);
      }
    }
  }, []);

  // Boot: restore session + load movers + fx
  useEffect(() => {
    if (getStoredToken()) {
      refreshAccountData();
    }
    apiFetch('/api/auth/config').then(setAuthConfig).catch(() => {});
    apiFetch('/api/market/movers').then(setMovers).catch(() => {});
    apiFetch('/api/market/fx').then(setFxRates).catch(() => {});

    const moversTimer = setInterval(() => {
      apiFetch('/api/market/movers').then(setMovers).catch(() => {});
    }, 60_000);
    return () => clearInterval(moversTimer);
  }, [refreshAccountData]);

  // Fetch active symbol quote immediately when changed
  useEffect(() => {
    setSelectedOption(null);
    setExternalLimitPrice(null);
    apiFetch(`/api/market/quote/${encodeURIComponent(activeSymbol)}`)
      .then((q) => {
        setQuotes((prev) => ({ ...prev, [activeSymbol]: q }));
      })
      .catch((err) => {
        addToast(err.message || `Failed to load ${activeSymbol}`, 'error');
      });
  }, [activeSymbol, addToast]);

  // Stream symbols via SSE
  const streamSymbolsKey = useMemo(() => {
    const set = new Set([activeSymbol, ...watchlist, ...EXTRA_BENCHMARKS]);
    return [...set].slice(0, 25).join(',');
  }, [activeSymbol, watchlist]);

  useEffect(() => {
    const token = getStoredToken();
    const url = `/api/market/stream?symbols=${encodeURIComponent(streamSymbolsKey)}${
      token ? `&token=${encodeURIComponent(token)}` : ''
    }`;
    const es = new EventSource(url);

    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);

    es.addEventListener('quotes', (evt) => {
      setSseConnected(true);
      try {
        const data = JSON.parse(evt.data);
        if (data?.quotes) {
          setQuotes((prev) => ({ ...prev, ...data.quotes }));
        }
      } catch {
        // ignore
      }
    });

    es.addEventListener('order_filled', (evt) => {
      try {
        const data = JSON.parse(evt.data);
        const o = data?.order;
        if (o) {
          notifyOrderFilled(o);
          refreshAccountData();
        }
      } catch {
        // ignore
      }
    });

    return () => {
      es.close();
    };
  }, [streamSymbolsKey, user?.id, notifyOrderFilled, refreshAccountData]);

  // Periodically refresh live mark-to-market portfolio P&L when logged in
  useEffect(() => {
    if (!user) return;
    const t = setInterval(() => {
      refreshAccountData();
    }, 10_000);
    return () => clearInterval(t);
  }, [user, refreshAccountData]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setAuthModalMode(null);
        setHelpOpen(false);
        setTutorialOpen(false);
        return;
      }
      const tag = document.activeElement?.tagName;
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        e.preventDefault();
        commandInputRef.current?.focus();
      }
      if (e.altKey) {
        const map = { '1': 'MKT', '2': 'OPT', '3': 'PORT', '4': 'ORD', '5': 'RANK', '6': 'MOVE' };
        if (user?.isAdmin) map['7'] = 'ADMIN';
        if (map[e.key]) {
          e.preventDefault();
          setActiveView(map[e.key]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user?.isAdmin]);

  const handleSelectSymbol = useCallback((sym) => {
    const clean = String(sym || '').trim().toUpperCase();
    if (!clean) return;
    setActiveSymbol(clean);
  }, []);

  const handleAuthSuccess = (res) => {
    setStoredToken(res.token);
    setUser(res.user);
    setPortfolio(res.portfolio);
    setAuthModalMode(null);
    addToast(`Welcome ${res.user.username}! Paper capital is active.`, 'success');
    refreshAccountData();
  };

  const handleQuickDemo = async () => {
    try {
      const res = await apiFetch('/api/auth/demo', {
        method: 'POST',
        body: JSON.stringify({ base_currency: 'USD' }),
      });
      handleAuthSuccess(res);
    } catch (err) {
      addToast(err.message || 'Failed to launch demo account', 'error');
    }
  };

  const handleLogout = () => {
    setStoredToken('');
    setUser(null);
    setPortfolio(null);
    setOrders([]);
    setTransactions([]);
    setWatchlist(DEFAULT_WATCHLIST);
    if (activeView === 'ADMIN') setActiveView('MKT');
    addToast('Signed out of terminal.', 'info');
  };

  const handleAddWatchlist = async (sym) => {
    if (user) {
      try {
        const res = await apiFetch('/api/watchlist', {
          method: 'POST',
          body: JSON.stringify({ symbol: sym }),
        });
        setWatchlist(res.symbols);
        addToast(`${sym} added to watchlist.`, 'success');
      } catch (err) {
        addToast(err.message, 'error');
      }
    } else {
      setWatchlist((prev) => (prev.includes(sym) ? prev : [...prev, sym]));
    }
  };

  const handleRemoveWatchlist = async (sym) => {
    if (user) {
      try {
        const res = await apiFetch(`/api/watchlist/${encodeURIComponent(sym)}`, {
          method: 'DELETE',
        });
        setWatchlist(res.symbols);
      } catch (err) {
        addToast(err.message, 'error');
      }
    } else {
      setWatchlist((prev) => prev.filter((s) => s !== sym));
    }
  };

  const quotesRef = useRef({});
  useEffect(() => {
    quotesRef.current = quotes;
  }, [quotes]);

  const ensureQuotes = useCallback(async (symbols = []) => {
    const missing = [...new Set(symbols.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))]
      .filter((s) => !quotesRef.current[s]);
    if (!missing.length) return;
    try {
      const res = await apiFetch(`/api/market/quotes?symbols=${encodeURIComponent(missing.slice(0, 30).join(','))}`);
      if (res?.quotes) {
        setQuotes((prev) => ({ ...prev, ...res.quotes }));
      }
    } catch {
      // ignore transient batch quote errors
    }
  }, []);

  const handleToggleWatchlist = (sym) => {
    if (watchlist.includes(sym)) handleRemoveWatchlist(sym);
    else handleAddWatchlist(sym);
  };

  const handleClosePosition = async (sym) => {
    try {
      const res = await apiFetch('/api/trade/positions/close', {
        method: 'POST',
        body: JSON.stringify({ symbol: sym }),
      });
      setPortfolio(res.portfolio);
      if (res.order) {
        notifyOrderFilled(res.order, `Position ${sym} closed at market.`);
      } else {
        addToast(`Position ${sym} closed at market.`, 'success');
      }
      refreshAccountData();
    } catch (err) {
      addToast(err.message || 'Failed to close position', 'error');
    }
  };

  const handleCancelOrder = async (orderId) => {
    try {
      await apiFetch(`/api/trade/orders/${orderId}`, { method: 'DELETE' });
      addToast(`Order #${orderId} cancelled.`, 'info');
      refreshAccountData();
    } catch (err) {
      addToast(err.message || 'Failed to cancel order', 'error');
    }
  };

  const handleResetAccount = async () => {
    try {
      const res = await apiFetch('/api/auth/reset', { method: 'POST' });
      setPortfolio(res.portfolio);
      addToast('Account reset to initial capital.', 'success');
      refreshAccountData();
    } catch (err) {
      addToast(err.message || 'Account reset failed', 'error');
    }
  };

  const handlePlaceDirectOptionOrder = async (payload) => {
    if (!user) {
      setAuthModalMode('register');
      return;
    }
    try {
      const res = await apiFetch('/api/trade/orders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPortfolio(res.portfolio);
      notifyOrderFilled(
        res.order,
        `OPTION ORDER FILLED: ${res.order.side} ${res.order.quantity}× ${res.order.symbol} @ ${formatPrice(
          res.order.filled_price,
          res.order.quote_currency
        )}`
      );
      refreshAccountData();
    } catch (err) {
      addToast(err.message || 'Option order failed', 'error');
    }
  };

  const activeQuote = quotes[activeSymbol];
  const activeStockPos = (portfolio?.positions || []).find(
    (p) => p.symbol === activeSymbol && p.asset_type === 'STOCK'
  );
  const pendingOrders = orders.filter((o) => o.status === 'PENDING');

  return (
    <div className="terminal-shell">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onSelectSymbol={handleSelectSymbol}
        onOpenAuth={setAuthModalMode}
        onOpenHelp={() => setHelpOpen(true)}
        onStartTutorial={startTutorial}
        onLogout={handleLogout}
        user={user}
        authConfig={authConfig}
        portfolioSummary={portfolio?.summary}
        sseConnected={sseConnected}
        commandInputRef={commandInputRef}
      />

      <TickerTape
        quotes={quotes}
        activeSymbol={activeSymbol}
        onSelectSymbol={(sym) => {
          handleSelectSymbol(sym);
          if (activeView !== 'MKT' && activeView !== 'OPT') setActiveView('MKT');
        }}
      />

      <main className="workspace-body">
        {activeView === 'MKT' && (
          <div className="mkt-grid">
            <WatchlistPanel
              watchlist={watchlist}
              quotes={quotes}
              movers={movers}
              activeSymbol={activeSymbol}
              onSelectSymbol={handleSelectSymbol}
              onAddWatchlist={handleAddWatchlist}
              onRemoveWatchlist={handleRemoveWatchlist}
              onEnsureQuotes={ensureQuotes}
              isAuthenticated={Boolean(user)}
            />

            <div className="center-col">
              <SecurityHeader
                symbol={activeSymbol}
                quote={activeQuote}
                inWatchlist={watchlist.includes(activeSymbol)}
                onToggleWatchlist={handleToggleWatchlist}
                onOpenOptionsLab={() => setActiveView('OPT')}
              />

              <PriceChart
                symbol={activeSymbol}
                quote={activeQuote}
                position={activeStockPos}
                pendingOrders={pendingOrders}
              />

              <BottomTabsPanel
                activeTab={bottomTab}
                onTabChange={setBottomTab}
                symbol={activeSymbol}
                user={user}
                portfolio={portfolio}
                orders={orders}
                transactions={transactions}
                selectedOption={selectedOption}
                onSelectOption={(opt) => setSelectedOption(opt)}
                onSelectSymbol={handleSelectSymbol}
                onClosePosition={handleClosePosition}
                onCancelOrder={handleCancelOrder}
              />
            </div>

            <div className="right-col">
              <OrderBookDepth
                quote={activeQuote}
                onPickPrice={(px) => setExternalLimitPrice(px)}
              />
              <OrderTicket
                symbol={activeSymbol}
                quote={activeQuote}
                fxRates={fxRates}
                user={user}
                portfolio={portfolio}
                selectedOption={selectedOption}
                externalLimitPrice={externalLimitPrice}
                onClearOption={() => setSelectedOption(null)}
                onOpenOptionsTab={() => setBottomTab('OPTIONS')}
                onOrderComplete={(pf) => {
                  setPortfolio(pf);
                  refreshAccountData();
                }}
                onOrderFilled={notifyOrderFilled}
                onOpenAuth={setAuthModalMode}
                onQuickDemo={handleQuickDemo}
                authConfig={authConfig}
                onToast={addToast}
              />
            </div>
          </div>
        )}

        {activeView === 'OPT' && (
          <OptionsLabView
            symbol={activeSymbol}
            quote={activeQuote}
            selectedOption={selectedOption}
            onSelectOption={setSelectedOption}
            onPlaceOptionOrder={handlePlaceDirectOptionOrder}
          />
        )}

        {activeView === 'PORT' && (
          <PortfolioView
            user={user}
            portfolio={portfolio}
            authConfig={authConfig}
            onSelectSymbol={(sym) => {
              handleSelectSymbol(sym);
              setActiveView('MKT');
            }}
            onClosePosition={handleClosePosition}
            onResetAccount={handleResetAccount}
            onOpenAuth={setAuthModalMode}
            onToast={addToast}
          />
        )}

        {activeView === 'ORD' && (
          <OrdersBlotterView
            user={user}
            orders={orders}
            transactions={transactions}
            onCancelOrder={handleCancelOrder}
            onSelectSymbol={(sym) => {
              handleSelectSymbol(sym);
              setActiveView('MKT');
            }}
          />
        )}

        {activeView === 'RANK' && <LeaderboardView />}

        {activeView === 'MOVE' && (
          <MarketMoversView
            movers={movers}
            quotes={quotes}
            onEnsureQuotes={ensureQuotes}
            onSelectSymbol={(sym) => {
              handleSelectSymbol(sym);
              setActiveView('MKT');
            }}
          />
        )}

        {activeView === 'ADMIN' && user?.isAdmin && (
          <AdminView
            currentUser={user}
            onAuthConfigChange={setAuthConfig}
            onRefreshAccount={refreshAccountData}
            onToast={addToast}
          />
        )}
      </main>

      {authModalMode && (
        <AuthModal
          initialMode={authModalMode}
          authConfig={authConfig}
          onClose={() => setAuthModalMode(null)}
          onSuccess={handleAuthSuccess}
        />
      )}

      {helpOpen && (
        <HelpModal
          onClose={() => setHelpOpen(false)}
          onStartTutorial={startTutorial}
        />
      )}

      {tutorialOpen && (
        <TutorialOverlay
          onClose={() => setTutorialOpen(false)}
          onNavigateView={setActiveView}
          onNavigateBottomTab={setBottomTab}
        />
      )}

      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-item ${t.type}`}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}

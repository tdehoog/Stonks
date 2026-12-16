import React, { useEffect, useRef, useState } from 'react';
import { Download, GraduationCap, HelpCircle, LogIn, LogOut, UserPlus } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatCompact, formatMoney, formatPct } from '../utils/format.js';

const BASE_VIEWS = [
  { id: 'MKT', fkey: 'F1', label: 'MKT' },
  { id: 'OPT', fkey: 'F2', label: 'OPT' },
  { id: 'PORT', fkey: 'F3', label: 'PORT' },
  { id: 'ORD', fkey: 'F4', label: 'ORD' },
  { id: 'RANK', fkey: 'F5', label: 'RANK' },
  { id: 'MOVE', fkey: 'F6', label: 'MOVE' },
];

export default function TopBar({
  activeView,
  onSelectView,
  onSelectSymbol,
  onOpenAuth,
  onOpenHelp,
  onStartTutorial,
  onLogout,
  user,
  authConfig,
  portfolioSummary,
  sseConnected,
  commandInputRef,
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [clocks, setClocks] = useState({ et: '--:--:--', ldn: '--:--:--', tyo: '--:--:--', usSession: 'PRE' });
  const [installPrompt, setInstallPrompt] = useState(null);
  const wrapRef = useRef(null);

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    const onAppInstalled = () => {
      setInstallPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const handleInstallApp = async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice?.outcome === 'accepted') {
        setInstallPrompt(null);
      }
    } catch {
      // ignore dismissed or failed prompt
    }
  };

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const etFmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/New_York',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).format(now);
      const ldnFmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/London',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(now);
      const tyoFmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Tokyo',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(now);

      const etParts = etFmt.split(':').map(Number);
      const etMins = etParts[0] * 60 + etParts[1];
      const dayEt = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        weekday: 'short',
      }).format(now);

      let usSession = 'CLOSED';
      if (dayEt !== 'Sat' && dayEt !== 'Sun') {
        if (etMins >= 570 && etMins < 960) usSession = 'US OPEN';
        else if (etMins >= 240 && etMins < 570) usSession = 'PRE-MKT';
        else if (etMins >= 960 && etMins < 1200) usSession = 'AFTER-HRS';
      }
      setClocks({ et: etFmt, ldn: ldnFmt, tyo: tyoFmt, usSession });
    };
    updateClock();
    const t = setInterval(updateClock, 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const clean = query.trim();
    if (!clean || clean.includes(' ')) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/market/search?q=${encodeURIComponent(clean)}`);
        setResults(res.results || []);
        setDropdownOpen(true);
      } catch {
        setResults([]);
      }
    }, 220);
    return () => clearTimeout(t);
  }, [query]);

  const handleCommandSubmit = (e) => {
    e.preventDefault();
    const raw = query.trim().toUpperCase();
    if (!raw) return;

    const parts = raw.split(/\s+/);
    const first = parts[0];
    const second = parts[1];

    if (first === 'HELP' || first === '?') {
      onOpenHelp();
    } else if (first === 'TOUR' || first === 'TUTORIAL') {
      onStartTutorial?.();
    } else if (
      ['MKT', 'PORT', 'ORD', 'RANK', 'MOVE', 'OPT'].includes(first) ||
      (first === 'ADMIN' && user?.isAdmin)
    ) {
      onSelectView(first);
    } else if (second && ['OPT', 'CHAIN', 'OPTIONS'].includes(second)) {
      onSelectSymbol(first);
      onSelectView('OPT');
    } else if (second && ['NEWS'].includes(second)) {
      onSelectSymbol(first);
      onSelectView('MKT');
    } else {
      onSelectSymbol(first);
      if (activeView !== 'MKT' && activeView !== 'OPT') {
        onSelectView('MKT');
      }
    }
    setQuery('');
    setDropdownOpen(false);
  };

  const baseCur = user?.baseCurrency || 'USD';
  const retPct = portfolioSummary?.totalReturnPct ?? 0;
  const views = user?.isAdmin
    ? [...BASE_VIEWS, { id: 'ADMIN', fkey: 'F7', label: 'ADMIN' }]
    : BASE_VIEWS;
  const allowRegistration = authConfig?.allowRegistration !== false;
  const startCapLabel = formatCompact(authConfig?.defaultStartingCash ?? 10000);

  return (
    <header className="topbar">
      <div
        className="brand-block"
        id="brand-home-btn"
        onClick={() => onSelectView('MKT')}
        title="STONKS Terminal — Return to Market View"
      >
        <img src="/logo.png?v=2" alt="STONKS Terminal" className="brand-logo" />
        <span>STONKS // TERM</span>
      </div>

      <form className="command-wrap" data-tour="command-bar" ref={wrapRef} onSubmit={handleCommandSubmit}>
        <span className="command-prompt">CMD&gt;</span>
        <input
          id="terminal-command-input"
          ref={commandInputRef}
          className="command-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => results.length > 0 && setDropdownOpen(true)}
          placeholder="Ticker or command (e.g. AAPL, SAP.DE, AZN.L, 7203.T, NVDA OPT)"
          autoComplete="off"
        />
        <button id="terminal-command-go" type="submit" className="command-go-btn">
          GO
        </button>

        {dropdownOpen && results.length > 0 && (
          <div className="command-dropdown">
            {results.map((item) => (
              <div
                key={item.symbol}
                className="command-item"
                onMouseDown={() => {
                  onSelectSymbol(item.symbol);
                  if (activeView !== 'MKT' && activeView !== 'OPT') onSelectView('MKT');
                  setQuery('');
                  setDropdownOpen(false);
                }}
              >
                <div>
                  <span className="command-item-sym">{item.symbol}</span>{' '}
                  <span className="text-secondary">{item.name}</span>
                </div>
                <span className="badge">{item.exchange || item.type}</span>
              </div>
            ))}
          </div>
        )}
      </form>

      <nav className="fn-tabs" data-tour="fn-tabs" aria-label="Terminal workspaces">
        {views.map((v) => (
          <button
            key={v.id}
            id={`nav-tab-${v.id}`}
            type="button"
            className={`fn-tab ${activeView === v.id ? 'active' : ''}`}
            onClick={() => onSelectView(v.id)}
          >
            <span className="fn-key">{v.fkey}</span>
            <span>{v.label}</span>
          </button>
        ))}
      </nav>

      <div className="topbar-right">
        <div className="clock-group">
          <span className="badge badge-cyan">{clocks.usSession}</span>
          <span>NYC {clocks.et}</span>
          <span>LDN {clocks.ldn}</span>
          <span>TYO {clocks.tyo}</span>
        </div>

        <div
          className={`live-badge ${sseConnected ? '' : 'offline'}`}
          title={sseConnected ? 'Real-time SSE quote stream connected' : 'Reconnecting...'}
        >
          <span className="live-dot" />
          <span>{sseConnected ? 'LIVE' : 'SYNC'}</span>
        </div>

        <div data-tour="account-area" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {user ? (
            <div className="account-pill">
              <span className="text-amber" style={{ fontWeight: 700 }}>
                {user.username}
              </span>
              {user.isAdmin && <span className="badge badge-amber">ADMIN</span>}
              <span>
                EQ:{' '}
                <strong>
                  {formatMoney(portfolioSummary?.netEquity ?? user.startingCash, baseCur)}
                </strong>
              </span>
              <span className={retPct >= 0 ? 'text-up' : 'text-down'}>
                {formatPct(retPct)}
              </span>
              <button
                id="logout-btn"
                type="button"
                className="btn btn-xs"
                onClick={onLogout}
                title="Sign Out"
              >
                <LogOut size={11} />
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                id="open-login-btn"
                type="button"
                className="btn btn-xs"
                onClick={() => onOpenAuth('login')}
              >
                <LogIn size={11} /> Sign In
              </button>
              {allowRegistration && (
                <button
                  id="open-register-btn"
                  type="button"
                  className="btn btn-amber btn-xs"
                  onClick={() => onOpenAuth('register')}
                >
                  <UserPlus size={11} /> Register (${startCapLabel})
                </button>
              )}
            </div>
          )}
        </div>

        {installPrompt && (
          <button
            id="pwa-install-btn"
            type="button"
            className="btn btn-xs"
            onClick={handleInstallApp}
            title="Install STONKS Terminal App"
          >
            <Download size={11} /> Install
          </button>
        )}

        <button
          id="start-tutorial-btn"
          type="button"
          className="btn btn-xs tour-trigger-btn"
          onClick={onStartTutorial}
          title="Start Interactive Beginner Tour (TOUR)"
        >
          <GraduationCap size={12} /> TOUR
        </button>

        <button
          id="open-help-btn"
          type="button"
          className="btn btn-xs"
          onClick={onOpenHelp}
          title="Terminal Commands & Rules"
        >
          <HelpCircle size={12} />
        </button>
      </div>
    </header>
  );
}

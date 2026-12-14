import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DollarSign,
  Download,
  KeyRound,
  Lock,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch, getStoredToken } from '../utils/api.js';
import { formatMoney, formatPct } from '../utils/format.js';

function generateRandomPassword(length = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$';
  const arr = new Uint32Array(length);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => chars[n % chars.length]).join('');
}

export default function AdminView({
  currentUser,
  onAuthConfigChange,
  onRefreshAccount,
  onToast,
}) {
  const [users, setUsers] = useState([]);
  const [settings, setSettings] = useState({
    allowRegistration: true,
    allowDemo: true,
    defaultStartingCash: 10000,
  });
  const [tlsStatus, setTlsStatus] = useState(null);
  const [marketStats, setMarketStats] = useState(null);
  const [defaultCashInput, setDefaultCashInput] = useState('10000');
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [search, setSearch] = useState('');
  const [showBenchmarks, setShowBenchmarks] = useState(false);

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [cashTarget, setCashTarget] = useState(null);
  const [passwordTarget, setPasswordTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [resetTarget, setResetTarget] = useState(null);

  // Create User Form
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newCurrency, setNewCurrency] = useState('USD');
  const [newStartingCash, setNewStartingCash] = useState('10000');
  const [newIsAdmin, setNewIsAdmin] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Cash Adjustment Form
  const [cashMode, setCashMode] = useState('ADD');
  const [cashAmount, setCashAmount] = useState('5000');
  const [adjustStartingCash, setAdjustStartingCash] = useState(true);

  // Password Reset Form
  const [resetPasswordValue, setResetPasswordValue] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, sRes, tlsRes, mRes] = await Promise.all([
        apiFetch('/api/admin/users'),
        apiFetch('/api/admin/settings'),
        apiFetch('/api/admin/tls').catch(() => null),
        apiFetch('/api/admin/market-stats').catch(() => null),
      ]);
      setUsers(uRes.users || []);
      setSettings(sRes);
      if (tlsRes) setTlsStatus(tlsRes);
      if (mRes) setMarketStats(mRes);
      setDefaultCashInput(String(sRes.defaultStartingCash ?? 10000));
      onAuthConfigChange?.(sRes);
    } catch (err) {
      onToast?.(err.message || 'Failed to load admin data', 'error');
    } finally {
      setLoading(false);
    }
  }, [onAuthConfigChange, onToast]);

  const handleDownloadCa = async () => {
    try {
      const token = getStoredToken();
      const res = await fetch('/api/admin/tls/ca', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        throw new Error('Failed to download Local CA certificate');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'stonks-local-ca.crt';
      a.click();
      URL.revokeObjectURL(url);
      onToast?.('Downloaded stonks-local-ca.crt — import as a Trusted Root CA to enable browser PWA install over LAN.', 'success');
    } catch (err) {
      onToast?.(err.message || 'CA download failed', 'error');
    }
  };

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const updateSettings = async (patch) => {
    setSavingSettings(true);
    try {
      const updated = await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSettings(updated);
      setDefaultCashInput(String(updated.defaultStartingCash));
      onAuthConfigChange?.(updated);
      onToast?.('System settings updated.', 'success');
    } catch (err) {
      onToast?.(err.message || 'Failed to update settings', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveDefaultCash = (e) => {
    e.preventDefault();
    const val = Number(defaultCashInput);
    if (!Number.isFinite(val) || val < 100 || val > 100_000_000) {
      onToast?.('Default starting capital must be between 100 and 100,000,000.', 'error');
      return;
    }
    updateSettings({ defaultStartingCash: val });
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          email: newEmail,
          password: newPassword,
          base_currency: newCurrency,
          starting_cash: newStartingCash === '' ? settings.defaultStartingCash : Number(newStartingCash),
          is_admin: newIsAdmin,
        }),
      });
      onToast?.(`User ${newUsername} created.`, 'success');
      setCreateOpen(false);
      setNewUsername('');
      setNewEmail('');
      setNewPassword('');
      setNewIsAdmin(false);
      loadAll();
    } catch (err) {
      onToast?.(err.message || 'Failed to create user', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCashSubmit = async (e) => {
    e.preventDefault();
    if (!cashTarget) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/users/${cashTarget.id}/cash`, {
        method: 'POST',
        body: JSON.stringify({
          mode: cashMode,
          amount: Number(cashAmount),
          adjust_starting_cash: adjustStartingCash,
        }),
      });
      onToast?.(`Virtual cash updated for ${cashTarget.username}.`, 'success');
      if (cashTarget.id === currentUser?.id) {
        onRefreshAccount?.();
      }
      setCashTarget(null);
      loadAll();
    } catch (err) {
      onToast?.(err.message || 'Cash adjustment failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    if (!passwordTarget) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/users/${passwordTarget.id}/password`, {
        method: 'POST',
        body: JSON.stringify({ password: resetPasswordValue }),
      });
      onToast?.(`Password updated for ${passwordTarget.username}.`, 'success');
      setPasswordTarget(null);
      setResetPasswordValue('');
    } catch (err) {
      onToast?.(err.message || 'Password reset failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleAdmin = async (u) => {
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_admin: !u.isAdmin }),
      });
      onToast?.(
        `${u.username} ${!u.isAdmin ? 'promoted to Administrator' : 'changed to Trader'}.`,
        'success'
      );
      loadAll();
    } catch (err) {
      onToast?.(err.message || 'Role update failed', 'error');
    }
  };

  const handleConfirmReset = async () => {
    if (!resetTarget) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/users/${resetTarget.id}/reset`, { method: 'POST' });
      onToast?.(`Account ${resetTarget.username} reset to initial capital.`, 'success');
      if (resetTarget.id === currentUser?.id) {
        onRefreshAccount?.();
      }
      setResetTarget(null);
      loadAll();
    } catch (err) {
      onToast?.(err.message || 'Reset failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setSubmitting(true);
    try {
      await apiFetch(`/api/admin/users/${deleteTarget.id}`, { method: 'DELETE' });
      onToast?.(`User ${deleteTarget.username} deleted.`, 'info');
      setDeleteTarget(null);
      loadAll();
    } catch (err) {
      onToast?.(err.message || 'Delete failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const traderUsers = useMemo(() => users.filter((u) => !u.isBenchmark), [users]);
  const adminCount = useMemo(() => traderUsers.filter((u) => u.isAdmin).length, [traderUsers]);
  const totalPlatformEquity = useMemo(
    () => traderUsers.reduce((acc, u) => acc + (Number(u.netEquity) || 0), 0),
    [traderUsers]
  );

  const visibleUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (!showBenchmarks && u.isBenchmark) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
      );
    });
  }, [users, search, showBenchmarks]);

  return (
    <div className="full-view" aria-label="System administration and user management">
      <div className="panel-header" style={{ border: '1px solid var(--border)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={13} /> F7 // SYSTEM ADMINISTRATION &amp; USER MANAGEMENT
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            id="admin-open-create-btn"
            type="button"
            className="btn btn-amber btn-xs"
            onClick={() => {
              setNewStartingCash(String(settings.defaultStartingCash ?? 10000));
              setNewPassword('');
              setCreateOpen(true);
            }}
          >
            <UserPlus size={11} /> CREATE USER
          </button>
          <button type="button" className="btn btn-xs" onClick={loadAll}>
            <RefreshCw size={11} /> REFRESH
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">REGISTERED TRADERS</span>
          <span className="kpi-value text-amber">{traderUsers.length}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">ADMINISTRATORS</span>
          <span className="kpi-value text-cyan">{adminCount}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">AGGREGATE EQUITY</span>
          <span className="kpi-value">{formatMoney(totalPlatformEquity, 'USD')}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">SELF-REGISTRATION</span>
          <span className={`kpi-value ${settings.allowRegistration ? 'text-up' : 'text-down'}`}>
            {settings.allowRegistration ? 'OPEN' : 'DISABLED'}
          </span>
        </div>
      </div>

      <div className="panel" style={{ border: '1px solid var(--border)' }}>
        <div className="panel-header">
          <span>SELF-HOSTING ACCESS &amp; CAPITAL SETTINGS</span>
        </div>
        <div
          style={{
            padding: '10px 12px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="field-label">SELF-REGISTRATION:</span>
            <button
              id="admin-toggle-registration-btn"
              type="button"
              disabled={savingSettings}
              className={`btn btn-xs ${settings.allowRegistration ? 'btn-buy' : 'btn-sell'}`}
              onClick={() => updateSettings({ allowRegistration: !settings.allowRegistration })}
            >
              {settings.allowRegistration ? 'ALLOWED (PUBLIC)' : 'DISABLED (ADMIN ONLY)'}
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="field-label">1-CLICK DEMO ACCOUNTS:</span>
            <button
              id="admin-toggle-demo-btn"
              type="button"
              disabled={savingSettings}
              className={`btn btn-xs ${settings.allowDemo ? 'btn-buy' : 'btn-sell'}`}
              onClick={() => updateSettings({ allowDemo: !settings.allowDemo })}
            >
              {settings.allowDemo ? 'ENABLED' : 'DISABLED'}
            </button>
          </div>

          <form
            onSubmit={handleSaveDefaultCash}
            style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}
          >
            <label className="field-label" htmlFor="admin-default-cash-input">
              DEFAULT STARTING CAPITAL:
            </label>
            <input
              id="admin-default-cash-input"
              type="number"
              min="100"
              step="100"
              className="terminal-input num"
              style={{ width: 120, padding: '3px 6px', fontSize: 11 }}
              value={defaultCashInput}
              onChange={(e) => setDefaultCashInput(e.target.value)}
            />
            <button type="submit" disabled={savingSettings} className="btn btn-amber btn-xs">
              SAVE
            </button>
          </form>

          <div
            style={{
              width: '100%',
              borderTop: '1px solid var(--border)',
              paddingTop: 8,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Lock size={12} color={tlsStatus?.httpsEnabled ? 'var(--green)' : 'var(--text-muted)'} />
              <span className="field-label">HTTPS / TLS:</span>
              <span className={`badge ${tlsStatus?.httpsEnabled ? 'badge-green' : ''}`}>
                {tlsStatus?.httpsEnabled
                  ? `HTTPS: ACTIVE (:${tlsStatus.httpsPort})`
                  : 'HTTPS: DISABLED (HTTP ONLY)'}
              </span>
              {tlsStatus?.san && tlsStatus?.httpsEnabled && (
                <span className="mono text-muted" style={{ fontSize: 10 }}>
                  SAN: {tlsStatus.san}
                </span>
              )}
            </div>

            {tlsStatus?.caAvailable && (
              <button
                id="admin-download-ca-btn"
                type="button"
                className="btn btn-xs"
                onClick={handleDownloadCa}
                title="Import this Root CA certificate in your browser/OS to trust LAN HTTPS and unlock the PWA Install button"
              >
                <Download size={11} /> DOWNLOAD LOCAL CA (.CRT)
              </button>
            )}
          </div>

          {marketStats && (
            <div
              style={{
                width: '100%',
                borderTop: '1px solid var(--border)',
                paddingTop: 8,
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 12,
                fontSize: 10.5,
              }}
              className="mono"
            >
              <span className="field-label">MARKET DATA HUB:</span>
              <span>
                SSE Clients: <strong className="text-amber">{marketStats.hub?.connectedClients ?? 0}</strong>
              </span>
              <span>
                Tracked Tickers: <strong className="text-cyan">{marketStats.hub?.trackedSymbols ?? 0}</strong>
              </span>
              <span>
                Cache Hits: <strong className="text-up">{marketStats.cacheHits ?? 0}</strong>
              </span>
              <span>
                Upstream Calls:{' '}
                <strong>
                  {(marketStats.providers?.nasdaq?.requests ?? 0) +
                    (marketStats.providers?.yahoo?.requests ?? 0)}
                </strong>
              </span>
              <span>
                Stale Fallbacks: <strong>{marketStats.staleFallbacks ?? 0}</strong>
              </span>
              {(marketStats.providers?.nasdaq?.backoffRemainingSec > 0 ||
                marketStats.providers?.yahoo?.backoffRemainingSec > 0) && (
                <span className="badge badge-red">
                  429 BACKOFF ACTIVE (NSQ {marketStats.providers?.nasdaq?.backoffRemainingSec ?? 0}s / YHO{' '}
                  {marketStats.providers?.yahoo?.backoffRemainingSec ?? 0}s)
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="panel" style={{ border: '1px solid var(--border)', flex: 1 }}>
        <div className="panel-header">
          <span>ACCOUNTS DIRECTORY ({visibleUsers.length})</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 10,
                color: 'var(--text-secondary)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={showBenchmarks}
                onChange={(e) => setShowBenchmarks(e.target.checked)}
              />
              Show Benchmarks
            </label>
            <input
              className="terminal-input"
              style={{ width: 210, padding: '2px 7px', fontSize: 11 }}
              placeholder="Filter username or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="panel-scroll">
          {loading && users.length === 0 ? (
            <div style={{ padding: 20 }} className="mono text-muted">
              LOADING USER ACCOUNTS...
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th className="left">ID</th>
                  <th className="left">TRADER</th>
                  <th className="left">EMAIL</th>
                  <th className="left">ROLE</th>
                  <th className="center">CCY</th>
                  <th>CASH</th>
                  <th>NET EQUITY</th>
                  <th>INITIAL CAP</th>
                  <th>RETURN %</th>
                  <th>POS / TRADES</th>
                  <th className="left">CREATED</th>
                  <th>ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {visibleUsers.map((u) => {
                  const isSelf = u.id === currentUser?.id;
                  return (
                    <tr
                      key={u.id}
                      style={{
                        background: isSelf ? 'rgba(255, 153, 0, 0.08)' : undefined,
                      }}
                    >
                      <td className="left text-muted">#{u.id}</td>
                      <td className="left">
                        <span className="text-amber" style={{ fontWeight: 700 }}>
                          {u.username}
                        </span>{' '}
                        {isSelf && <span className="badge badge-amber">YOU</span>}
                      </td>
                      <td className="left text-secondary">{u.email}</td>
                      <td className="left">
                        {u.isBenchmark ? (
                          <span className="badge badge-cyan">BENCHMARK</span>
                        ) : u.isAdmin ? (
                          <span className="badge badge-amber">ADMIN</span>
                        ) : (
                          <span className="badge badge-green">TRADER</span>
                        )}
                      </td>
                      <td className="center">{u.baseCurrency}</td>
                      <td className="num">{formatMoney(u.cash, u.baseCurrency)}</td>
                      <td className="num" style={{ fontWeight: 700 }}>
                        {formatMoney(u.netEquity, u.baseCurrency)}
                      </td>
                      <td className="num text-secondary">
                        {formatMoney(u.startingCash, u.baseCurrency)}
                      </td>
                      <td className={`num ${u.totalReturnPct >= 0 ? 'text-up' : 'text-down'}`}>
                        {formatPct(u.totalReturnPct)}
                      </td>
                      <td className="num">
                        {u.openPositionsCount} / {u.totalTrades}
                      </td>
                      <td className="left text-muted">{u.createdAt}</td>
                      <td>
                        {u.isBenchmark ? (
                          <span className="text-muted">System Benchmark</span>
                        ) : (
                          <div style={{ display: 'inline-flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-xs"
                              title="Adjust Virtual Cash"
                              onClick={() => {
                                setCashTarget(u);
                                setCashMode('ADD');
                                setCashAmount('5000');
                                setAdjustStartingCash(true);
                              }}
                            >
                              <DollarSign size={10} /> CASH
                            </button>
                            <button
                              type="button"
                              className="btn btn-xs"
                              title="Set or Reset Password"
                              onClick={() => {
                                setPasswordTarget(u);
                                setResetPasswordValue('');
                              }}
                            >
                              <KeyRound size={10} /> PW
                            </button>
                            <button
                              type="button"
                              className="btn btn-xs"
                              disabled={isSelf}
                              title={u.isAdmin ? 'Revoke Admin Role' : 'Grant Admin Role'}
                              onClick={() => handleToggleAdmin(u)}
                            >
                              <Shield size={10} /> {u.isAdmin ? 'DEMOTE' : 'ADMIN'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-xs"
                              title="Reset Positions & Cash"
                              onClick={() => setResetTarget(u)}
                            >
                              <RotateCcw size={10} /> RESET
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-outline btn-xs"
                              disabled={isSelf}
                              title="Delete User"
                              onClick={() => setDeleteTarget(u)}
                            >
                              <Trash2 size={10} /> DELETE
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Create User Modal */}
      {createOpen && (
        <div className="modal-backdrop" onClick={() => setCreateOpen(false)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <span>CREATE NEW TRADER ACCOUNT</span>
              <button type="button" className="btn btn-xs" onClick={() => setCreateOpen(false)}>
                <X size={12} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleCreateUser}>
              <div className="field-group">
                <label className="field-label" htmlFor="admin-create-username">
                  TRADER HANDLE
                </label>
                <input
                  id="admin-create-username"
                  className="terminal-input"
                  placeholder="e.g. DeskTrader01"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  required
                />
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="admin-create-email">
                  EMAIL ADDRESS
                </label>
                <input
                  id="admin-create-email"
                  type="email"
                  className="terminal-input"
                  placeholder="trader@example.com"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  required
                />
              </div>

              <div className="field-group">
                <div className="field-label">
                  <label htmlFor="admin-create-password">PASSWORD</label>
                  <button
                    type="button"
                    className="chip-btn"
                    onClick={() => setNewPassword(generateRandomPassword(12))}
                  >
                    Generate
                  </button>
                </div>
                <input
                  id="admin-create-password"
                  type="text"
                  className="terminal-input"
                  placeholder="Minimum 6 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="field-group">
                  <label className="field-label" htmlFor="admin-create-currency">
                    BASE CURRENCY
                  </label>
                  <select
                    id="admin-create-currency"
                    className="terminal-select"
                    value={newCurrency}
                    onChange={(e) => setNewCurrency(e.target.value)}
                  >
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                  </select>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="admin-create-cash">
                    INITIAL CAPITAL
                  </label>
                  <input
                    id="admin-create-cash"
                    type="number"
                    min="0"
                    step="100"
                    className="terminal-input num"
                    value={newStartingCash}
                    onChange={(e) => setNewStartingCash(e.target.value)}
                    required
                  />
                </div>
              </div>

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11,
                  fontFamily: 'var(--font-mono)',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={newIsAdmin}
                  onChange={(e) => setNewIsAdmin(e.target.checked)}
                />
                Grant Administrator privileges
              </label>

              <button
                id="admin-create-submit-btn"
                type="submit"
                disabled={submitting}
                className="btn btn-amber"
              >
                {submitting ? 'CREATING...' : 'CREATE ACCOUNT'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Adjust Cash Modal */}
      {cashTarget && (
        <div className="modal-backdrop" onClick={() => setCashTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <span>ADJUST VIRTUAL CASH — {cashTarget.username}</span>
              <button type="button" className="btn btn-xs" onClick={() => setCashTarget(null)}>
                <X size={12} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handleCashSubmit}>
              <div className="summary-box">
                <div className="summary-row">
                  <span className="text-muted">CURRENT CASH</span>
                  <span>{formatMoney(cashTarget.cash, cashTarget.baseCurrency)}</span>
                </div>
                <div className="summary-row">
                  <span className="text-muted">INITIAL CAPITAL</span>
                  <span>{formatMoney(cashTarget.startingCash, cashTarget.baseCurrency)}</span>
                </div>
              </div>

              <div className="segmented" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
                {['ADD', 'REMOVE', 'SET'].map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`seg-btn ${
                      cashMode === m
                        ? m === 'REMOVE'
                          ? 'sell-active'
                          : m === 'ADD'
                            ? 'buy-active'
                            : 'active'
                        : ''
                    }`}
                    onClick={() => setCashMode(m)}
                  >
                    {m === 'ADD' ? '+ ADD' : m === 'REMOVE' ? '- REMOVE' : '= SET TO'}
                  </button>
                ))}
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="admin-cash-amount-input">
                  AMOUNT ({cashTarget.baseCurrency})
                </label>
                <input
                  id="admin-cash-amount-input"
                  type="number"
                  min={cashMode === 'SET' ? '0' : '0.01'}
                  step="0.01"
                  className="terminal-input num"
                  value={cashAmount}
                  onChange={(e) => setCashAmount(e.target.value)}
                  required
                />
              </div>

              <div className="quick-alloc">
                {[1000, 5000, 10000, 50000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    className="chip-btn"
                    onClick={() => setCashAmount(String(amt))}
                  >
                    {amt.toLocaleString('en-US')}
                  </button>
                ))}
              </div>

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 10.5,
                  fontFamily: 'var(--font-mono)',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={adjustStartingCash}
                  onChange={(e) => setAdjustStartingCash(e.target.checked)}
                />
                Also adjust initial capital (keeps Return % neutral)
              </label>

              <button
                id="admin-cash-submit-btn"
                type="submit"
                disabled={submitting}
                className="btn btn-amber"
              >
                {submitting ? 'UPDATING...' : 'APPLY CASH ADJUSTMENT'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {passwordTarget && (
        <div className="modal-backdrop" onClick={() => setPasswordTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <span>RESET PASSWORD — {passwordTarget.username}</span>
              <button type="button" className="btn btn-xs" onClick={() => setPasswordTarget(null)}>
                <X size={12} />
              </button>
            </div>
            <form className="modal-body" onSubmit={handlePasswordSubmit}>
              <div className="field-group">
                <div className="field-label">
                  <label htmlFor="admin-reset-pw-input">NEW PASSWORD</label>
                  <button
                    type="button"
                    className="chip-btn"
                    onClick={() => setResetPasswordValue(generateRandomPassword(12))}
                  >
                    Generate
                  </button>
                </div>
                <input
                  id="admin-reset-pw-input"
                  type="text"
                  className="terminal-input"
                  placeholder="Minimum 6 characters"
                  value={resetPasswordValue}
                  onChange={(e) => setResetPasswordValue(e.target.value)}
                  required
                />
              </div>
              <button
                id="admin-reset-pw-submit-btn"
                type="submit"
                disabled={submitting}
                className="btn btn-amber"
              >
                {submitting ? 'SAVING...' : 'UPDATE PASSWORD'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Confirm Reset Account Modal */}
      {resetTarget && (
        <div className="modal-backdrop" onClick={() => setResetTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <span>RESET ACCOUNT — {resetTarget.username}</span>
              <button type="button" className="btn btn-xs" onClick={() => setResetTarget(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="modal-body">
              <p className="text-secondary" style={{ margin: 0 }}>
                Reset <strong className="text-amber">{resetTarget.username}</strong>? All open
                positions and working orders will be cleared and cash will return to{' '}
                <strong>{formatMoney(resetTarget.startingCash, resetTarget.baseCurrency)}</strong>.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button type="button" className="btn btn-xs" onClick={() => setResetTarget(null)}>
                  CANCEL
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  className="btn btn-sell btn-xs"
                  onClick={handleConfirmReset}
                >
                  {submitting ? 'RESETTING...' : 'CONFIRM RESET'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete User Modal */}
      {deleteTarget && (
        <div className="modal-backdrop" onClick={() => setDeleteTarget(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <span>DELETE USER — {deleteTarget.username}</span>
              <button type="button" className="btn btn-xs" onClick={() => setDeleteTarget(null)}>
                <X size={12} />
              </button>
            </div>
            <div className="modal-body">
              <p className="text-secondary" style={{ margin: 0 }}>
                Permanently delete <strong className="text-down">{deleteTarget.username}</strong> (
                {deleteTarget.email})? All positions, orders, and transaction history will be removed.
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button type="button" className="btn btn-xs" onClick={() => setDeleteTarget(null)}>
                  CANCEL
                </button>
                <button
                  id="admin-delete-confirm-btn"
                  type="button"
                  disabled={submitting}
                  className="btn btn-sell btn-xs"
                  onClick={handleConfirmDelete}
                >
                  {submitting ? 'DELETING...' : 'DELETE USER'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

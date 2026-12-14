import React, { useEffect, useState } from 'react';
import { X, Zap } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatCompact, formatMoney } from '../utils/format.js';

export default function AuthModal({ initialMode = 'register', authConfig, onClose, onSuccess }) {
  const allowRegistration = authConfig?.allowRegistration !== false;
  const allowDemo = authConfig?.allowDemo !== false;
  const defaultStartingCash = authConfig?.defaultStartingCash ?? 10000;
  const compactCap = formatCompact(defaultStartingCash);

  const [mode, setMode] = useState(
    allowRegistration ? initialMode : 'login'
  );

  useEffect(() => {
    if (!allowRegistration && mode === 'register') {
      setMode('login');
    }
  }, [allowRegistration, mode]);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [baseCurrency, setBaseCurrency] = useState('USD');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body =
        mode === 'register'
          ? { username, email, password, base_currency: baseCurrency }
          : { identifier: email || username, password };
      const res = await apiFetch(endpoint, { method: 'POST', body: JSON.stringify(body) });
      onSuccess(res);
    } catch (err) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch('/api/auth/demo', {
        method: 'POST',
        body: JSON.stringify({ base_currency: baseCurrency }),
      });
      onSuccess(res);
    } catch (err) {
      setError(err.message || 'Failed to create demo account');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" onClick={(e) => e.stopPropagation()}>
        <div className="panel-header">
          <span>STONKS // TERMINAL ACCESS</span>
          <button type="button" className="btn btn-xs" onClick={onClose}>
            <X size={12} />
          </button>
        </div>

        <div className="modal-body">
          {allowRegistration ? (
            <div className="segmented">
              <button
                id="auth-tab-register"
                type="button"
                className={`seg-btn ${mode === 'register' ? 'active' : ''}`}
                onClick={() => {
                  setMode('register');
                  setError('');
                }}
              >
                NEW ACCOUNT (${compactCap} / €{compactCap})
              </button>
              <button
                id="auth-tab-login"
                type="button"
                className={`seg-btn ${mode === 'login' ? 'active' : ''}`}
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
              >
                SIGN IN
              </button>
            </div>
          ) : (
            <div
              className="summary-box text-secondary"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              Self-registration is disabled by the administrator. Sign in with an account created by your admin.
            </div>
          )}

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {mode === 'register' && (
              <div className="field-group">
                <label className="field-label" htmlFor="auth-username">
                  TRADER HANDLE
                </label>
                <input
                  id="auth-username"
                  className="terminal-input"
                  placeholder="e.g. AlphaDesk"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>
            )}

            <div className="field-group">
              <label className="field-label" htmlFor="auth-email">
                {mode === 'register' ? 'EMAIL ADDRESS' : 'EMAIL OR TRADER HANDLE'}
              </label>
              <input
                id="auth-email"
                type={mode === 'register' ? 'email' : 'text'}
                className="terminal-input"
                placeholder="trader@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="auth-password">
                PASSWORD
              </label>
              <input
                id="auth-password"
                type="password"
                className="terminal-input"
                placeholder="Minimum 6 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            {mode === 'register' && (
              <div className="field-group">
                <span className="field-label">INITIAL CAPITAL &amp; BASE CURRENCY</span>
                <div className="segmented">
                  <button
                    id="currency-usd-btn"
                    type="button"
                    className={`seg-btn ${baseCurrency === 'USD' ? 'active' : ''}`}
                    onClick={() => setBaseCurrency('USD')}
                  >
                    {formatMoney(defaultStartingCash, 'USD', 0)} USD
                  </button>
                  <button
                    id="currency-eur-btn"
                    type="button"
                    className={`seg-btn ${baseCurrency === 'EUR' ? 'active' : ''}`}
                    onClick={() => setBaseCurrency('EUR')}
                  >
                    {formatMoney(defaultStartingCash, 'EUR', 0)} EUR
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div
                className="mono text-down"
                style={{
                  padding: '6px 8px',
                  background: 'var(--red-dim)',
                  border: '1px solid var(--red)',
                  borderRadius: 2,
                  fontSize: 11,
                }}
              >
                {error}
              </div>
            )}

            <button
              id="auth-submit-btn"
              type="submit"
              disabled={loading}
              className="btn btn-amber"
              style={{ marginTop: 4 }}
            >
              {loading
                ? 'PROCESSING...'
                : mode === 'register'
                  ? `START WITH ${formatMoney(defaultStartingCash, baseCurrency, 0)}`
                  : 'SIGN IN TO TERMINAL'}
            </button>
          </form>

          {allowDemo && (
            <div
              style={{
                borderTop: '1px solid var(--border)',
                paddingTop: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <button
                id="auth-demo-btn"
                type="button"
                disabled={loading}
                className="btn"
                onClick={handleDemo}
              >
                <Zap size={13} color="var(--cyan)" /> Instant Launch as Demo Trader ({formatMoney(defaultStartingCash, baseCurrency, 0)})
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

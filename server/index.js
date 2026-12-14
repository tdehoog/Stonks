import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { getDb } from './db.js';
import { startBackgroundJobs } from './services/backgroundJobs.js';
import { ensureTlsCertificates, getTlsConfig } from './services/tls.js';
import authRoutes from './routes/auth.js';
import marketRoutes from './routes/market.js';
import tradeRoutes from './routes/trade.js';
import watchlistRoutes from './routes/watchlist.js';
import leaderboardRoutes from './routes/leaderboard.js';
import adminRoutes from './routes/admin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_ROOT, 'client', 'dist');
const PORT = Number(process.env.PORT || 3001);

export function createApp(options = {}) {
  const tlsCfg = getTlsConfig();
  const redirectHttp =
    options.redirectHttp !== undefined
      ? Boolean(options.redirectHttp)
      : tlsCfg.enabled && tlsCfg.redirectHttp;
  const httpsPort = Number(options.httpsPort || tlsCfg.port || 3443);

  const app = express();
  app.set('trust proxy', 1);
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (redirectHttp && !req.secure && req.path !== '/api/health') {
      const hostHeader = String(req.headers.host || 'localhost').split(':')[0];
      const portSuffix = httpsPort === 443 ? '' : `:${httpsPort}`;
      return res.redirect(301, `https://${hostHeader}${portSuffix}${req.originalUrl}`);
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'stonks-terminal', time: new Date().toISOString() });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/market', marketRoutes);
  app.use('/api/trade', tradeRoutes);
  app.use('/api/watchlist', watchlistRoutes);
  app.use('/api/leaderboard', leaderboardRoutes);
  app.use('/api/admin', adminRoutes);

  if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    app.use(
      express.static(DIST_DIR, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json');
            res.setHeader('Cache-Control', 'no-cache');
          } else if (
            filePath.endsWith(`${path.sep}sw.js`) ||
            path.basename(filePath).startsWith('favicon')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    // Express 5 safe SPA fallback (avoids path-to-regexp wildcard errors)
    app.use((req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
let appInstance = null;

if (isMain) {
  // Initialize SQLite & background order/option jobs
  getDb();
  startBackgroundJobs();
  appInstance = createApp();

  http.createServer(appInstance).listen(PORT, () => {
    console.log(`STONKS // TERMINAL HTTP listening on http://localhost:${PORT}`);
  });

  const tlsCfg = getTlsConfig();
  if (tlsCfg.enabled) {
    const { cert, key, generated, caAvailable, config } = ensureTlsCertificates(tlsCfg);
    https.createServer({ cert, key }, appInstance).listen(config.port, () => {
      console.log(`STONKS // TERMINAL HTTPS listening on https://localhost:${config.port}`);
      if (generated && caAvailable) {
        console.log(
          `STONKS // TERMINAL Local CA certificate generated at ${config.caPath} (downloadable in F7: ADMIN)`
        );
      }
    });
  }
}

export default appInstance;

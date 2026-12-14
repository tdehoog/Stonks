process.env.STONKS_DB_PATH = ':memory:';
process.env.STONKS_SILENT_INIT = '1';

import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getDb, resetDbForTests } from '../db.js';
import { createApp } from '../index.js';
import { ensureTlsCertificates } from '../services/tls.js';

let server;
let tmpDir;

describe('Built-in HTTPS / TLS Certificate Management', () => {
  afterEach(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
    resetDbForTests();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = null;
    }
  });

  it('auto-generates a Local CA and SAN-signed certificate idempotently and serves valid HTTPS', async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stonks-tls-'));
    const certPath = path.join(tmpDir, 'cert.pem');
    const keyPath = path.join(tmpDir, 'key.pem');
    const caPath = path.join(tmpDir, 'ca.crt');

    const first = ensureTlsCertificates({
      enabled: true,
      certPath,
      keyPath,
      caPath,
      san: 'DNS:localhost,IP:127.0.0.1,DNS:stonks.local',
    });

    assert.equal(first.generated, true);
    assert.equal(first.caAvailable, true);
    assert.ok(fs.existsSync(caPath));
    assert.ok(fs.existsSync(certPath));
    assert.ok(fs.existsSync(keyPath));

    // Second call reuses existing certificates
    const second = ensureTlsCertificates({
      enabled: true,
      certPath,
      keyPath,
      caPath,
    });
    assert.equal(second.generated, false);
    assert.deepEqual(second.cert, first.cert);

    // Boot HTTPS server and verify TLS trust against generated Local CA
    getDb();
    const app = createApp({ redirectHttp: false });
    await new Promise((resolve) => {
      server = https.createServer({ cert: first.cert, key: first.key }, app);
      server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    const caPem = fs.readFileSync(caPath);

    const res = await new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/api/health',
          method: 'GET',
          ca: caPem,
        },
        (r) => {
          let body = '';
          r.on('data', (chunk) => {
            body += chunk;
          });
          r.on('end', () => resolve({ status: r.statusCode, body: JSON.parse(body), headers: r.headers }));
        }
      );
      req.on('error', reject);
      req.end();
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.ok(res.headers['strict-transport-security']);
  });
});

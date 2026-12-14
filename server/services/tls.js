import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '../..');

export function getTlsConfig(overrides = {}) {
  const certPath =
    overrides.certPath ||
    process.env.HTTPS_CERT_PATH ||
    path.join(PROJECT_ROOT, 'certs', 'cert.pem');
  const keyPath =
    overrides.keyPath ||
    process.env.HTTPS_KEY_PATH ||
    path.join(PROJECT_ROOT, 'certs', 'key.pem');
  const caPath =
    overrides.caPath ||
    process.env.HTTPS_CA_PATH ||
    path.join(path.dirname(certPath), 'ca.crt');

  return {
    enabled:
      overrides.enabled !== undefined
        ? Boolean(overrides.enabled)
        : process.env.HTTPS_ENABLED === 'true',
    port: Number(overrides.port || process.env.HTTPS_PORT || 3443),
    redirectHttp:
      overrides.redirectHttp !== undefined
        ? Boolean(overrides.redirectHttp)
        : process.env.HTTPS_REDIRECT_HTTP === 'true',
    certPath,
    keyPath,
    caPath,
    caKeyPath: path.join(path.dirname(caPath), 'ca.key'),
    autoSelfSigned:
      overrides.autoSelfSigned !== undefined
        ? Boolean(overrides.autoSelfSigned)
        : process.env.HTTPS_AUTO_SELF_SIGNED !== 'false',
    san: String(overrides.san || process.env.HTTPS_SAN || 'DNS:localhost,IP:127.0.0.1').trim(),
  };
}

function normalizeSanList(rawSan) {
  const entries = String(rawSan || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const normalized = new Set();
  for (const entry of entries) {
    if (/^(DNS|IP):/i.test(entry)) {
      const [prefix, val] = entry.split(':', 2);
      if (val && val.trim()) {
        normalized.add(`${prefix.toUpperCase()}:${val.trim()}`);
      }
    } else if (/^\d{1,3}(\.\d{1,3}){3}$/.test(entry) || entry.includes(':')) {
      normalized.add(`IP:${entry}`);
    } else {
      normalized.add(`DNS:${entry}`);
    }
  }

  normalized.add('DNS:localhost');
  normalized.add('IP:127.0.0.1');
  return [...normalized];
}

export function ensureTlsCertificates(overrides = {}) {
  const cfg = getTlsConfig(overrides);

  if (fs.existsSync(cfg.certPath) && fs.existsSync(cfg.keyPath)) {
    return {
      cert: fs.readFileSync(cfg.certPath),
      key: fs.readFileSync(cfg.keyPath),
      caAvailable: fs.existsSync(cfg.caPath),
      generated: false,
      config: cfg,
    };
  }

  if (!cfg.autoSelfSigned) {
    throw new Error(
      `HTTPS_ENABLED=true but certificate/key not found at ${cfg.certPath} and ${cfg.keyPath}`
    );
  }

  fs.mkdirSync(path.dirname(cfg.certPath), { recursive: true });
  fs.mkdirSync(path.dirname(cfg.keyPath), { recursive: true });
  fs.mkdirSync(path.dirname(cfg.caPath), { recursive: true });

  const sanList = normalizeSanList(cfg.san);
  const primaryDns = sanList.find((s) => s.startsWith('DNS:') && s !== 'DNS:localhost');
  const primaryHost = (primaryDns || sanList[0]).replace(/^(DNS|IP):/, '');

  const workDir = path.dirname(cfg.certPath);
  const caExtFile = path.join(workDir, '.ca-ext.tmp');
  const leafCsrFile = path.join(workDir, '.leaf-csr.tmp');
  const leafExtFile = path.join(workDir, '.leaf-ext.tmp');
  const caSrlFile = path.join(workDir, 'ca.srl');

  try {
    // 1. Generate Local Root CA if missing
    if (!fs.existsSync(cfg.caPath) || !fs.existsSync(cfg.caKeyPath)) {
      fs.writeFileSync(
        caExtFile,
        [
          '[req]',
          'distinguished_name=dn',
          'x509_extensions=v3_ca',
          'prompt=no',
          '[dn]',
          'CN=STONKS Terminal Local CA',
          'O=STONKS Terminal',
          '[v3_ca]',
          'basicConstraints=critical,CA:TRUE',
          'keyUsage=critical,keyCertSign,cRLSign',
          'subjectKeyIdentifier=hash',
        ].join('\n')
      );
      execFileSync('openssl', ['genrsa', '-out', cfg.caKeyPath, '2048'], { stdio: 'pipe' });
      fs.chmodSync(cfg.caKeyPath, 0o600);
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-new',
          '-nodes',
          '-key',
          cfg.caKeyPath,
          '-sha256',
          '-days',
          '3650',
          '-config',
          caExtFile,
          '-out',
          cfg.caPath,
        ],
        { stdio: 'pipe' }
      );
    }

    // 2. Generate leaf key + CSR signed by Local Root CA with SANs
    fs.writeFileSync(
      leafExtFile,
      [
        'basicConstraints=CA:FALSE',
        'keyUsage=digitalSignature,keyEncipherment',
        'extendedKeyUsage=serverAuth',
        `subjectAltName=${sanList.join(',')}`,
      ].join('\n')
    );

    execFileSync('openssl', ['genrsa', '-out', cfg.keyPath, '2048'], { stdio: 'pipe' });
    fs.chmodSync(cfg.keyPath, 0o600);

    execFileSync(
      'openssl',
      [
        'req',
        '-new',
        '-key',
        cfg.keyPath,
        '-subj',
        `/CN=${primaryHost}/O=STONKS Terminal`,
        '-out',
        leafCsrFile,
      ],
      { stdio: 'pipe' }
    );

    execFileSync(
      'openssl',
      [
        'x509',
        '-req',
        '-in',
        leafCsrFile,
        '-CA',
        cfg.caPath,
        '-CAkey',
        cfg.caKeyPath,
        '-CAcreateserial',
        '-out',
        cfg.certPath,
        '-days',
        '825',
        '-sha256',
        '-extfile',
        leafExtFile,
      ],
      { stdio: 'pipe' }
    );
  } finally {
    for (const f of [caExtFile, leafCsrFile, leafExtFile, caSrlFile]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore cleanup errors
      }
    }
  }

  return {
    cert: fs.readFileSync(cfg.certPath),
    key: fs.readFileSync(cfg.keyPath),
    caAvailable: fs.existsSync(cfg.caPath),
    generated: true,
    config: cfg,
  };
}

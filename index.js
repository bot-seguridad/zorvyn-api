'use strict';

/**
 * Zorvyn API — bootstrap + auto-updater
 *
 * Install once as the panel startup file:
 *   node index.js
 *
 * The updater reads latest.json from the public GitHub repository, verifies the
 * SHA-256 of the release bundle, runs tests, migrates/preserves .env, and applies
 * updates into immutable version folders and switches a permanent public proxy
 * only after the candidate backend passes its health check.
 * No GitHub token or external updater dependency required; production packages install in staged releases.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

const ROOT = __dirname;
const STORE = path.join(ROOT, '.zorvyn');
const RELEASES = path.join(STORE, 'releases');
const STATE_FILE = path.join(STORE, 'state.json');
const ENV_FILE = path.join(ROOT, '.env');

function parseEnvFile(filePath = ENV_FILE) {
  const values = {};
  if (!fs.existsSync(filePath)) return values;
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    values[match[1]] = value;
  }
  return values;
}

const fileEnv = parseEnvFile();
function setting(name, fallback) {
  return process.env[name] ?? fileEnv[name] ?? fallback;
}
function positiveInt(name, fallback, min, max) {
  const n = Number(setting(name, fallback));
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

const OWNER = String(setting('ZORVYN_REPO_OWNER', 'bot-seguridad'));
const REPO = String(setting('ZORVYN_REPO_NAME', 'zorvyn-api'));
if (!/^[A-Za-z0-9_.-]{1,100}$/.test(OWNER) || !/^[A-Za-z0-9_.-]{1,100}$/.test(REPO)) {
  throw new Error('ZORVYN_REPO_OWNER o ZORVYN_REPO_NAME inválido');
}
const MANIFEST_URL = String(setting(
  'ZORVYN_MANIFEST_URL',
  `https://raw.githubusercontent.com/${OWNER}/${REPO}/main/latest.json`
));
const UPDATE_INTERVAL_MS = positiveInt('ZORVYN_UPDATE_INTERVAL_MS', 300000, 60000, 86400000);
const HEALTH_TIMEOUT_MS = positiveInt('ZORVYN_HEALTH_TIMEOUT_MS', 20000, 3000, 120000);
const MAX_BUNDLE_BYTES = positiveInt('ZORVYN_MAX_BUNDLE_BYTES', 52428800, 1048576, 209715200);
const TEST_TIMEOUT_MS = positiveInt('ZORVYN_TEST_TIMEOUT_MS', 120000, 10000, 600000);

let activeDir = null;
let managedChild = null;
let activeBackend = null;
let proxyServer = null;
let shuttingDown = false;
let checkingUpdate = false;
let restartTimer = null;

function log(message) {
  console.log(`[Zorvyn updater] ${new Date().toISOString()} ${message}`);
}
function warn(message) {
  console.warn(`[Zorvyn updater] ${new Date().toISOString()} ${message}`);
}

function parseVersion(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  return match ? match.slice(1).map(Number) : null;
}
function compareVersions(a, b) {
  const av = parseVersion(a);
  const bv = parseVersion(b);
  if (!av || !bv) throw new Error('Versión semántica inválida');
  for (let i = 0; i < 3; i++) {
    if (av[i] > bv[i]) return 1;
    if (av[i] < bv[i]) return -1;
  }
  return 0;
}

function validateManifest(raw, owner = OWNER, repo = REPO) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Manifest JSON inválido');
  if (raw.schemaVersion !== 1 || raw.app !== 'zorvyn-api') throw new Error('Manifest incompatible');
  if (!parseVersion(raw.version)) throw new Error('Versión del manifest inválida');
  if (typeof raw.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(raw.sha256)) {
    throw new Error('SHA-256 del bundle inválido');
  }
  if (typeof raw.bundleUrl !== 'string') throw new Error('Falta bundleUrl');
  const url = new URL(raw.bundleUrl);
  const expectedPrefix = `/${owner}/${repo}/main/releases/`;
  const decodedSegments = url.pathname.split('/').map(segment => {
    try { return decodeURIComponent(segment); } catch { return '..'; }
  });
  if (url.protocol !== 'https:' || url.hostname !== 'raw.githubusercontent.com' ||
      !url.pathname.startsWith(expectedPrefix) || url.search || url.hash ||
      decodedSegments.includes('..')) {
    throw new Error('El bundle debe estar alojado en releases/ del repositorio GitHub configurado');
  }
  return {
    version: raw.version,
    sha256: raw.sha256.toLowerCase(),
    bundleUrl: url.href,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : ''
  };
}

function validateManifestUrl(value) {
  const url = new URL(value);
  const expected = `/${OWNER}/${REPO}/main/latest.json`;
  if (url.protocol !== 'https:' || url.hostname !== 'raw.githubusercontent.com' || url.pathname !== expected || url.search || url.hash) {
    throw new Error('ZORVYN_MANIFEST_URL debe apuntar a latest.json del repositorio GitHub configurado');
  }
  return url.href;
}

function readVersionFromDir(dir) {
  const serverFile = path.join(dir, 'server.js');
  if (!fs.existsSync(serverFile)) return null;
  const source = fs.readFileSync(serverFile, 'utf8');
  const match = source.match(/\bconst\s+VERSION\s*=\s*['"]([^'"]+)['"]/);
  return match?.[1] || null;
}

function loadState() {
  try {
    const state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (typeof state.activeDir !== 'string' || !parseVersion(state.version)) return null;
    const resolved = path.resolve(ROOT, state.activeDir);
    const releaseRoot = path.resolve(RELEASES) + path.sep;
    const isRoot = resolved === path.resolve(ROOT);
    const isRelease = resolved.startsWith(releaseRoot);
    if ((!isRoot && !isRelease) || !fs.existsSync(path.join(resolved, 'server.js'))) return null;
    return { dir: resolved, version: readVersionFromDir(resolved) || state.version };
  } catch {
    return null;
  }
}

function writeState(dir, version) {
  fs.mkdirSync(STORE, { recursive: true });
  const relative = path.relative(ROOT, dir) || '.';
  const temp = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({
    activeDir: relative,
    version,
    updatedAt: new Date().toISOString()
  }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temp, STATE_FILE);
}

function serverPort() {
  const raw = process.env.PORT ?? fileEnv.PORT ?? process.env.SERVER_PORT ?? fileEnv.SERVER_PORT ?? '3000';
  const port = Number(raw);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 3000;
}

function freeLocalPort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function removeHopByHopHeaders(headers) {
  const clean = { ...headers };
  const connectionTokens = String(clean.connection || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);
  for (const name of [...connectionTokens, 'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'proxy-connection']) {
    delete clean[name];
  }
  return clean;
}

// Proxy permanente: conserva el puerto público mientras cambia el backend activo.
function createProxyServer(getBackend) {
  const proxy = http.createServer((req, res) => {
    const backend = getBackend();
    if (!backend || !backend.port) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '2' });
      res.end(JSON.stringify({ status: false, service: 'Zorvyn API', message: 'Servidor iniciando; vuelve a intentar' }));
      return;
    }
    backend.inFlight = (backend.inFlight || 0) + 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      backend.inFlight = Math.max(0, (backend.inFlight || 1) - 1);
    };
    res.once('finish', release);
    res.once('close', release);
    const headers = removeHopByHopHeaders(req.headers);
    headers.host = `127.0.0.1:${backend.port}`;
    headers['x-zorvyn-client-ip'] = req.socket.remoteAddress || 'unknown';
    const upstream = http.request({
      hostname: '127.0.0.1',
      port: backend.port,
      method: req.method,
      path: req.url,
      headers,
      agent: false,
    }, upstreamResponse => {
      const responseHeaders = removeHopByHopHeaders(upstreamResponse.headers);
      res.writeHead(upstreamResponse.statusCode || 502, responseHeaders);
      upstreamResponse.pipe(res);
    });
    upstream.on('error', () => {
      release();
      if (!res.headersSent && !res.destroyed) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ status: false, service: 'Zorvyn API', message: 'No se pudo conectar con el servidor' }));
      } else if (!res.destroyed) res.destroy();
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => { if (!res.writableEnded) upstream.destroy(); });
    req.pipe(upstream);
  });
  proxy.headersTimeout = 15000;
  proxy.requestTimeout = 0;
  proxy.keepAliveTimeout = 65000;
  return proxy;
}

function startProxy() {
  return new Promise((resolve, reject) => {
    proxyServer = createProxyServer(() => activeBackend);
    proxyServer.once('error', reject);
    proxyServer.listen(serverPort(), '0.0.0.0', () => {
      log(`Proxy público escuchando en puerto ${serverPort()}`);
      resolve(proxyServer);
    });
  });
}

function closeProxy() {
  if (!proxyServer || !proxyServer.listening) return Promise.resolve();
  const current = proxyServer;
  proxyServer = null;
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      current.closeAllConnections?.();
      resolve();
    }, 120000);
    timer.unref();
    current.close(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function activateBackend(record) {
  const previous = activeBackend;
  activeBackend = record;
  managedChild = record;
  return previous;
}

function updateRootBootstrap(dir) {
  const source = path.join(dir, 'index.js');
  if (!fs.existsSync(source)) throw new Error('La versión nueva no incluye index.js');
  const destination = path.join(ROOT, 'index.js');
  const temporary = path.join(ROOT, `.index.js.${process.pid}.tmp`);
  fs.copyFileSync(source, temporary);
  try { fs.chmodSync(temporary, fs.statSync(source).mode & 0o777); } catch {}
  fs.renameSync(temporary, destination);
}

async function fetchBytes(url, maxBytes, timeoutMs = 60000) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Zorvyn-API-Updater/1.0', 'Accept': '*/*' },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error'
  });
  if (!response.ok) throw new Error(`GitHub respondió HTTP ${response.status}`);
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error('El archivo supera el tamaño máximo permitido');
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('El archivo supera el tamaño máximo permitido');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

async function fetchManifest() {
  const url = validateManifestUrl(MANIFEST_URL);
  const bytes = await fetchBytes(url, 131072, 15000);
  let raw;
  try { raw = JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error('latest.json no contiene JSON válido'); }
  return validateManifest(raw);
}

function validateArchive(archivePath) {
  let listing;
  try {
    listing = execFileSync('tar', ['-tzf', archivePath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error('No se pudo leer el paquete tar.gz (se necesita tar en el servidor)');
  }
  const entries = listing.split(/\r?\n/).filter(Boolean);
  if (!entries.length) throw new Error('El paquete está vacío');
  for (const entry of entries) {
    const normalized = entry.replace(/^\.\//, '').replace(/\/$/, '');
    if (normalized === '' && entry === './') continue;
    if (!normalized || normalized.startsWith('/') || normalized.includes('\\') ||
        normalized.split('/').some(part => part === '..')) {
      throw new Error('El paquete contiene una ruta no permitida');
    }
  }
  let verbose;
  try {
    verbose = execFileSync('tar', ['-tvzf', archivePath], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error('No se pudo inspeccionar el paquete');
  }
  for (const line of verbose.split(/\r?\n/).filter(Boolean)) {
    const type = line[0];
    if (type !== '-' && type !== 'd') throw new Error('El paquete contiene enlaces o tipos de archivo no permitidos');
  }
}

function findEnvSource(preferredDir = null, rootDir = ROOT, releasesDir = RELEASES) {
  const candidates = [];
  if (preferredDir) candidates.push(path.join(preferredDir, '.env'));
  if (fs.existsSync(releasesDir)) {
    const releaseDirs = fs.readdirSync(releasesDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .sort((a, b) => {
        try { return compareVersions(b, a); } catch { return b.localeCompare(a); }
      });
    for (const name of releaseDirs) candidates.push(path.join(releasesDir, name, '.env'));
  }
  candidates.push(path.join(rootDir, '.env'));
  return candidates.find(file => fs.existsSync(file) && fs.statSync(file).isFile()) || null;
}

function ensureRootEnv(preferredDir = null, rootDir = ROOT, releasesDir = RELEASES) {
  const rootEnv = path.join(rootDir, '.env');
  if (fs.existsSync(rootEnv)) return rootEnv;
  const source = findEnvSource(preferredDir, rootDir, releasesDir);
  if (!source || path.resolve(source) === path.resolve(rootEnv)) return null;
  fs.mkdirSync(rootDir, { recursive: true });
  fs.copyFileSync(source, rootEnv);
  try { fs.chmodSync(rootEnv, 0o600); } catch {}
  log('Configuración .env recuperada de la instalación anterior y guardada en la raíz');
  return rootEnv;
}

function copyRootEnv(targetDir) {
  ensureRootEnv(targetDir);
  if (!fs.existsSync(ENV_FILE)) return;
  const destination = path.join(targetDir, '.env');
  if (path.resolve(ENV_FILE) !== path.resolve(destination)) {
    fs.copyFileSync(ENV_FILE, destination);
  }
  try { fs.chmodSync(destination, 0o600); } catch {}
}

function walkRegularFiles(dir, relative = '') {
  const result = [];
  for (const entry of fs.readdirSync(path.join(dir, relative || '.'), { withFileTypes: true })) {
    const rel = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isSymbolicLink()) throw new Error('La actualización contiene un enlace simbólico no permitido');
    if (entry.isDirectory()) result.push(...walkRegularFiles(dir, rel));
    else if (entry.isFile()) result.push(rel);
    else throw new Error('La actualización contiene un tipo de archivo no permitido');
  }
  return result;
}

function applyStagedRelease(stagingDir, targetDir, storeDir = STORE, rootDir = ROOT) {
  const backupDir = path.join(storeDir, 'rollback-' + Date.now() + '-' + process.pid);
  const changed = [];
  const created = [];
  const bootstrapPath = path.join(rootDir, 'index.js');
  const stagedBootstrap = path.join(stagingDir, 'index.js');
  let bootstrapChanged = false;
  fs.mkdirSync(backupDir, { recursive: true });

  const copyOne = (relative, source, destination) => {
    if (relative === '.env' || relative === '.zorvyn' || relative.startsWith('.zorvyn/') ||
        relative === 'node_modules' || relative.startsWith('node_modules/')) return;
    const stat = fs.existsSync(destination) ? fs.lstatSync(destination) : null;
    if (stat && stat.isSymbolicLink()) throw new Error('Se rechazó un destino simbólico: ' + relative);
    if (stat && !stat.isFile()) throw new Error('No se puede reemplazar un directorio por un archivo: ' + relative);
    if (stat) {
      const backup = path.join(backupDir, relative);
      fs.mkdirSync(path.dirname(backup), { recursive: true });
      fs.copyFileSync(destination, backup);
      try { fs.chmodSync(backup, stat.mode & 0o777); } catch {}
      changed.push(relative);
    } else {
      created.push(relative);
    }
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
    try { fs.chmodSync(destination, fs.statSync(source).mode & 0o777); } catch {}
  };

  try {
    for (const relative of walkRegularFiles(stagingDir)) {
      copyOne(relative, path.join(stagingDir, relative), path.join(targetDir, relative));
    }
    // index.js is also the panel's bootstrap at the server root. Keep it updated
    // even when the application itself lives in .zorvyn/releases/<legacy-folder>.
    if (path.resolve(targetDir) !== path.resolve(rootDir) && fs.existsSync(stagedBootstrap)) {
      const backup = path.join(backupDir, '__root_bootstrap_index.js');
      if (fs.existsSync(bootstrapPath)) {
        fs.copyFileSync(bootstrapPath, backup);
        bootstrapChanged = true;
      }
      fs.copyFileSync(stagedBootstrap, bootstrapPath);
      try { fs.chmodSync(bootstrapPath, fs.statSync(stagedBootstrap).mode & 0o777); } catch {}
    }
    return { backupDir, changed, created, bootstrapChanged, bootstrapPath };
  } catch (error) {
    rollbackStagedRelease({ backupDir, changed, created, bootstrapChanged, bootstrapPath }, targetDir);
    throw error;
  }
}

function rollbackStagedRelease(transaction, targetDir) {
  if (!transaction) return;
  for (const relative of [...transaction.created].reverse()) {
    fs.rmSync(path.join(targetDir, relative), { force: true });
  }
  for (const relative of [...transaction.changed].reverse()) {
    const backup = path.join(transaction.backupDir, relative);
    const destination = path.join(targetDir, relative);
    if (fs.existsSync(backup)) {
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(backup, destination);
    }
  }
  if (transaction.bootstrapChanged) {
    const backup = path.join(transaction.backupDir, '__root_bootstrap_index.js');
    if (fs.existsSync(backup)) fs.copyFileSync(backup, transaction.bootstrapPath);
  }
  fs.rmSync(transaction.backupDir, { recursive: true, force: true });
}

function commitStagedRelease(transaction) {
  if (transaction && transaction.backupDir) fs.rmSync(transaction.backupDir, { recursive: true, force: true });
}

function runProjectTests(dir) {
  const testsDir = path.join(dir, 'tests');
  if (!fs.existsSync(testsDir)) throw new Error('La versión descargada no incluye tests/');
  const files = fs.readdirSync(testsDir)
    .filter(name => name.endsWith('.test.js'))
    .sort()
    .map(name => path.join('tests', name));
  if (!files.length) throw new Error('No se encontraron pruebas para validar la actualización');
  const result = spawnSync(process.execPath, ['--test', ...files], {
    cwd: dir,
    env: { ...process.env, PORT: '0', STREAM_TEST_LOOPBACK: 'true' },
    encoding: 'utf8',
    timeout: TEST_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024
  });
  if (result.error || result.status !== 0) {
    throw new Error('Las pruebas automáticas fallaron; se conserva la versión anterior');
  }
}

function installProductionDependencies(dir) {
  const packagePath = path.join(dir, 'package.json');
  if (!fs.existsSync(packagePath)) return;
  const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  if (!pkg.dependencies || Object.keys(pkg.dependencies).length === 0) return;

  const hasLock = fs.existsSync(path.join(dir, 'package-lock.json'));
  const args = hasLock
    ? ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund']
    : ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'];
  const result = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    cwd: dir,
    encoding: 'utf8',
    timeout: 180000,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, NODE_ENV: 'production' }
  });
  if (result.error || result.status !== 0) {
    throw new Error('No se pudieron instalar las dependencias de la versión candidata; se conserva la versión anterior');
  }
}

async function installRelease(manifest, updateTargetDir = null) {
  fs.mkdirSync(RELEASES, { recursive: true });
  const releaseDir = path.join(RELEASES, manifest.version);
  const stagingDir = path.join(STORE, `staging-${manifest.version}-${process.pid}`);
  const archivePath = path.join(STORE, `bundle-${manifest.version}-${process.pid}.tar.gz`);
  fs.rmSync(stagingDir, { recursive: true, force: true });
  fs.rmSync(archivePath, { force: true });
  fs.mkdirSync(stagingDir, { recursive: true });

  try {
    log(`Descargando versión ${manifest.version} desde GitHub`);
    const bytes = await fetchBytes(manifest.bundleUrl, MAX_BUNDLE_BYTES, 120000);
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    if (digest !== manifest.sha256) throw new Error('El SHA-256 no coincide; actualización rechazada');
    fs.writeFileSync(archivePath, bytes, { mode: 0o600 });
    validateArchive(archivePath);
    execFileSync('tar', [
      '-xzf', archivePath, '-C', stagingDir,
      '--no-same-owner', '--no-same-permissions'
    ], { stdio: 'ignore' });

    if (!fs.existsSync(path.join(stagingDir, 'server.js')) ||
        !fs.existsSync(path.join(stagingDir, 'package.json')) ||
        !fs.existsSync(path.join(stagingDir, 'public', 'index.html'))) {
      throw new Error('El paquete descargado no tiene la estructura de Zorvyn API');
    }
    const codeVersion = readVersionFromDir(stagingDir);
    if (codeVersion !== manifest.version) throw new Error('La versión del código no coincide con latest.json');
    const pkg = JSON.parse(fs.readFileSync(path.join(stagingDir, 'package.json'), 'utf8'));
    if (pkg.version !== manifest.version) throw new Error('La versión de package.json no coincide con latest.json');

    ensureRootEnv(updateTargetDir || activeDir);
    copyRootEnv(stagingDir);
    installProductionDependencies(stagingDir);
    runProjectTests(stagingDir);

    if (updateTargetDir) {
      log(`Versión ${manifest.version} descargada, verificada y probada; lista para aplicar sobre la instalación existente`);
      return stagingDir;
    }

    fs.rmSync(releaseDir, { recursive: true, force: true });
    fs.renameSync(stagingDir, releaseDir);
    log(`Versión ${manifest.version} descargada, verificada y probada`);
    return releaseDir;
  } catch (error) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    throw error;
  } finally {
    fs.rmSync(archivePath, { force: true });
  }
}

async function waitForHealth(child, timeoutMs, port, expectedVersion = null) {
  const url = `http://127.0.0.1:${port}/health`;
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (child.exitCode !== null || child.signalCode !== null) return false;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1200) });
      if (response.ok) {
        const body = await response.json().catch(() => null);
        if (body?.status === true && (!expectedVersion || body.version === expectedVersion)) return true;
      }
    } catch {}
    await delay(250);
  }
  return false;
}

async function startServer(dir, { activate = true, expectedVersion = null } = {}) {
  const entry = path.join(dir, 'server.js');
  if (!fs.existsSync(entry)) throw new Error('No existe server.js en la versión activa');
  const port = await freeLocalPort();
  const proc = spawn(process.execPath, [entry], {
    cwd: dir,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', ZORVYN_INTERNAL_BACKEND: 'true' },
    stdio: 'inherit'
  });
  const record = { proc, intentional: false, port, dir, inFlight: 0 };
  proc.once('error', error => {
    record.startError = error;
    if (activeBackend === record) {
      activeBackend = null;
      if (managedChild === record) managedChild = null;
      if (!shuttingDown) scheduleRestart();
    }
  });
  proc.once('exit', (code, signal) => {
    if (activeBackend === record) {
      activeBackend = null;
      if (managedChild === record) managedChild = null;
      if (!record.intentional && !shuttingDown) {
        warn(`El servidor terminó (código ${code ?? 'n/a'}, señal ${signal ?? 'n/a'}); se intentará recuperar detrás del proxy`);
        scheduleRestart();
      }
    }
  });

  const healthy = await waitForHealth(proc, HEALTH_TIMEOUT_MS, port, expectedVersion);
  if (!healthy) {
    record.intentional = true;
    try { proc.kill('SIGTERM'); } catch {}
    await delay(500);
    if (proc.exitCode === null && proc.signalCode === null) {
      try { proc.kill('SIGKILL'); } catch {}
    }
    throw record.startError || new Error('Zorvyn no respondió correctamente en /health');
  }
  if (activate) activateBackend(record);
  return record;
}
async function stopRecord(record, timeoutMs = 120000) {
  if (!record) return;
  record.intentional = true;
  if (activeBackend === record) activeBackend = null;
  if (managedChild === record) managedChild = null;
  const proc = record.proc;
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const deadline = Date.now() + timeoutMs;
  // No retirar el backend viejo mientras haya peticiones del proxy que todavía
  // lo estén usando; incluye streams y descargas que ya estaban en curso.
  while ((record.inFlight || 0) > 0 && Date.now() < deadline) await delay(100);
  await new Promise(resolve => {
    const remaining = Math.max(1000, deadline - Date.now());
    const timer = setTimeout(resolve, remaining);
    proc.once('exit', () => { clearTimeout(timer); resolve(); });
    try { proc.kill('SIGTERM'); } catch { clearTimeout(timer); resolve(); }
  });
  if (proc.exitCode === null && proc.signalCode === null) {
    try { proc.kill('SIGKILL'); } catch {}
  }
}

async function stopServer() {
  const record = managedChild;
  await stopRecord(record);
}

function scheduleRestart() {
  if (restartTimer || shuttingDown) return;
  restartTimer = setTimeout(async () => {
    restartTimer = null;
    if (shuttingDown || managedChild) return;
    try {
      await startServer(activeDir);
      log('Servidor reiniciado');
    } catch {
      warn('No se pudo reiniciar el servidor; se volverá a intentar');
      scheduleRestart();
    }
  }, 5000);
}

async function checkForUpdates() {
  if (checkingUpdate || shuttingDown) return;
  checkingUpdate = true;
  let candidateDir = null;
  let candidateRecord = null;
  try {
    const manifest = await fetchManifest();
    const currentVersion = readVersionFromDir(activeDir);
    if (!currentVersion) throw new Error('No se pudo identificar la versión instalada');
    if (compareVersions(manifest.version, currentVersion) <= 0) return;

    log(`Nueva versión detectada: ${currentVersion} → ${manifest.version}; se prepara en paralelo sin detener la web`);
    candidateDir = await installRelease(manifest);
    const oldDir = activeDir;
    const oldVersion = currentVersion;
    const oldRecord = managedChild;

    // La versión anterior sigue recibiendo tráfico mientras se inicia y verifica la nueva.
    candidateRecord = await startServer(candidateDir, { activate: false, expectedVersion: manifest.version });
    activateBackend(candidateRecord);
    activeDir = candidateDir;
    try {
      writeState(candidateDir, manifest.version);
      updateRootBootstrap(candidateDir);
    } catch (error) {
      activateBackend(oldRecord);
      activeDir = oldDir;
      writeState(oldDir, oldVersion);
      await stopRecord(candidateRecord);
      candidateRecord = null;
      throw error;
    }

    log(`Cambio de versión completado: ${oldVersion} → ${manifest.version}; la web nunca dejó de escuchar`);
    candidateDir = null; // La versión activa se conserva para el próximo arranque/rollback.
    await stopRecord(oldRecord);
  } catch (error) {
    if (candidateRecord && activeBackend !== candidateRecord) await stopRecord(candidateRecord);
    if (candidateDir && activeDir !== candidateDir) fs.rmSync(candidateDir, { recursive: true, force: true });
    warn('No se pudo actualizar; la versión que estaba activa sigue atendiendo: ' + error.message);
  } finally {
    checkingUpdate = false;
  }
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`Recibida señal ${signal}; cerrando ordenadamente`);
  if (restartTimer) clearTimeout(restartTimer);
  // Deja de aceptar conexiones nuevas y da tiempo a terminar las solicitudes activas.
  await closeProxy();
  await stopServer();
  process.exit(0);
}

async function main() {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (!Number.isInteger(nodeMajor) || nodeMajor < 22) {
    throw new Error('Se requiere Node.js 22 o superior');
  }
  fs.mkdirSync(STORE, { recursive: true });
  fs.mkdirSync(RELEASES, { recursive: true });

  const saved = loadState();
  if (saved) activeDir = saved.dir;
  else if (fs.existsSync(path.join(ROOT, 'server.js'))) activeDir = ROOT;

  if (!activeDir) {
    const manifest = await fetchManifest();
    activeDir = await installRelease(manifest);
    writeState(activeDir, manifest.version);
  } else {
    // Recover .env from the active or previous release into the permanent root
    // before starting the child, then mirror it into the active app directory.
    ensureRootEnv(activeDir);
    Object.assign(fileEnv, parseEnvFile(ENV_FILE));
    copyRootEnv(activeDir);
  }

  const activeVersion = readVersionFromDir(activeDir);
  if (!activeVersion) throw new Error('No se pudo detectar la versión local de Zorvyn');
  // El puerto público queda fijo en este proceso; las versiones corren en puertos
  // privados distintos y se intercambian sin cerrar el listener público.
  await startProxy();
  await startServer(activeDir, { activate: true, expectedVersion: activeVersion });
  log(`Supervisor activo | versión ${activeVersion} | proxy permanente | revisión GitHub cada ${Math.round(UPDATE_INTERVAL_MS / 60000)} min`);

  const poll = async () => {
    if (shuttingDown) return;
    await checkForUpdates();
    if (!shuttingDown) setTimeout(poll, UPDATE_INTERVAL_MS);
  };
  setTimeout(poll, 10000);
}

if (require.main === module) {
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
  process.on('SIGINT', () => { void shutdown('SIGINT'); });
  main().catch(error => {
    warn(`No se pudo iniciar: ${error.message}`);
    process.exit(1);
  });
}

module.exports = {
  compareVersions,
  parseVersion,
  parseEnvFile,
  validateManifest,
  validateManifestUrl,
  readVersionFromDir,
  validateArchive,
  findEnvSource,
  ensureRootEnv,
  applyStagedRelease,
  rollbackStagedRelease,
  commitStagedRelease,
  createProxyServer,
  removeHopByHopHeaders
};

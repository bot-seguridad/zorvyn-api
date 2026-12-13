'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const {
  compareVersions,
  parseVersion,
  parseEnvFile,
  validateManifest,
  validateManifestUrl,
  validateArchive,
  findEnvSource,
  ensureRootEnv,
  applyStagedRelease,
  rollbackStagedRelease,
  commitStagedRelease,
  createProxyServer
} = require('../index.js');

test('versiones semánticas: valida y compara correctamente', () => {
  assert.deepEqual(parseVersion('1.8.1'), [1, 8, 1]);
  assert.deepEqual(parseVersion('v2.0.0'), [2, 0, 0]);
  assert.equal(parseVersion('1.8'), null);
  assert.equal(compareVersions('1.8.1', '1.8.0'), 1);
  assert.equal(compareVersions('1.8.1', '1.8.1'), 0);
  assert.equal(compareVersions('1.7.9', '1.8.0'), -1);
});

test('parser .env: respeta comillas y comentarios', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvyn-env-test-'));
  const file = path.join(dir, '.env');
  try {
    fs.writeFileSync(file, [
      '# comentario',
      'PORT=3030',
      'BRAND_NAME="Zorvyn API"',
      "WHATSAPP_TEXT='Hola mundo'",
      'LOG_LEVEL=errors # trailing comment',
      'INVALID LINE'
    ].join('\n'));
    const parsed = parseEnvFile(file);
    assert.equal(parsed.PORT, '3030');
    assert.equal(parsed.BRAND_NAME, 'Zorvyn API');
    assert.equal(parsed.WHATSAPP_TEXT, 'Hola mundo');
    assert.equal(parsed.LOG_LEVEL, 'errors');
    assert.equal(parsed.INVALID, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('manifest: acepta solamente bundle HTTPS del repositorio configurado', () => {
  const good = {
    schemaVersion: 1,
    app: 'zorvyn-api',
    version: '1.8.1',
    sha256: 'a'.repeat(64),
    bundleUrl: 'https://raw.githubusercontent.com/bot-seguridad/zorvyn-api/main/releases/zorvyn-api-v1.8.1.tar.gz',
    notes: 'Parche de logs'
  };
  assert.equal(validateManifest(good).version, '1.8.1');
  assert.equal(
    validateManifestUrl('https://raw.githubusercontent.com/bot-seguridad/zorvyn-api/main/latest.json'),
    'https://raw.githubusercontent.com/bot-seguridad/zorvyn-api/main/latest.json'
  );
  assert.throws(() => validateManifest({ ...good, bundleUrl: 'http://example.com/app.tar.gz' }));
  assert.throws(() => validateManifest({ ...good, bundleUrl: 'https://evil.example/app.tar.gz' }));
  assert.throws(() => validateManifest({ ...good, sha256: 'no-es-un-hash' }));
  assert.throws(() => validateManifest({ ...good, version: 'latest' }));
  assert.throws(() => validateManifestUrl('https://example.com/latest.json'));
});

test('paquete tar.gz: acepta archivos normales y rechaza enlaces simbólicos', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvyn-tar-test-'));
  try {
    const payload = path.join(dir, 'payload');
    fs.mkdirSync(payload);
    fs.writeFileSync(path.join(payload, 'server.js'), 'console.log("ok")');
    const safeArchive = path.join(dir, 'safe.tar.gz');
    execFileSync('tar', ['-czf', safeArchive, '-C', payload, '.']);
    assert.doesNotThrow(() => validateArchive(safeArchive));

    fs.symlinkSync('/etc/passwd', path.join(payload, 'bad-link'));
    const unsafeArchive = path.join(dir, 'unsafe.tar.gz');
    execFileSync('tar', ['-czf', unsafeArchive, '-C', payload, '.']);
    assert.throws(() => validateArchive(unsafeArchive), /enlaces|rutas/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('migración .env: recupera la configuración de una versión anterior a la raíz', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvyn-env-migrate-'));
  const releases = path.join(root, '.zorvyn', 'releases');
  const active = path.join(releases, '1.8.2');
  const previous = path.join(releases, '1.8.1');
  try {
    fs.mkdirSync(active, { recursive: true });
    fs.mkdirSync(previous, { recursive: true });
    fs.writeFileSync(path.join(previous, '.env'), 'API_KEY=clave-local-segura\nPORT=3030\n');
    assert.equal(findEnvSource(active, root, releases), path.join(previous, '.env'));
    assert.equal(ensureRootEnv(active, root, releases), path.join(root, '.env'));
    assert.equal(fs.readFileSync(path.join(root, '.env'), 'utf8'), 'API_KEY=clave-local-segura\nPORT=3030\n');
    assert.equal((fs.statSync(path.join(root, '.env')).mode & 0o777), 0o600);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('actualización in-place: reemplaza archivos sin crear otra versión y conserva .env/datos locales', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvyn-in-place-'));
  const target = path.join(root, '.zorvyn', 'releases', '1.8.2');
  const staging = path.join(root, '.zorvyn', 'staging-1.8.3');
  const store = path.join(root, '.zorvyn');
  try {
    fs.mkdirSync(target, { recursive: true });
    fs.mkdirSync(path.join(staging, 'public'), { recursive: true });
    fs.writeFileSync(path.join(target, 'server.js'), 'old server');
    fs.writeFileSync(path.join(target, '.env'), 'API_KEY=mi-clave\n');
    fs.writeFileSync(path.join(target, 'custom-data.json'), '{"custom":true}');
    fs.writeFileSync(path.join(root, 'index.js'), 'old bootstrap');
    fs.writeFileSync(path.join(staging, 'server.js'), 'new server');
    fs.writeFileSync(path.join(staging, 'index.js'), 'new bootstrap');
    fs.writeFileSync(path.join(staging, 'public', 'index.html'), 'new page');

    const transaction = applyStagedRelease(staging, target, store, root);
    assert.equal(fs.readFileSync(path.join(target, 'server.js'), 'utf8'), 'new server');
    assert.equal(fs.readFileSync(path.join(target, '.env'), 'utf8'), 'API_KEY=mi-clave\n');
    assert.equal(fs.readFileSync(path.join(target, 'custom-data.json'), 'utf8'), '{"custom":true}');
    assert.equal(fs.readFileSync(path.join(root, 'index.js'), 'utf8'), 'new bootstrap');
    assert.equal(fs.existsSync(path.join(root, '.zorvyn', 'releases', '1.8.3')), false);

    rollbackStagedRelease(transaction, target);
    assert.equal(fs.readFileSync(path.join(target, 'server.js'), 'utf8'), 'old server');
    assert.equal(fs.readFileSync(path.join(target, '.env'), 'utf8'), 'API_KEY=mi-clave\n');
    assert.equal(fs.existsSync(path.join(target, 'public', 'index.html')), false);
    assert.equal(fs.readFileSync(path.join(root, 'index.js'), 'utf8'), 'old bootstrap');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('actualización in-place: commit conserva cambios y elimina la copia temporal de rollback', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvyn-in-place-commit-'));
  const target = path.join(root, 'app');
  const staging = path.join(root, 'staging');
  try {
    fs.mkdirSync(target, { recursive: true });
    fs.mkdirSync(staging, { recursive: true });
    fs.writeFileSync(path.join(target, 'server.js'), 'old');
    fs.writeFileSync(path.join(staging, 'server.js'), 'new');
    const transaction = applyStagedRelease(staging, target, root, root);
    commitStagedRelease(transaction);
    assert.equal(fs.readFileSync(path.join(target, 'server.js'), 'utf8'), 'new');
    assert.equal(fs.existsSync(transaction.backupDir), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('proxy permanente: cambia al backend nuevo sin cerrar el puerto público', async () => {
  const first = http.createServer((req, res) => res.end('version-anterior'));
  const second = http.createServer((req, res) => res.end('version-nueva'));
  const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
  const close = server => new Promise(resolve => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
  let active = null;
  let proxy = null;
  try {
    const firstPort = await listen(first);
    const secondPort = await listen(second);
    active = { port: firstPort };
    proxy = createProxyServer(() => active);
    const proxyPort = await listen(proxy);
    const url = `http://127.0.0.1:${proxyPort}/health`;
    assert.equal(await (await fetch(url)).text(), 'version-anterior');
    active = { port: secondPort };
    assert.equal(await (await fetch(url)).text(), 'version-nueva');
    assert.equal(proxy.listening, true);
    assert.equal(proxy.address().port, proxyPort);
  } finally {
    if (proxy?.listening) await close(proxy);
    if (first.listening) await close(first);
    if (second.listening) await close(second);
  }
});


test('actualizador instala dependencias de producción en la candidata antes de probarla y activarla', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  assert.match(source, /function installProductionDependencies\(dir\)/);
  assert.match(source, /installProductionDependencies\(stagingDir\);\s*runProjectTests\(stagingDir\);/);
  assert.match(source, /'ci', '--omit=dev', '--ignore-scripts'/);
  assert.match(source, /'install', '--omit=dev', '--ignore-scripts'/);
});

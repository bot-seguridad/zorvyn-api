'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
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
  validateArchive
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

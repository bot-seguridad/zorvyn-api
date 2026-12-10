'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { allowedDownloadUrl, createTemporaryStore, cleanFilename } = require('../lib/temporary-streams');

test('Solo se aceptan hosts HTTPS permitidos, nunca IP internas ni redirecciones', () => {
  assert.match(allowedDownloadUrl('https://dl07.yt-dl.click/tunnel?id=abc&sig=xyz', ['yt-dl.click']), /^https:\/\//);
  for (const url of [
    'https://yt-dl.click.evil.example/download',
    'https://evil.example/download',
    'http://dl07.yt-dl.click/tunnel',
    'https://127.0.0.1/internal',
    'http://169.254.169.254/latest/meta-data/',
    'https://trusted.example@127.0.0.1/internal',
    'https://dl07.yt-dl.click:8443/tunnel',
    'ftp://dl07.yt-dl.click/file',
  ]) assert.equal(allowedDownloadUrl(url, ['yt-dl.click']), null, url);
});

test('Enlaces temporales aleatorios, capacidad limitada y vencimiento efectivo', () => {
  const store = createTemporaryStore({ttlSeconds:300,maxEntries:1});
  const first = store.create('https://dl07.yt-dl.click/tunnel?sig=a', { format:'mp3', filename:'audio.mp3' });
  assert.equal(first.expiresInSeconds, 300);
  assert.equal(store.get(first.token).format, 'mp3');
  assert.equal(store.get(first.token + 'z'), null);
  assert.equal(store.create('https://dl07.yt-dl.click/tunnel?sig=b', {format:'mp4'}), null);
  const original = Date.now;
  try { Date.now = () => first.expiresAt + 1; assert.equal(store.get(first.token), null); }
  finally { Date.now = original; }
  assert.notEqual(store.create('https://dl07.yt-dl.click/tunnel?sig=b', {format:'mp4'}).token,first.token);
});

test('Nombre de archivo sanitizado para Content-Disposition', () => {
  assert.equal(cleanFilename('../bad\r\nname', 'mp3'), '.._bad__name.mp3');
  assert.equal(cleanFilename('normal.mp4', 'mp4'), 'normal.mp4');
  assert.ok(cleanFilename('', 'mp3').endsWith('.mp3'));
});

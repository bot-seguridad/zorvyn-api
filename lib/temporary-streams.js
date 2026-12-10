'use strict';
// Credenciales efímeras de Zorvyn para descargas autorizadas.
// Nunca aceptar URLs aportadas por el usuario al servidor de descarga.
const { randomBytes } = require('node:crypto');

function allowedDownloadUrl(raw, allowedHosts, testLoopback = false) {
  if (typeof raw !== 'string' || raw.length > 4096) return null;
  let link;
  try { link = new URL(raw); } catch { return null; }
  if (link.username || link.password || link.hash) return null;
  const host = link.hostname.toLowerCase().replace(/\.$/, '');
  const testOnly = testLoopback && process.env.NODE_ENV === 'test' && host === '127.0.0.1';
  if (link.protocol !== 'https:' && !(testOnly && link.protocol === 'http:')) return null;
  if (link.port && !testOnly) return null;
  if (!testOnly && !allowedHosts.some(base => host === base || host.endsWith('.' + base))) return null;
  return link.toString();
}

function createTemporaryStore({ ttlSeconds = 300, maxEntries = 1000 } = {}) {
  const values = new Map();
  function prune() {
    const now = Date.now();
    for (const [key, entry] of values) if (entry.expiresAt <= now) values.delete(key);
  }
  const cleanup = setInterval(prune, 30000);
  cleanup.unref();
  return {
    create(link, info) {
      prune();
      if (values.size >= maxEntries) return null;
      const token = randomBytes(24).toString('base64url');
      const expiresAt = Date.now() + ttlSeconds * 1000;
      values.set(token, { link, format: info.format, filename: info.filename, expiresAt, active: false });
      return { token, expiresAt, expiresInSeconds: ttlSeconds };
    },
    get(token) {
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
      const entry = values.get(token);
      if (!entry) return null;
      if (entry.expiresAt <= Date.now()) { values.delete(token); return null; }
      return entry;
    },
    count: () => values.size,
  };
}

function cleanFilename(filename, format) {
  const ext = format === 'mp4' ? '.mp4' : '.mp3';
  let safe = String(filename || ('zorvyn-download' + ext)).replace(/[\r\n\t\\/\u0000-\u001f\u007f]/g, '_').trim();
  if (!safe || safe === '.' || safe === '..') safe = 'zorvyn-download' + ext;
  if (!safe.toLowerCase().endsWith(ext)) safe += ext;
  return safe.slice(0, 180);
}
module.exports = { allowedDownloadUrl, createTemporaryStore, cleanFilename };

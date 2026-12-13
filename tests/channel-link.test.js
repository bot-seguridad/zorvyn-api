'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('la página principal muestra el botón del canal oficial de Zorvyn API', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /class="btn btn-whatsapp"/);
  assert.match(html, /href="https:\/\/whatsapp\.com\/channel\/0029VbEcXiSElagzSauD1k2H"/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /aria-label="Seguir el canal oficial de Zorvyn API en WhatsApp"/);
});

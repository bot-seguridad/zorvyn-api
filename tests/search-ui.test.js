const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');

test('La portada y el catálogo tienen controles para buscar rutas', () => {
  for (const id of ['hero-search-form', 'hero-search', 'filter-search', 'clear-search', 'search-feedback','filter-category']) {
    assert.ok(html.includes(`id="${id}"`), `${id} ausente`);
  }
  assert.ok(js.includes('routeMatches('));
  assert.ok(js.includes("addEventListener('input', renderCards)"));
  assert.ok(js.includes('setSearch('));
  assert.ok(!html.includes('PON_AQUI_TU_CLAVE_PRIVADA'));
});

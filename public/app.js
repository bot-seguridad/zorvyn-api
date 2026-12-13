'use strict';
const $ = id => document.getElementById(id);
const htmlEscape = input => String(input).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function exampleFor(name) {
  const route = currentRoutes.find(r => r.endpoint === `/api/${name}`);
  return `${location.origin}/api/${name}` + (route?.example || '');
}
async function copy(value, button) {
  try {
    await navigator.clipboard.writeText(value);
    const previous = button.textContent;
    button.textContent = '¡Copiado!';
    setTimeout(() => { button.textContent = previous; }, 1400);
  } catch {
    button.textContent = 'Copiá la URL manualmente';
  }
}
let currentRoutes = [];
const normalizeText = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const searchAliases = { 'gpt4': 'chat gpt-4 chatgpt inteligencia artificial ia',  'youtube-audio': 'youtube mp3 musica audio', 'youtube-video': 'youtube mp4 video', 'youtube-cnv': 'youtube convertir mp3 mp4', 'ig': 'instagram', 'ig-fetch': 'instagram', 'igstory': 'instagram historias', 'igstalk': 'instagram perfil', 'fb': 'facebook', 'pin': 'pinterest', 'remini': 'imagen hd mejorar foto', 'nobg': 'quitar fondo imagen', 'tiktok': 'tt tiktok video', 'gemini-chat': 'chat inteligencia artificial ia' };
function routeMatches(route, query) {
  const name = String(route.endpoint || '').replace(/^\/api\//, '');
  const searchable = normalizeText([name, route.endpoint, route.description, route.category, searchAliases[name] || '', ...(route.params || []).map(p => p.name)].join(' '));
  const words = normalizeText(query).replace(/^\/?api\//, '').trim().split(/\s+/).filter(Boolean);
  return words.every(word => searchable.includes(word));
}
function updateSearchUI() {
  const value = $('filter-search').value;
  $('clear-search').hidden = !value;
  $('hero-search').value = value;
}
function setSearch(value, { scroll = false } = {}) {
  $('filter-search').value = String(value || '');
  renderCards();
  if (scroll) {
    $('buscador').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('filter-search').focus({ preventScroll: true });
  }
}
function renderCards() {
  const query = $('filter-search').value.trim();
  const category = $('filter-category').value;
  const selected = currentRoutes.filter(route => {
    return (!category || route.category === category) && routeMatches(route, query);
  });
  $('endpoint-count').textContent = `${selected.length} / ${currentRoutes.length} endpoints`;
  const details = query ? ` para «${query}»` : '';
  $('search-feedback').textContent = `${selected.length} resultado${selected.length === 1 ? '' : 's'}${details}${category ? ' en '+category : ''}.`;
  updateSearchUI();
  if (!selected.length) {
    $('endpoint-grid').innerHTML = '<div class="search-empty"><span aria-hidden="true">⌕</span><h3>No encontramos coincidencias</h3><p>Probá otro nombre, parámetro o categoría.</p><button class="btn btn-ghost" type="button" id="reset-filters">Mostrar todos los endpoints</button></div>';
    $('reset-filters').addEventListener('click', () => {
      $('filter-category').value = '';
      $('section-pills').querySelectorAll('button').forEach(button => button.classList.toggle('active', button.dataset.section === ''));
      setSearch('');
      $('filter-search').focus();
    });
    return;
  }
  const icons = { ig: '◎', tiktok: '♫', 'gemini-chat': '✦', youtube: '▶', 'youtube-audio': '♫', 'youtube-video': '▶', 'youtube-cnv': '⇄', ocr: '⌘', remini: '✧' };
  $('endpoint-grid').innerHTML = selected.map(route => {
    const name = String(route.endpoint || '').replace(/^\/api\//, '');
    const methods = Array.isArray(route.methods) ? route.methods.join(' · ') : 'GET';
    const params = (route.params || []).map(p => `<span class="param-chip" title="${p.required ? 'Requerido' : 'Opcional'}">${htmlEscape(p.name)}${p.required ? '<b>*</b>' : ''}</span>`).join('');
    const label = route.verified ? 'Probado en Zorvyn' : route.integration === 'converter' ? 'Conversor integrado · sin probar' : 'Referencia pública · sin probar';
    return `<article class="endpoint"><div class="endpoint-heading"><span class="endpoint-icon" aria-hidden="true">${icons[name] || '↗'}</span><span class="method">${htmlEscape(methods)}</span></div><p class="category-text">${htmlEscape(route.category || 'General')}</p><h3>${htmlEscape(name)}</h3><p>${htmlEscape(route.description || 'Método disponible por verificar')}</p><div class="params-line">${params || '<span class="param-chip">Sin parámetros</span>'}</div><span class="route-state">${label}</span><div class="endpoint-path"><code>${htmlEscape(route.endpoint)}</code><button class="copy-mini" type="button" data-name="${htmlEscape(name)}" aria-label="Copiar consulta ${htmlEscape(name)}">Copiar URL</button></div></article>`;
  }).join('');
  $('endpoint-grid').querySelectorAll('button[data-name]').forEach(button => button.addEventListener('click', () => copy(exampleFor(button.dataset.name), button)));
}
function renderCatalog(routes, dynamic) {
  currentRoutes = routes;
  window.blockedPaths = dynamic?.blocked_prefixes || [];
  const categories = [...new Set(routes.map(r => String(r.category || 'General')))].sort((a,b) => a.localeCompare(b,'es'));
  $('filter-category').innerHTML = '<option value="">Todas las categorías</option>' + categories.map(c => `<option value="${htmlEscape(c)}">${htmlEscape(c)}</option>`).join('');
  $('filter-search').addEventListener('input', renderCards);
  $('filter-category').addEventListener('change', renderCards);
  const pills = $('section-pills');
  const countInCategory = (category) => routes.filter(r => r.category === category).length;
  pills.innerHTML = '<button type="button" class="section-pill active" data-section="">Todas <small>' + routes.length + '</small></button>' +
    categories.map(c => '<button type="button" class="section-pill" data-section="' + htmlEscape(c) + '">' + htmlEscape(c) + ' <small>' + countInCategory(c) + '</small></button>').join('');
  pills.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
    $('filter-category').value = button.dataset.section;
    pills.querySelectorAll('button').forEach(other => other.classList.toggle('active', other === button));
    renderCards();
  }));
  $('filter-category').addEventListener('change', () => {
    pills.querySelectorAll('button').forEach(button => button.classList.toggle('active', button.dataset.section === $('filter-category').value));
  });
  const initialSearch = new URLSearchParams(location.search).get('q');
  if (initialSearch) $('filter-search').value = initialSearch.slice(0, 120);
  renderCards();
  const first = routes.find(r => r.verified)?.endpoint?.replace(/^\/api\//,'') || String(routes[0]?.endpoint || '/api/tiktok').replace(/^\/api\//, '');
  $('curl-example').textContent = `curl "${exampleFor(first)}"`;
  $('hero-api-url').textContent = `'${exampleFor(first)}'`;
}
fetch('/catalog').then(r => { if (!r.ok) throw Error(); return r.json(); }).then(data => renderCatalog(Array.isArray(data.routes) ? data.routes : [], data.dynamic)).catch(() => {
  $('endpoint-count').textContent = 'No disponible';
  $('endpoint-grid').textContent = 'No pudimos cargar el catálogo. Probá de nuevo más tarde.';
});
$('hero-search-form').addEventListener('submit', event => {
  event.preventDefault();
  setSearch($('hero-search').value, { scroll: true });
});
$('clear-search').addEventListener('click', () => {
  setSearch('');
  $('filter-search').focus();
});
document.querySelectorAll('[data-suggest]').forEach(button => button.addEventListener('click', () => setSearch(button.dataset.suggest, { scroll: true })));
document.addEventListener('keydown', event => {
  const target = event.target;
  const editable = target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
  if (((event.key === '/' && !editable && !event.altKey && !event.ctrlKey && !event.metaKey) || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k'))) {
    event.preventDefault();
    $('buscador').scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('filter-search').focus({ preventScroll: true });
  } else if (event.key === 'Escape' && (target === $('filter-search') || target === $('hero-search'))) {
    event.preventDefault();
    setSearch('');
  }
});
$('copy-curl').addEventListener('click', event => copy($('curl-example').textContent, event.currentTarget));

// Generador de URLs para rutas no listadas; NO llama al servicio al escribir.
$('custom-copy').addEventListener('click', event => {
  const input = $('custom-path').value.trim().replace(/^\/+|\/+$/g, '').replace(/^api\//i, '');
  const query = $('custom-query').value.trim().replace(/^\?/, '');
  const status = $('custom-result');
  if (!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(input) || input.length > 160 || input.split('/').length > 8) {
    status.textContent = 'Ingresá una ruta válida, por ejemplo: search/pinterest'; return;
  }
  if (window.blockedPaths?.includes(input.split('/')[0].toLowerCase())) {
    status.textContent = 'Esta ruta está reservada y no es pública'; return;
  }
  const value = location.origin + '/api/' + input + (query ? '?' + query : '');
  copy(value, event.currentTarget);
  status.textContent = 'Consulta preparada. El endpoint debe existir en el origen.';
});

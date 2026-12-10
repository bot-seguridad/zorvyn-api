#!/usr/bin/env node
'use strict';
/**
 * Inspector de DOCUMENTACIÓN PÚBLICA de un proveedor API. No es un downloader,
 * no pide API keys y no consulta endpoints privados o de contenido. Solo inspecciona
 * rutas habituales de documentación y recursos enlazados por esas páginas.
 *
 * Uso: node tools/inspect-public-docs.js [https://api.neoxr.eu]
 * Genera reports/public-docs-scan.json y reports/public-routes-found.json.
 */
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const root = path.resolve(__dirname, '..');
const origin = new URL(process.argv[2] || 'https://api.neoxr.eu');
if (!['https:', 'http:'].includes(origin.protocol) || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') {
  console.error('Ingresá solamente una dirección base HTTP(S), sin ruta, usuario ni parámetros.');
  process.exit(2);
}
const seedPaths = ['/', '/docs', '/api-docs', '/documentation', '/swagger', '/openapi.json', '/swagger.json', '/api/openapi.json', '/api-docs.json', '/api/'];
const maxRequests = 16;
const maxBytes = 1024 * 1024;
const timeout = 8000;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const stripTags = value => String(value).replace(/<[^>]*>/g, '').replace(/&(?:amp|lt|gt|quot|nbsp);/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
const reserved = new Set(['admin','auth','account','accounts','apikey','apikeys','key','keys','token','tokens','login','register','billing','payment','payments','user','users','private','internal','dashboard','webhooks','config']);
const cleanPath = p => {
  if (!/^\/api\/[\w/-]{1,120}$/.test(p) || p.includes('//') || p.includes('..')) return null;
  const parts = p.split('/').filter(Boolean);
  if (parts.length > 6 || reserved.has(parts[1]?.toLowerCase())) return null;
  return p;
};
const report = {
  inspected_at: new Date().toISOString(),
  origin: origin.origin,
  mode: 'Solo documentación pública; sin claves, login ni solicitudes de servicios',
  caveat: 'Un documento histórico o una referencia en JS no garantiza que una ruta siga operativa.',
  pages: [], sections: [], routes_found: [], total_requests: 0,
};
const sections = new Set();
const entries = new Map();
const queue = seedPaths.map(p => ({url:new URL(p, origin), source:'documentación conocida'}));
const visited = new Set();
function addRoute(p, source, methods = ['GET'], category = null, params = []) {
  const urlPath = cleanPath(p);
  if (!urlPath) return;
  const previous = entries.get(urlPath);
  const row = previous || { endpoint:urlPath, methods:[], category: category || 'Sin clasificar', params:[], evidence:[], verified:false };
  row.methods = [...new Set([...row.methods, ...methods.filter(m => ['GET','POST','PUT','PATCH','DELETE'].includes(m))])];
  if (category) row.category = String(category).slice(0, 60);
  row.evidence = [...new Set([...row.evidence, source])];
  row.params = [...new Set([...row.params, ...params.filter(n => /^[a-zA-Z0-9_-]{1,40}$/.test(n))])];
  entries.set(urlPath,row);
}
function enqueue(p, source) {
  let url;
  try { url = new URL(p, origin); } catch { return; }
  if (url.origin !== origin.origin || url.username || url.password || url.search || url.hash) return;
  if (visited.has(url.href) || queue.some(x => x.url.href === url.href)) return;
  if (!/\.(js|json|html)$/.test(url.pathname)) return;
  queue.push({url,source});
}
function extract(content, type, pageUrl, source) {
  if (/json/i.test(type) || /^[\s\r\n]*\{/.test(content)) {
    try {
      const obj = JSON.parse(content);
      if (obj && obj.paths && typeof obj.paths === 'object') {
        for (const [p, ops] of Object.entries(obj.paths)) {
          if (!ops || typeof ops !== 'object') continue;
          for (const [verb, detail] of Object.entries(ops)) {
            if (!['get','post','put','patch','delete'].includes(verb)) continue;
            const tags = Array.isArray(detail?.tags) ? detail.tags : [];
            const category = tags[0] || null;
            if (category) sections.add(String(category).slice(0,60));
            const params = Array.isArray(detail?.parameters) ? detail.parameters.filter(v => v.in === 'query').map(v => v.name) : [];
            addRoute(p, source+' (OpenAPI)', [verb.toUpperCase()], category, params);
          }
        }
      }
      if (Array.isArray(obj.tags)) obj.tags.forEach(t => { if (t && t.name) sections.add(String(t.name).slice(0,60)); });
    } catch {}
  }
  if (/html/i.test(type)) {
    for (const m of content.matchAll(/<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/ig)) {
      const label = stripTags(m[1]);
      if (label && label.length > 2) sections.add(label);
    }
    // Only inspect documentation resources explicitly referenced by its own HTML.
    for (const m of content.matchAll(/<(?:script|a)\b[^>]*(?:src|href)\s*=\s*["']([^"']+)["'][^>]*>/ig)) {
      const link = m[1];
      if (/\.(?:js|json|html)(?:\?|$)/i.test(link)) enqueue(new URL(link, pageUrl).href, 'recurso enlazado');
    }
  }
  // Extract documented API paths from public HTML/JS (not hidden methods).
  for (const m of content.matchAll(/(?:["'`]|href=|path\s*:\s*)\s*(\/api\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)/g)) {
    addRoute(m[1], source+' (referencia textual)');
  }
}
function disallowed(robots, pathname) {
  if (!robots) return false;
  const groups = robots.split(/\r?\n/);
  let applicable = false;
  let deny = [];
  for (const raw of groups) {
    const line = raw.split('#')[0].trim();
    const m = /^([^:]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const directive = m[1].trim().toLowerCase();
    const value = m[2].trim();
    if (directive === 'user-agent') applicable = value === '*';
    else if (applicable && directive === 'disallow' && value) deny.push({path:value, allow:false});
    else if (applicable && directive === 'allow' && value) deny.push({path:value, allow:true});
  }
  const matched = deny.filter(r => pathname.startsWith(r.path)).sort((a,b) => b.path.length - a.path.length)[0];
  return Boolean(matched && !matched.allow);
}
async function readUrl(url) {
  report.total_requests++;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      signal: controller.signal, redirect:'manual',
      headers:{ 'Accept':'text/html,application/json,application/javascript,text/plain', 'User-Agent':'Zorvyn-Docs-Inspector/1.0 (public-docs-only)' },
    });
    const type = response.headers.get('content-type') || '';
    const length = Number(response.headers.get('content-length')||0);
    if (length > maxBytes || !/(text|json|javascript)/i.test(type)) {
      await response.body?.cancel();
      return {status:response.status,type,note: length > maxBytes?'Archivo demasiado grande':'Contenido no textual'};
    }
    const reader = response.body?.getReader();
    if (!reader) return {status:response.status,type,content:''};
    let size=0;const buffers=[];
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) { await reader.cancel(); return {status:response.status,type,note:'Supera el máximo de 1 MiB'}; }
        buffers.push(Buffer.from(value));
      }
    } finally { reader.releaseLock(); }
    return {status:response.status,type,content:Buffer.concat(buffers).toString('utf8')};
  } catch (err) { return {status:null,error: err.name === 'AbortError' ? 'Tiempo de espera agotado' : 'No se pudo conectar'}; }
  finally { clearTimeout(timeoutId); }
}
async function main() {
  let robots = '';
  const robotsResult = await readUrl(new URL('/robots.txt',origin));
  if (robotsResult.status === 200) robots = robotsResult.content || '';
  report.robots = {status: robotsResult.status, respected: true};
  while (queue.length && report.total_requests < maxRequests) {
    const {url,source} = queue.shift();
    if (visited.has(url.href)) continue;
    visited.add(url.href);
    if (disallowed(robots,url.pathname)) { report.pages.push({path:url.pathname,status:'robots-disallow'}); continue; }
    await delay(300);
    const result = await readUrl(url);
    report.pages.push({path:url.pathname,status:result.status, content_type:result.type || null, note:result.note || result.error || null});
    if (result.status === 200 && result.content) extract(result.content,result.type,url,source);
  }
  report.sections = [...sections].sort();
  report.routes_found = [...entries.values()].sort((a,b)=>a.endpoint.localeCompare(b.endpoint));
  const folder = path.join(root,'reports');
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'public-docs-scan.json'), JSON.stringify(report,null,2)+'\n');
  fs.writeFileSync(path.join(folder,'public-routes-found.json'), JSON.stringify(report.routes_found,null,2)+'\n');
  console.log('Inspección pública:',origin.origin);
  console.log('Solicitudes:',report.total_requests, 'Secciones encontradas:',report.sections.length, 'Rutas encontradas:',report.routes_found.length);
  console.log('Resultado:',path.join(folder,'public-docs-scan.json'));
  if (!report.routes_found.length) console.log('No se encontró un índice público completo. No se inventaron rutas ni se usó ninguna API key.');
}
main().catch(err => { console.error(err.message); process.exitCode=1; });

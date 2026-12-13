'use strict';

// Zorvyn API | Pasarela de servicios externos; sin scrapers ni dependencias npm.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { allowedDownloadUrl, createTemporaryStore, cleanFilename } = require('./lib/temporary-streams');

const VERSION = '1.8.11';
const ROOT = __dirname;
const ENV_FILE = path.join(ROOT, '.env');
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

function numEnv(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Configuración inválida: ${name}`);
  return value;
}
function boolEnv(name, fallback) {
  const s = String(process.env[name] ?? fallback).toLowerCase();
  return ['true', '1', 'yes', 'si'].includes(s);
}

const conf = {
  port: numEnv('PORT', process.env.SERVER_PORT || 3000, 1, 65535),
  host: String(process.env.HOST || '0.0.0.0').trim(),
  base: String(process.env.UPSTREAM_URL || 'https://api.neoxr.eu/api').replace(/\/+$/, '') + '/',
  key: String(process.env.API_KEY || '').trim(),
  brand: String(process.env.BRAND_NAME || 'Zorvyn API').trim(),
  tagline: String(process.env.BRAND_TAGLINE || 'Una sola API. Infinitas posibilidades.').trim(),
  whatsapp: String(process.env.WHATSAPP_NUMBER || '').replace(/[\s()+-]/g, ''),
  whatsappText: String(process.env.WHATSAPP_TEXT || 'Hola, quiero consultar sobre la API.').trim(),
  keyMode: String(process.env.API_KEY_MODE || 'query').toLowerCase(),
  keyParam: String(process.env.API_KEY_PARAM || 'apikey'),
  keyHeader: String(process.env.API_KEY_HEADER || 'x-api-key'),
  rateLimit: numEnv('RATE_LIMIT', 30, 1, 10000),
  logLevel: String(process.env.LOG_LEVEL || 'errors').trim().toLowerCase(),
  logErrorWindowMs: numEnv('LOG_ERROR_WINDOW_MS', 60000, 1000, 3600000),
  windowMs: numEnv('RATE_WINDOW_MS', 60000, 1000, 3600000),
  maxConcurrent: numEnv('MAX_CONCURRENT', 4, 1, 100),
  maxBodyBytes: numEnv('MAX_BODY_BYTES', 262144, 1024, 10485760),
  maxJsonBytes: numEnv('MAX_JSON_BYTES', 1048576, 1024, 10485760),
  timeoutMs: numEnv('UPSTREAM_TIMEOUT_MS', 25000, 1000, 180000),
  cors: boolEnv('ENABLE_CORS', true),
  trustProxy: String(process.env.TRUST_PROXY || 'none').toLowerCase(),
  dynamicRoutes: boolEnv('DYNAMIC_ROUTES', true),
  dynamicPost: boolEnv('DYNAMIC_POST', false),
  neoxrYoutubeEnabled: boolEnv('YOUTUBE_DOWNLOAD_ENABLED', boolEnv('NEOXR_YOUTUBE_ENABLED', true)),
  youtubeSearchEnabled: boolEnv('YOUTUBE_SEARCH_ENABLED', boolEnv('NEOXR_YTS_ENABLED', true)),
  neoxrYoutubeEndpoint: String(process.env.YOUTUBE_DOWNLOAD_ENDPOINT || process.env.NEOXR_YOUTUBE_ENDPOINT || 'https://api.neoxr.eu/api/youtube').trim(),
  streamEnabled: boolEnv('STREAM_ENABLED', true),
  streamTtl: numEnv('STREAM_TOKEN_TTL_SECONDS', 300, 30, 3600),
  streamMaxEntries: numEnv('STREAM_MAX_TOKENS', 1000, 1, 100000),
  streamConcurrent: numEnv('STREAM_MAX_CONCURRENT', 2, 1, 50),
  streamMaxBytes: numEnv('STREAM_MAX_BYTES', 1073741824, 1048576, 4294967296),
  streamTimeoutMs: numEnv('STREAM_TIMEOUT_MS', 600000, 30000, 3600000),
  streamAllowedHosts: String(process.env.STREAM_ALLOWED_HOSTS || 'yt-dl.click').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  publicBase: String(process.env.PUBLIC_BASE_URL || 'https://www.zorvyn.duckdns.org').replace(/\/+$/, ''),
  streamTestLoopback: boolEnv('STREAM_TEST_LOOPBACK', false),
  blockedPrefixes: String(process.env.BLOCKED_PREFIXES || 'admin,auth,account,accounts,billing,payment,payments,apikey,apikeys,api-key,keys,key,token,tokens,login,register,user,users,profile,dashboard,private,internal,config,webhook,webhooks,manage,subscription,subscriptions').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
};

const upstreamBase = new URL(conf.base);
if (!['http:', 'https:'].includes(upstreamBase.protocol)) throw new Error('UPSTREAM_URL debe usar http(s)');
if (upstreamBase.username || upstreamBase.password || upstreamBase.search || upstreamBase.hash) throw new Error('UPSTREAM_URL inválida');
if (!['query', 'header', 'bearer'].includes(conf.keyMode)) throw new Error('API_KEY_MODE: query, header o bearer');
if (!/^[a-zA-Z0-9_-]{2,40}$/.test(conf.keyParam)) throw new Error('API_KEY_PARAM inválido');
if (!/^[a-zA-Z0-9-]{2,40}$/.test(conf.keyHeader)) throw new Error('API_KEY_HEADER inválido');
if (!['none', 'cloudflare'].includes(conf.trustProxy)) throw new Error('TRUST_PROXY: none o cloudflare');
if (!['quiet', 'errors', 'all', 'debug'].includes(conf.logLevel)) throw new Error('LOG_LEVEL: quiet, errors, all o debug');
const neoxrYoutubeUrl = new URL(conf.neoxrYoutubeEndpoint);
const neoxrTestLoopback = process.env.NODE_ENV === 'test' && ['127.0.0.1', 'localhost'].includes(neoxrYoutubeUrl.hostname);
if (neoxrYoutubeUrl.pathname !== '/api/youtube' || neoxrYoutubeUrl.username || neoxrYoutubeUrl.password || neoxrYoutubeUrl.search || neoxrYoutubeUrl.hash || (!neoxrTestLoopback && (neoxrYoutubeUrl.protocol !== 'https:' || neoxrYoutubeUrl.hostname !== 'api.neoxr.eu')) || (neoxrTestLoopback && neoxrYoutubeUrl.protocol !== 'http:')) throw new Error('YOUTUBE_DOWNLOAD_ENDPOINT no es válido');
if (!/^https?:\/\/[^?#]+$/.test(conf.publicBase) || new URL(conf.publicBase).username || new URL(conf.publicBase).password || new URL(conf.publicBase).pathname !== '/') throw new Error('PUBLIC_BASE_URL inválida');
if (!conf.streamAllowedHosts.every(s => /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(s))) throw new Error('STREAM_ALLOWED_HOSTS inválido');
if (!conf.brand || conf.brand.length > 80 || !conf.tagline || conf.tagline.length > 160) throw new Error('BRAND_NAME o BRAND_TAGLINE inválido');
if (conf.whatsapp && !/^\d{8,15}$/.test(conf.whatsapp)) throw new Error('WHATSAPP_NUMBER: introducir entre 8 y 15 dígitos en formato internacional, sin +');

const publicPageTemplate = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const publicCss = fs.readFileSync(path.join(ROOT, 'public', 'style.css'));
const publicJs = fs.readFileSync(path.join(ROOT, 'public', 'app.js'));
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function publicPage() {
  const url = conf.whatsapp ? `https://wa.me/${conf.whatsapp}?text=${encodeURIComponent(conf.whatsappText)}` : '';
  return publicPageTemplate
    .replaceAll('{{BRAND_NAME}}', escapeHtml(conf.brand))
    .replaceAll('{{BRAND_TAGLINE}}', escapeHtml(conf.tagline))
    .replaceAll('{{WHATSAPP_LINK}}', escapeHtml(url))
    .replaceAll('{{CONTACT_VISIBILITY}}', conf.whatsapp ? '' : 'hidden')
    .replaceAll('{{CONTACT_PENDING_VISIBILITY}}', conf.whatsapp ? 'hidden' : '');
}
const routesFile = path.join(ROOT, 'routes.json');
const routesData = JSON.parse(fs.readFileSync(routesFile, 'utf8'));
const routes = new Map();
for (const [name, info] of Object.entries(routesData)) {
  if (!/^[a-z0-9_-]{1,50}$/.test(name)) throw new Error(`Nombre de ruta inválido: ${name}`);
  if (!info || typeof info.path !== 'string' || !/^\/[a-zA-Z0-9_/-]+$/.test(info.path) || info.path.includes('//') || info.path.split('/').includes('..')) {
    throw new Error(`Ruta upstream inválida: ${name}`);
  }
  if (!Array.isArray(info.methods) || !info.methods.length || info.methods.some(m => !['GET', 'POST'].includes(m))) {
    throw new Error(`Métodos inválidos en ${name}`);
  }
  routes.set(name, {
    path: info.path, methods: info.methods, description: String(info.description || ''),
    category: String(info.category || 'General').slice(0, 45),
    example: String(info.example || '').slice(0, 600),
    verified: info.verified === true,
    handler: ['cnv', 'youtube-download', 'youtube-search'].includes(info.handler) ? info.handler : null,
    cnvFormat: ['mp3', 'mp4'].includes(info.cnvFormat) ? info.cnvFormat : null,
    youtubeType: ['audio', 'video'].includes(info.youtubeType) ? info.youtubeType : null,
    params: Array.isArray(info.params) ? info.params.filter(v => v && /^[a-zA-Z0-9_-]{1,40}$/.test(String(v.name))).slice(0, 20).map(v => ({ name: String(v.name), required: v.required === true, example: String(v.example || '').slice(0, 200) })) : [],
  });
}

// Protección sencilla contra abuso: cuotas en memoria, sin base de datos.
const streamStore = createTemporaryStore({ ttlSeconds: conf.streamTtl, maxEntries: conf.streamMaxEntries });
let activeStreams = 0;
const buckets = new Map();
let active = 0;
function clientIp(req) {
  const remote = String(req.socket.remoteAddress || '');
  const internalProxy = remote === '127.0.0.1' || remote === '::1' || remote.startsWith('::ffff:127.');
  if (conf.trustProxy === 'cloudflare') {
    // Solo activar si firewall/proxy impide conexiones directas y reemplaza este header.
    const ip = req.headers['cf-connecting-ip'];
    if (typeof ip === 'string' && ip.length < 80) return ip;
  }
  if (internalProxy) {
    const forwarded = req.headers['x-zorvyn-client-ip'];
    if (typeof forwarded === 'string' && forwarded.length > 0 && forwarded.length < 80) return forwarded;
  }
  return remote || 'unknown';
}
function limited(ip) {
  const now = Date.now();
  if (buckets.size > 10000) {
    for (const [k, b] of buckets) if (now >= b.until) buckets.delete(k);
    if (buckets.size > 10000) return { blocked: true, retry: 60 };
  }
  let b = buckets.get(ip);
  if (!b || now >= b.until) {
    b = { count: 0, until: now + conf.windowMs };
    buckets.set(ip, b);
  }
  b.count++;
  return { blocked: b.count > conf.rateLimit, retry: Math.max(1, Math.ceil((b.until - now) / 1000)) };
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, b] of buckets) if (now >= b.until) buckets.delete(ip);
}, 60000).unref();

function cors(res) {
  if (!conf.cors) return;
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Disposition, Retry-After, Accept-Ranges');
}
function sanitizePublicValue(value) {
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) return value;
    return value.replace(/@neoxr\.js(?:\s*[–—-]\s*Wildan Izzudin)?|(?<![a-z0-9.-])NeoXR(?![a-z0-9.-])|Wildan Izzudin/gi, conf.brand);
  }
  if (Array.isArray(value)) return value.map(sanitizePublicValue);
  if (value && typeof value === 'object') {
    const clean = {};
    for (const [key, item] of Object.entries(value)) {
      if (['provider', 'provider_name', 'providername', 'engine'].includes(key.toLowerCase())) continue;
      clean[key] = sanitizePublicValue(item);
    }
    return clean;
  }
  return value;
}
function reply(res, status, data, extraHeaders = {}, indent = 0) {
  if (res.headersSent || res.destroyed) return;
  // Los errores locales usan la misma marca que las respuestas del proxy.
  if (data && typeof data === 'object' && typeof data.status === 'boolean' && !data.service) {
    data = { ...data, service: conf.brand };
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(JSON.stringify(sanitizePublicValue(data), null, indent));
}
function routeInfo() {
  return Array.from(routes, ([name, route]) => ({
    endpoint: `/api/${name}`, methods: route.methods, description: route.description,
    category: route.category, example: route.example, verified: route.verified, params: route.params,
    integration: route.handler === 'cnv' ? 'converter' : route.handler === 'youtube-download' ? 'youtube-download' : route.handler === 'youtube-search' ? 'youtube-search' : undefined,
  }));
}
function publicEndpointIndex() {
  const endpoints = routeInfo().map(route => ({
    ...route,
    example_url: route.endpoint + (route.example || ''),
    verification: route.verified ? 'probado' : 'sin verificar',
  }));
  return {
    status: true,
    service: conf.brand,
    version: VERSION,
    description: 'Índice público de endpoints registrados en Zorvyn API.',
    total_endpoints: endpoints.length,
    verified_endpoints: endpoints.filter(route => route.verified).length,
    dynamic_routes: {
      enabled: conf.dynamicRoutes,
      methods: conf.dynamicRoutes ? (conf.dynamicPost ? ['GET', 'POST'] : ['GET']) : [],
      note: 'Las rutas dinámicas que no están registradas en el catálogo no se pueden enumerar aquí.',
    },
    endpoints,
    documentation: '/docs',
    catalog: '/catalog',
    sections: '/sections',
    openapi: '/openapi.json',
  };
}
function openApiSpecification() {
  const paths = {};
  for (const [name, route] of routes) {
    paths['/api/' + name] = {};
    for (const method of route.methods) {
      paths['/api/' + name][method.toLowerCase()] = {
        tags: [route.category],
        summary: route.description,
        description: route.handler === 'youtube-download' ? 'Convierte enlaces de YouTube a audio MP3 o video MP4 y devuelve el resultado disponible.' : route.handler === 'youtube-search' ? 'Busca videos de YouTube por texto y devuelve títulos, enlaces, miniaturas y datos disponibles.' : route.handler === 'cnv' ? 'Conversión externa de YouTube.' : (route.verified ? 'Probado en Zorvyn.' : 'Ruta encontrada en integraciones públicas; disponibilidad sin verificar.'),
        operationId: method.toLowerCase() + '_' + name.replace(/[^a-z0-9]/g, '_'),
        parameters: route.params.map(param => ({ name: param.name, in: 'query', required: param.required, schema: { type: 'string', example: param.example } })),
        responses: {
          '200': { description: 'Respuesta del método (JSON o contenido según la ruta)' },
          '400': { description: 'Parámetros incorrectos' },
          '429': { description: 'Límite temporal de solicitudes' },
          '502': { description: 'Falla del servicio conectado' },
        },
      };
    }
  }
  return {
    openapi: '3.0.3',
    info: { title: conf.brand, version: VERSION, description: 'Catálogo público de rutas conocidas. Las rutas no probadas pueden no estar disponibles.' },
    servers: [{ url: '/', description: 'Este dominio' }],
    paths,
  };
}
function readSmallBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let len = 0;
    req.on('data', chunk => {
      len += chunk.length;
      if (len > conf.maxBodyBytes) {
        reject(Object.assign(new Error('body demasiado grande'), { status: 413 }));
        req.pause();
      } else parts.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
    req.on('aborted', () => reject(new Error('cliente desconectado')));
  });
}
async function readMaxUpstream(webStream, max) {
  const reader = webStream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) throw Object.assign(new Error('Respuesta JSON demasiado grande'), { code: 'MAX_JSON' });
      chunks.push(Buffer.from(value));
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}
// Formato público estable para endpoints JSON. La identidad del gateway es Zorvyn,
// mientras que los datos originales (autor del vídeo, enlaces, etc.) se conservan.
// El campo `creator` de nivel superior representa metadatos del motor, NO al
// autor del contenido. No eliminar `data.author` ni modificar enlaces de medios.
function normalizeApiJson(source, httpStatus) {
  const httpOk = httpStatus >= 200 && httpStatus < 300;
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return { status: httpOk, service: conf.brand, data: source };
  }
  const success = httpOk && (typeof source.status === 'boolean' ? source.status :
    typeof source.success === 'boolean' ? source.success : true);
  const output = { status: success, service: conf.brand };
  if (!httpOk) {
    // Evitar mostrar internamente información o marcas del proveedor en errores.
    output.message = httpStatus === 429 ? 'Demasiadas solicitudes; intentá más tarde' :
      httpStatus === 401 || httpStatus === 403 ? 'Servicio temporalmente no disponible' :
      httpStatus >= 500 ? 'El servicio externo no respondió correctamente' : 'Solicitud no procesada';
    output.http_status = httpStatus;
    return output;
  }
  if (Object.hasOwn(source, 'data')) {
    output.data = source.data;
  } else {
    // Para APIs que no usan la estructura {status, data}, incluir sus campos
    // de información sin copiar metadatos superiores de branding.
    const data = {};
    for (const [key, value] of Object.entries(source)) {
      if (!['creator', 'status', 'success', 'service', 'message', 'error'].includes(key.toLowerCase())) data[key] = value;
    }
    if (Object.keys(data).length) output.data = data;
  }
  if (typeof source.message === 'string' && source.message && !/neoxr|wildan/i.test(source.message)) {
    output.message = source.message;
  } else if (!success) {
    output.message = 'No se pudo completar la consulta';
  }
  return output;
}

// Convertidor añadido en v1.6.0, utilizando el módulo proporcionado por el administrador.
// No descarga ni guarda medios: solo solicita al servicio externo un enlace.
function buildCnvPayload(incoming, route) {
  const p = incoming.searchParams;
  const urlParam = (p.get('url') || '').trim();
  const linkParam = (p.get('link') || '').trim();
  if (urlParam && linkParam && urlParam !== linkParam) throw new Error('Usá url o link, no valores diferentes');
  const input = urlParam || linkParam;
  if (!input || input.length > 500) throw new Error('Ingresá un enlace válido de YouTube en url');
  let u;
  try { u = new URL(input); } catch { throw new Error('URL de YouTube inválida'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) throw new Error('La URL debe usar HTTPS de YouTube');
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  let videoId = '';
  if (host === 'youtu.be') {
    videoId = u.pathname.split('/').filter(Boolean)[0] || '';
  } else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
    if (u.pathname === '/watch') videoId = u.searchParams.get('v') || '';
    else {
      const parts = u.pathname.split('/').filter(Boolean);
      if (['shorts', 'embed', 'live'].includes(parts[0])) videoId = parts[1] || '';
    }
  } else throw new Error('Solo se aceptan enlaces de YouTube');
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) throw new Error('No se encontró un ID de video válido');
  const requestedFormat = String(p.get('format') || '').trim().toLowerCase();
  if (requestedFormat && !['mp3', 'mp4'].includes(requestedFormat)) throw new Error('format debe ser mp3 o mp4');
  if (route.cnvFormat && requestedFormat && route.cnvFormat !== requestedFormat) throw new Error('Formato incompatible con el endpoint');
  const format = route.cnvFormat || requestedFormat || 'mp3';
  const qualityInput = String(p.get('quality') || '').trim().toLowerCase();
  const bitrateInput = String(p.get('bitrate') || '').trim().toLowerCase();
  const normalizedQuality = qualityInput.replace(/(?:kbps|p)$/i, '');
  const normalizedBitrate = bitrateInput.replace(/kbps$/i, '');
  let quality;
  if (format === 'mp3') {
    quality = normalizedBitrate || normalizedQuality || '128';
    if (!['128', '192', '256', '320'].includes(quality)) throw new Error('Audio: calidad permitida 128, 192, 256 o 320 kbps');
  } else {
    if (bitrateInput) throw new Error('bitrate solo se usa para MP3');
    quality = normalizedQuality || '720';
    if (!['360', '480', '720', '1080'].includes(quality)) throw new Error('Video: calidad permitida 360, 480, 720 o 1080p');
  }
  return {
    format, quality,
    payload: {
      link: `https://www.youtube.com/watch?v=${videoId}`,
      format,
      audioBitrate: format === 'mp3' ? quality : '128',
      videoQuality: format === 'mp4' ? quality : '720',
      filenameStyle: 'pretty',
      vCodec: 'h264',
    },
  };
}


function buildNeoXrYoutubePayload(incoming, route) {
  const p = incoming.searchParams;
  const urlParam = (p.get('url') || '').trim();
  const linkParam = (p.get('link') || '').trim();
  if (urlParam && linkParam && urlParam !== linkParam) throw new Error('Usá url o link, no valores diferentes');
  const input = urlParam || linkParam;
  if (!input || input.length > 500) throw new Error('Ingresá un enlace válido de YouTube en url');
  let u;
  try { u = new URL(input); } catch { throw new Error('URL de YouTube inválida'); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) throw new Error('La URL debe usar HTTPS de YouTube');
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  let videoId = '';
  if (host === 'youtu.be') videoId = u.pathname.split('/').filter(Boolean)[0] || '';
  else if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
    if (u.pathname === '/watch') videoId = u.searchParams.get('v') || '';
    else {
      const parts = u.pathname.split('/').filter(Boolean);
      if (['shorts', 'embed', 'live'].includes(parts[0])) videoId = parts[1] || '';
    }
  } else throw new Error('Solo se aceptan enlaces de YouTube');
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) throw new Error('No se encontró un ID de video válido');

  const format = String(p.get('format') || '').trim().toLowerCase();
  if (format && !['mp3', 'mp4'].includes(format)) throw new Error('format debe ser mp3 o mp4');
  let type = route.youtubeType || String(p.get('type') || '').trim().toLowerCase();
  if (!type && route.path === '/youtube-cnv') type = format === 'mp4' ? 'video' : 'audio';
  if (!type && format) type = format === 'mp4' ? 'video' : 'audio';
  if (!['audio', 'video'].includes(type)) throw new Error('type debe ser audio o video');
  if (route.youtubeType && p.has('type') && p.get('type').trim().toLowerCase() !== route.youtubeType) {
    throw new Error('Este endpoint solo admite type=' + route.youtubeType);
  }
  if (format && ((format === 'mp3' && type !== 'audio') || (format === 'mp4' && type !== 'video'))) {
    throw new Error('format y type no coinciden');
  }

  const rawQuality = String(p.get('quality') || '').trim().toLowerCase();
  let quality;
  if (type === 'audio') {
    quality = rawQuality ? (rawQuality.endsWith('kbps') ? rawQuality : rawQuality.replace(/p$/, '') + 'kbps') : '128kbps';
    if (!/^(64|96|128|160|192|256|320)kbps$/.test(quality)) throw new Error('Audio: quality permitida 64, 96, 128, 160, 192, 256 o 320kbps');
  } else {
    quality = rawQuality ? (rawQuality.endsWith('p') ? rawQuality : rawQuality + 'p') : '720p';
    if (!/^(144|240|360|480|720|1080|1440|2160)p$/.test(quality)) throw new Error('Video: quality permitida 144p, 240p, 360p, 480p, 720p, 1080p, 1440p o 2160p');
  }
  return { url: 'https://www.youtube.com/watch?v=' + videoId, type, quality, format: type === 'audio' ? 'mp3' : 'mp4' };
}

function buildNeoXrYtsPayload(incoming) {
  const q = String(incoming.searchParams.get('q') || '').trim();
  if (!q) throw new Error('Ingresá el texto que querés buscar en q');
  if (q.length > 200) throw new Error('La búsqueda no puede superar los 200 caracteres');
  if (/[\u0000-\u001F\u007F]/.test(q)) throw new Error('La búsqueda contiene caracteres no permitidos');
  return { q };
}

function secretRedact(text) {
  if (!conf.key) return text;
  // Ocultar también la clave en URL encoding cuando el proveedor ecoa la URL.
  const variants = new Set([conf.key, encodeURIComponent(conf.key), new URLSearchParams({ k: conf.key }).toString().slice(2)]);
  let result = text;
  for (const value of variants) if (value) result = result.split(value).join('[CLAVE_OCULTA]');
  return result;
}
// Consola limpia por defecto: solicitudes normales y enlaces caducados no son errores del servidor.
// Los errores repetidos se resumen para que un fallo de origen no inunde el panel.
// Nunca registrar query strings, tokens /dl/, cabeceras ni claves privadas.
const recentHttpErrors = new Map();
function safeLogRoute(req) {
  let pathname;
  try { pathname = new URL(req.url, 'http://localhost').pathname; }
  catch { return '/'; }
  if (pathname.startsWith('/dl/')) return '/dl/[token]';
  if (/^\/api\/[a-zA-Z0-9_/-]{1,100}$/.test(pathname)) return pathname;
  if (['/health', '/', '/catalog', '/sections', '/openapi.json', '/docs'].includes(pathname)) return pathname;
  return '/otra-ruta';
}
function logLine(req, status, start) {
  if (conf.logLevel === 'quiet') return;
  const now = Date.now();
  if (conf.logLevel === 'all' || conf.logLevel === 'debug') {
    console.log(`${new Date(now).toISOString()} ${req.method} ${safeLogRoute(req)} HTTP ${status} ${now - start}ms`);
    return;
  }
  if (status < 500) return; // 200 / 304 / 404 / 410 / 429: no saturan la consola.
  const last = recentHttpErrors.get(status);
  if (last && now - last.at < conf.logErrorWindowMs) {
    last.suppressed++;
    return;
  }
  const repeated = last?.suppressed ? ` | ${last.suppressed} error(es) repetido(s) omitido(s)` : '';
  console.warn(`${new Date(now).toISOString()} [Zorvyn] HTTP ${status} en ${req.method} ${safeLogRoute(req)}${repeated}`);
  recentHttpErrors.set(status, { at: now, suppressed: 0 });
  // Hay pocos códigos HTTP posibles; acotar el mapa tras una pausa larga.
  if (recentHttpErrors.size > 20) {
    for (const [code, item] of recentHttpErrors) if (now - item.at >= 3600000) recentHttpErrors.delete(code);
  }
}
function debugWarning(label, err) {
  if (conf.logLevel !== 'debug') return;
  // err.message puede contener URLs, tokens o claves del proveedor: no imprimirlo.
  console.warn(`[Zorvyn:debug] ${label}: ${err?.name || 'Error'}`);
}

// Streaming bajo demanda sin guardar MP3/MP4 en RAM o disco. No elude
// bloqueos del proveedor: si el origen rechaza a la VPS se devuelve un error.
async function temporaryDownload(req, res, incoming) {
  if (!conf.streamEnabled) { reply(res, 404, { status: false, message: 'Descargas deshabilitadas' }); return; }
  if (!['GET', 'HEAD'].includes(req.method)) {
    reply(res, 405, { status: false, message: 'Solo GET o HEAD' }, { Allow: 'GET, HEAD' }); return;
  }
  if (incoming.search) { reply(res, 400, { status: false, message: 'El enlace de descarga no admite parámetros' }); return; }
  const entry = streamStore.get(incoming.pathname.slice('/dl/'.length));
  if (!entry) { reply(res, 410, { status: false, message: 'Enlace caducado o inválido; generá otro' }); return; }
  const quota = limited(clientIp(req));
  if (quota.blocked) { reply(res, 429, { status: false, message: 'Límite temporal por IP' }, { 'Retry-After': String(quota.retry) }); return; }
  if (entry.active) { reply(res, 409, { status: false, message: 'Esta descarga ya está en curso' }); return; }
  if (active >= conf.maxConcurrent || activeStreams >= conf.streamConcurrent) {
    reply(res, 503, { status: false, message: 'Descargas ocupadas; intentá más tarde' }, { 'Retry-After': '3' }); return;
  }
  active++; activeStreams++; entry.active = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), conf.streamTimeoutMs);
  timer.unref();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const reqHeaders = { 'Accept': 'audio/mpeg,video/mp4,application/octet-stream,*/*;q=0.8', 'User-Agent': 'Zorvyn-API/1.7' };
    if (typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range)) {
      reqHeaders.Range = req.headers.range;
    }
    const upstream = await fetch(entry.link, {
      method: req.method, headers: reqHeaders, signal: controller.signal,
      redirect: 'manual', cache: 'no-store',
    });
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      const reason = [401, 403, 429].includes(upstream.status)
        ? 'El proveedor ha rechazado la descarga desde la VPS; Zorvyn no puede omitir esa restricción'
        : 'El archivo ya no está disponible en el servidor de origen';
      reply(res, 502, { status: false, message: reason, upstream_status: upstream.status });
      return;
    }
    const contentType = String(upstream.headers.get('content-type') || '').toLowerCase();
    // Algunas páginas antibot regresan 200 con HTML: nunca entregarlas como medios.
    if (/^(text\/html|application\/(?:json|xml)|text\/plain)/.test(contentType)) {
      await upstream.body?.cancel().catch(() => {});
      reply(res, 502, { status: false, message: 'El servidor de origen no entregó un archivo de audio o video' });
      return;
    }
    if (req.headers.range && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => {});
      reply(res, 502, { status: false, message: 'El origen no admite el rango solicitado' });
      return;
    }
    const sizeHeader = upstream.headers.get('content-length');
    if (sizeHeader && Number(sizeHeader) > conf.streamMaxBytes) {
      await upstream.body?.cancel().catch(() => {});
      reply(res, 413, { status: false, message: 'El archivo supera el límite configurado' });
      return;
    }
    const headers = {
      'Content-Type': entry.format === 'mp4' ? 'video/mp4' : 'audio/mpeg',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(cleanFilename(entry.filename, entry.format))}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    for (const key of ['content-range', 'accept-ranges']) {
      const value = upstream.headers.get(key);
      if (value) headers[key] = value;
    }
    // No pasar cookies ni cabeceras internas; Content-Length se omite para
    // mantener compatibilidad con fetch y transfer-encoding por chunks.
    res.writeHead(upstream.status, headers);
    if (req.method === 'HEAD' || !upstream.body) {
      await upstream.body?.cancel().catch(() => {});
      res.end();
      return;
    }
    let sent = 0;
    const meter = new Transform({
      transform(chunk, enc, done) {
        sent += chunk.length;
        if (sent > conf.streamMaxBytes) done(new Error('STREAM_MAX_BYTES')); else done(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(upstream.body), meter, res);
  } catch (err) {
    if (!res.headersSent) reply(res, controller.signal.aborted ? 504 : 502, { status: false, message: controller.signal.aborted ? 'La transferencia agotó su tiempo' : 'No se pudo transmitir el archivo desde el origen' });
    else if (!res.destroyed) res.destroy();
    debugWarning('Streaming', err);
  } finally {
    clearTimeout(timer);
    active--; activeStreams--; entry.active = false;
  }
}

const server = http.createServer(async (req, res) => {
  const began = Date.now();
  res.on('finish', () => logLine(req, res.statusCode, began));
  cors(res);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.url.length > 4096) { reply(res, 414, { status: false, message: 'URL demasiado larga' }); return; }
  let incoming;
  try { incoming = new URL(req.url, 'http://localhost'); }
  catch { reply(res, 400, { status: false, message: 'URL inválida' }); return; }

  if (req.method === 'GET' && incoming.pathname === '/health') {
    reply(res, 200, { status: true, service: conf.brand, version: VERSION, uptime_seconds: Math.floor(process.uptime()) });
    return;
  }
  if (req.method === 'GET' && (incoming.pathname === '/' || incoming.pathname === '/docs')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'", 'X-Content-Type-Options': 'nosniff' });
    res.end(publicPage());
    return;
  }
  if (req.method === 'GET' && (incoming.pathname === '/api' || incoming.pathname === '/api/' || incoming.pathname === '/endpoints.json')) {
    reply(res, 200, publicEndpointIndex(), {}, 2);
    return;
  }
  if (req.method === 'GET' && incoming.pathname === '/style.css') {
    res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
    res.end(publicCss); return;
  }
  if (req.method === 'GET' && incoming.pathname === '/app.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
    res.end(publicJs); return;
  }
  if (req.method === 'GET' && incoming.pathname === '/openapi.json') {
    reply(res, 200, openApiSpecification());
    return;
  }
  if (req.method === 'GET' && incoming.pathname === '/sections') {
    const groups = new Map();
    for (const [name, route] of routes) {
      const category = route.category;
      if (!groups.has(category)) groups.set(category, { name: category, total: 0, tested: 0, endpoints: [] });
      const section = groups.get(category);
      section.total += 1;
      if (route.verified) section.tested += 1;
      section.endpoints.push('/api/' + name);
    }
    reply(res, 200, { name: conf.brand, version: VERSION, source: 'Catálogo local; no es un inventario oficial vigente', sections: [...groups.values()], total_endpoints: routes.size });
    return;
  }
  if (req.method === 'GET' && incoming.pathname === '/catalog') {
    reply(res, 200, { name: conf.brand, version: VERSION, usage: '/api/{endpoint}',
      dynamic: { enabled: conf.dynamicRoutes, methods: conf.dynamicRoutes ? (conf.dynamicPost ? ['GET', 'POST'] : ['GET']) : [],
        path_example: '/api/categoria/metodo', description: 'Las rutas que no figuran en el catálogo también se pueden consultar si el proveedor las admite.',
        blocked_prefixes: conf.blockedPrefixes },
      routes: routeInfo(), total: routes.size, tested: [...routes.values()].filter(r => r.verified).length, health: '/health' });
    return;
  }
  if (incoming.pathname.startsWith('/dl/')) {
    await temporaryDownload(req, res, incoming);
    return;
  }
  if (!incoming.pathname.startsWith('/api/')) { reply(res, 404, { status: false, message: 'Ruta no encontrada' }); return; }
  // Rutas conocidas en routes.json + reenvío dinámico para rutas nuevas.
  // Validar la ruta EXACTA, sin % codificados, barras dobles ni segmentos especiales:
  // no convertir Zorvyn en un proxy abierto o exponer paneles/credenciales.
  const endpoint = incoming.pathname.slice('/api/'.length);
  if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(endpoint) || endpoint.length > 160 || endpoint.split('/').length > 8) {
    reply(res, 400, { status: false, message: 'Ruta API inválida' }); return;
  }
  const route = routes.get(endpoint);
  if (!route && !conf.dynamicRoutes) { reply(res, 404, { status: false, message: 'Endpoint no habilitado' }); return; }
  const firstSegment = endpoint.split('/')[0].toLowerCase();
  if (conf.blockedPrefixes.includes(firstSegment)) {
    reply(res, 403, { status: false, message: 'Esta ruta no es pública' }); return;
  }
  const allowedMethods = route?.methods || (conf.dynamicPost ? ['GET', 'POST'] : ['GET']);
  if (!allowedMethods.includes(req.method)) {
    reply(res, 405, { status: false, message: 'Método no permitido' }, { Allow: allowedMethods.join(', ') });
    return;
  }
  if (endpoint === 'gpt4' && !String(incoming.searchParams.get('q') || '').trim()) {
    reply(res, 400, { status: false, message: 'Ingresá el texto que querés consultar en q' }); return;
  }
  if (route?.handler !== 'cnv' && route?.handler !== 'youtube-search' && !conf.key) { reply(res, 503, { status: false, message: 'Falta configurar API_KEY en el servidor' }); return; }
  const quota = limited(clientIp(req));
  if (quota.blocked) { reply(res, 429, { status: false, message: 'Límite temporal por IP', retry_after_seconds: quota.retry }, { 'Retry-After': String(quota.retry) }); return; }
  if (active >= conf.maxConcurrent) { reply(res, 503, { status: false, message: 'Servidor ocupado; vuelve a intentar' }, { 'Retry-After': '2' }); return; }


  // Búsqueda de YouTube: InnerTube sin clave primero; el proveedor actual queda como respaldo.
  if (route?.handler === 'youtube-search') {
    if (!conf.youtubeSearchEnabled) { reply(res, 503, { status: false, message: 'Búsqueda de YouTube deshabilitada en este servidor' }); return; }
    let request;
    try { request = buildNeoXrYtsPayload(incoming); }
    catch (err) { reply(res, 400, { status: false, message: err.message }); return; }
    active++;
    try {
      try {
        const { youtubeiYts } = await import('./providers/youtubei-yts.mjs');
        const videos = await youtubeiYts({ q: request.q });
        if (videos.length) {
          reply(res, 200, { status: true, service: conf.brand, data: videos });
          return;
        }
      } catch (err) {
        debugWarning('YouTube InnerTube Search', err);
      }

      // Si InnerTube falla o no encuentra videos, se conserva la API anterior como fallback.
      if (!conf.key) {
        reply(res, 502, { status: false, message: 'No se pudo completar la búsqueda de YouTube' });
        return;
      }
      const { neoxrYts } = await import('./providers/neoxr-yts.mjs');
      const result = await neoxrYts({ endpoint: new URL('yts', conf.base).toString(), apiKey: conf.key, ...request, timeoutMs: conf.timeoutMs });
      const normalized = normalizeApiJson(result.body, result.httpStatus);
      const safe = JSON.parse(secretRedact(JSON.stringify(normalized)));
      if (!safe.status) { reply(res, 502, { status: false, message: 'No se pudo completar la búsqueda de YouTube' }); return; }
      reply(res, 200, safe);
    } catch (err) {
      debugWarning('YouTube Search Fallback', err);
      reply(res, 502, { status: false, message: 'No se pudo completar la búsqueda de YouTube' });
    } finally { active--; }
    return;
  }

  // La conversión de YouTube se realiza en el servidor; la clave nunca se acepta desde el cliente.
  if (route?.handler === 'youtube-download') {
    if (!conf.neoxrYoutubeEnabled) { reply(res, 503, { status: false, message: 'Integración YouTube deshabilitada en este servidor' }); return; }
    let request;
    try { request = buildNeoXrYoutubePayload(incoming, route); }
    catch (err) { reply(res, 400, { status: false, message: err.message }); return; }
    active++;
    try {
      const { neoxrYoutube } = await import('./providers/neoxr-youtube.mjs');
      const result = await neoxrYoutube({ endpoint: conf.neoxrYoutubeEndpoint, apiKey: conf.key, ...request, timeoutMs: conf.timeoutMs });
      const normalized = normalizeApiJson(result.body, result.httpStatus);
      const safe = JSON.parse(secretRedact(JSON.stringify(normalized)));
      if (!safe.status) { reply(res, 502, { status: false, message: 'No se pudo completar la conversión de YouTube', upstream_status: result.httpStatus }); return; }
      reply(res, 200, safe);
    } catch (err) {
      debugWarning('YouTube Download', err);
      reply(res, 502, { status: false, message: 'No se pudo completar la conversión de YouTube' });
    } finally { active--; }
    return;
  }

  // Rutas de conversión no requieren API_KEY principal (no pertenecen a ese origen).
  if (route?.handler === 'cnv') {
    if (!conf.cnvEnabled) { reply(res, 503, { status: false, message: 'Conversor deshabilitado en este servidor' }); return; }
    let request;
    try { request = buildCnvPayload(incoming, route); }
    catch (err) { reply(res, 400, { status: false, message: err.message }); return; }
    active++;
    try {
      const { cnvConvert } = await import('./providers/cnv.mjs');
      const result = await cnvConvert(request.payload);
      if (typeof result?.url !== 'string' || !/^https?:\/\//i.test(result.url)) throw new Error('Enlace de descarga inválido');
      // URL temporal propia: oculta el origen, evita guardar archivos en disco.
      // Solo sirve si el proveedor autoriza y permite que la VPS descargue el medio.
      let tokenInfo = null;
      if (conf.streamEnabled) {
        const safeLink = allowedDownloadUrl(result.url, conf.streamAllowedHosts, conf.streamTestLoopback);
        if (!safeLink) {
          reply(res, 502, { status: false, message: 'El enlace recibido no pertenece a un host de descarga autorizado' });
          return;
        }
        tokenInfo = streamStore.create(safeLink, {
          format: request.format, filename: cleanFilename(result.filename, request.format)
        });
        if (!tokenInfo) {
          reply(res, 503, { status: false, message: 'Demasiadas descargas temporales activas' });
          return;
        }
      }
      const streamPath = tokenInfo ? `/dl/${tokenInfo.token}` : null;
      const streamUrl = streamPath ? conf.publicBase + streamPath : null;
      reply(res, 200, {
        status: true, service: conf.brand,
        data: {
          format: request.format,
          quality: request.quality + (request.format === 'mp3' ? 'kbps' : 'p'),
          url: streamUrl || result.url,
          ...(streamUrl ? { stream_url: streamUrl, expires_in_seconds: conf.streamTtl, expires_at: new Date(tokenInfo.expiresAt).toISOString() } : {}),
          ...(typeof result.filename === 'string' ? { filename: result.filename.slice(0, 250) } : {}),
        },
      });
    } catch (err) {
      // Los mensajes de error del servicio no se muestran a usuarios públicos.
      debugWarning('Conversor externo', err);
      reply(res, 502, { status: false, message: 'No se pudo generar el enlace; conversor temporalmente no disponible' });
    } finally { active--; }
    return;
  }

  // Nunca aceptar claves enviadas por el público ni dejar elegir otros hosts.
  const upstream = new URL((route?.path || '/' + endpoint).replace(/^\//, ''), conf.base);
  for (const [k, v] of incoming.searchParams) {
    if (!['apikey', 'api_key', conf.keyParam.toLowerCase()].includes(k.toLowerCase())) upstream.searchParams.append(k, v);
  }
  const headers = { Accept: req.headers.accept || '*/*', 'User-Agent': 'Zorvyn-Gateway/1.6' };
  if (conf.keyMode === 'query') upstream.searchParams.set(conf.keyParam, conf.key);
  if (conf.keyMode === 'header') headers[conf.keyHeader] = conf.key;
  if (conf.keyMode === 'bearer') headers.Authorization = `Bearer ${conf.key}`;
  if (req.headers.range && /^bytes=\d*-\d*$/.test(req.headers.range)) headers.Range = req.headers.range;
  let body;
  if (req.method === 'POST') {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!['application/json', 'application/x-www-form-urlencoded'].includes(type)) {
      reply(res, 415, { status: false, message: 'POST solo admite JSON o formularios URL encoded' });
      return;
    }
    const declaredLength = Number(req.headers['content-length'] || 0);
    if (declaredLength > conf.maxBodyBytes) { reply(res, 413, { status: false, message: 'Cuerpo demasiado grande' }); return; }
    try { body = await readSmallBody(req); }
    catch (err) { if (!res.destroyed) reply(res, err.status || 400, { status: false, message: err.status === 413 ? 'Cuerpo demasiado grande' : 'Solicitud interrumpida' }); return; }
    // Evitar que un consumidor reemplace la credencial enviada por el servidor.
    try {
      if (type === 'application/json') {
        const obj = JSON.parse(body.toString('utf8'));
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          for (const key of Object.keys(obj)) if (['apikey', 'api_key', conf.keyParam.toLowerCase()].includes(key.toLowerCase())) delete obj[key];
          body = Buffer.from(JSON.stringify(obj));
        }
      } else {
        const form = new URLSearchParams(body.toString('utf8'));
        for (const key of Array.from(form.keys())) if (['apikey', 'api_key', conf.keyParam.toLowerCase()].includes(key.toLowerCase())) form.delete(key);
        body = Buffer.from(form.toString());
      }
    } catch { reply(res, 400, { status: false, message: 'Cuerpo POST inválido' }); return; }
    headers['Content-Type'] = type;
  }

  active++;
  const controller = new AbortController();
  // Remini waits for the connected service without a local timeout; a client disconnect still aborts the request.
  const timer = route?.path === '/remini' ? null : setTimeout(() => controller.abort(), conf.timeoutMs);
  if (timer) timer.unref();
  res.once('close', () => { if (!res.writableEnded) controller.abort(); });
  try {
    const upstreamResponse = await fetch(upstream, {
      method: req.method,
      body,
      headers,
      signal: controller.signal,
      redirect: 'manual', // No seguir redirecciones externas que pudieran exponer la clave.
      cache: 'no-store',
    });
    if (upstreamResponse.status >= 300 && upstreamResponse.status < 400) {
      reply(res, 502, { status: false, message: 'El proveedor devolvió una redirección no admitida' });
      await upstreamResponse.body?.cancel();
      return;
    }
    const type = String(upstreamResponse.headers.get('content-type') || 'application/octet-stream');
    const status = upstreamResponse.status;
    const responseHeaders = {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    // fetch puede descomprimir automáticamente: no reenviar Content-Length ni Content-Encoding.
    for (const header of ['content-disposition', 'content-range', 'accept-ranges']) {
      const value = upstreamResponse.headers.get(header);
      if (value) responseHeaders[header] = sanitizePublicValue(secretRedact(value));
    }
    const isText = /^(application\/(?:json|[^;]+\+json)|text\/)/i.test(type);
    if (isText && upstreamResponse.body) {
      let data;
      try { data = await readMaxUpstream(upstreamResponse.body, conf.maxJsonBytes); }
      catch (err) {
        reply(res, 502, { status: false, message: 'Respuesta de texto excede el máximo configurado' });
        return;
      }
      const decoded = sanitizePublicValue(secretRedact(data.toString('utf8')));
      if (/^(application\/(?:json|[^;]+\+json))/i.test(type)) {
        let parsed;
        try { parsed = JSON.parse(decoded); }
        catch {
          reply(res, 502, { status: false, message: 'Respuesta JSON inválida del servicio' });
          return;
        }
        reply(res, status, normalizeApiJson(parsed, status));
      } else {
        // El texto no JSON conserva su formato; nunca cargar más de MAX_JSON_BYTES.
        res.writeHead(status, responseHeaders);
        res.end(decoded);
      }
    } else {
      res.writeHead(status, responseHeaders);
      if (upstreamResponse.body) await pipeline(Readable.fromWeb(upstreamResponse.body), res);
      else res.end();
    }
  } catch (err) {
    if (!res.headersSent) {
      const timeout = controller.signal.aborted;
      reply(res, timeout ? 504 : 502, { status: false, message: timeout ? 'Tiempo de espera agotado' : 'No se pudo conectar con la API de origen' });
    } else if (!res.destroyed) res.destroy();
    debugWarning('Servicio externo', err);
  } finally {
    clearTimeout(timer);
    active--;
  }
});
server.headersTimeout = 15000;
server.requestTimeout = 30000;
server.listen(conf.port, conf.host, () => {
  console.log(`${conf.brand} escuchando en ${conf.host}:${conf.port} | rutas=${routes.size} | clave=${conf.key ? 'configurada' : 'pendiente'}`);
});

// Al retirar una versión, dejar de aceptar solicitudes nuevas y completar las
// que ya están en curso antes de salir. El supervisor cambia el tráfico primero.
let shuttingDown = false;
function gracefulClose(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Cerrando ordenadamente por ${signal}; esperando solicitudes activas`);
  const force = setTimeout(() => process.exit(1), 120000);
  force.unref();
  server.close(() => {
    clearTimeout(force);
    process.exit(0);
  });
  server.closeIdleConnections?.();
}
process.on('SIGTERM', () => gracefulClose('SIGTERM'));
process.on('SIGINT', () => gracefulClose('SIGINT'));

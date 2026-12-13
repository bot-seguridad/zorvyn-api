const CACHE_TTL_MS = 3 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const REQUEST_TIMEOUT_MS = 12000;

let session;
let clientFactoryForTests;
const searchCache = new Map();
const inFlight = new Map();

function readText(value) {
  if (typeof value === 'string') return value.trim();
  if (value == null) return '';
  if (typeof value.text === 'string') return value.text.trim();
  if (typeof value.simpleText === 'string') return value.simpleText.trim();
  if (typeof value.toString === 'function') {
    const result = value.toString();
    if (result && result !== '[object Object]') return String(result).trim();
  }
  return '';
}

function parseCount(value) {
  const source = readText(value);
  if (!source) return null;
  const match = source.match(/([\d.,]+)\s*(k|m|b|mil|mill[oó]n(?:es)?|bill[oó]n(?:es)?)?/i);
  if (!match) return null;
  const raw = match[1];
  const suffix = (match[2] || '').toLowerCase();
  let number;
  if (suffix) {
    let normalized = raw;
    if (normalized.includes(',') && normalized.includes('.')) {
      const decimal = normalized.lastIndexOf(',') > normalized.lastIndexOf('.') ? ',' : '.';
      const thousands = decimal === ',' ? '.' : ',';
      normalized = normalized.split(thousands).join('').replace(decimal, '.');
    } else if (/[,.]/.test(normalized)) {
      const separator = normalized.includes(',') ? ',' : '.';
      const pieces = normalized.split(separator);
      normalized = pieces.length === 2 && pieces[1].length <= 2
        ? pieces[0].replace(/[,.]/g, '') + '.' + pieces[1]
        : pieces.join('');
    }
    number = Number(normalized);
    if (!Number.isFinite(number)) return null;
    if (suffix === 'k' || suffix === 'mil') number *= 1e3;
    else if (suffix === 'm' || suffix.startsWith('mill')) number *= 1e6;
    else if (suffix === 'b' || suffix.startsWith('bill')) number *= 1e9;
  } else {
    const digits = raw.replace(/\D/g, '');
    number = digits ? Number(digits) : NaN;
  }
  return Number.isFinite(number) ? Math.round(number) : null;
}

function formatDuration(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  const remainder = value % 60;
  return hours
    ? hours + ':' + String(minutes).padStart(2, '0') + ':' + String(remainder).padStart(2, '0')
    : minutes + ':' + String(remainder).padStart(2, '0');
}

function lockupRows(node) {
  const rows = node?.metadata?.metadata?.metadata_rows ||
    node?.metadata?.metadata?.metadataRows || [];
  return Array.from(rows || []).map(row => {
    const parts = row?.metadata_parts || row?.metadataParts || row?.contents || [];
    return Array.from(parts || []).map(part => readText(part?.text ?? part)).filter(Boolean);
  });
}

function normalizeVideo(node) {
  if (!node || typeof node !== 'object') return null;
  const type = node.type || node.constructor?.type || '';
  const isLockup = type === 'LockupView' || node.content_type === 'VIDEO';
  if (isLockup && node.content_type && !['VIDEO', 'MOVIE', 'SHORT', 'STATION'].includes(node.content_type)) return null;
  if (!isLockup && type && type !== 'Video') return null;

  const videoId = String(isLockup ? (node.content_id || '') : (node.video_id || node.id || '')).trim();
  if (!/^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) return null;

  const rows = isLockup ? lockupRows(node) : [];
  const rowTexts = rows.flat();
  const title = readText(isLockup ? node.metadata?.title : node.title);
  const authorName = isLockup
    ? (rows.find(row => row.length)?.[0] || '')
    : readText(node.author?.name || node.author);
  const viewText = isLockup
    ? (rowTexts.find(value => /(visualizaciones|vistas|views?)/i.test(value)) || '')
    : readText(node.view_count || node.short_view_count);
  const published = isLockup
    ? (rowTexts.find(value => /(hace\s|ago\b|ayer\b|hoy\b|transmitid|publicad)/i.test(value)) || '')
    : readText(node.published || node.published_time_text);
  let duration = {};
  try { duration = node.duration || {}; } catch {}
  const seconds = Math.max(0, Number(duration.seconds) || 0);
  const timestamp = readText(duration.text || node.length_text) || (seconds ? formatDuration(seconds) : '');

  let image = '';
  if (isLockup) {
    const contentImage = node.content_image;
    const thumbnail = contentImage?.primary_thumbnail || contentImage;
    image = readText(thumbnail?.image?.[0]?.url || thumbnail?.image?.[0]?.source);
  } else {
    image = readText(node.best_thumbnail?.url || node.thumbnails?.[0]?.url);
  }

  const authorUrl = readText(node.author?.url || node.author?.endpoint?.url ||
    node.author?.navigation_endpoint?.url) ||
    (node.author?.browse_id ? 'https://www.youtube.com/channel/' + node.author.browse_id : '');

  return {
    type: 'video',
    videoId,
    url: 'https://www.youtube.com/watch?v=' + videoId,
    title,
    description: readText(node.description || node.description_snippet),
    image,
    thumbnail: image,
    seconds,
    timestamp,
    duration: { seconds, timestamp },
    ago: published,
    views: parseCount(viewText),
    author: { name: authorName, ...(authorUrl ? { url: authorUrl } : {}) }
  };
}

async function getClient() {
  if (!session) {
    const options = {
      retrieve_player: false,
      lang: 'es',
      location: 'AR',
      fetch: (input, init = {}) => {
        const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
        return fetch(input, {
          ...init,
          signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
        });
      }
    };
    const task = (async () => {
      if (clientFactoryForTests) return clientFactoryForTests(options);
      const { Innertube } = await import('youtubei.js');
      return Innertube.create(options);
    })();
    session = task;
    task.catch(() => {
      if (session === task) session = undefined;
    });
  }
  return session;
}

function cloneResults(results) {
  return JSON.parse(JSON.stringify(results));
}

export async function youtubeiYts({ q }) {
  const query = typeof q === 'string' ? q.trim() : '';
  if (!query || query.length > 200) throw new Error('La búsqueda debe tener entre 1 y 200 caracteres');
  const key = query.toLocaleLowerCase('es-AR');
  const cached = searchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cloneResults(cached.results);
  if (cached) searchCache.delete(key);
  if (inFlight.has(key)) return cloneResults(await inFlight.get(key));

  const task = (async () => {
    const client = await getClient();
    const result = await client.search(query, { type: 'video' });
    let items = [];
    try { items = Array.from(result?.videos || []); } catch {}
    if (!items.length && Array.isArray(result?.results)) items = result.results;
    const seen = new Set();
    const videos = [];
    for (const item of items) {
      const video = normalizeVideo(item);
      if (!video || seen.has(video.videoId)) continue;
      seen.add(video.videoId);
      videos.push(video);
      if (videos.length >= 20) break;
    }
    searchCache.delete(key);
    searchCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, results: videos });
    while (searchCache.size > MAX_CACHE_ENTRIES) searchCache.delete(searchCache.keys().next().value);
    return videos;
  })();

  inFlight.set(key, task);
  try {
    return cloneResults(await task);
  } finally {
    if (inFlight.get(key) === task) inFlight.delete(key);
  }
}

export function setInnertubeFactoryForTests(factory) {
  if (typeof factory !== 'function') throw new TypeError('La fábrica de prueba debe ser una función');
  clientFactoryForTests = factory;
  session = undefined;
  searchCache.clear();
  inFlight.clear();
}

export function resetInnertubeForTests() {
  clientFactoryForTests = undefined;
  session = undefined;
  searchCache.clear();
  inFlight.clear();
}

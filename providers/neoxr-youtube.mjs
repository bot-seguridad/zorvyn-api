const DEFAULT_ENDPOINT = 'https://api.neoxr.eu/api/youtube';
const MAX_RESPONSE_BYTES = 1024 * 1024;

export async function neoxrYoutube({ endpoint = DEFAULT_ENDPOINT, apiKey, url, type, quality, timeoutMs = 25000 }) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) throw new Error('Falta configurar API_KEY en el .env del servidor');
  const target = new URL(endpoint || DEFAULT_ENDPOINT);
  if (target.protocol !== 'https:' && !(process.env.NODE_ENV === 'test' && target.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(target.hostname))) {
    throw new Error('El endpoint NeoXR debe usar HTTPS');
  }
  target.searchParams.set('url', url);
  target.searchParams.set('type', type);
  target.searchParams.set('quality', quality);
  target.searchParams.set('apikey', apiKey.trim());
  const response = await fetch(target, {
    method: 'GET',
    headers: { Accept: 'application/json', 'User-Agent': 'Zorvyn-API/1.8.2' },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error',
    cache: 'no-store',
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_RESPONSE_BYTES) throw new Error('La respuesta de NeoXR supera el tamaño permitido');
  let body;
  try { body = JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error('NeoXR devolvió una respuesta no JSON (HTTP ' + response.status + ')'); }
  return { httpStatus: response.status, body };
}

const DEFAULT_ENDPOINT = 'https://api.neoxr.eu/api/yts';
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export async function neoxrYts({ endpoint = DEFAULT_ENDPOINT, apiKey, q, timeoutMs = 25000 }) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new Error('Falta configurar API_KEY en el .env del servidor');
  }
  const query = typeof q === 'string' ? q.trim() : '';
  if (!query || query.length > 200) throw new Error('La búsqueda debe tener entre 1 y 200 caracteres');

  const target = new URL(endpoint || DEFAULT_ENDPOINT);
  const testLoopback = process.env.NODE_ENV === 'test' && ['127.0.0.1', 'localhost'].includes(target.hostname);
  if (
    target.pathname !== '/api/yts' ||
    target.username ||
    target.password ||
    target.search ||
    target.hash ||
    (!testLoopback && (target.protocol !== 'https:' || target.hostname !== 'api.neoxr.eu')) ||
    (testLoopback && target.protocol !== 'http:')
  ) {
    throw new Error('El endpoint NeoXR YTS debe ser https://api.neoxr.eu/api/yts');
  }

  target.searchParams.set('q', query);
  target.searchParams.set('apikey', apiKey.trim());
  const response = await fetch(target, {
    method: 'GET',
    headers: { Accept: 'application/json', 'User-Agent': 'Zorvyn-API/1.8.6' },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error',
    cache: 'no-store',
  });
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (declaredLength > MAX_RESPONSE_BYTES) throw new Error('La respuesta de NeoXR supera el tamaño permitido');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_RESPONSE_BYTES) throw new Error('La respuesta de NeoXR supera el tamaño permitido');
  let body;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error('NeoXR devolvió una respuesta no JSON (HTTP ' + response.status + ')');
  }
  return { httpStatus: response.status, body };
}

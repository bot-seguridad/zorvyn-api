'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');


function writeYoutubeiStub(root) {
  const moduleDir = path.join(root, 'node_modules', 'youtubei.js');
  fs.mkdirSync(moduleDir, { recursive: true });
  fs.writeFileSync(path.join(moduleDir, 'package.json'), JSON.stringify({
    name: 'youtubei.js', version: '18.3.0', type: 'module', exports: './index.js'
  }));
  const stubSource = [
    "export const Innertube = {",
    "  async create(options) {",
    "    if (options.retrieve_player !== false || options.lang !== 'es' || options.location !== 'AR') throw new Error('Opciones InnerTube incorrectas');",
    "    return {",
    "      async search(query, filters) {",
    "        if (filters?.type !== 'video') throw new Error('El tipo de búsqueda debe ser video');",
    "        if (query === 'explode') throw new Error('Fallo simulado de InnerTube');",
    "        const video = { type: 'Video', video_id: 'fKRtnMYMW08', title: { text: 'KOMANG - RAIM LAODE LYRIC OFFICIAL' }, author: { name: 'Raim Laode', url: 'https://youtube.com/channel/UC6CRezCe1QhJfNpdTOXx5Sg' }, description: 'Test video', duration: { seconds: 239, text: '3:59' }, view_count: { text: '238.930.087 visualizaciones' }, published: { text: 'hace 3 años' }, best_thumbnail: { url: 'https://i.ytimg.com/vi/fKRtnMYMW08/hq720.jpg' } };",
    "        const lockup = { type: 'LockupView', content_id: 'lockup12345', content_type: 'VIDEO', metadata: { title: { text: 'Video Lockup' }, metadata: { metadata_rows: [{ metadata_parts: [{ text: { text: 'Canal Lockup' } }] }, { metadata_parts: [{ text: { text: '12.345 visualizaciones' } }, { text: { text: 'hace 2 meses' } }] }] } }, content_image: { image: [{ url: 'https://i.ytimg.com/vi/lockup12345/hqdefault.jpg' }] }, duration: { seconds: 180, text: '3:00' } };",
    "        return { videos: query === 'lockup' ? [lockup] : [video, video] };",
    "      }",
    "    };",
    "  }",
    "};"
  ].join('\n');
  fs.writeFileSync(path.join(moduleDir, 'index.js'), stubSource);
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}
function listen(server) { return new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port))); }
function close(server) { return new Promise(r => server.close(r)); }
async function untilReady(url, child) {
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error('Gateway terminó antes de tiempo');
    try { const r = await fetch(url + '/health'); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('Gateway no arrancó');
}

test('Gateway: enrutamiento, streaming, ocultación de clave y límites', async () => {
  let seen = null;
  let ytsCalls = 0;
  const mock = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://localhost');
    seen = { pathname: u.pathname, key: u.searchParams.get('apikey'), url: u.searchParams.get('url'), image: u.searchParams.get('image'), q: u.searchParams.get('q'), method: req.method };
    if (u.pathname.endsWith('/yts')) {
      ytsCalls++;
      if (u.searchParams.get('q') === 'explode') {
        res.setHeader('Content-Type', 'text/plain');
        res.end('NeoXR private provider error');
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ creator: '@neoxr.js', status: true, data: [{ type: 'video', videoId: 'fKRtnMYMW08', url: 'https://youtube.com/watch?v=fKRtnMYMW08', title: 'KOMANG - RAIM LAODE LYRIC OFFICIAL', description: 'Test video', image: 'https://i.ytimg.com/vi/fKRtnMYMW08/hq720.jpg', thumbnail: 'https://i.ytimg.com/vi/fKRtnMYMW08/hq720.jpg', seconds: 239, timestamp: '3:59', duration: { seconds: 239, timestamp: '3:59' }, ago: '3y ago', views: 238930087, author: { name: 'Raim Laode', url: 'https://youtube.com/channel/UC6CRezCe1QhJfNpdTOXx5Sg' } }] }));
      return;
    }
    if (u.pathname.endsWith('/youtube')) {
      if ((u.searchParams.get('url') || '').includes('explode')) {
        res.setHeader('Content-Type', 'text/plain');
        res.end('NeoXR private provider error');
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ creator: '@neoxr.js – Wildan Izzudin', status: true, data: { url: 'https://media.example/converted.mp4' } }));
      return;
    }
    if (u.pathname.endsWith('/remini')) {
      await new Promise(r => setTimeout(r, 1500));
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ status: true, data: { enhanced: true } }));
      return;
    }
    if (u.pathname.endsWith('/ig') && u.searchParams.has('error')) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: false, creator: '@neoxr.js', message: 'NeoXR upstream error', data: { key: u.searchParams.get('apikey') } }));
      return;
    }
    if (u.pathname.endsWith('/tiktok') && u.searchParams.has('binary')) {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.end(Buffer.from([0, 1, 2, 3]));
      return;
    }
    if (u.pathname.endsWith('/tiktok')) {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ creator: '@neoxr.js – Wildan Izzudin', status: true, data: { id: '7697641092723854644', author: { uniqueId: 'anacoria19' }, video: 'https://media.example/video.mp4', audio: 'https://media.example/audio.mp3' } }));
      return;
    }
    if (u.pathname.endsWith('/post')) {
      const chunks = []; for await (const c of req) chunks.push(c);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ payload: Buffer.concat(chunks).toString(), key: u.searchParams.get('apikey') }));
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, echo: u.toString(), key: u.searchParams.get('apikey') }));
  });
  const upstreamPort = await listen(mock);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvyn-api-test-'));
  fs.copyFileSync(path.join(__dirname, '..', 'server.js'), path.join(scratch, 'server.js'));
  fs.mkdirSync(path.join(scratch, 'public'));
  fs.mkdirSync(path.join(scratch, 'lib'));
  fs.mkdirSync(path.join(scratch, 'providers'));
  fs.copyFileSync(path.join(__dirname, '..', 'providers', 'neoxr-yts.mjs'), path.join(scratch, 'providers', 'neoxr-yts.mjs'));
  fs.copyFileSync(path.join(__dirname, '..', 'providers', 'youtubei-yts.mjs'), path.join(scratch, 'providers', 'youtubei-yts.mjs'));
  writeYoutubeiStub(scratch);
  fs.copyFileSync(path.join(__dirname, '..', 'providers', 'neoxr-youtube.mjs'), path.join(scratch, 'providers', 'neoxr-youtube.mjs'));
  fs.copyFileSync(path.join(__dirname,'..','lib','temporary-streams.js'),path.join(scratch,'lib','temporary-streams.js'));
  for (const file of ['index.html', 'style.css', 'app.js']) {
    fs.copyFileSync(path.join(__dirname, '..', 'public', file), path.join(scratch, 'public', file));
  }
  fs.writeFileSync(path.join(scratch, 'routes.json'), JSON.stringify({
    ig: { path: '/ig', methods: ['GET'], description: 'Test IG' },
    tiktok: { path: '/tiktok', methods: ['GET'], description: 'Test binary' },
    post: { path: '/post', methods: ['POST'], description: 'Test POST' },
    remini: { path: '/remini', methods: ['GET'], description: 'Test Remini timeout' },
    yts: { path: '/yts', methods: ['GET'], description: 'Buscar videos de YouTube por texto', handler: 'youtube-search', params: [{ name: 'q', required: true, example: 'komang' }] },
    youtube: { path: '/youtube', methods: ['GET'], description: 'Convertir enlaces de YouTube a MP3 o MP4', handler: 'youtube-download', params: [{ name: 'url', required: true, example: 'https://youtu.be/fKRtnMYMW08' }, { name: 'type', required: true, example: 'video' }, { name: 'quality', required: true, example: '720p' }] },
  }));
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: scratch,
    env: { ...process.env, NODE_ENV: 'test', PORT: String(port), UPSTREAM_URL: `http://127.0.0.1:${upstreamPort}/api`, YOUTUBE_DOWNLOAD_ENDPOINT: `http://127.0.0.1:${upstreamPort}/api/youtube`, API_KEY: 'SECRETO_UNICO', BRAND_NAME: 'Zorvyn API', WHATSAPP_NUMBER: '5491123456789', RATE_LIMIT: '30', RATE_WINDOW_MS: '60000', MAX_CONCURRENT: '2', UPSTREAM_TIMEOUT_MS: '1000', TRUST_PROXY: 'none' },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    await untilReady(base, child);
    const health = await (await fetch(base + '/health')).json();
    assert.equal(health.status, true);
    assert.equal(health.service, 'Zorvyn API');
    const homeResponse = await fetch(base + '/');
    assert.equal(homeResponse.status, 200);
    assert.match(homeResponse.headers.get('content-type'), /text\/html/);
    const homepage = await homeResponse.text();
    assert.match(homepage, /Zorvyn API/);
    assert.match(homepage, /filter-search/);
    assert.match(homepage, /wa\.me\/5491123456789/);
    assert.doesNotMatch(homepage, /NeoXR|Hikari|SECRETO_UNICO/i);
    const indexResponse = await fetch(base + '/api');
    assert.equal(indexResponse.status, 200);
    assert.match(indexResponse.headers.get('content-type'), /application\/json/);
    const indexText = await indexResponse.text();
    const index = JSON.parse(indexText);
    assert.match(indexText, /\n  "status"/);
    assert.equal(index.total_endpoints, 6);
    assert.ok(index.endpoints.some(route => route.endpoint === '/api/youtube'));
    assert.equal(index.service, 'Zorvyn API');
    assert.doesNotMatch(indexText, /NeoXR|Hikari|SECRETO_UNICO/i);
    assert.equal((await fetch(base + '/endpoints.json')).status, 200);
    assert.equal((await fetch(base + '/style.css')).status, 200);
    assert.equal((await fetch(base + '/app.js')).status, 200);
    const docsResponse = await fetch(base + '/docs');
    assert.equal(docsResponse.status, 200);
    assert.match(docsResponse.headers.get('content-type'), /text\/html/);
    const docs = await (await fetch(base + '/catalog')).json();
    assert.equal(docs.routes.length, 6);
    assert.equal(docs.dynamic.enabled, true);
    assert.deepEqual(docs.dynamic.methods, ['GET']);
    assert.equal(JSON.stringify(docs).includes('SECRETO_UNICO'), false);
    assert.doesNotMatch(JSON.stringify(docs), /neoxr|wildan/i);
    const youtubeResponse = await fetch(base + '/api/youtube?url=' + encodeURIComponent('https://youtu.be/fKRtnMYMW08') + '&type=video&quality=720p');
    assert.equal(youtubeResponse.status, 200);
    const youtube = await youtubeResponse.json();
    assert.equal(youtube.status, true);
    assert.equal(youtube.service, 'Zorvyn API');
    assert.equal(youtube.data.url, 'https://media.example/converted.mp4');
    assert.equal(Object.hasOwn(youtube, 'creator'), false);
    assert.doesNotMatch(JSON.stringify(youtube), /neoxr|wildan/i);
    assert.equal(seen.pathname, '/api/youtube');
    assert.equal(seen.key, 'SECRETO_UNICO');

    const youtubeFailure = await fetch(base + '/api/youtube?url=' + encodeURIComponent('https://youtube.com/watch?v=explode1234') + '&type=video&quality=720p');
    assert.equal(youtubeFailure.status, 502);
    const youtubeFailureBody = await youtubeFailure.json();
    assert.equal(youtubeFailureBody.message, 'No se pudo completar la conversión de YouTube');
    assert.doesNotMatch(JSON.stringify(youtubeFailureBody), /neoxr|wildan/i);

    const ytsMissingQuery = await fetch(base + '/api/yts');
    assert.equal(ytsMissingQuery.status, 400);
        const ytsResponse = await fetch(base + '/api/yts?q=komang&apikey=INJECTADA');
    assert.equal(ytsResponse.status, 200);
    const yts = await ytsResponse.json();
    assert.equal(yts.status, true);
    assert.equal(yts.service, 'Zorvyn API');
    assert.equal(Object.hasOwn(yts, 'creator'), false);
    assert.equal(yts.data[0].videoId, 'fKRtnMYMW08');
    assert.equal(yts.data[0].title, 'KOMANG - RAIM LAODE LYRIC OFFICIAL');
    assert.equal(yts.data[0].author.name, 'Raim Laode');
    assert.equal(ytsCalls, 0, 'InnerTube debe responder antes de consultar el proveedor de respaldo');
    assert.equal(seen.pathname, '/api/youtube');
    assert.equal(yts.data[0].views, 238930087);
    assert.equal(yts.data[0].ago, 'hace 3 años');
    assert.equal(JSON.stringify(yts).includes('SECRETO_UNICO'), false);
    assert.doesNotMatch(JSON.stringify(yts), /neoxr|wildan/i);

    const lockupResponse = await fetch(base + '/api/yts?q=lockup');
    assert.equal(lockupResponse.status, 200);
    const lockup = await lockupResponse.json();
    assert.equal(lockup.data[0].title, 'Video Lockup');
    assert.equal(lockup.data[0].author.name, 'Canal Lockup');
    assert.equal(lockup.data[0].views, 12345);
    assert.equal(lockup.data[0].ago, 'hace 2 meses');
    assert.equal(lockup.data[0].duration.seconds, 180);
    assert.equal(ytsCalls, 0);

    const ytsFailure = await fetch(base + '/api/yts?q=explode');
    assert.equal(ytsFailure.status, 502);
    const ytsFailureBody = await ytsFailure.json();
    assert.equal(ytsFailureBody.message, 'No se pudo completar la búsqueda de YouTube');
    assert.equal(ytsCalls, 1, 'Si InnerTube falla, debe consultarse la API de respaldo');
    assert.equal(seen.pathname, '/api/yts');
    assert.equal(seen.key, 'SECRETO_UNICO');
    assert.doesNotMatch(JSON.stringify(ytsFailureBody), /neoxr|wildan/i);

    const newlySupported = await fetch(base + '/api/new-feature?url=https%3A%2F%2Fexample.com%2Ftest');
    assert.equal(newlySupported.status, 200);
    assert.equal((await newlySupported.json()).service, 'Zorvyn API');
    assert.equal(seen.pathname, '/api/new-feature');
    const nestedRoute = await fetch(base + '/api/downloader/new-service?q=hola');
    assert.equal(nestedRoute.status, 200);
    assert.equal(seen.pathname, '/api/downloader/new-service');
    assert.equal((await fetch(base + '/api/admin/delete')).status, 403);
    assert.equal((await fetch(base + '/api/keys')).status, 403);
    assert.equal((await fetch(base + '/api/mal%2Fformed')).status, 400);
    assert.equal((await fetch(base + '/api/foo//bar')).status, 400);
    assert.equal((await fetch(base + '/api/unknown', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 405);
    assert.equal((await fetch(base + '/api/post')).status, 405);

    const got = await fetch(base + '/api/ig?url=https%3A%2F%2Fexample.com%2Fvideo&apikey=INJECTADA');
    assert.equal(got.status, 200);
    const text = await got.text();
    assert.equal(text.includes('SECRETO_UNICO'), false);
    assert.equal(text.includes('[CLAVE_OCULTA]'), true);
    const ig = JSON.parse(text);
    assert.equal(ig.status, true);
    assert.equal(ig.service, 'Zorvyn API');
    assert.equal(ig.data.key, '[CLAVE_OCULTA]');
    assert.equal(ig.data.ok, true);
    assert.equal(seen.key, 'SECRETO_UNICO');
    assert.equal(seen.url, 'https://example.com/video');


    const tikResp = await fetch(base + '/api/tiktok?url=https%3A%2F%2Fvt.tiktok.com%2Ftest%2F');
    assert.equal(tikResp.status, 200);
    const tik = await tikResp.json();
    assert.equal(tik.status, true);
    assert.equal(tik.service, 'Zorvyn API');
    assert.equal(Object.hasOwn(tik, 'creator'), false);
    assert.equal(JSON.stringify(tik).includes('neoxr'), false);
    assert.equal(tik.data.author.uniqueId, 'anacoria19');
    assert.equal(tik.data.video, 'https://media.example/video.mp4');

    const binary = await fetch(base + '/api/tiktok?binary=1');
    assert.equal(binary.status, 200);
    assert.deepEqual(Buffer.from(await binary.arrayBuffer()), Buffer.from([0, 1, 2, 3]));

    const post = await fetch(base + '/api/post', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'hello' }) });
    assert.equal(post.status, 200);
    const jsonPost = await post.json();
    assert.equal(jsonPost.service, 'Zorvyn API');
    assert.equal(jsonPost.data.payload, '{"name":"hello"}');
    assert.equal(jsonPost.data.key, '[CLAVE_OCULTA]');
    assert.equal(seen.method, 'POST');

    const forbidden = await fetch(base + '/api/ig?error=1');
    assert.equal(forbidden.status, 403);
    const forbiddenBody = await forbidden.json();
    assert.equal(forbiddenBody.status, false);
    assert.equal(forbiddenBody.service, 'Zorvyn API');
    assert.equal(forbiddenBody.http_status, 403);
    assert.equal(JSON.stringify(forbiddenBody).includes('NeoXR'), false);
    // Remini waits 1.5 s while the general gateway timeout is only 1 s.
    // No local timeout is applied to Remini, so the upstream response is allowed to complete.
    const reminiImage = 'https://images.example/cat.jpg';
    const reminiResponse = await fetch(base + '/api/remini?image=' + encodeURIComponent(reminiImage));
    assert.equal(reminiResponse.status, 200);
    const remini = await reminiResponse.json();
    assert.equal(remini.status, true);
    assert.equal(remini.data.enhanced, true);
    assert.equal(seen.pathname, '/api/remini');
    assert.equal(seen.image, reminiImage);
    assert.equal((await fetch(base + '/api/ig?a=1')).status, 200);
    assert.equal((await fetch(base + '/api/ig?a=2')).status, 200);
    let limited = null;
    for (let i = 0; i < 40; i++) {
      const response = await fetch(base + '/api/ig?limit=' + i);
      if (response.status === 429) { limited = response; break; }
      assert.equal(response.status, 200);
    }
    assert.ok(limited, 'El gateway debe aplicar el límite de solicitudes');
    assert.ok(limited.headers.get('retry-after'));
    assert.equal((await limited.json()).service, 'Zorvyn API');
  } finally {
    child.kill('SIGTERM');
    await close(mock);
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});


test('YouTube InnerTube responde sin API_KEY y sin depender del proveedor de respaldo', async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvyn-yts-no-key-'));
  const sourceRoot = path.join(__dirname, '..');
  fs.mkdirSync(path.join(scratch, 'public'));
  fs.mkdirSync(path.join(scratch, 'lib'));
  fs.mkdirSync(path.join(scratch, 'providers'));
  fs.copyFileSync(path.join(sourceRoot, 'server.js'), path.join(scratch, 'server.js'));
  fs.copyFileSync(path.join(sourceRoot, 'routes.json'), path.join(scratch, 'routes.json'));
  fs.copyFileSync(path.join(sourceRoot, 'lib', 'temporary-streams.js'), path.join(scratch, 'lib', 'temporary-streams.js'));
  fs.copyFileSync(path.join(sourceRoot, 'providers', 'youtubei-yts.mjs'), path.join(scratch, 'providers', 'youtubei-yts.mjs'));
  for (const file of ['index.html', 'style.css', 'app.js']) {
    fs.copyFileSync(path.join(sourceRoot, 'public', file), path.join(scratch, 'public', file));
  }
  writeYoutubeiStub(scratch);
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: scratch,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      API_KEY: '',
      UPSTREAM_URL: 'https://api.neoxr.eu/api',
      YOUTUBE_SEARCH_ENABLED: 'true',
      BRAND_NAME: 'Zorvyn API',
      RATE_LIMIT: '30',
      RATE_WINDOW_MS: '60000',
      MAX_CONCURRENT: '2',
      UPSTREAM_TIMEOUT_MS: '1000',
      TRUST_PROXY: 'none'
    },
    stdio: 'ignore'
  });
  const base = 'http://127.0.0.1:' + port;
  try {
    await untilReady(base, child);
    const response = await fetch(base + '/api/yts?q=komang');
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.status, true);
    assert.equal(result.service, 'Zorvyn API');
    assert.equal(result.data[0].videoId, 'fKRtnMYMW08');
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

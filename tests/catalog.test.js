'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn } = require('node:child_process');

const root = path.join(__dirname, '..');
const routes = JSON.parse(fs.readFileSync(path.join(root, 'routes.json'), 'utf8'));
test('65 endpoints declarados con categorías, parámetros y un solo probado en la cuenta', () => {
  assert.equal(Object.keys(routes).length, 65);
  assert.ok(Object.keys(routes).length > 50);
  const names = ['tiktok','tiktokfull','ig','igstory','youtube','yt-playlist','pinterest','gemini-chat','gpt-pro','remini','ocr','mediafire','gempa'];
  names.forEach(name => assert.ok(routes[name], `Falta ${name}`));
  assert.ok(routes.youtube.params.some(p => p.name === 'quality'));
  assert.equal(routes.spotify.path, '/spotify');
  assert.ok(routes.spotify.params.some(p => p.name === 'url'));
  assert.equal(routes['spotify-search'].path, '/spotify-search');
  assert.equal(routes.gpt4.path, '/gpt4');
  assert.ok(routes.gpt4.params.some(p => p.name === 'q' && p.required));
  assert.equal(routes.yts.path, '/yts');
  assert.ok(routes.yts.params.some(p => p.name === 'q'));
  assert.equal(routes.yts.handler, 'youtube-search');
  assert.ok(routes['spotify-search'].params.some(p => p.name === 'q'));
  assert.ok(routes.igstory.params.some(p => p.name === 'username'));
  assert.ok(Object.values(routes).filter(v => v.verified).length === 1);
  assert.equal(routes.tiktok.verified, true);
  for (const route of Object.values(routes)) {
    assert.doesNotMatch(route.description || '', /neoxr|wildan/i);
    assert.ok(route.path.startsWith('/'));
    assert.deepEqual(route.methods, ['GET']);
    assert.ok(route.params.every(p => p.name && typeof p.required === 'boolean'));
    assert.ok(!JSON.stringify(route).includes('PON_AQUI_TU_CLAVE_PRIVADA'));
  }
});

async function freePort() {
  const server = net.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test('Catálogo público completo y reenvío de nuevos métodos (simulado)', async () => {
  const mock = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ status:true, data:{ path: url.pathname, q: url.searchParams.get('q'), url: url.searchParams.get('url'), type: url.searchParams.get('type'), key:url.searchParams.get('apikey') } }));
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvyn-catalog-'));
  fs.mkdirSync(path.join(temp, 'public'));
  fs.mkdirSync(path.join(temp, 'lib'));
  fs.mkdirSync(path.join(temp, 'providers'));
  fs.copyFileSync(path.join(root,'lib','temporary-streams.js'),path.join(temp,'lib','temporary-streams.js'));
  fs.copyFileSync(path.join(root,'providers','neoxr-youtube.mjs'),path.join(temp,'providers','neoxr-youtube.mjs'));
  for (const filename of ['server.js','routes.json']) fs.copyFileSync(path.join(root,filename), path.join(temp,filename));
  for (const filename of ['index.html','style.css','app.js']) fs.copyFileSync(path.join(root,'public',filename), path.join(temp,'public',filename));
  const port = await freePort();
  const child = spawn(process.execPath,['server.js'], {cwd:temp,env:{...process.env,PORT:String(port), API_KEY:'CONTRASENA_DE_PRUEBA', UPSTREAM_URL:'http://127.0.0.1:' + mock.address().port + '/api', NEOXR_YOUTUBE_ENDPOINT:'http://127.0.0.1:' + mock.address().port + '/api/youtube', NODE_ENV:'test', BRAND_NAME:'Zorvyn API'},stdio:'ignore'});
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready=false;
    for(let i=0;i<60;i++){
      if(child.exitCode!==null) throw Error('El proceso se cerró antes de tiempo');
      try {const r=await fetch(base+'/health');if(r.ok){ready=true;break;}} catch{}
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    assert.equal(ready,true);
    const sectionsResponse = await fetch(base+'/sections');
    assert.equal(sectionsResponse.status,200);
    const sectionsJson = await sectionsResponse.json();
    assert.equal(sectionsJson.total_endpoints,65);
    assert.equal(sectionsJson.sections.reduce((n,s) => n+s.total,0),65);
    assert.ok(sectionsJson.sections.some(s=>s.name==='Descargas'));
    assert.ok(!JSON.stringify(sectionsJson).includes('CONTRASENA_DE_PRUEBA'));
    const response = await fetch(base+'/catalog');
    assert.equal(response.status,200);
    const json=await response.json();
    assert.equal(json.total,65);
    assert.equal(json.routes.length,65);
    assert.equal(json.tested,1);
    assert.ok(json.routes.some(r=>r.endpoint==='/api/youtube' && r.params.some(p=>p.name==='quality')));
    assert.ok(json.routes.some(r=>r.endpoint==='/api/spotify' && r.params.some(p=>p.name==='url')));
    assert.ok(json.routes.some(r=>r.endpoint==='/api/spotify-search' && r.params.some(p=>p.name==='q')));
    assert.ok(json.routes.some(r=>r.endpoint==='/api/yts' && r.params.some(p=>p.name==='q')));
    assert.ok(json.routes.some(r=>r.endpoint==='/api/igstory' && r.params.some(p=>p.name==='username')));
    assert.ok(!JSON.stringify(json).includes('CONTRASENA_DE_PRUEBA'));
    assert.doesNotMatch(JSON.stringify(json), /neoxr|wildan/i);
    const spec=await (await fetch(base+'/openapi.json')).json();
    assert.equal(spec.openapi, '3.0.3');
    assert.equal(Object.keys(spec.paths).length,65);
    assert.ok(spec.paths['/api/youtube'].get.parameters.some(p=>p.name==='quality'));
    assert.ok(spec.paths['/api/spotify'].get.parameters.some(p=>p.name==='url'));
    assert.ok(spec.paths['/api/spotify-search'].get.parameters.some(p=>p.name==='q'));
    assert.ok(spec.paths['/api/gpt4'].get.parameters.some(p=>p.name==='q' && p.required));
    assert.ok(spec.paths['/api/yts'].get.parameters.some(p=>p.name==='q'));
    assert.doesNotMatch(JSON.stringify(spec), /neoxr|wildan/i);
    assert.ok(!JSON.stringify(spec).includes('CONTRASENA_DE_PRUEBA'));
    const homeResponse=await fetch(base+'/');
    assert.equal(homeResponse.status,200);
    assert.match(homeResponse.headers.get('content-type'), /text\/html/);
    const html=await homeResponse.text();
    assert.ok(html.includes('filter-search'));
    assert.ok(html.includes('hero-search-form'));
    assert.ok(html.includes('clear-search'));
    assert.ok(html.includes('data-suggest="youtube"'));
    assert.ok(html.includes('filter-category'));
    assert.ok(!html.includes('NeoXR'));

    const indexResponse=await fetch(base+'/api');
    assert.equal(indexResponse.status,200);
    assert.match(indexResponse.headers.get('content-type'), /application\/json/);
    const indexText=await indexResponse.text();
    const indexJson=JSON.parse(indexText);
    assert.match(indexText, /\n  "status"/);
    assert.equal(indexJson.total_endpoints,Object.keys(routes).length);
    assert.equal(indexJson.endpoints.length,Object.keys(routes).length);
    assert.ok(indexJson.endpoints.some(r=>r.endpoint==='/api/yts' && r.params.some(p=>p.name==='q')));
    assert.ok(indexJson.endpoints.some(r=>r.endpoint==='/api/gpt4'));
    assert.ok(indexJson.endpoints.some(r=>r.endpoint==='/api/spotify-search'));
    assert.ok(indexJson.dynamic_routes.enabled);
    assert.doesNotMatch(indexText,/neoxr|wildan|CONTRASENA_DE_PRUEBA/i);
    const endpointIndex=await (await fetch(base+'/endpoints.json')).json();
    assert.equal(endpointIndex.total_endpoints,Object.keys(routes).length);
    const docs=await (await fetch(base+'/docs')).text();
    assert.ok(docs.includes('filter-search'));
    const yt=await (await fetch(base+'/api/youtube?url='+encodeURIComponent('https://youtu.be/RuqxB8K1sSE')+'&type=video&quality=720p')).json();
    assert.equal(yt.status,true);
    assert.equal(yt.service,'Zorvyn API');
    assert.equal(yt.data.path,'/api/youtube');
    assert.equal(yt.data.type,'video');
    assert.equal(yt.data.key,'[CLAVE_OCULTA]');
    const spotifyUrl='https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC';
    const spotify=await (await fetch(base+'/api/spotify?url='+encodeURIComponent(spotifyUrl))).json();
    assert.equal(spotify.status,true);
    assert.equal(spotify.data.path,'/api/spotify');
    assert.equal(spotify.data.url,spotifyUrl);
    assert.equal(spotify.data.key,'[CLAVE_OCULTA]');
    const spotifySearch=await (await fetch(base+'/api/spotify-search?q='+encodeURIComponent('Daft Punk'))).json();
    assert.equal(spotifySearch.status,true);
    assert.equal(spotifySearch.data.path,'/api/spotify-search');
    assert.equal(spotifySearch.data.q,'Daft Punk');
    assert.equal(spotifySearch.data.key,'[CLAVE_OCULTA]');
    const prompt = 'Hola, ¿cómo estás? & café';
    const gptMissing = await fetch(base+'/api/gpt4');
    assert.equal(gptMissing.status,400);
    const gptResponse = await fetch(base+'/api/gpt4?q='+encodeURIComponent(prompt)+'&apikey=CLIENTE&apikey=OTRA');
    assert.equal(gptResponse.status,200);
    const gpt = await gptResponse.json();
    assert.equal(gpt.status,true);
    assert.equal(gpt.service,'Zorvyn API');
    assert.equal(gpt.data.path,'/api/gpt4');
    assert.equal(gpt.data.q,prompt);
    assert.equal(gpt.data.key,'[CLAVE_OCULTA]');
    assert.doesNotMatch(JSON.stringify(gpt),/CONTRASENA_DE_PRUEBA|CLIENTE|OTRA|neoxr|wildan/i);
    const igstory=await (await fetch(base+'/api/igstory?username=example')).json();
    assert.equal(igstory.data.path,'/api/igstory');
    assert.equal((await fetch(base+'/api/admin/delete')).status,403);
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve=>mock.close(resolve));
    fs.rmSync(temp,{recursive:true,force:true});
  }
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

async function listen(server) { return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port))); }
async function close(server) { return new Promise(resolve => server.close(resolve)); }
async function freePort() { const s = net.createServer(); const port=await listen(s); await close(s); return port; }
async function untilReady(base, child) {
  for (let i=0;i<80;i++) {
    if (child.exitCode !== null) throw Error('Servidor murió al arrancar');
    try { if ((await fetch(base+'/health')).ok) return; } catch {}
    await new Promise(r=>setTimeout(r,50));
  }
  throw Error('Servidor no inició');
}

test('NeoXR YouTube: audio, video, endpoint general, calidad, API key privada y errores', async () => {
  const seen=[];
  const mock = http.createServer((req,res) => {
    const u = new URL(req.url, 'http://localhost');
    seen.push({pathname:u.pathname,url:u.searchParams.get('url'),type:u.searchParams.get('type'),quality:u.searchParams.get('quality'),apikey:u.searchParams.get('apikey')});
    res.setHeader('Content-Type','application/json');
    if (u.searchParams.get('url')?.includes('DENIED')) {
      res.writeHead(403);
      res.end(JSON.stringify({status:false,message:'Access denied by account policy'}));
      return;
    }
    res.end(JSON.stringify({creator:'NeoXR',status:true,message:'Success',data:{url:'https://download.neoxr.example/' + u.searchParams.get('type') + (u.searchParams.get('type')==='audio'?'.mp3':'.mp4'),title:'Video de prueba',type:u.searchParams.get('type'),quality:u.searchParams.get('quality')}}));
  });
  const mockPort=await listen(mock);
  const root=path.join(__dirname,'..');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'zorvyn-neoxr-test-'));
  fs.mkdirSync(path.join(tmp,'public'));
  fs.mkdirSync(path.join(tmp,'lib'));
  fs.mkdirSync(path.join(tmp,'providers'));
  fs.copyFileSync(path.join(root,'lib','temporary-streams.js'),path.join(tmp,'lib','temporary-streams.js'));
  for (const file of ['server.js','routes.json']) fs.copyFileSync(path.join(root,file),path.join(tmp,file));
  for (const file of ['index.html','app.js','style.css']) fs.copyFileSync(path.join(root,'public',file),path.join(tmp,'public',file));
  fs.copyFileSync(path.join(root,'providers','neoxr-youtube.mjs'),path.join(tmp,'providers','neoxr-youtube.mjs'));
  const port=await freePort();
  const child=spawn(process.execPath,['server.js'],{cwd:tmp,env:{...process.env,PORT:String(port),API_KEY:'CLAVE_PRIVADA_DE_TEST',NEOXR_YOUTUBE_ENABLED:'true',NEOXR_YOUTUBE_ENDPOINT:'http://127.0.0.1:' + mockPort + '/api/youtube',NODE_ENV:'test',MAX_CONCURRENT:'4',RATE_LIMIT:'50'},stdio:'ignore'});
  const base='http://127.0.0.1:' + port;
  try {
    await untilReady(base,child);
    const video=await fetch(base+'/api/youtube-video?url='+encodeURIComponent('https://youtu.be/fKRtnMYMW08')+'&quality=720p');
    assert.equal(video.status,200);
    const v=await video.json();
    assert.equal(v.status,true);
    assert.equal(v.service,'Zorvyn API');
    assert.equal(v.data.type,'video');
    assert.equal(v.data.quality,'720p');
    assert.equal(v.data.url,'https://download.neoxr.example/video.mp4');
    assert.equal(JSON.stringify(v).includes('CLAVE_PRIVADA_DE_TEST'),false);

    const audio=await fetch(base+'/api/youtube-audio?url='+encodeURIComponent('https://www.youtube.com/watch?v=fKRtnMYMW08')+'&quality=128');
    assert.equal(audio.status,200);
    const a=await audio.json();
    assert.equal(a.data.type,'audio');
    assert.equal(a.data.quality,'128kbps');
    assert.equal(a.data.url,'https://download.neoxr.example/audio.mp3');

    const general=await fetch(base+'/api/youtube?url='+encodeURIComponent('https://youtu.be/fKRtnMYMW08')+'&type=video&quality=720p');
    assert.equal(general.status,200);
    assert.equal((await general.json()).data.type,'video');

    assert.ok(seen.every(x=>x.pathname==='/api/youtube'));
    assert.ok(seen.every(x=>x.apikey==='CLAVE_PRIVADA_DE_TEST'));
    assert.ok(seen.some(x=>x.type==='video' && x.quality==='720p' && x.url==='https://www.youtube.com/watch?v=fKRtnMYMW08'));
    assert.ok(seen.some(x=>x.type==='audio' && x.quality==='128kbps'));

    const denied=await fetch(base+'/api/youtube-video?url='+encodeURIComponent('https://youtu.be/DENIED00000')+'&quality=720p');
    assert.equal(denied.status,502);
    const deniedBody=await denied.json();
    assert.equal(deniedBody.status,false);
    assert.equal(deniedBody.upstream_status,403);
    assert.equal(JSON.stringify(deniedBody).includes('CLAVE_PRIVADA_DE_TEST'),false);

    const invalid=await fetch(base+'/api/youtube-audio?url='+encodeURIComponent('https://example.com/not-youtube'));
    assert.equal(invalid.status,400);
  } finally {
    child.kill('SIGTERM');
    await close(mock);
    fs.rmSync(tmp,{recursive:true,force:true});
  }
});

'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {spawn}=require('node:child_process');

test('Inspector público encuentra secciones OpenAPI y no lee archivos .env', async () => {
  const server=http.createServer((req,res)=>{
    if(req.url==='/robots.txt'){ res.setHeader('content-type','text/plain'); res.end('User-agent: *\nDisallow: /private\n'); return; }
    if(req.url==='/'){ res.setHeader('content-type','text/html'); res.end('<h2>Descargas</h2><a href="/openapi.json">Documentación</a><a href="/private/hidden.json">Privado</a>');return; }
    if(req.url==='/openapi.json') {res.setHeader('content-type','application/json');res.end(JSON.stringify({openapi:'3.0.3',tags:[{name:'IA'}],paths:{'/api/tiktok':{get:{tags:['Descargas'],parameters:[{name:'url',in:'query'}]}},'/api/gemini-chat':{get:{tags:['IA'],parameters:[{name:'q',in:'query'}]}},'/api/admin/keys':{get:{tags:['Interno']}}}}));return;}
    res.statusCode=404;res.setHeader('content-type','text/html');res.end('No existe');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'zorvyn-docscan-'));
  const toolDir=path.join(folder,'tools');fs.mkdirSync(toolDir);
  fs.copyFileSync(path.join(__dirname,'../tools/inspect-public-docs.js'),path.join(toolDir,'inspect-public-docs.js'));
  const base=`http://127.0.0.1:${server.address().port}/`;
  const child=spawn(process.execPath,[path.join(toolDir,'inspect-public-docs.js'),base],{cwd:folder,stdio:['ignore','pipe','pipe']});
  const parts=[];child.stdout.on('data',x=>parts.push(x));child.stderr.on('data',x=>parts.push(x));
  try{
    const result=await new Promise(resolve=>child.on('close',resolve));
    assert.equal(result,0,Buffer.concat(parts).toString());
    const report=JSON.parse(fs.readFileSync(path.join(folder,'reports/public-docs-scan.json')));
    assert.ok(report.sections.includes('IA'));
    assert.ok(report.sections.includes('Descargas'));
    assert.ok(report.routes_found.some(r=>r.endpoint==='/api/tiktok' && r.params.includes('url')));
    assert.ok(report.routes_found.some(r=>r.endpoint==='/api/gemini-chat'));
    assert.ok(!report.routes_found.some(r=>r.endpoint.includes('/admin/')));
    assert.ok(report.total_requests <= 16);
    assert.ok(!JSON.stringify(report).includes('API_KEY='));
  }finally{child.kill('SIGTERM');await new Promise(resolve=>server.close(resolve));fs.rmSync(folder,{recursive:true,force:true});}
});

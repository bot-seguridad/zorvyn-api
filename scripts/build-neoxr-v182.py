#!/usr/bin/env python3
from pathlib import Path
import json, shutil, subprocess, tarfile, tempfile, urllib.request, zipfile, hashlib, re
from datetime import datetime, timezone

ROOT = Path.cwd()
SOURCE = "https://raw.githubusercontent.com/bot-seguridad/zorvyn-api/main/releases/zorvyn-api-v1.8.1.tar.gz"

with tempfile.TemporaryDirectory(prefix="zorvyn-neoxr-v182-") as td:
    work = Path(td) / "project"
    work.mkdir()
    archive = Path(td) / "source.tar.gz"
    urllib.request.urlretrieve(SOURCE, archive)
    with tarfile.open(archive, "r:gz") as tf:
        tf.extractall(work, filter="data")

    sp = work / "server.js"
    server = sp.read_text()
    server = server.replace("const VERSION = '1.8.1';", "const VERSION = '1.8.2';")
    server = server.replace(
        "  cnvEnabled: boolEnv('CNV_ENABLED', true),",
        "  neoxrYoutubeEnabled: boolEnv('NEOXR_YOUTUBE_ENABLED', true),\n  neoxrYoutubeEndpoint: String(process.env.NEOXR_YOUTUBE_ENDPOINT || 'https://api.neoxr.eu/api/youtube').trim(),"
    )
    server = server.replace(
        "    handler: info.handler === 'cnv' ? 'cnv' : null,\n    cnvFormat: ['mp3', 'mp4'].includes(info.cnvFormat) ? info.cnvFormat : null,",
        "    handler: ['cnv', 'neoxr-youtube'].includes(info.handler) ? info.handler : null,\n    cnvFormat: ['mp3', 'mp4'].includes(info.cnvFormat) ? info.cnvFormat : null,\n    youtubeType: ['audio', 'video'].includes(info.youtubeType) ? info.youtubeType : null,"
    )
    server = server.replace(
        "if (!['quiet', 'errors', 'all', 'debug'].includes(conf.logLevel)) throw new Error('LOG_LEVEL: quiet, errors, all o debug');",
        "if (!['quiet', 'errors', 'all', 'debug'].includes(conf.logLevel)) throw new Error('LOG_LEVEL: quiet, errors, all o debug');\n"
        "const neoxrYoutubeUrl = new URL(conf.neoxrYoutubeEndpoint);\n"
        "const neoxrTestLoopback = process.env.NODE_ENV === 'test' && ['127.0.0.1', 'localhost'].includes(neoxrYoutubeUrl.hostname);\n"
        "if (neoxrYoutubeUrl.pathname !== '/api/youtube' || neoxrYoutubeUrl.username || neoxrYoutubeUrl.password || neoxrYoutubeUrl.search || neoxrYoutubeUrl.hash || (!neoxrTestLoopback && (neoxrYoutubeUrl.protocol !== 'https:' || neoxrYoutubeUrl.hostname !== 'api.neoxr.eu')) || (neoxrTestLoopback && neoxrYoutubeUrl.protocol !== 'http:')) throw new Error('NEOXR_YOUTUBE_ENDPOINT debe ser https://api.neoxr.eu/api/youtube');"
    )
    server = server.replace(
        "  publicBase: String(process.env.PUBLIC_BASE_URL || 'https://zorvyn-api.duckdns.org').replace(/\\/+$/, ''),",
        "  publicBase: String(process.env.PUBLIC_BASE_URL || 'https://www.zorvyn.duckdns.org').replace(/\\/+$/, ''),"
    )
    server = server.replace(
        "    integration: route.handler === 'cnv' ? 'converter' : undefined,",
        "    integration: route.handler === 'cnv' ? 'converter' : route.handler === 'neoxr-youtube' ? 'youtube-api' : undefined,"
    )
    server = server.replace(
        "        description: route.handler === 'cnv' ? 'Conversión externa de YouTube con enlace temporal local de 5 minutos (si STREAM_ENABLED). No usa la API_KEY principal. Disponibilidad por verificar.' : (route.verified ? 'Probado en Zorvyn.' : 'Ruta encontrada en integraciones públicas; disponibilidad sin verificar.'),",
        "        description: route.handler === 'neoxr-youtube' ? 'Consulta NeoXR YouTube API con la API_KEY privada del servidor. Devuelve la respuesta y el enlace del proveedor; el archivo no se descarga desde la VPS.' : route.handler === 'cnv' ? 'Conversión externa heredada de YouTube.' : (route.verified ? 'Probado en Zorvyn.' : 'Ruta encontrada en integraciones públicas; disponibilidad sin verificar.'),"
    )

    builder = r"""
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

"""
    if "function buildNeoXrYoutubePayload(" not in server:
        server = server.replace("function secretRedact(text) {", builder + "function secretRedact(text) {")

    branch = r"""
  // YouTube se resuelve directamente con NeoXR. La API_KEY se añade solo en la petición servidor-a-servidor.
  if (route?.handler === 'neoxr-youtube') {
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
      if (!safe.status) { reply(res, 502, { ...safe, upstream_status: result.httpStatus }); return; }
      reply(res, 200, safe);
    } catch (err) {
      debugWarning('NeoXR YouTube', err);
      const message = secretRedact(String(err?.message || 'Error consultando NeoXR')).slice(0, 500);
      reply(res, 502, { status: false, message: 'No se pudo consultar NeoXR YouTube', detail: message });
    } finally { active--; }
    return;
  }

"""
    if "if (route?.handler === 'neoxr-youtube')" not in server:
        marker = "  // Rutas de conversión no requieren API_KEY principal (no pertenecen a ese origen).\n  if (route?.handler === 'cnv') {"
        if marker not in server:
            raise RuntimeError("No se encontró el bloque CNV para insertar NeoXR")
        server = server.replace(marker, branch + marker)
    sp.write_text(server)

    (work / "providers" / "neoxr-youtube.mjs").write_text("""const DEFAULT_ENDPOINT = 'https://api.neoxr.eu/api/youtube';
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
""", encoding="utf-8")

    rp = work / "routes.json"
    routes = json.loads(rp.read_text())
    routes["youtube"]["description"] = "YouTube MP3/MP4 mediante NeoXR; elegir type=audio|video y quality"
    routes["youtube"]["params"][0]["example"] = "https://www.youtube.com/watch?v=fKRtnMYMW08"
    routes["youtube"]["example"] = "?url=https%3A%2F%2Fyoutu.be%2FRuqxB8K1sSE&type=video&quality=720p"
    routes["youtube"]["handler"] = "neoxr-youtube"
    for name, typ, desc, example, qexample in [
        ("youtube-audio", "audio", "YouTube MP3 mediante NeoXR API", "?url=https%3A%2F%2Fyoutu.be%2FRuqxB8K1sSE&quality=128kbps", "128kbps"),
        ("youtube-video", "video", "YouTube MP4 mediante NeoXR API", "?url=https%3A%2F%2Fyoutu.be%2FRuqxB8K1sSE&quality=720p", "720p"),
    ]:
        routes[name]["description"] = desc
        routes[name]["example"] = example
        routes[name]["params"][1]["example"] = qexample
        routes[name]["handler"] = "neoxr-youtube"
        routes[name]["youtubeType"] = typ
        routes[name].pop("cnvFormat", None)
    routes["youtube-cnv"]["description"] = "YouTube audio o video mediante NeoXR; format=mp3|mp4"
    routes["youtube-cnv"]["handler"] = "neoxr-youtube"
    routes["youtube-cnv"]["params"][2]["example"] = "128kbps"
    routes["youtube-cnv"]["example"] = "?url=https%3A%2F%2Fyoutu.be%2FRuqxB8K1sSE&format=mp4&quality=720p"
    routes["youtube-cnv"].pop("cnvFormat", None)
    rp.write_text(json.dumps(routes, ensure_ascii=False, indent=2) + "\n")

    ep = work / ".env.example"
    env = ep.read_text()
    env = env.replace("API_KEY=PON_AQUI_TU_CLAVE_PRIVADA\n", "API_KEY=PON_AQUI_TU_CLAVE_PRIVADA\n# La misma API_KEY se usa para el gateway NeoXR y para YouTube. Nunca la publiques.\n")
    env = env.replace("# v1.6: conversor externo opcional de YouTube MP3 / MP4 (no usa API_KEY)\nCNV_ENABLED=true\n", "# v1.8.2: consultas de YouTube a NeoXR API (usa API_KEY del .env)\nNEOXR_YOUTUBE_ENABLED=true\nNEOXR_YOUTUBE_ENDPOINT=https://api.neoxr.eu/api/youtube\n")
    env = env.replace("PUBLIC_BASE_URL=https://zorvyn-api.duckdns.org", "PUBLIC_BASE_URL=https://www.zorvyn.duckdns.org")
    ep.write_text(env)

    pp = work / "package.json"
    package = json.loads(pp.read_text())
    package["version"] = "1.8.2"
    package["description"] = "API pública liviana con catálogo, interfaz web, gateway NeoXR y actualizaciones automáticas"
    pp.write_text(json.dumps(package, ensure_ascii=False, indent=2) + "\n")

    readme = """# Zorvyn API

Versión estable: 1.8.2

## YouTube mediante NeoXR

Zorvyn consulta GET https://api.neoxr.eu/api/youtube con url, type, quality y apikey. La clave se toma exclusivamente de API_KEY en el .env del servidor; nunca se guarda en GitHub ni se acepta una clave enviada por el consumidor.

- GET /api/youtube-video?url=YOUTUBE_URL&quality=720p envía type=video y quality=720p.
- GET /api/youtube-audio?url=YOUTUBE_URL&quality=128kbps envía type=audio y quality=128kbps.
- GET /api/youtube?url=YOUTUBE_URL&type=video&quality=720p permite elegir el tipo.
- GET /api/youtube-cnv?url=YOUTUBE_URL&format=mp3|mp4 mantiene el alias anterior.

NeoXR devuelve el JSON y el enlace final. Zorvyn entrega esa respuesta directamente y no vuelve a descargar el archivo desde la VPS; así se elimina la descarga intermedia que recibía HTTP 403.

## Instalación y actualizaciones

Requisitos: Linux, Node.js 22 o superior y tar. Copiá index.js a la raíz donde está .env y configurá el panel para iniciar node index.js. El supervisor consulta latest.json cada cinco minutos, valida SHA-256, ejecuta las pruebas y comprueba /health. Conserva el .env original y hace rollback si la versión nueva no arranca.

No subas .env, API_KEY ni credenciales al repositorio. Para una instalación nueva, copiá .env.example a .env y configurá API_KEY con tu clave vigente de NeoXR.

## Pruebas

Ejecutar npm test. Las pruebas simulan NeoXR localmente; no validan la vigencia de tu clave ni el saldo de tu cuenta.
"""
    (work / "README.md").write_text(readme, encoding="utf-8")

    quick = """ZORVYN API v1.8.2 - INSTALACIÓN RÁPIDA

1. Requisitos: Linux, Node.js 22+ y tar.
2. En instalación nueva, copiar .env.example a .env.
3. Configurar API_KEY con la clave NeoXR vigente y PORT según el panel.
4. Conservar .env privado; nunca subirlo a GitHub.
5. Configurar el panel para iniciar node index.js.
6. El supervisor consulta latest.json cada cinco minutos y conserva .env al actualizar.

YOUTUBE MEDIANTE NEOXR:
- /api/youtube-audio?url=YOUTUBE_URL&quality=128kbps
- /api/youtube-video?url=YOUTUBE_URL&quality=720p
- /api/youtube?url=YOUTUBE_URL&type=video&quality=720p

Zorvyn consulta https://api.neoxr.eu/api/youtube con url, type, quality y apikey. La clave sale de API_KEY en .env. NeoXR devuelve el enlace; la VPS no descarga el archivo.
"""
    (work / "INICIO-RAPIDO.txt").write_text(quick, encoding="utf-8")

    new_test = r"""'use strict';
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
"""
    (work / "tests" / "cnv.test.js").write_text(new_test, encoding="utf-8")

    cp = work / "tests" / "catalog.test.js"
    ct = cp.read_text()
    ct = ct.replace(
        "fs.mkdirSync(path.join(temp, 'lib'));\n  fs.copyFileSync(path.join(root,'lib','temporary-streams.js'),path.join(temp,'lib','temporary-streams.js'));",
        "fs.mkdirSync(path.join(temp, 'lib'));\n  fs.mkdirSync(path.join(temp, 'providers'));\n  fs.copyFileSync(path.join(root,'lib','temporary-streams.js'),path.join(temp,'lib','temporary-streams.js'));\n  fs.copyFileSync(path.join(root,'providers','neoxr-youtube.mjs'),path.join(temp,'providers','neoxr-youtube.mjs'));"
    )
    ct = re.sub(
        r"env:\{\.\.\.process\.env,PORT:String\(port\), API_KEY:'CONTRASENA_DE_PRUEBA'.*?BRAND_NAME:'Zorvyn API'\}",
        "env:{...process.env,PORT:String(port), API_KEY:'CONTRASENA_DE_PRUEBA', UPSTREAM_URL:'http://127.0.0.1:' + mock.address().port + '/api', NEOXR_YOUTUBE_ENDPOINT:'http://127.0.0.1:' + mock.address().port + '/api/youtube', NODE_ENV:'test', BRAND_NAME:'Zorvyn API'}",
        ct
    )
    ct = ct.replace(
        "const yt=await (await fetch(base+'/api/youtube?url=https%3A%2F%2Fyoutu.be%2FABC&type=video&quality=720p')).json();",
        "const yt=await (await fetch(base+'/api/youtube?url='+encodeURIComponent('https://youtu.be/RuqxB8K1sSE')+'&type=video&quality=720p')).json();"
    )
    cp.write_text(ct)

    subprocess.run(["npm", "test"], cwd=work, check=True)

    release_dir = work / "releases"
    release_dir.mkdir(exist_ok=True)
    bundle = release_dir / "zorvyn-api-v1.8.2.tar.gz"
    excluded = {"latest.json", "releases", ".env", ".zorvyn", "node_modules", "reports"}
    with tarfile.open(bundle, "w:gz") as tf:
        for item in sorted(work.rglob("*")):
            rel = item.relative_to(work)
            if item.is_file() and not any(part in excluded for part in rel.parts):
                tf.add(item, arcname="./" + rel.as_posix(), recursive=False)
    digest = hashlib.sha256(bundle.read_bytes()).hexdigest()
    manifest = {
        "schemaVersion": 1, "app": "zorvyn-api", "version": "1.8.2", "channel": "stable",
        "releasedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "minimumNodeVersion": "22",
        "bundleUrl": "https://raw.githubusercontent.com/bot-seguridad/zorvyn-api/main/releases/zorvyn-api-v1.8.2.tar.gz",
        "sha256": digest,
        "notes": "Zorvyn API v1.8.2: YouTube audio/video consulta NeoXR directamente con type, quality y API_KEY privada; devuelve el enlace del proveedor sin descarga intermedia desde la VPS."
    }
    (work / "latest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    zip_path = work / "Zorvyn-API-GitHub-v1.8.2.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for item in sorted(work.rglob("*")):
            if item.is_file() and not any(part in {".env", ".zorvyn", "node_modules", "reports"} for part in item.relative_to(work).parts):
                zf.write(item, item.relative_to(work).as_posix())

    for item in work.rglob("*"):
        rel = item.relative_to(work)
        if any(part in {".env", ".zorvyn", "node_modules", "reports"} for part in rel.parts):
            continue
        dest = ROOT / rel
        if item.is_dir():
            dest.mkdir(parents=True, exist_ok=True)
        elif item.is_file():
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, dest)

    print("Release 1.8.2 preparado. SHA-256:", digest)

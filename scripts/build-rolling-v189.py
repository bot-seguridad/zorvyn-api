#!/usr/bin/env python3
from pathlib import Path
from datetime import datetime, timezone
import hashlib
import json
import shutil
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = Path.cwd()
VERSION = "1.8.9"  # original homepage + rolling backend updates; verified build
OWNER = "bot-seguridad"
REPO = "zorvyn-api"
RUNTIME_FILES = [
    "index.js",
    "server.js",
    "routes.json",
    ".env.example",
    "package.json",
    "README.md",
    "INICIO-RAPIDO.txt",
]
RUNTIME_DIRS = ["lib", "providers", "public", "tests", "tools"]


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def main():
    server = (ROOT / "server.js").read_text(encoding="utf-8")
    package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    routes = json.loads((ROOT / "routes.json").read_text(encoding="utf-8"))
    env_example = (ROOT / ".env.example").read_text(encoding="utf-8")
    gateway_test = (ROOT / "tests" / "gateway.test.js").read_text(encoding="utf-8")
    catalog_test = (ROOT / "tests" / "catalog.test.js").read_text(encoding="utf-8")

    require(f"const VERSION = '{VERSION}';" in server, "server.js no está en " + VERSION)
    require(package.get("version") == VERSION, "package.json no está en " + VERSION)
    require("spotify" in routes and "spotify-search" in routes, "Faltan rutas Spotify")
    require("remini" in routes, "Falta la ruta Remini")
    require(routes.get("yts", {}).get("handler") == "youtube-search", "Falta la ruta de búsqueda de YouTube")
    require((ROOT / "providers" / "neoxr-yts.mjs").is_file(), "Falta el proveedor NeoXR YTS")
    require("YOUTUBE_SEARCH_ENABLED=true" in env_example, "Falta configurar el interruptor de búsqueda de YouTube")
    require(len(routes) == 64, "El catálogo debe contener 64 endpoints")
    require("ytsResponse" in gateway_test and "SECRETO_UNICO" in gateway_test, "Falta la prueba del endpoint de búsqueda")
    require("youtubeFailure" in gateway_test and "ytsFailure" in gateway_test, "Faltan las pruebas de errores públicos")
    require("sanitizePublicValue" in server, "Falta el filtro de datos públicos")
    require("function publicEndpointIndex()" in server, "Falta el índice público dinámico")
    require("reply(res, 200, publicEndpointIndex(), {}, 2)" in server, "Falta el índice JSON público")
    require("incoming.pathname === '/' || incoming.pathname === '/docs'" in server, "La página web original debe seguir en la raíz")
    require("incoming.pathname === '/endpoints.json'" in server, "Falta el alias del índice JSON")
    app_js = (ROOT / "public" / "app.js").read_text(encoding="utf-8")
    require("fetch('/catalog')" in app_js, "La web debe cargar el catálogo dinámicamente")
    bootstrap = (ROOT / "index.js").read_text(encoding="utf-8")
    require("function createProxyServer(getBackend)" in bootstrap, "Falta el proxy permanente")
    require("candidateRecord = await startServer(candidateDir" in bootstrap, "La actualización debe iniciar una versión candidata")
    require("activateBackend(candidateRecord)" in bootstrap, "La actualización debe cambiar al backend sano")
    require("la versión que estaba activa sigue atendiendo" in bootstrap, "Debe conservar la versión anterior si falla la actualización")
    require("assert.match(indexText, /\\n  \"status\"/)" in catalog_test, "Falta probar la impresión JSON con sangría")
    require("indexJson.total_endpoints,Object.keys(routes).length" in catalog_test, "El índice debe enumerar automáticamente todas las rutas")
    require(all("neoxr" not in str(route.get("description", "")).lower() and "wildan" not in str(route.get("description", "")).lower() for route in routes.values()), "Hay nombres internos en las descripciones públicas")
    require("route?.path === '/remini' ? null : setTimeout" in server,
            "Remini debe esperar sin timeout local")
    require("REMINI_TIMEOUT_MS=" not in env_example,
            "La variable de timeout fijo de Remini debe estar deshabilitada")
    require("UPSTREAM_TIMEOUT_MS: '1000'" in gateway_test and "setTimeout(r, 1500)" in gateway_test,
            "La prueba debe verificar Remini más lento que el timeout general")
    require("REMINI_TIMEOUT_MS" not in gateway_test,
            "La prueba no debe configurar un timeout independiente para Remini")
    require(not (ROOT / ".env").exists(), "No se empaqueta .env; quitá ese archivo del workspace")

    test_files = sorted((ROOT / "tests").glob("*.test.js"))
    require(bool(test_files), "No hay pruebas automatizadas")
    subprocess.run(
        ["node", "--test", *[str(p.relative_to(ROOT)) for p in test_files]],
        cwd=ROOT,
        check=True,
    )

    with tempfile.TemporaryDirectory(prefix="zorvyn-api-v189-") as temp_dir:
        project = Path(temp_dir) / "project"
        project.mkdir()
        for relative in RUNTIME_FILES:
            source = ROOT / relative
            require(source.is_file(), "Falta archivo requerido: " + relative)
            destination = project / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, destination)
        for relative in RUNTIME_DIRS:
            source = ROOT / relative
            require(source.is_dir(), "Falta directorio requerido: " + relative)
            shutil.copytree(
                source,
                project / relative,
                ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".env", "node_modules"),
            )

        releases = ROOT / "releases"
        releases.mkdir(exist_ok=True)
        bundle = releases / f"zorvyn-api-v{VERSION}.tar.gz"
        with tarfile.open(bundle, "w:gz") as archive:
            for child in sorted(project.iterdir()):
                archive.add(child, arcname=child.name, recursive=True)

        zip_path = ROOT / f"Zorvyn-API-GitHub-v{VERSION}.zip"
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for file in sorted(project.rglob("*")):
                if file.is_file():
                    archive.write(file, file.relative_to(project).as_posix())

    digest = hashlib.sha256(bundle.read_bytes()).hexdigest()
    manifest = {
        "schemaVersion": 1,
        "app": "zorvyn-api",
        "version": VERSION,
        "channel": "stable",
        "releasedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "minimumNodeVersion": "22",
        "bundleUrl": f"https://raw.githubusercontent.com/{OWNER}/{REPO}/main/releases/{bundle.name}",
        "sha256": digest,
        "notes": "Zorvyn API v1.8.9: restaura la web original en /, carga las tarjetas automáticamente desde /catalog y mantiene el índice JSON en /api y /endpoints.json. El supervisor usa un proxy permanente y despliegues blue-green: inicia y verifica la versión nueva antes de cambiar el tráfico, conserva la versión anterior si falla y drena solicitudes antes de retirarla."
    }
    (ROOT / "latest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Release {VERSION} preparada. SHA-256: {digest}")
    print(f"Bundle: {bundle}")
    print(f"ZIP: {zip_path}")


if __name__ == "__main__":
    main()

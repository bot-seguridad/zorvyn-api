# Zorvyn API

**Versión estable:** v1.8.1

API con catálogo de rutas, interfaz web, conversor de YouTube y enlaces temporales. Incluye un supervisor que consulta este repositorio y aplica actualizaciones verificadas.

## Instalación

Requisitos: Linux, Node.js 22 o superior y el comando tar.

1. Copiá el archivo index.js a la carpeta de tu aplicación. En una instalación existente, dejalo junto al server.js y al .env actual.
2. En el panel del servidor, configurá el inicio como node index.js.
3. No reemplaces ni subas tu .env. El actualizador lo conserva y lo copia a cada versión instalada.

En una instalación nueva, index.js descarga la versión estable desde latest.json. En una instalación existente, inicia la versión actual y consulta GitHub cada cinco minutos.

## Actualizaciones

El supervisor compara versiones, descarga el paquete desde releases/, comprueba SHA-256, ejecuta las pruebas y valida /health. Si la nueva versión no arranca correctamente, intenta volver a la anterior.

## Archivos

- index.js: instalador y supervisor que se copia al servidor.
- latest.json: manifiesto público consultado por el servidor.
- releases/: paquetes versionados de la API.
- Zorvyn-API-GitHub-v1.8.1.zip: proyecto completo para descargar.

**Seguridad:** nunca publiques .env, API keys, tokens ni contraseñas. El repositorio contiene únicamente .env.example.

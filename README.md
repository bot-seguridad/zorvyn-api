# Zorvyn API

Versión de la API: **1.8.12**. La web conserva su diseño original y las actualizaciones automáticas cambian de backend sin detener el listener público.

## Canal oficial

La página principal incluye un botón **Canal oficial** que abre el canal de WhatsApp de Zorvyn API para recibir novedades, cambios y avisos de mantenimiento.

- WhatsApp: https://whatsapp.com/channel/0029VbEcXiSElagzSauD1k2

## Web y catálogo dinámico

- `GET /` conserva la página web original con buscador, categorías y tarjetas.
- La página carga el catálogo desde `GET /catalog`; las tarjetas se generan con los datos de `routes.json`.
- Al agregar un endpoint al catálogo, aparece automáticamente en la web después de publicar la actualización, sin editar el HTML.
- `GET /api`, `GET /api/` y `GET /endpoints.json` muestran el índice JSON con sangría.
- `GET /docs` es un alias de la página web; `GET /openapi.json` entrega la especificación OpenAPI.
- Las rutas dinámicas que no estén registradas en `routes.json` no se pueden enumerar como tarjetas.

## Activación inicial

La primera instalación de la versión 1.8.9 actualiza también el `index.js` de arranque en la raíz. Las versiones nuevas instalan las dependencias de producción en una carpeta candidata antes de iniciar el backend; si la instalación falla, la versión anterior sigue atendiendo. Si el supervisor que está ejecutándose todavía es anterior a 1.8.9, necesita una única reinicialización del panel para cargar el nuevo proxy permanente. No borres ni reemplaces `.env`; el actualizador lo conserva y lo copia a la versión activa.

## Actualizaciones sin corte

El `index.js` mantiene abierto el puerto público y funciona como proxy permanente. Cada versión nueva se instala en una carpeta independiente dentro de `.zorvyn/releases/`, se inicia en un puerto privado y se comprueba mediante `/health`. Solo cuando responde correctamente, el proxy cambia el tráfico al backend nuevo y retira el anterior de forma ordenada. Si falla la verificación, el backend actual continúa atendiendo.

Se conserva `.env` y se actualiza el `index.js` de arranque de la raíz. La primera activación de este sistema requiere una única reinicialización del panel para cargar el nuevo supervisor. En reinicios completos del proceso o del alojamiento puede existir una interrupción breve mientras vuelve a iniciar; las actualizaciones automáticas posteriores no necesitan cerrar el puerto público.

## Tiempo de espera de Remini

La ruta `/api/remini` no tiene un timeout local de Zorvyn: mantiene la solicitud abierta hasta que el servicio conectado responda o el cliente cierre la conexión. Si el cliente se desconecta, Zorvyn cancela la solicitud al proveedor y libera recursos.

Los demás endpoints conservan `UPSTREAM_TIMEOUT_MS=25000` (25 segundos). Esta configuración no puede eliminar los límites que impongan el servicio conectado, el alojamiento, un proxy inverso o el navegador del usuario.

## Búsqueda de YouTube

- GET /api/yts?q=TEXTO busca videos de YouTube por texto.
- Primera opción: YouTube.js 18.3.0 / InnerTube, sin API key ni servidor externo de búsqueda.
- Reutiliza una sesión de InnerTube, cachea cada búsqueda durante 3 minutos y aplica un límite de 12 segundos a cada petición HTTP de la librería.
- Admite resultados Video y LockupView, extrae título, canal, duración, vistas, fecha de publicación y miniatura, y elimina duplicados.
- Respaldo: si InnerTube falla o no devuelve videos, intenta la API de búsqueda anterior usando la API_KEY privada del .env. Si no hay clave configurada, la búsqueda primaria sigue funcionando; solo queda sin respaldo.
- YOUTUBE_SEARCH_ENABLED=false desactiva el endpoint completo.
- Ejemplo: /api/yts?q=komang

La dependencia queda fijada en youtubei.js@18.3.0 y se instala dentro de la versión candidata antes de activarla. Las descargas de YouTube no cambian.

## Spotify

Los dos endpoints usan el servicio conectado configurado en `UPSTREAM_URL` y la misma `API_KEY` privada del archivo `.env`. La clave se agrega únicamente en la solicitud servidor-a-servidor y nunca se acepta desde el cliente.

- `GET /api/spotify?url=SPOTIFY_URL` consulta una canción, álbum, artista o playlist.
- `GET /api/spotify-search?q=TEXTO` busca contenido en Spotify.

Ejemplo de búsqueda: `/api/spotify-search?q=Daft+Punk`.

Las rutas se muestran en `/catalog`, `/sections` y `/openapi.json`. Se publican como no verificadas hasta comprobar una respuesta real de la cuenta conectada.

## Chat de texto GPT-4

- `GET /api/gpt4?q=hola` consulta el servicio de texto configurado con la clave privada del servidor.
- `q` es obligatorio. El catálogo lo muestra en Inteligencia artificial.
- La integración se prueba con un servicio simulado; la identidad exacta del modelo y la respuesta real requieren verificación independiente.

## Seguridad

No publiques `.env`, API keys, tokens ni contraseñas. El repositorio contiene solamente `.env.example`. Para una instalación nueva, copiá `.env.example` a `.env` y configurá `API_KEY` con una clave privada vigente.

Requisitos: Linux, Node.js 22+ y `tar`. El repositorio público es `bot-seguridad/zorvyn-api`.

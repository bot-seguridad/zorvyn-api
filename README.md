# Zorvyn API

Versión de la API: **1.8.9**. La web conserva su diseño original y las actualizaciones automáticas cambian de backend sin detener el listener público.

## Web y catálogo dinámico

- `GET /` conserva la página web original con buscador, categorías y tarjetas.
- La página carga el catálogo desde `GET /catalog`; las tarjetas se generan con los datos de `routes.json`.
- Al agregar un endpoint al catálogo, aparece automáticamente en la web después de publicar la actualización, sin editar el HTML.
- `GET /api`, `GET /api/` y `GET /endpoints.json` muestran el índice JSON con sangría.
- `GET /docs` es un alias de la página web; `GET /openapi.json` entrega la especificación OpenAPI.
- Las rutas dinámicas que no estén registradas en `routes.json` no se pueden enumerar como tarjetas.

## Migración del actualizador (una sola vez)

La versión anterior instalaba cada release en una carpeta distinta y solo copiaba `.env` desde la raíz. Si la clave estaba guardada dentro de `.zorvyn/releases/1.8.1/`, no llegaba a la carpeta de la versión siguiente.

Para activar el actualizador corregido, reemplazá una sola vez el `index.js` de la raíz del servidor por el de este repositorio y reiniciá el panel:

https://raw.githubusercontent.com/bot-seguridad/zorvyn-api/main/index.js

Al arrancar, el nuevo `index.js`:
- busca `.env` en la carpeta activa y en las releases anteriores;
- si no hay `.env` en la raíz, lo recupera y lo guarda allí con permisos privados;
- copia esa configuración a la instalación activa;
- conserva la ruta de instalación que ya estaba en `.zorvyn/state.json`.

## Actualizaciones sin corte

El `index.js` mantiene abierto el puerto público y funciona como proxy permanente. Cada versión nueva se instala en una carpeta independiente dentro de `.zorvyn/releases/`, se inicia en un puerto privado y se comprueba mediante `/health`. Solo cuando responde correctamente, el proxy cambia el tráfico al backend nuevo y retira el anterior de forma ordenada. Si falla la verificación, el backend actual continúa atendiendo.

Se conserva `.env` y se actualiza el `index.js` de arranque de la raíz. La primera activación de este sistema requiere una única reinicialización del panel para cargar el nuevo supervisor. En reinicios completos del proceso o del alojamiento puede existir una interrupción breve mientras vuelve a iniciar; las actualizaciones automáticas posteriores no necesitan cerrar el puerto público.

## Tiempo de espera de Remini

La ruta `/api/remini` no tiene un timeout local de Zorvyn: mantiene la solicitud abierta hasta que el servicio conectado responda o el cliente cierre la conexión. Si el cliente se desconecta, Zorvyn cancela la solicitud al proveedor y libera recursos.

Los demás endpoints conservan `UPSTREAM_TIMEOUT_MS=25000` (25 segundos). Esta configuración no puede eliminar los límites que impongan el servicio conectado, el alojamiento, un proxy inverso o el navegador del usuario.

## Búsqueda de YouTube

- `GET /api/yts?q=TEXTO` busca videos de YouTube por texto.
- La respuesta conserva los datos de cada video: ID, título, descripción, URL, miniatura, duración, visitas y autor.
- Zorvyn agrega la `API_KEY` privada del archivo `.env` en la consulta servidor-a-servidor. No se acepta una clave enviada por el cliente ni se publica en GitHub.
- Se puede desactivar con `YOUTUBE_SEARCH_ENABLED=false`; por defecto está habilitado.
- Ejemplo: `/api/yts?q=komang`.

La ruta se publica como no verificada hasta comprobar una respuesta real desde la instalación.

## Spotify

Los dos endpoints usan el servicio conectado configurado en `UPSTREAM_URL` y la misma `API_KEY` privada del archivo `.env`. La clave se agrega únicamente en la solicitud servidor-a-servidor y nunca se acepta desde el cliente.

- `GET /api/spotify?url=SPOTIFY_URL` consulta una canción, álbum, artista o playlist.
- `GET /api/spotify-search?q=TEXTO` busca contenido en Spotify.

Ejemplo de búsqueda: `/api/spotify-search?q=Daft+Punk`.

Las rutas se muestran en `/catalog`, `/sections` y `/openapi.json`. Se publican como no verificadas hasta comprobar una respuesta real de la cuenta conectada.

## Seguridad

No publiques `.env`, API keys, tokens ni contraseñas. El repositorio contiene solamente `.env.example`. Para una instalación nueva, copiá `.env.example` a `.env` y configurá `API_KEY` con una clave privada vigente.

Requisitos: Linux, Node.js 22+ y `tar`. El repositorio público es `bot-seguridad/zorvyn-api`.

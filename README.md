# Zorvyn API

Versión de la API: **1.8.6**. El actualizador de GitHub fue corregido para mantener una sola instalación activa.

## Migración del actualizador (una sola vez)

La versión anterior instalaba cada release en una carpeta distinta y solo copiaba `.env` desde la raíz. Si la clave estaba guardada dentro de `.zorvyn/releases/1.8.1/`, no llegaba a la carpeta de la versión siguiente.

Para activar el actualizador corregido, reemplazá una sola vez el `index.js` de la raíz del servidor por el de este repositorio y reiniciá el panel:

https://raw.githubusercontent.com/bot-seguridad/zorvyn-api/main/index.js

Al arrancar, el nuevo `index.js`:
- busca `.env` en la carpeta activa y en las releases anteriores;
- si no hay `.env` en la raíz, lo recupera y lo guarda allí con permisos privados;
- copia esa configuración a la instalación activa;
- conserva la ruta de instalación que ya estaba en `.zorvyn/state.json`.

## Actualizaciones posteriores

Las nuevas versiones se descargan primero en una carpeta temporal `.zorvyn/staging-*`, se verifican con SHA-256 y se prueban. Después se aplican sobre la misma carpeta activa, sin crear `.zorvyn/releases/1.8.3`, `.zorvyn/releases/1.8.4`, etc. Se preservan `.env` y los archivos locales que no estén en el paquete; los archivos reemplazados tienen backup para rollback si falla `/health`.

El `index.js` de la raíz también se actualiza para que el mecanismo siga vigente en futuras versiones.

## Tiempo de espera de Remini

La ruta `/api/remini` no tiene un timeout local de Zorvyn: mantiene la solicitud abierta hasta que NeoXR responda o el cliente cierre la conexión. Si el cliente se desconecta, Zorvyn cancela la solicitud al proveedor y libera recursos.

Los demás endpoints conservan `UPSTREAM_TIMEOUT_MS=25000` (25 segundos). Esta configuración no puede eliminar los límites que impongan NeoXR, el alojamiento, un proxy inverso o el navegador del usuario.

## Búsqueda de YouTube mediante NeoXR

- `GET /api/yts?q=TEXTO` busca videos de YouTube por texto usando `https://api.neoxr.eu/api/yts`.
- La respuesta conserva los datos de cada video: ID, título, descripción, URL, miniatura, duración, visitas y autor.
- Zorvyn agrega la `API_KEY` privada del archivo `.env` en la consulta servidor-a-servidor. No se acepta una clave enviada por el cliente ni se publica en GitHub.
- Se puede desactivar con `NEOXR_YTS_ENABLED=false`; por defecto está habilitado.
- Ejemplo: `/api/yts?q=komang`.

La ruta se publica como no verificada hasta comprobar una respuesta real desde la instalación.

## Spotify mediante NeoXR

Los dos endpoints usan el gateway NeoXR configurado en `UPSTREAM_URL` y la misma `API_KEY` privada del archivo `.env`. La clave se agrega únicamente en la solicitud servidor-a-servidor y nunca se acepta desde el cliente.

- `GET /api/spotify?url=SPOTIFY_URL` consulta una canción, álbum, artista o playlist.
- `GET /api/spotify-search?q=TEXTO` busca contenido en Spotify.

Ejemplo de búsqueda: `/api/spotify-search?q=Daft+Punk`.

Las rutas se muestran en `/catalog`, `/sections` y `/openapi.json`. Se publican como no verificadas hasta comprobar una respuesta real de la cuenta NeoXR.

## Seguridad

No publiques `.env`, API keys, tokens ni contraseñas. El repositorio contiene solamente `.env.example`. Para una instalación nueva, copiá `.env.example` a `.env` y configurá `API_KEY` con una clave privada vigente.

Requisitos: Linux, Node.js 22+ y `tar`. El repositorio público es `bot-seguridad/zorvyn-api`.

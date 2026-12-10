# Zorvyn API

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

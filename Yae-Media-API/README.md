# Yae Media API

API privada para entregar MP3 y MP4 de videos cuyo uso y descarga están expresamente autorizados. Node.js 22+, TypeScript, Express 5, yt-dlp y FFmpeg. La página de documentación se sirve en /.

## 1. Desplegar en Render

1. Descomprime este proyecto y crea un repositorio privado de GitHub. Sube los archivos de la carpeta raíz (Dockerfile y render.yaml deben quedar en la raíz). No subas .env ni node_modules.
2. Edita authorized.json e incluye exclusivamente IDs y títulos de videos para los que tengas permiso de descarga y procesamiento, además de contar con un método de descarga permitido por la plataforma. Que un video sea público no implica permiso.
3. En Render, elige New > Blueprint y conecta ese repositorio. El Blueprint usa Docker, una instancia Starter de pago y genera API_KEY automáticamente. Revisa el precio antes de confirmar. Alternativamente crea un Web Service Docker, agrega API_KEY con una clave aleatoria de 24 caracteres o más, y define el Health Check Path como /status.
4. Pulsa Deploy. Revisa los logs y espera a que /status devuelva status:true.
5. Abre la URL onrender.com que Render asigne. En Environment, copia la API_KEY y guárdala como secreto en tu bot. No la pongas en código público ni en la URL.
6. Prueba primero /search y luego un video autorizado corto desde el formulario de la página principal. Publicar cambios de catálogo requiere un nuevo deploy.

El catálogo empieza vacío para evitar asumir derechos. Formato (ID ficticio; reemplázalo):
```json
[{"id":"Abc_123-xyz","title":"Mi video autorizado"}]
```

## 2. Ejecutar localmente

Instala Node.js 22+, yt-dlp con sus dependencias recomendadas y FFmpeg/ffprobe en PATH. Desde la carpeta del proyecto:
```sh
npm install
npm run build
```
Copia .env.example a .env, cambia API_KEY y ejecuta:
```sh
node --env-file=.env dist/server.js
```
Abre http://localhost:10000. Para desarrollo: node --env-file=.env --import tsx src/server.ts. Pruebas: npm test.

## 3. Contrato de API

Todas las rutas salvo /status y la documentación requieren x-api-key (o Authorization: Bearer). Usa HTTPS en Render. Se aceptan IDs de 11 caracteres, URLs HTTPS canónicas de YouTube, youtu.be, shorts y enlaces embed; se normalizan al ID. No se admiten URLs arbitrarias ni listas.

| Método | Ruta | Respuesta |
|---|---|---|
| GET | /dl/ytmp3?url=ID | Binario audio/mpeg, MP3 128 kbps |
| GET | /dl/ytmp4?url=ID | Binario video/mp4, H.264/AAC hasta 480p |
| GET | /search?q=texto | JSON con coincidencias del catálogo (máximo 15) |
| GET | /status | JSON público del estado y límites |

Descargas: Content-Disposition incluye nombre del archivo; Content-Length lo entrega Express, soporta Range y X-Yae-Cache indica HIT/MISS. El trabajo se completa en disco y después se transmite sin cargar el archivo íntegro en RAM del servidor. No se envían enlaces temporales públicos.

Ejemplo CLI, cambia el dominio y la clave:
```sh
curl -f -H "x-api-key: TU_CLAVE" -o audio.mp3 "https://TU-SERVICIO.onrender.com/dl/ytmp3?url=Abc_123-xyz"
curl -H "x-api-key: TU_CLAVE" "https://TU-SERVICIO.onrender.com/search?q=mi%20video"
```

Búsqueda:
```json
{"status":true,"result":[{"id":"Abc_123-xyz","title":"Mi video autorizado","url":"https://www.youtube.com/watch?v=Abc_123-xyz","thumbnail":"https://i.ytimg.com/vi/Abc_123-xyz/hqdefault.jpg"}]}
```

Errores:
```json
{"status":false,"error":{"code":"NOT_AUTHORIZED","message":"El video no pertenece al catálogo autorizado."}}
```
400 datos inválidos; 401 autenticación; 403 video fuera del catálogo; 413 tamaño; 422 formato/duración; 429 capacidad o rate limit (Retry-After); 502 origen; 503 motor, almacenamiento o apagado; 504 timeout. No se exponen comandos ni trazas. La búsqueda no consulta el índice completo de YouTube.

## 4. Integración con Yae WhatsApp bot

Ejemplo Node.js usando una conexión compatible con Baileys. Configura YAE_API_URL y YAE_API_KEY como secretos en el bot. Ajusta los límites al cliente WhatsApp utilizado.

```js
async function yaeDownload(conn, jid, url, video = false) {
  const endpoint = new URL(video ? '/dl/ytmp4' : '/dl/ytmp3', process.env.YAE_API_URL);
  endpoint.searchParams.set('url', url);
  const res = await fetch(endpoint, {
    headers: { 'x-api-key': process.env.YAE_API_KEY },
    signal: AbortSignal.timeout(150_000)
  });
  if (!res.ok) throw new Error('Yae API HTTP ' + res.status);
  // Este ejemplo almacena la respuesta en el bot; limita el tamaño del servidor.
  const media = Buffer.from(await res.arrayBuffer());
  const payload = video ? { video: media, mimetype: 'video/mp4' } :
    { audio: media, mimetype: 'audio/mpeg', ptt: false };
  return conn.sendMessage(jid, payload);
}
```

## 5. Rendimiento, límites y seguridad

| Variable | Predeterminado |
|---|---|
| API_KEY | obligatoria, 24+ caracteres |
| PORT | 10000 (Render la asigna) |
| MAX_CONCURRENT | 1 |
| MAX_CLIENTS | 12 |
| REQUESTS_PER_MINUTE | 45 (global de la instancia, autenticado) |
| MAX_FILE_MB | 48 |
| MAX_DURATION_SECONDS | 600 |
| JOB_TIMEOUT_SECONDS | 120 (metadatos + conversión) |
| CACHE_TTL_SECONDS | 900 |
| CACHE_MAX_MB | 180 |
| CATALOG_PATH | authorized.json |
| YTDLP_BIN | yt-dlp |

- Solicitudes simultáneas del mismo video/formato comparten trabajo. Si no hay capacidad para un trabajo distinto, responde 429; no hay cola ilimitada.
- Caché local temporal con expiración, descarte por capacidad y protección mientras se transmite. Se pierde al reiniciar. No hay servicio de almacenamiento persistente. El límite de archivos temporales se comprueba periódicamente, por lo que puede superarse momentáneamente.
- MP4 prioriza códec compatible y evita recodificación pesada; si no existe un formato compatible, devuelve un error. MP3 requiere conversión.
- No hay cookies, proxies, técnicas anti-bloqueo ni secretos en parámetros. Los argumentos del proceso no pasan por un shell. El servicio limita entradas, destinos, duración, solicitudes y tamaño.
- La primera solicitud tiene latencia del origen y conversión; las siguientes se benefician de caché. En un servicio de CPU limitada conviene mantener una sola conversión. Más concurrencia no garantiza más velocidad.
- YouTube puede limitar solicitudes, formatos o descargas de centros de datos. No se garantiza que un video autorizado pueda procesarse, ni una velocidad concreta. Respeta condiciones del servicio y permisos. Ante bloqueo no intentes eludir protecciones.
- El Dockerfile obtiene yt-dlp en cada compilación; para producción reproducible fija una versión que hayas comprobado y actualízala de forma controlada.
- /status comprueba que Express esté respondiendo; no prueba la disponibilidad de YouTube ni de cada formato multimedia.
- Si el plan o región cambia, revisa los límites de respuesta, memoria, CPU y disco de Render. Si escalas a varias instancias, los límites y caché son independientes.

Referencias: https://render.com/docs/docker | https://render.com/docs/blueprint-spec | https://github.com/yt-dlp/yt-dlp

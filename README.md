# FrontIDE + Terminal + Agentes IA

> **Aviso importante:** la versión web publicada en GitHub Pages no incluye el terminal real ni el puente WebSocket. El terminal solo está disponible al ejecutar FrontIDE con `Iniciar-FrontIDE.bat` o `node bridge/frontide-bridge.js` en `http://127.0.0.1`.

## Modelo de amenazas

- El contenido creado en la vista previa se ejecuta en un `iframe` aislado sin `allow-same-origin`. La consola usa `postMessage` con origen, esquema y límite de tamaño validados.
- El puente local acepta solo `Host` `127.0.0.1:<puerto>` o `localhost:<puerto>`, exige un token aleatorio y valida el `Origin` de WebSocket. Limita las rutas públicas a los recursos de la aplicación y a la carpeta de trabajo; bloquea `.git` y `bridge/`.
- Los archivos y rutas de usuario se mantienen dentro de IndexedDB y se validan antes de crear/importar archivos. Las rutas ZIP que contienen `..` se rechazan.
- Las API keys y tokens MCP se cifran con AES-GCM y PBKDF2. Los payloads conservan versión e iteraciones para admitir claves antiguas.
- Los comandos de Git y MCP pasan por validación y entrecomillado; no se deben introducir metacaracteres de shell.
- GitHub Pages puede conectarse al puente solo si se configura explícitamente el origen permitido.

Configuración opcional del origen publicado:

```powershell
$env:FRONTIDE_GITHUB_PAGES_ORIGIN="https://usuario.github.io"
node bridge/frontide-bridge.js ./mi-proyecto
```

## Configurar el correo de soporte

El destinatario de Ayuda está definido una sola vez en `index.html`:

```javascript
const FEEDBACK_EMAIL = ''; // <-- correo@ejemplo.com
```

Cuando está vacío, Ayuda muestra un aviso visible, deshabilita el envío y nunca abre un `mailto:` vacío.

## Compilar Tailwind

Tailwind ya está compilado en `css/tailwind.css`; no se necesita el CDN en ejecución.

```powershell
npm install
npm run build:css
```

El comando usa `tailwind.config.js` y `css/tailwind.input.css`.

## Ejecutar pruebas

```powershell
npm install
npm test
```

Las pruebas cubren IndexedDB, rutas ZIP con `../`, cifrado y compatibilidad de PBKDF2, validación de comandos y rechazo de Host/rutas bloqueadas del puente.

## Inicio rápido (un doble clic)

1. Ejecuta `Iniciar-FrontIDE.bat`.
   - Requisito: Node.js 18+ (si falta, instálalo desde https://nodejs.org/).
   - La primera vez instala las dependencias del terminal.
   - Crea la carpeta `mi-proyecto` y abre un **PowerShell real** dentro de ella.
   - Abre el navegador automáticamente con el token de conexión.
2. El panel **Terminal** se conecta solo. Desde ahí puedes usar `git`, `npm`, `node`, `python`, agentes IA, etc.

## Manual / usar otra carpeta

- `cd bridge && npm install`
- `node frontide-bridge.js ../mi-proyecto` (la carpeta donde quieres trabajar)
- Abre el enlace que imprime el puente (ya incluye el token) o pega el token en **Terminal > Conectar**.
- El puente escucha solo en `127.0.0.1` y exige el token.
- Estado del puente: `http://127.0.0.1:5501/health`. Si el puerto está ocupado, usa el siguiente automáticamente.
- Variables opcionales: `PORT`, `FRONTIDE_TOKEN`, `FRONTIDE_NO_OPEN=1` (no abrir el navegador).

## Agentes IA

- Panel **Agentes**: instala OpenCode o Copilot CLI con los comandos oficiales (Copiar / Ejecutar en terminal).
- **Vincular carpeta local**: elige la MISMA carpeta que usa el puente. Lo que escriban los agentes en disco aparece en el editor (cada 2 s) y lo que edites se guarda en disco.
- OpenCode: ejecuta `opencode pair` (o `opencode web` en v1) y pega la URL en "Abrir panel de la interfaz".

Nota: el navegador no puede abrir un terminal ni instalar programas por sí solo; por eso existe el puente local.

## Primer inicio (onboarding obligatorio)

Al abrir FrontIDE aparece una tarjeta de bienvenida:

1. Revisar y aceptar los **Términos de uso y la licencia propietaria**. La licencia también está en [`LICENSE`](./LICENSE); los componentes de terceros tienen sus propias licencias.
2. **Instalar la app** (PWA), abrirla con `Iniciar-FrontIDE.bat` en `http://127.0.0.1` o elegir la **versión web**. Para continuar en web, confirma que entiendes y asumes los riesgos relativos a tus datos, credenciales, navegador, red y dispositivo.
3. **Permitir el terminal** (se guarda en el navegador).

Desde esa tarjeta también puedes **enviar un error u opinión**; se abre tu cliente de correo. Configura el destinatario en la constante `FEEDBACK_EMAIL` dentro de `index.html`.

## API Keys

El panel **API Keys** tiene su propio apartado (separado de **Agentes** y **MCP**). Las claves se cifran con AES-256 en tu navegador y no se envían a ningún servidor.

## Conector MCP

El **Conector MCP** tiene su propio panel en la barra de actividades (icono de enchufe). Permite conectar servidores MCP por **HTTP/SSE** o por **comando local** (stdio) para dar herramientas a los agentes.

## Bases de datos

El panel **BD** incluye guías de **PostgreSQL, MySQL, MariaDB, SQLite, MongoDB, Redis, SQL Server, Oracle, Supabase y Firebase**: cómo instalarlas/ejecutarlas según tu sistema operativo, cadena de conexión y consola, y comandos de respaldo/exportación (`pg_dump`, `mysqldump`, `sqlite3 .backup`, `mongodump`, `redis-cli SAVE`, `sqlcmd BACKUP`, `expdp`, `supabase db dump`, `firebase firestore:export`).

También permite **crear archivos de ejemplo** en el proyecto (ej. `db/schema.sql`, `db/docker-compose.yml`, `db/.env.example`, `db/mongo-init.js`, `firebase.json`) o **descargarlos** a disco.

## Frameworks de Backend

El panel **Backend** (barra de actividades) incluye guías de **Express, NestJS, FastAPI, Django, Flask, Laravel, Spring Boot, ASP.NET Core, Go (Gin) y Ruby on Rails**. Para cada uno muestra cómo instalarlo según tu sistema operativo, cómo crearlo/ejecutarlo y cómo conectarlo a tu proyecto (endpoints, CORS y `fetch` desde el frontend). Los comandos se pueden **Copiar** o **Ejecutar en terminal** (requiere el puente conectado).

## Frameworks de Diseño

El panel **Diseño** incluye guías para **Tailwind CSS, Bootstrap, Bulma, daisyUI, Pico CSS y Foundation**. Permite consultar su documentación oficial, copiar comandos de instalación y enlaces CDN, y crear una página HTML de ejemplo dentro de `ejemplos/`.

## Conectar con GitHub

El botón **GitHub** (cabecera) abre un asistente para:

1. Comprobar/instalar GitHub CLI e **iniciar sesión** (`gh auth login`).
2. Pegar la URL del repositorio y **conectar y subir** (`git init`, `git remote`, `git add`, `git commit`, `git push -u origin main`).

Las acciones se ejecutan en el **Terminal**, así que conéctalo primero al puente local.

## Ayuda y soporte

El panel **Ayuda** (barra de actividades) permite enviar un **error, sugerencia u opinión** por correo (`mailto:`): eliges el tipo, dejas tu correo (opcional) y pulsas **Enviar por correo**. El destino se configura en la constante `FEEDBACK_EMAIL` de `index.html`.

Incluye accesos rápidos a **Instalar app** y **Ver términos y licencia**. La licencia propietaria de [`LICENSE`](./LICENSE) es una plantilla inicial: confirma quién posee los derechos y revisa sus condiciones con asesoría legal antes de vender o distribuir el proyecto. En la tarjeta de bienvenida, el botón **Instalar app** ahora se muestra siempre que la app no esté abierta en modo aplicación (aunque estés en localhost).

## Responsive (escritorio)

El layout está pensado para **1024px o más**. Por debajo de 1024px:

- El **panel lateral** se convierte en un *drawer* superpuesto: se abre al pulsar un icono de la barra de actividades y se cierra al pulsar el fondo oscurecido o el mismo icono activo.
- **Vista Previa + Consola** se apilan debajo del editor.
- La **cabecera** permite desplazamiento horizontal y oculta textos secundarios.
- El botón **panel-left** de la cabecera muestra/oculta el panel lateral (en escritorio) o abre/cierra el drawer (en compacto).


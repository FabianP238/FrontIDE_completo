# FrontIDE + Terminal + Agentes IA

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

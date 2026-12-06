// Puente local: sirve FrontIDE por HTTP y expone un terminal real (PTY) por WebSocket.
// Solo escucha en 127.0.0.1 y exige un token aleatorio que se inyecta en la pagina.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { exec } = require('child_process');
const { WebSocketServer } = require('ws');

let pty;
try {
  pty = require('node-pty');
} catch (e) {
  console.error('ERROR: falta node-pty. Ejecuta "cd bridge && npm install" y vuelve a intentarlo.');
  console.error('Detalle: ' + e.message);
  process.exit(1);
}

const ideDir = path.resolve(__dirname, '..');
const cwd = path.resolve(process.argv[2] || ideDir);
try { fs.mkdirSync(cwd, { recursive: true }); } catch (e) {}
const basePort = Number(process.env.PORT) || 5501;
const token = process.env.FRONTIDE_TOKEN || crypto.randomBytes(16).toString('hex');
const autoOpen = process.env.FRONTIDE_NO_OPEN !== '1';

let activePort = basePort;

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, port: activePort, cwd, shell: shellName() }));
  }

  if (urlPath === '/' || urlPath === '/index.html') {
    const htmlPath = path.join(ideDir, 'index.html');
    fs.readFile(htmlPath, 'utf8', (err, data) => {
      if (err) { res.writeHead(404); return res.end('No se encontro index.html'); }
      const inject = '<script>window.__FRONTIDE_TOKEN__=' + JSON.stringify(token) +
        ';window.__FRONTIDE_PORT__=' + activePort + ';</script>';
      const html = data.includes('</head>') ? data.replace('</head>', inject + '</head>') : inject + data;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    return;
  }

  const MIME = {
    '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
    '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
    '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8'
  };
  let safePath = '/';
  try { safePath = decodeURIComponent(urlPath); } catch (e) {}
  const rel = safePath.replace(/^\/+/, '');
  for (const base of [cwd, ideDir]) {
    const full = path.resolve(base, rel);
    if (!full.startsWith(base + path.sep) && full !== base) continue;
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      return fs.createReadStream(full).pipe(res);
    }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found: ' + urlPath);
});

const wss = new WebSocketServer({
  server,
  verifyClient: ({ req }) => new URL(req.url, 'http://x').searchParams.get('token') === token
});

function shellName() {
  return process.platform === 'win32' ? 'powershell.exe' : (process.env.SHELL || 'bash');
}

wss.on('connection', (ws) => {
  const shell = shellName();
  let p;
  try {
    p = pty.spawn(shell, [], { name: 'xterm-256color', cols: 100, rows: 30, cwd, env: process.env });
  } catch (e) {
    try { ws.send('\r\nNo se pudo abrir el terminal: ' + e.message + '\r\n'); } catch (err) {}
    return ws.close();
  }
  p.onData((d) => ws.send(d));
  p.onExit(() => ws.close());
  ws.on('message', (m) => {
    try {
      const j = JSON.parse(m);
      if (j.type === 'input') p.write(j.data);
      else if (j.type === 'resize') p.resize(Math.max(2, j.cols | 0), Math.max(2, j.rows | 0));
    } catch (e) {}
  });
  ws.on('close', () => { try { p.kill(); } catch (e) {} });
});

function openBrowser(url) {
  if (!autoOpen) return;
  const cmd = process.platform === 'win32' ? 'start "" "' + url + '"'
    : process.platform === 'darwin' ? 'open "' + url + '"'
    : 'xdg-open "' + url + '"';
  exec(cmd, () => {});
}

function onReady() {
  const url = 'http://127.0.0.1:' + activePort + '/?token=' + token;
  console.log('');
  console.log('  FrontIDE listo:');
  console.log('  ' + url);
  console.log('');
  console.log('  WebSocket bridge: ws://127.0.0.1:' + activePort);
  console.log('  Carpeta de trabajo: ' + cwd);
  console.log('  Shell: ' + shellName());
  console.log('  TOKEN (por si conectas manualmente): ' + token);
  console.log('');
  openBrowser(url);
}

function listen(p, attempts) {
  attempts = attempts === undefined ? 10 : attempts;
  const onError = (err) => {
    server.removeListener('listening', onListening);
    if (err.code === 'EADDRINUSE' && attempts > 0) {
      console.log('Puerto ' + p + ' ocupado, probando ' + (p + 1) + '...');
      listen(p + 1, attempts - 1);
    } else {
      console.error('No se pudo iniciar el puente: ' + err.message);
      process.exit(1);
    }
  };
  const onListening = () => {
    server.removeListener('error', onError);
    activePort = p;
    onReady();
  };
  server.once('error', onError);
  server.once('listening', onListening);
  server.listen(p, '127.0.0.1');
}

listen(basePort);

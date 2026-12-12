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
const githubPagesOrigin = process.env.FRONTIDE_GITHUB_PAGES_ORIGIN || '';
if (githubPagesOrigin) {
  let parsedOrigin;
  try { parsedOrigin = new URL(githubPagesOrigin); } catch (e) {
    throw new Error('FRONTIDE_GITHUB_PAGES_ORIGIN debe ser un origen HTTPS válido.');
  }
  if (parsedOrigin.protocol !== 'https:' || parsedOrigin.origin !== githubPagesOrigin) {
    throw new Error('FRONTIDE_GITHUB_PAGES_ORIGIN debe ser un origen HTTPS sin ruta.');
  }
}
const autoOpen = process.env.FRONTIDE_NO_OPEN !== '1';

let activePort = basePort;

function validHost(host) {
  return host === `127.0.0.1:${activePort}` || host === `localhost:${activePort}`;
}

function localOrigins() {
  return [`http://127.0.0.1:${activePort}`, `http://localhost:${activePort}`];
}

function safeTokenEqual(candidate) {
  const expectedHash = crypto.createHash('sha256').update(token).digest();
  const candidateHash = crypto.createHash('sha256').update(String(candidate || '')).digest();
  return crypto.timingSafeEqual(expectedHash, candidateHash);
}

function isWithin(parent, target) {
  const relative = path.relative(parent, target);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

function blockedWorkspacePath(fullPath) {
  const segments = path.relative(cwd, fullPath).split(path.sep).map((part) => part.toLowerCase());
  if (segments.includes('.git') || segments.includes('bridge')) return true;
  return isWithin(path.resolve(ideDir, 'bridge'), fullPath);
}

const staticFiles = new Set([
  'index.html', 'favicon.ico', 'icon-192.png', 'icon-512.png', 'manifest.json', 'sw.js',
  'css/styles.css', 'css/tailwind.css', 'js/app.js',
  'js/modules/filesystem.js', 'js/modules/storage.js', 'js/modules/liveserver.js',
  'js/modules/console.js', 'js/modules/terminal.js', 'js/modules/vault.js',
  'js/modules/mcp.js', 'js/modules/ui.js'
]);

const server = http.createServer((req, res) => {
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://unpkg.com https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://cdnjs.cloudflare.com",
    `connect-src 'self' https: http://127.0.0.1:* http://localhost:* ws://127.0.0.1:${activePort} ws://localhost:${activePort}`,
    "frame-src 'self' https: blob:",
    "worker-src 'self' blob: https://cdnjs.cloudflare.com",
    "manifest-src 'self'",
    "form-action 'self' https:",
    "frame-ancestors 'self'"
  ].join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');

  if (!validHost(req.headers.host)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden host');
  }

  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ok: true, port: activePort, cwd, shell: shellName() }));
  }

  if (urlPath === '/' || urlPath === '/index.html') {
    const htmlPath = path.join(ideDir, 'index.html');
    fs.readFile(htmlPath, 'utf8', (err, data) => {
      if (err) { res.writeHead(404); return res.end('No se encontro index.html'); }
      const origin = req.headers.origin;
      const trustedOrigin = !origin || localOrigins().includes(origin);
      const inject = '<script>window.__FRONTIDE_TOKEN__=' + JSON.stringify(token) +
        ';window.__FRONTIDE_PORT__=' + activePort + ';</script>';
      const html = trustedOrigin
        ? (data.includes('</head>') ? data.replace('</head>', inject + '</head>') : inject + data)
        : data;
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
  try { safePath = decodeURIComponent(urlPath); } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Bad path');
  }
  const rel = safePath.replace(/^\/+/, '').replace(/\\/g, '/');
  if (staticFiles.has(rel)) {
    const full = path.join(ideDir, rel);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      return fs.createReadStream(full).pipe(res);
    }
  }

  const candidate = path.resolve(cwd, rel);
  if (isWithin(cwd, candidate) && !blockedWorkspacePath(candidate) && fs.existsSync(candidate)) {
    const realRoot = fs.realpathSync(cwd);
    const full = fs.realpathSync(candidate);
    if (isWithin(realRoot, full) && !blockedWorkspacePath(full) && fs.statSync(full).isFile()) {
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
  verifyClient: ({ req }, done) => {
    const allowedOrigins = [...localOrigins(), ...(githubPagesOrigin ? [githubPagesOrigin] : [])];
    let suppliedToken = '';
    try { suppliedToken = new URL(req.url, 'http://localhost').searchParams.get('token') || ''; } catch (e) {}
    const valid = validHost(req.headers.host) &&
      allowedOrigins.includes(req.headers.origin) &&
      safeTokenEqual(suppliedToken);
    done(valid ? true : false, valid ? 101 : 403, valid ? 'Switching Protocols' : 'Forbidden');
  }
});

wss.on('error', (err) => {
  if (!server.listening && err.code === 'EADDRINUSE') return;
  console.error('Error del servidor WebSocket: ' + err.message);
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
  const url = 'http://127.0.0.1:' + activePort + '/';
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

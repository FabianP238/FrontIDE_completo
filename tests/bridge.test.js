import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function request(port, requestPath, host) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: requestPath,
      method: 'GET',
      headers: { Host: host }
    }, response => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('FrontIDE bridge HTTP security', () => {
  it('rejects invalid Host and serves 404 for blocked paths', async () => {
    const port = await getFreePort();
    const child = spawn(process.execPath, ['bridge/frontide-bridge.js', '.'], {
      cwd: path.resolve('.'),
      env: { ...process.env, PORT: String(port), FRONTIDE_TOKEN: 'bridge-test-token', FRONTIDE_NO_OPEN: '1' },
      stdio: 'ignore'
    });
    try {
      let ready = false;
      for (let i = 0; i < 30 && !ready; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        try {
          ready = await request(port, '/health', `127.0.0.1:${port}`) === 200;
        } catch {}
      }
      expect(ready).toBe(true);
      expect(await request(port, '/', `evil.example:${port}`)).toBe(403);
      expect(await request(port, '/.git/config', `127.0.0.1:${port}`)).toBe(404);
    } finally {
      child.kill();
    }
  }, 15000);
});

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

async function occupyFreePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { port: server.address().port, server };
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
  it('tries another port when the configured one is already in use', async () => {
    const occupied = await occupyFreePort();
    const child = spawn(process.execPath, ['bridge/frontide-bridge.js', '.'], {
      cwd: path.resolve('.'),
      env: { ...process.env, PORT: String(occupied.port), FRONTIDE_TOKEN: 'bridge-test-token', FRONTIDE_NO_OPEN: '1' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    try {
      let port;
      for (let i = 0; i < 30 && !port; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        port = Number(output.match(/FrontIDE listo:\s+http:\/\/127\.0\.0\.1:(\d+)/)?.[1]) || undefined;
      }
      expect(port).toBeGreaterThan(occupied.port);
      expect(await request(port, '/health', `127.0.0.1:${port}`)).toBe(200);
      expect(output).toContain(`Puerto ${occupied.port} ocupado`);
    } finally {
      child.kill();
      await new Promise(resolve => occupied.server.close(resolve));
    }
  }, 15000);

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

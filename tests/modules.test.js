import { describe, expect, it } from 'vitest';
import { normalizeWorkspacePath, isSafeZipEntry } from '../js/modules/filesystem.js';
import { getAllFromIndexedDb, putInIndexedDb } from '../js/modules/storage.js';
import { VAULT_VERSION, PBKDF2_ITERATIONS, payloadIterations, isSupportedPayload } from '../js/modules/vault.js';
import { quotePowerShell, quoteBash, parseMcpCommand } from '../js/modules/terminal.js';
import { isSafeMcpHttpTarget } from '../js/modules/mcp.js';
import JSZip from 'jszip';

describe('workspace paths', () => {
  it('normalizes valid paths and rejects traversal', () => {
    expect(normalizeWorkspacePath('css\\styles.css')).toBe('css/styles.css');
    expect(normalizeWorkspacePath('../secret.txt')).toBe('');
    expect(normalizeWorkspacePath('folder/../secret.txt')).toBe('');
  });

  describe('ZIP import/export', () => {
    it('creates a ZIP and rejects a traversal entry before importing', async () => {
      const zip = new JSZip();
      zip.file('src/app.js', 'console.log("ok")');
      const blob = await zip.generateAsync({ type: 'nodebuffer' });
      const loaded = await JSZip.loadAsync(blob);
      const entries = Object.keys(loaded.files);
      expect(entries).toContain('src/app.js');

      const unsafe = new JSZip();
      unsafe.file('../secret.txt', 'secret');
      const unsafeLoaded = await JSZip.loadAsync(await unsafe.generateAsync({ type: 'nodebuffer' }));
      const unsafeEntries = Object.keys(unsafeLoaded.files);
      expect(unsafeEntries.every(name => isSafeZipEntry(name))).toBe(false);
    });
  });

  it('rejects unsafe ZIP entries', () => {
    expect(isSafeZipEntry('src/app.js')).toBe(true);
    expect(isSafeZipEntry('../secret.txt')).toBe(false);
    expect(isSafeZipEntry('folder/../../secret.txt')).toBe(false);
  });
});

describe('IndexedDB storage', () => {
  it('saves and reloads a file record', async () => {
    const request = indexedDB.open('frontide-test-db', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files', { keyPath: 'path' });
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await putInIndexedDb(db, 'files', { path: 'index.html', content: '<h1>Hola</h1>' });
    const rows = await getAllFromIndexedDb(db, 'files');
    expect(rows).toHaveLength(1);
    expect(rows[0].content).toBe('<h1>Hola</h1>');
  });
});

describe('vault payload', () => {
  it('supports the current payload and legacy PBKDF2 data', () => {
    expect(VAULT_VERSION).toBe(2);
    expect(PBKDF2_ITERATIONS).toBe(600000);
    expect(payloadIterations({ version: 1, iterations: 100000 })).toBe(100000);
    expect(isSupportedPayload({
      version: 2,
      iterations: 600000,
      salt: 'c2FsdA==',
      iv: 'aXY=',
      data: 'ZGF0YQ=='
    })).toBe(true);
  });
});

describe('shell and MCP validation', () => {
  it('quotes shell values safely', () => {
    expect(quotePowerShell('$env:"x"')).toBe(`'$env:"x"'`);
    expect(quoteBash("a'b")).toBe("'a'\\''b'");
  });

  it('allows only simple MCP commands and safe HTTP targets', () => {
    expect(parseMcpCommand('npx -y @modelcontextprotocol/server-filesystem .')).toBeTruthy();
    expect(parseMcpCommand('npx -y pkg; touch /tmp/bad')).toBeNull();
    expect(isSafeMcpHttpTarget('http://127.0.0.1:3000/mcp')).toBe(true);
    expect(isSafeMcpHttpTarget('file:///tmp/server')).toBe(false);
  });
});

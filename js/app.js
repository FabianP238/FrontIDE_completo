    /**
     * ============================================================================
     * ARQUITECTURA MODULAR DE FRONTIDE (100% CLIENT-SIDE, INDEXEDDB + MONACO)
     * ============================================================================
     */
    import { normalizeWorkspacePath, isSafeZipEntry } from './modules/filesystem.js';
    import { getAllFromIndexedDb, putInIndexedDb } from './modules/storage.js';
    import { resolveRelativeWorkspacePath } from './modules/liveserver.js';
    import { validatePreviewMessage } from './modules/console.js';
    import { quotePowerShell, quoteBash, parseMcpCommand } from './modules/terminal.js';
    import { VAULT_VERSION, PBKDF2_ITERATIONS, payloadIterations, isSupportedPayload } from './modules/vault.js';
    import { isSafeMcpHttpTarget } from './modules/mcp.js';
    import { escapeHtml } from './modules/ui.js';

    // ----------------------------------------------------------------------------
    // UTILIDADES GLOBALES Y NOTIFICACIONES
    // ----------------------------------------------------------------------------
    const Utils = {
      toast(message, type = 'info') {
        const container = document.getElementById('toast-container');
        const el = document.createElement('div');
        const colors = {
          info: 'bg-[#252526] border-[#007acc] text-white',
          success: 'bg-[#1e2d24] border-emerald-500 text-emerald-200',
          warn: 'bg-[#2d281e] border-amber-500 text-amber-200',
          error: 'bg-[#2d1e1e] border-rose-500 text-rose-200'
        };
        el.className = `px-3 py-2 rounded border text-xs shadow-lg flex items-center gap-2 ${colors[type] || colors.info}`;
        el.textContent = message;
        container.appendChild(el);
        setTimeout(() => {
          el.style.opacity = '0';
          el.style.transition = 'opacity 0.2s';
          setTimeout(() => el.remove(), 220);
        }, 2600);
      },

      copyToClipboard(text, label = 'Copiado al portapapeles') {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        try {
          document.execCommand('copy');
          this.toast(label, 'success');
        } catch (err) {
          this.toast('No se pudo copiar automáticamente', 'error');
        }
        document.body.removeChild(textarea);
      },

      shellQuote(value, os) {
        const text = String(value);
        return os === 'win' ? "'" + text.replace(/'/g, "''") + "'" : "'" + text.replace(/'/g, "'\\''") + "'";
      },

      parseMcpCommand(target) {
        const text = String(target || '').trim();
        if (!text || text.length > 500 || !/^[A-Za-z0-9_./:@-]+(?:\s+[A-Za-z0-9_./:@-]+)*$/.test(text)) return null;
        const parts = text.split(/\s+/);
        if (!/^(npx|node|python|python3|uvx|docker|deno|bun)(?:\.cmd)?$/i.test(parts[0])) return null;
        if (parts.some(part => !/^[A-Za-z0-9_./:@-]+$/.test(part))) return null;
        return parts;
      },

      getLanguageFromPath(path) {
        const ext = path.split('.').pop().toLowerCase();
        if (ext === 'html' || ext === 'htm') return 'html';
        if (ext === 'css') return 'css';
        if (ext === 'js' || ext === 'mjs') return 'javascript';
        if (ext === 'json') return 'json';
        if (ext === 'svg' || ext === 'xml') return 'xml';
        if (ext === 'md') return 'markdown';
        if (ext === 'sql') return 'sql';
        if (ext === 'yml' || ext === 'yaml') return 'yaml';
        return 'plaintext';
      },

      getFileIcon(path) {
        const ext = path.split('.').pop().toLowerCase();
        if (ext === 'html') return { icon: 'file-code', color: 'text-orange-400' };
        if (ext === 'css') return { icon: 'file-type-2', color: 'text-sky-400' };
        if (ext === 'js') return { icon: 'file-json', color: 'text-yellow-400' };
        return { icon: 'file-text', color: 'text-gray-400' };
      },

      escapeHtml(str) {
        return String(str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      }
    };

    // ----------------------------------------------------------------------------
    // MODAL DIALOG HELPER (SIN ALERT NI CONFIRM NATIVOS)
    // ----------------------------------------------------------------------------
    const Modal = {
      open({ title, bodyHtml, confirmText = 'Aceptar', onConfirm, showCancel = true, onRender }) {
        const modal = document.getElementById('app-modal');
        document.getElementById('modal-title').textContent = title;
        document.getElementById('modal-body').innerHTML = bodyHtml;
        const confirmBtn = document.getElementById('modal-confirm-btn');
        const cancelBtn = document.getElementById('modal-cancel-btn');
        confirmBtn.textContent = confirmText;
        cancelBtn.style.display = showCancel ? 'inline-block' : 'none';

        modal.classList.remove('hidden');

        const close = () => {
          modal.classList.add('hidden');
          confirmBtn.onclick = null;
          cancelBtn.onclick = null;
        };

        document.getElementById('modal-close-btn').onclick = close;
        cancelBtn.onclick = close;
        confirmBtn.onclick = () => {
          if (onConfirm) {
            const shouldClose = onConfirm();
            if (shouldClose !== false) close();
          } else {
            close();
          }
        };

        if (typeof onRender === 'function') {
          try { onRender(modal); } catch (e) { console.error('onRender:', e); }
        }

        const firstInput = modal.querySelector('input, textarea, select');
        if (firstInput) {
          setTimeout(() => firstInput.focus(), 40);
        }
      }
    };

    // ----------------------------------------------------------------------------
    // MÓDULO 1: STORAGE DB (INDEXEDDB NATIVO)
    // ----------------------------------------------------------------------------
    const StorageDB = {
      dbName: 'FrontIDE_Workspace_DB',
      dbVersion: 2,
      db: null,

      async init() {
        return new Promise((resolve, reject) => {
          const request = indexedDB.open(this.dbName, this.dbVersion);
          request.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('files')) {
              db.createObjectStore('files', { keyPath: 'path' });
            }
            if (!db.objectStoreNames.contains('folders')) {
              db.createObjectStore('folders', { keyPath: 'path' });
            }
            if (!db.objectStoreNames.contains('prompts')) {
              db.createObjectStore('prompts', { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains('skills')) {
              db.createObjectStore('skills', { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains('meta')) {
              db.createObjectStore('meta', { keyPath: 'key' });
            }
          };
          request.onsuccess = (e) => {
            this.db = e.target.result;
            resolve(this.db);
          };
          request.onerror = (e) => reject(e.target.error);
        });
      },

      setStatus(saving) {
        const text = document.getElementById('db-status-text');
        const dot = document.querySelector('#db-status-badge span:first-child');
        if (saving) {
          text.textContent = 'Guardando...';
          dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400';
        } else {
          text.textContent = 'Guardado (IndexedDB)';
          dot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-400';
        }
      },

      async getAll(storeName) {
        return new Promise((resolve, reject) => {
          const tx = this.db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => reject(req.error);
        });
      },

      async put(storeName, item) {
        this.setStatus(true);
        return new Promise((resolve, reject) => {
          const tx = this.db.transaction(storeName, 'readwrite');
          const req = tx.objectStore(storeName).put(item);
          tx.oncomplete = () => {
            setTimeout(() => this.setStatus(false), 180);
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        });
      },

      async delete(storeName, key) {
        this.setStatus(true);
        return new Promise((resolve, reject) => {
          const tx = this.db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).delete(key);
          tx.oncomplete = () => {
            setTimeout(() => this.setStatus(false), 180);
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        });
      },

      async clearStore(storeName) {
        return new Promise((resolve, reject) => {
          const tx = this.db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).clear();
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      }
    };

    // ----------------------------------------------------------------------------
    // MÓDULO 2: FILE SYSTEM MANAGER (ÁRBOL DE ARCHIVOS Y CARPETAS)
    // ----------------------------------------------------------------------------
    const FileSystemManager = {
      files: new Map(),     // path -> { path, content, updatedAt }
      folders: new Set(),   // Set de rutas de carpetas ej. 'css', 'js/utils'
      expandedFolders: new Set(['css', 'js']),
      openTabs: [],         // Array de paths abiertos
      activeFile: null,     // Path del archivo actualmente en Monaco
      dirtyFiles: new Set(),// Archivos modificados sin guardar explícito

      defaultTemplate: {
        folders: ['css', 'js'],
        files: [
          {
            path: 'index.html',
            content: `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Proyecto Frontend</title>
  <link rel="stylesheet" href="css/styles.css" />
</head>
<body>
  <main class="container">
    <h1>Entorno Frontend Listo</h1>
    <p>Edita <code>index.html</code>, <code>css/styles.css</code> o <code>js/app.js</code> y observa los cambios en tiempo real.</p>
    <div class="card">
      <button id="btn-counter" class="btn">Clics: <span id="count">0</span></button>
      <button id="btn-log" class="btn btn-secondary">Probar Consola</button>
    </div>
  </main>
  <script src="js/app.js"><\/script>
</body>
</html>`
          },
          {
            path: 'css/styles.css',
            content: `:root {
  --bg: #0f172a;
  --surface: #1e293b;
  --text: #f8fafc;
  --primary: #3b82f6;
}

* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  font-family: system-ui, -apple-system, sans-serif;
  background-color: var(--bg);
  color: var(--text);
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 1.5rem;
}

.container {
  max-width: 540px;
  width: 100%;
  background: var(--surface);
  border: 1px solid #334155;
  border-radius: 12px;
  padding: 2rem;
}

h1 {
  font-size: 1.5rem;
  margin-bottom: 0.75rem;
}

p {
  color: #94a3b8;
  line-height: 1.5;
  margin-bottom: 1.5rem;
}

code {
  background: #0f172a;
  padding: 0.15rem 0.4rem;
  border-radius: 4px;
  color: #38bdf8;
}

.card {
  display: flex;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.btn {
  background: var(--primary);
  color: white;
  border: none;
  padding: 0.6rem 1.1rem;
  border-radius: 8px;
  font-weight: 600;
  cursor: pointer;
}

.btn:hover {
  opacity: 0.9;
}

.btn-secondary {
  background: #334155;
}`
          },
          {
            path: 'js/app.js',
            content: `let count = 0;

const btnCounter = document.getElementById('btn-counter');
const countSpan = document.getElementById('count');
const btnLog = document.getElementById('btn-log');

btnCounter.addEventListener('click', () => {
  count++;
  countSpan.textContent = count;
  console.log('Contador actualizado:', count);
});

btnLog.addEventListener('click', () => {
  console.info('Mensaje informativo desde js/app.js');
  console.warn('Advertencia de prueba en consola');
});

console.log('Aplicación inicializada correctamente');`
          }
        ]
      },

      async init() {
        const storedFiles = await StorageDB.getAll('files');
        const storedFolders = await StorageDB.getAll('folders');

        if (storedFiles.length === 0) {
          await this.resetToTemplate(false);
        } else {
          this.files.clear();
          this.folders.clear();
          storedFolders.forEach(f => this.folders.add(f.path));
          storedFiles.forEach(f => {
            this.files.set(f.path, f);
            // Asegurar carpetas padres registradas
            const parts = f.path.split('/');
            if (parts.length > 1) {
              for (let i = 1; i < parts.length; i++) {
                this.folders.add(parts.slice(0, i).join('/'));
              }
            }
          });
        }

        this.updateHtmlEntrySelector();
        this.renderTree();

        // Abrir index.html por defecto o el primer archivo
        const defaultEntry = this.files.has('index.html')
          ? 'index.html'
          : Array.from(this.files.keys())[0];
        if (defaultEntry) {
          this.openFile(defaultEntry);
        }
      },

      async resetToTemplate(notify = true) {
        if (typeof VersionHistory !== 'undefined' && VersionHistory.ready) {
          for (const [p, r] of this.files.entries()) VersionHistory.record(p, r.content, 'eliminado');
        }
        await StorageDB.clearStore('files');
        await StorageDB.clearStore('folders');
        this.files.clear();
        this.folders.clear();
        this.openTabs = [];
        this.activeFile = null;
        this.dirtyFiles.clear();

        for (const folder of this.defaultTemplate.folders) {
          this.folders.add(folder);
          await StorageDB.put('folders', { path: folder });
        }
        for (const file of this.defaultTemplate.files) {
          const record = { path: file.path, content: file.content, updatedAt: Date.now() };
          this.files.set(file.path, record);
          await StorageDB.put('files', record);
        }

        this.expandedFolders = new Set(['css', 'js']);
        this.updateHtmlEntrySelector();
        this.renderTree();
        this.openFile('index.html');
        PreviewLiveServer.triggerReload(true);
        if (notify) Utils.toast('Proyecto restaurado a plantilla base', 'success');
      },

      normalizePath(raw) {
        return normalizeWorkspacePath(raw);
      },

      async createFile(rawPath, content = '') {
        const path = this.normalizePath(rawPath);
        if (!path) return Utils.toast('Ruta de archivo inválida', 'error');
        if (this.files.has(path)) return Utils.toast('Ya existe un archivo con ese nombre', 'warn');

        // Crear carpetas intermedias si existen en la ruta
        const parts = path.split('/');
        if (parts.length > 1) {
          for (let i = 1; i < parts.length; i++) {
            const folderPath = parts.slice(0, i).join('/');
            if (!this.folders.has(folderPath)) {
              this.folders.add(folderPath);
              await StorageDB.put('folders', { path: folderPath });
            }
            this.expandedFolders.add(folderPath);
          }
        }

        const record = { path, content, updatedAt: Date.now() };
        this.files.set(path, record);
        await StorageDB.put('files', record);
        this.updateHtmlEntrySelector();
        this.renderTree();
        this.openFile(path);
        PreviewLiveServer.triggerReload();
        Utils.toast(`Archivo creado: ${path}`, 'success');
      },

      async createFolder(rawPath) {
        const path = this.normalizePath(rawPath);
        if (!path) return Utils.toast('Nombre de carpeta inválido', 'error');
        if (this.folders.has(path)) return Utils.toast('La carpeta ya existe', 'warn');

        const parts = path.split('/');
        for (let i = 1; i <= parts.length; i++) {
          const sub = parts.slice(0, i).join('/');
          this.folders.add(sub);
          this.expandedFolders.add(sub);
          await StorageDB.put('folders', { path: sub });
        }

        this.renderTree();
        Utils.toast(`Carpeta creada: ${path}`, 'success');
      },

      async renameFile(oldPath, newRawPath) {
        const newPath = this.normalizePath(newRawPath);
        if (!newPath || newPath === oldPath) return;
        if (this.files.has(newPath)) return Utils.toast('Ya existe un archivo en esa ruta', 'error');

        const existing = this.files.get(oldPath);
        if (!existing) return;

        // Registrar carpetas destino si aplica
        const parts = newPath.split('/');
        if (parts.length > 1) {
          for (let i = 1; i < parts.length; i++) {
            const fp = parts.slice(0, i).join('/');
            this.folders.add(fp);
            this.expandedFolders.add(fp);
            await StorageDB.put('folders', { path: fp });
          }
        }

        const updated = { path: newPath, content: existing.content, updatedAt: Date.now() };
        this.files.delete(oldPath);
        this.files.set(newPath, updated);
        await StorageDB.delete('files', oldPath);
        await StorageDB.put('files', updated);

        // Actualizar tabs y estado activo
        const tabIdx = this.openTabs.indexOf(oldPath);
        if (tabIdx !== -1) this.openTabs[tabIdx] = newPath;
        if (this.dirtyFiles.has(oldPath)) {
          this.dirtyFiles.delete(oldPath);
          this.dirtyFiles.add(newPath);
        }
        if (this.activeFile === oldPath) {
          this.activeFile = newPath;
          EditorManager.loadFile(newPath);
        }

        this.updateHtmlEntrySelector();
        this.renderTabs();
        this.renderTree();
        PreviewLiveServer.triggerReload();
        Utils.toast(`Renombrado a ${newPath}`, 'success');
      },

      async renameFolder(oldFolder, newRawFolder) {
        const newFolder = this.normalizePath(newRawFolder);
        if (!newFolder || newFolder === oldFolder) return;
        if (this.folders.has(newFolder)) return Utils.toast('La carpeta destino ya existe', 'error');

        // Renombrar carpeta y subcarpetas
        const foldersToUpdate = Array.from(this.folders).filter(
          f => f === oldFolder || f.startsWith(oldFolder + '/')
        );
        for (const f of foldersToUpdate) {
          const target = newFolder + f.slice(oldFolder.length);
          this.folders.delete(f);
          this.folders.add(target);
          await StorageDB.delete('folders', f);
          await StorageDB.put('folders', { path: target });
        }

        // Renombrar archivos dentro de la carpeta
        const filesToUpdate = Array.from(this.files.keys()).filter(
          p => p.startsWith(oldFolder + '/')
        );
        for (const p of filesToUpdate) {
          const target = newFolder + p.slice(oldFolder.length);
          const rec = this.files.get(p);
          this.files.delete(p);
          this.files.set(target, { path: target, content: rec.content, updatedAt: Date.now() });
          await StorageDB.delete('files', p);
          await StorageDB.put('files', { path: target, content: rec.content, updatedAt: Date.now() });

          const tabIdx = this.openTabs.indexOf(p);
          if (tabIdx !== -1) this.openTabs[tabIdx] = target;
          if (this.activeFile === p) this.activeFile = target;
        }

        this.expandedFolders.add(newFolder);
        if (this.activeFile) EditorManager.loadFile(this.activeFile);
        this.updateHtmlEntrySelector();
        this.renderTabs();
        this.renderTree();
        PreviewLiveServer.triggerReload();
        Utils.toast(`Carpeta renombrada a ${newFolder}`, 'success');
      },

      async deleteFile(path) {
        const prev = this.files.get(path);
        if (prev && typeof VersionHistory !== 'undefined' && VersionHistory.ready) {
          VersionHistory.record(path, prev.content, 'eliminado');
        }
        this.files.delete(path);
        this.dirtyFiles.delete(path);
        await StorageDB.delete('files', path);
        this.closeTab(path);
        this.updateHtmlEntrySelector();
        this.renderTree();
        PreviewLiveServer.triggerReload();
        Utils.toast(`Archivo eliminado: ${path}`, 'info');
      },

      async deleteFolder(folderPath) {
        const subFolders = Array.from(this.folders).filter(
          f => f === folderPath || f.startsWith(folderPath + '/')
        );
        for (const f of subFolders) {
          this.folders.delete(f);
          await StorageDB.delete('folders', f);
        }
        const subFiles = Array.from(this.files.keys()).filter(
          p => p.startsWith(folderPath + '/')
        );
        for (const p of subFiles) {
          const prev = this.files.get(p);
          if (prev && typeof VersionHistory !== 'undefined' && VersionHistory.ready) {
            VersionHistory.record(p, prev.content, 'eliminado');
          }
          this.files.delete(p);
          this.dirtyFiles.delete(p);
          await StorageDB.delete('files', p);
          this.closeTab(p);
        }
        this.updateHtmlEntrySelector();
        this.renderTree();
        PreviewLiveServer.triggerReload();
        Utils.toast(`Carpeta eliminada: ${folderPath}`, 'info');
      },

      async moveFileToFolder(filePath, targetFolder) {
        const fileName = filePath.split('/').pop();
        const newPath = targetFolder ? `${targetFolder}/${fileName}` : fileName;
        if (newPath === filePath) return;
        await this.renameFile(filePath, newPath);
      },

      openFile(path) {
        if (!this.files.has(path)) return;
        if (!this.openTabs.includes(path)) {
          this.openTabs.push(path);
        }
        this.activeFile = path;
        this.renderTabs();
        this.renderTree();
        EditorManager.loadFile(path);
        if (/\.html?$/i.test(path)) {
          const sel = document.getElementById('preview-entry-select');
          if (sel && Array.from(sel.options).some(o => o.value === path)) {
            sel.value = path;
            PreviewLiveServer.renderPreview(true);
          }
        }
      },

      closeTab(path) {
        const idx = this.openTabs.indexOf(path);
        if (idx === -1) return;
        this.openTabs.splice(idx, 1);

        if (this.activeFile === path) {
          const nextFile = this.openTabs[idx] || this.openTabs[idx - 1] || null;
          this.activeFile = nextFile;
          if (nextFile) {
            EditorManager.loadFile(nextFile);
          } else {
            EditorManager.showEmpty();
          }
        }
        this.renderTabs();
        this.renderTree();
      },

      renderTabs() {
        const container = document.getElementById('editor-tabs');
        container.innerHTML = '';

        this.openTabs.forEach(path => {
          const isActive = path === this.activeFile;
          const isDirty = this.dirtyFiles.has(path);
          const fileName = path.split('/').pop();
          const { icon, color } = Utils.getFileIcon(path);

          const tab = document.createElement('div');
          tab.className = `h-full px-3 flex items-center gap-1.5 border-r border-[#3e3e42] cursor-pointer text-xs shrink-0 ${
            isActive ? 'tab-active' : 'bg-[#2d2d2d] text-[#969696] hover:bg-[#2a2a2a]'
          }`;
          tab.title = path;
          tab.innerHTML = `
            <i data-lucide="${icon}" class="w-3.5 h-3.5 ${color}"></i>
            <span>${Utils.escapeHtml(fileName)}</span>
            ${isDirty ? '<span class="w-2 h-2 rounded-full bg-amber-400" title="Cambios sin guardar"></span>' : ''}
            <button class="close-tab-btn ml-1 p-0.5 rounded hover:bg-[#454545] text-[#858585] hover:text-white" title="Cerrar pestaña">
              <i data-lucide="x" class="w-3 h-3"></i>
            </button>
          `;

          tab.addEventListener('click', (e) => {
            if (e.target.closest('.close-tab-btn')) {
              e.stopPropagation();
              this.closeTab(path);
            } else {
              this.openFile(path);
            }
          });

          container.appendChild(tab);
        });

        lucide.createIcons({ root: container });
      },

      buildHierarchy() {
        const root = { name: '', path: '', folders: {}, files: [] };

        Array.from(this.folders).sort().forEach(folderPath => {
          const parts = folderPath.split('/');
          let curr = root;
          parts.forEach((part, idx) => {
            const subPath = parts.slice(0, idx + 1).join('/');
            if (!curr.folders[part]) {
              curr.folders[part] = { name: part, path: subPath, folders: {}, files: [] };
            }
            curr = curr.folders[part];
          });
        });

        Array.from(this.files.keys()).sort().forEach(filePath => {
          const parts = filePath.split('/');
          const fileName = parts.pop();
          let curr = root;
          parts.forEach((part, idx) => {
            const subPath = parts.slice(0, idx + 1).join('/');
            if (!curr.folders[part]) {
              curr.folders[part] = { name: part, path: subPath, folders: {}, files: [] };
            }
            curr = curr.folders[part];
          });
          curr.files.push({ name: fileName, path: filePath });
        });

        return root;
      },

      renderTree() {
        const container = document.getElementById('file-tree-root');
        container.innerHTML = '';
        const tree = this.buildHierarchy();

        // Permitir soltar en la raíz para mover archivos al nivel superior
        container.ondragover = (e) => {
          e.preventDefault();
        };
        container.ondrop = (e) => {
          e.preventDefault();
          const draggedPath = e.dataTransfer.getData('text/plain');
          if (draggedPath && e.target === container) {
            this.moveFileToFolder(draggedPath, '');
          }
        };

        const renderNode = (node, depth = 0) => {
          const folderNames = Object.keys(node.folders).sort();
          folderNames.forEach(fname => {
            const folder = node.folders[fname];
            const isExpanded = this.expandedFolders.has(folder.path);
            const row = document.createElement('div');
            row.className = 'tree-item flex items-center justify-between px-2 py-1 cursor-pointer text-xs group';
            row.style.paddingLeft = `${depth * 14 + 8}px`;

            // Drag & Drop target
            row.ondragover = (e) => {
              e.preventDefault();
              e.stopPropagation();
              row.classList.add('drag-over');
            };
            row.ondragleave = () => row.classList.remove('drag-over');
            row.ondrop = (e) => {
              e.preventDefault();
              e.stopPropagation();
              row.classList.remove('drag-over');
              const draggedFile = e.dataTransfer.getData('text/plain');
              if (draggedFile) {
                this.moveFileToFolder(draggedFile, folder.path);
              }
            };

            row.innerHTML = `
              <div class="flex items-center gap-1.5 truncate">
                <i data-lucide="${isExpanded ? 'chevron-down' : 'chevron-right'}" class="w-3.5 h-3.5 text-[#858585] shrink-0"></i>
                <i data-lucide="${isExpanded ? 'folder-open' : 'folder'}" class="w-3.5 h-3.5 text-amber-400 shrink-0"></i>
                <span class="truncate text-[#cccccc]">${Utils.escapeHtml(folder.name)}</span>
              </div>
              <div class="hidden group-hover:flex items-center gap-0.5 shrink-0">
                <button class="act-new-in-folder p-0.5 hover:bg-[#454545] rounded" title="Crear archivo aquí">
                  <i data-lucide="file-plus" class="w-3 h-3"></i>
                </button>
                <button class="act-rename-folder p-0.5 hover:bg-[#454545] rounded" title="Renombrar carpeta">
                  <i data-lucide="pencil" class="w-3 h-3"></i>
                </button>
                <button class="act-del-folder p-0.5 hover:bg-rose-900 rounded text-rose-400" title="Eliminar carpeta">
                  <i data-lucide="trash-2" class="w-3 h-3"></i>
                </button>
              </div>
            `;

            row.addEventListener('click', (e) => {
              if (e.target.closest('.act-new-in-folder')) {
                e.stopPropagation();
                this.promptCreateFile(folder.path);
                return;
              }
              if (e.target.closest('.act-rename-folder')) {
                e.stopPropagation();
                this.promptRenameFolder(folder.path);
                return;
              }
              if (e.target.closest('.act-del-folder')) {
                e.stopPropagation();
                Modal.open({
                  title: 'Eliminar Carpeta',
                  bodyHtml: `<p>¿Eliminar la carpeta <strong>${Utils.escapeHtml(folder.path)}</strong> y todo su contenido?</p>`,
                  confirmText: 'Eliminar',
                  onConfirm: () => this.deleteFolder(folder.path)
                });
                return;
              }

              if (this.expandedFolders.has(folder.path)) {
                this.expandedFolders.delete(folder.path);
              } else {
                this.expandedFolders.add(folder.path);
              }
              this.renderTree();
            });

            container.appendChild(row);
            if (isExpanded) {
              renderNode(folder, depth + 1);
            }
          });

          node.files.forEach(file => {
            const isSelected = this.activeFile === file.path;
            const { icon, color } = Utils.getFileIcon(file.path);
            const row = document.createElement('div');
            row.className = `tree-item flex items-center justify-between px-2 py-1 cursor-pointer text-xs group ${
              isSelected ? 'selected' : ''
            }`;
            row.style.paddingLeft = `${depth * 14 + 22}px`;
            row.draggable = true;

            row.ondragstart = (e) => {
              e.dataTransfer.setData('text/plain', file.path);
            };

            row.innerHTML = `
              <div class="flex min-w-0 items-center gap-1.5 truncate">
                <i data-lucide="${icon}" class="w-3.5 h-3.5 ${color} shrink-0"></i>
                <span class="truncate">${Utils.escapeHtml(file.name)}</span>
              </div>
              <div class="hidden group-hover:flex items-center gap-0.5 shrink-0">
                <button class="act-move-file p-0.5 hover:bg-[#454545] rounded" title="Mover a carpeta">
                  <i data-lucide="folder-input" class="w-3 h-3"></i>
                </button>
                <button class="act-rename-file p-0.5 hover:bg-[#454545] rounded" title="Renombrar">
                  <i data-lucide="pencil" class="w-3 h-3"></i>
                </button>
              </div>
              <button class="act-del-file ml-1 p-0.5 hover:bg-rose-900 rounded text-rose-400 shrink-0" title="Eliminar archivo">
                <i data-lucide="trash-2" class="w-3 h-3"></i>
              </button>
            `;

            row.addEventListener('click', (e) => {
              if (e.target.closest('.act-move-file')) {
                e.stopPropagation();
                this.promptMoveFile(file.path);
                return;
              }
              if (e.target.closest('.act-rename-file')) {
                e.stopPropagation();
                this.promptRenameFile(file.path);
                return;
              }
              if (e.target.closest('.act-del-file')) {
                e.stopPropagation();
                Modal.open({
                  title: 'Eliminar Archivo',
                  bodyHtml: `<p>¿Eliminar permanentemente <strong>${Utils.escapeHtml(file.path)}</strong>?</p>`,
                  confirmText: 'Eliminar',
                  onConfirm: () => this.deleteFile(file.path)
                });
                return;
              }
              this.openFile(file.path);
            });

            container.appendChild(row);
          });
        };

        renderNode(tree, 0);
        lucide.createIcons({ root: container });
      },

      promptCreateFile(prefixFolder = '') {
        const defaultVal = prefixFolder ? `${prefixFolder}/nuevo.js` : 'nuevo.html';
        Modal.open({
          title: 'Nuevo Archivo',
          bodyHtml: `
            <label class="block text-[#bbbbbb] mb-1">Ruta o nombre del archivo (.html, .css, .js):</label>
            <input id="modal-file-path" type="text" value="${Utils.escapeHtml(defaultVal)}" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
          `,
          confirmText: 'Crear Archivo',
          onConfirm: () => {
            const val = document.getElementById('modal-file-path').value;
            this.createFile(val, '');
          }
        });
      },

      promptCreateFolder() {
        Modal.open({
          title: 'Nueva Carpeta',
          bodyHtml: `
            <label class="block text-[#bbbbbb] mb-1">Nombre de la carpeta (ej. components o js/modules):</label>
            <input id="modal-folder-path" type="text" placeholder="components" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
          `,
          confirmText: 'Crear Carpeta',
          onConfirm: () => {
            const val = document.getElementById('modal-folder-path').value;
            this.createFolder(val);
          }
        });
      },

      promptRenameFile(oldPath) {
        Modal.open({
          title: 'Renombrar Archivo',
          bodyHtml: `
            <label class="block text-[#bbbbbb] mb-1">Nueva ruta / nombre:</label>
            <input id="modal-rename-file" type="text" value="${Utils.escapeHtml(oldPath)}" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
          `,
          confirmText: 'Renombrar',
          onConfirm: () => {
            const val = document.getElementById('modal-rename-file').value;
            this.renameFile(oldPath, val);
          }
        });
      },

      promptRenameFolder(oldFolder) {
        Modal.open({
          title: 'Renombrar Carpeta',
          bodyHtml: `
            <label class="block text-[#bbbbbb] mb-1">Nuevo nombre de carpeta:</label>
            <input id="modal-rename-folder" type="text" value="${Utils.escapeHtml(oldFolder)}" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
          `,
          confirmText: 'Renombrar',
          onConfirm: () => {
            const val = document.getElementById('modal-rename-folder').value;
            this.renameFolder(oldFolder, val);
          }
        });
      },

      promptMoveFile(filePath) {
        const foldersList = ['', ...Array.from(this.folders).sort()];
        const options = foldersList
          .map(f => `<option value="${Utils.escapeHtml(f)}">${f === '' ? '/ (Raíz del proyecto)' : '/' + Utils.escapeHtml(f)}</option>`)
          .join('');
        Modal.open({
          title: 'Mover Archivo',
          bodyHtml: `
            <p class="mb-2 text-[#bbbbbb]">Archivo: <strong>${Utils.escapeHtml(filePath)}</strong></p>
            <label class="block text-[#bbbbbb] mb-1">Selecciona carpeta destino:</label>
            <select id="modal-move-select" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white">${options}</select>
          `,
          confirmText: 'Mover',
          onConfirm: () => {
            const target = document.getElementById('modal-move-select').value;
            this.moveFileToFolder(filePath, target);
          }
        });
      },

      updateHtmlEntrySelector() {
        const select = document.getElementById('preview-entry-select');
        const currentVal = select.value;
        const htmlFiles = Array.from(this.files.keys()).filter(p => p.endsWith('.html')).sort();
        select.innerHTML = htmlFiles
          .map(h => `<option value="${Utils.escapeHtml(h)}">${Utils.escapeHtml(h)}</option>`)
          .join('');
        if (htmlFiles.includes(currentVal)) {
          select.value = currentVal;
        } else if (htmlFiles.includes('index.html')) {
          select.value = 'index.html';
        }
      }
    };

    // ----------------------------------------------------------------------------
    // MÓDULO 3: EDITOR MANAGER (MONACO EDITOR + PRETTIER)
    // ----------------------------------------------------------------------------
    const EditorManager = {
      editor: null,
      models: new Map(), // path -> monaco.editor.ITextModel
      saveTimer: null,
      isSwitching: false,

      init() {
        return new Promise((resolve) => {
          require.config({
            paths: { vs: 'https://cdnjs.cloudflare.com/ajax/libs/monaco-editor/0.52.0/min/vs' }
          });

          require(['vs/editor/editor.main'], () => {
            this.editor = monaco.editor.create(document.getElementById('monaco-container'), {
              value: '',
              language: 'html',
              theme: 'vs-dark',
              automaticLayout: true,
              fontSize: 14,
              lineNumbers: 'on',
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              tabSize: 2,
              formatOnPaste: true,
              suggestOnTriggerCharacters: true,
              quickSuggestions: true
            });

            // Evento de cambio de contenido
            this.editor.onDidChangeModelContent(() => {
              if (this.isSwitching || !FileSystemManager.activeFile) return;
              const path = FileSystemManager.activeFile;
              const content = this.editor.getValue();
              const record = FileSystemManager.files.get(path);
              if (record) {
                record.content = content;
                record.updatedAt = Date.now();
              }

              FileSystemManager.dirtyFiles.add(path);
              FileSystemManager.renderTabs();

              // Autoguardado con debounce en IndexedDB + Live Reload
              clearTimeout(this.saveTimer);
              this.saveTimer = setTimeout(() => {
                this.saveActiveFile(false);
              }, 450);
            });

            // Posición del cursor
            this.editor.onDidChangeCursorPosition((e) => {
              document.getElementById('editor-cursor-pos').textContent =
                `Ln ${e.position.lineNumber}, Col ${e.position.column}`;
            });

            // Atajo Ctrl+S / Cmd+S dentro de Monaco
            this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
              this.saveActiveFile(true);
            });

            // Atajo Alt+Shift+F para Prettier
            this.editor.addCommand(monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.KeyF, () => {
              this.formatCurrentCode();
            });

            resolve();
          });
        });
      },

      loadFile(path) {
        if (!this.editor) return;
        const record = FileSystemManager.files.get(path);
        if (!record) return;

        document.getElementById('empty-editor-state').classList.add('hidden');
        document.getElementById('breadcrumb-path').textContent = path;

        this.isSwitching = true;
        const lang = Utils.getLanguageFromPath(path);
        let model = this.models.get(path);

        if (!model || model.isDisposed()) {
          model = monaco.editor.createModel(record.content, lang);
          this.models.set(path, model);
        } else {
          if (model.getValue() !== record.content) {
            model.setValue(record.content);
          }
          monaco.editor.setModelLanguage(model, lang);
        }

        this.editor.setModel(model);
        this.isSwitching = false;
        this.editor.focus();
      },

      showEmpty() {
        document.getElementById('empty-editor-state').classList.remove('hidden');
        document.getElementById('breadcrumb-path').textContent = 'Ningún archivo seleccionado';
      },

      async saveActiveFile(explicit = false) {
        const path = FileSystemManager.activeFile;
        if (!path) return;
        const record = FileSystemManager.files.get(path);
        if (!record) return;

        if (explicit && typeof ExtensionsManager !== 'undefined' && ExtensionsManager.enabled.has('auto-format')) {
          await this.formatCurrentCode();
        }
        record.content = this.editor.getValue();
        record.updatedAt = Date.now();
        await StorageDB.put('files', record);

        FileSystemManager.dirtyFiles.delete(path);
        FileSystemManager.renderTabs();

        if (explicit) {
          Utils.toast(`Guardado: ${path}`, 'success');
        }
        PreviewLiveServer.triggerReload();
      },

      async formatCurrentCode() {
        const path = FileSystemManager.activeFile;
        if (!path || !this.editor) return;

        const lang = Utils.getLanguageFromPath(path);
        const rawCode = this.editor.getValue();

        const parserMap = {
          html: { parser: 'html', plugins: [prettierPlugins.html, prettierPlugins.postcss, prettierPlugins.babel, prettierPlugins.estree] },
          css: { parser: 'css', plugins: [prettierPlugins.postcss] },
          javascript: { parser: 'babel', plugins: [prettierPlugins.babel, prettierPlugins.estree] },
          json: { parser: 'json', plugins: [prettierPlugins.babel, prettierPlugins.estree] }
        };

        const config = parserMap[lang];
        if (!config) {
          this.editor.getAction('editor.action.formatDocument').run();
          return;
        }

        try {
          const formatted = await prettier.format(rawCode, {
            parser: config.parser,
            plugins: config.plugins,
            tabWidth: 2,
            semi: true,
            singleQuote: true
          });
          this.editor.setValue(formatted);
          await this.saveActiveFile(false);
          Utils.toast('Código formateado con Prettier', 'success');
        } catch (err) {
          Utils.toast(`Error de sintaxis al formatear: ${err.message.split('\n')[0]}`, 'error');
        }
      },

      insertTextAtCursor(snippet) {
        if (!this.editor || !FileSystemManager.activeFile) {
          Utils.toast('Abre un archivo en el editor primero', 'warn');
          return;
        }
        const selection = this.editor.getSelection();
        this.editor.executeEdits('frontide-insert', [
          { range: selection, text: snippet, forceMoveMarkers: true }
        ]);
        this.editor.focus();
        Utils.toast('Código insertado en el editor', 'success');
      }
    };

    // ----------------------------------------------------------------------------
    // MÓDULO 4: PREVIEW & LIVE SERVER (GO LIVE / STOP SERVER + RESOLUCIÓN DE RUTAS)
    // ----------------------------------------------------------------------------
    const PreviewLiveServer = {
      isLive: true,
      channel: new BroadcastChannel('frontide_live_server_channel'),
      activeBlobUrls: [],

      init() {
        document.getElementById('btn-go-live').addEventListener('click', () => this.setLiveState(true));
        document.getElementById('btn-stop-server').addEventListener('click', () => this.setLiveState(false));
        document.getElementById('btn-refresh-preview').addEventListener('click', () => this.renderPreview(true));
        document.getElementById('preview-entry-select').addEventListener('change', () => this.renderPreview(true));

        document.getElementById('btn-open-external').addEventListener('click', () => {
          const html = this.buildBundledHtml();
          const blob = new Blob([html], { type: 'text/html' });
          const url = URL.createObjectURL(blob);
          window.open(url, '_blank');
        });

        // Selector de tamaño de pantalla (Desktop / Tablet / Mobile)
        document.querySelectorAll('.vp-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            document.querySelectorAll('.vp-btn').forEach(b => {
              b.classList.remove('bg-[#3c3c3c]', 'text-white');
              b.classList.add('text-[#858585]');
            });
            btn.classList.add('bg-[#3c3c3c]', 'text-white');
            btn.classList.remove('text-[#858585]');

            const width = btn.dataset.viewport;
            const iframe = document.getElementById('preview-iframe');
            iframe.style.width = width;
          });
        });

        this.setLiveState(true);
      },

      setLiveState(active) {
        this.isLive = active;
        const goBtn = document.getElementById('btn-go-live');
        const stopBtn = document.getElementById('btn-stop-server');
        const pill = document.getElementById('live-status-pill');
        const dot = document.getElementById('live-dot');
        const portText = document.getElementById('live-port-text');
        const banner = document.getElementById('server-stopped-banner');

        if (active) {
          goBtn.classList.add('hidden');
          stopBtn.classList.remove('hidden');
          pill.className = 'text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-950/80 border border-emerald-700 text-emerald-300 flex items-center gap-1.5';
          dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
          portText.textContent = 'LIVE :5500';
          banner.classList.add('hidden');
          this.channel.postMessage({ type: 'SERVER_STARTED', port: 5500 });
          this.renderPreview(true);
          Utils.toast('Live Server iniciado en puerto virtual :5500', 'success');
        } else {
          stopBtn.classList.add('hidden');
          goBtn.classList.remove('hidden');
          pill.className = 'text-[11px] font-mono px-2 py-0.5 rounded bg-zinc-800 border border-zinc-600 text-zinc-400 flex items-center gap-1.5';
          dot.className = 'w-2 h-2 rounded-full bg-zinc-500';
          portText.textContent = 'OFFLINE';
          banner.classList.remove('hidden');
          this.channel.postMessage({ type: 'SERVER_STOPPED' });
          Utils.toast('Servidor detenido. Recarga automática pausada.', 'warn');
        }
      },

      triggerReload(force = false) {
        if (!this.isLive && !force) return;
        this.renderPreview(force);
      },

      resolveRelativePath(baseHtmlPath, refPath) {
        if (!refPath || /^(https?:|data:|blob:|\/\/|#)/i.test(refPath)) return null;
        const cleanRef = refPath.trim().replace(/\\/g, '/').split('?')[0].split('#')[0];
        if (!cleanRef) return null;
        const isRoot = cleanRef.startsWith('/');
        const baseParts = isRoot ? [] : baseHtmlPath.replace(/\\/g, '/').split('/').slice(0, -1);
        const refParts = cleanRef.split('/');

        for (const part of refParts) {
          if (part === '' || part === '.') continue;
          if (part === '..') baseParts.pop();
          else baseParts.push(part);
        }
        const resolved = baseParts.join('/');
        if (FileSystemManager.files.has(resolved)) return resolved;
        const lower = resolved.toLowerCase();
        for (const key of FileSystemManager.files.keys()) {
          if (key.toLowerCase() === lower) return key;
        }
        const cleanNoSlash = cleanRef.replace(/^(\.\/|\/)+/, '').toLowerCase();
        const baseName = cleanNoSlash.split('/').pop();
        for (const key of FileSystemManager.files.keys()) {
          const kl = key.toLowerCase();
          if (kl === cleanNoSlash || kl.endsWith('/' + cleanNoSlash)) return key;
        }
        for (const key of FileSystemManager.files.keys()) {
          if (key.toLowerCase().split('/').pop() === baseName) return key;
        }
        return resolved;
      },

      resolveCssImports(cssText, cssPath, depth = 0) {
        if (depth > 3) return cssText;
        return cssText.replace(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"]\s*\)?\s*;?/gi, (full, imp) => {
          const target = this.resolveRelativePath(cssPath, imp);
          if (target && FileSystemManager.files.has(target)) {
            return this.resolveCssImports(FileSystemManager.files.get(target).content, target, depth + 1);
          }
          return full;
        });
      },

      buildBundledHtml() {
        const entryPath = document.getElementById('preview-entry-select').value || 'index.html';
        const entryFile = FileSystemManager.files.get(entryPath);

        if (!entryFile) {
          return `<!DOCTYPE html><html><body style="font-family:sans-serif;padding:2rem;color:#333;"><h3>No se encontró ${Utils.escapeHtml(entryPath)}</h3><p>Crea un archivo HTML en el explorador para previsualizar.</p></body></html>`;
        }

        // Limpiar Blob URLs previas para evitar fugas de memoria
        this.activeBlobUrls.forEach(u => URL.revokeObjectURL(u));
        this.activeBlobUrls = [];

        const parser = new DOMParser();
        const doc = parser.parseFromString(entryFile.content, 'text/html');

        // 1. Resolver hojas de estilo <link rel="stylesheet" href="..."> (incluye carpetas y @import)
        doc.querySelectorAll('link[rel~="stylesheet"][href]').forEach(link => {
          const href = link.getAttribute('href');
          const resolved = this.resolveRelativePath(entryPath, href);
          if (resolved && FileSystemManager.files.has(resolved)) {
            const cssContent = this.resolveCssImports(FileSystemManager.files.get(resolved).content, resolved);
            const styleEl = doc.createElement('style');
            styleEl.setAttribute('data-source', resolved);
            styleEl.textContent = cssContent;
            link.replaceWith(styleEl);
          } else if (resolved) {
            ConsoleManager.addLog('warn', `CSS no encontrado en el explorador: ${href}`);
          }
        });

        // 2. Resolver scripts locales <script src="...">
        doc.querySelectorAll('script[src]').forEach(script => {
          const src = script.getAttribute('src');
          const resolved = this.resolveRelativePath(entryPath, src);
          if (resolved && FileSystemManager.files.has(resolved)) {
            const jsContent = FileSystemManager.files.get(resolved).content;
            const inlineScript = doc.createElement('script');
            if (script.type) inlineScript.type = script.type;
            inlineScript.setAttribute('data-source', resolved);
            inlineScript.textContent = jsContent;
            script.replaceWith(inlineScript);
          } else if (resolved) {
            ConsoleManager.addLog('warn', `Script no encontrado en el explorador: ${src}`);
          }
        });

        // 2b. Resolver imágenes SVG/archivos locales en <img> y <link rel="icon">
        doc.querySelectorAll('img[src], link[rel~="icon"][href]').forEach(el => {
          const attr = el.hasAttribute('src') ? 'src' : 'href';
          const resolved = this.resolveRelativePath(entryPath, el.getAttribute(attr));
          if (resolved && FileSystemManager.files.has(resolved)) {
            const ext = resolved.split('.').pop().toLowerCase();
            if (ext === 'svg') {
              const url = URL.createObjectURL(new Blob([FileSystemManager.files.get(resolved).content], { type: 'image/svg+xml' }));
              this.activeBlobUrls.push(url);
              el.setAttribute(attr, url);
            }
          }
        });

        // 3. Inyectar interceptor de consola y errores al inicio de <head>
        const interceptorScript = doc.createElement('script');
        interceptorScript.textContent = `
          (function() {
            const send = (level, args) => {
              try {
                const formatted = Array.from(args).map(item => {
                  if (item instanceof Error) return item.stack || item.message;
                  if (typeof item === 'object' && item !== null) {
                    try { return JSON.stringify(item, null, 2); } catch(e) { return String(item); }
                  }
                  return String(item);
                }).join(' ');
                window.parent.postMessage({ source: 'frontide-console', level, message: formatted }, '*');
              } catch (e) {}
            };
            ['log', 'warn', 'error', 'info'].forEach(method => {
              const orig = console[method];
              console[method] = function(...args) {
                send(method, args);
                orig.apply(console, args);
              };
            });
            const origClear = console.clear;
            console.clear = function() {
              window.parent.postMessage({ source: 'frontide-console', level: 'clear' }, '*');
              origClear.apply(console);
            };
            window.addEventListener('error', (e) => {
              send('error', [e.message + (e.lineno ? ' (Línea ' + e.lineno + ')' : '')]);
            });
            window.addEventListener('unhandledrejection', (e) => {
              send('error', ['Unhandled Promise Rejection: ' + (e.reason && e.reason.message ? e.reason.message : e.reason)]);
            });
            window.addEventListener('message', (e) => {
              const request = e.data;
              if (e.source !== window.parent || !request || request.source !== 'frontide-console-eval' ||
                  !Number.isSafeInteger(request.id) || typeof request.expression !== 'string' ||
                  new TextEncoder().encode(request.expression).byteLength > 8192) return;
              try {
                const result = (0, eval)(request.expression);
                const message = typeof result === 'object' && result !== null
                  ? JSON.stringify(result, null, 2)
                  : String(result);
                window.parent.postMessage({ source: 'frontide-console-result', id: request.id, message: message.slice(0, 8192) }, '*');
              } catch (error) {
                window.parent.postMessage({ source: 'frontide-console-result', id: request.id, error: String(error) }, '*');
              }
            });
          })();
        `;
        doc.head.insertBefore(interceptorScript, doc.head.firstChild);

        return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
      },

      renderPreview() {
        const iframe = document.getElementById('preview-iframe');
        const bundled = this.buildBundledHtml();
        iframe.srcdoc = bundled;
      }
    };

    // ----------------------------------------------------------------------------
    // MÓDULO 5: CONSOLE MANAGER (INTERCEPTOR + EVALUADOR JS EN VIVO)
    // ----------------------------------------------------------------------------
    const ConsoleManager = {
      logs: [],
      filter: 'all',
      nextEvalId: 0,
      pendingEvals: new Map(),

      init() {
        window.addEventListener('message', (e) => {
          const iframe = document.getElementById('preview-iframe');
          const data = e.data;
          if (e.source !== iframe.contentWindow || !data || typeof data !== 'object') return;
          const isBoundedString = value => typeof value === 'string' && new TextEncoder().encode(value).byteLength <= 16384;
          const hasKeys = (value, keys) => Object.keys(value).sort().join(',') === keys.slice().sort().join(',');
          if (data.source === 'frontide-console') {
            if (data.level === 'clear' && hasKeys(data, ['source', 'level'])) {
              this.clear();
            } else if (hasKeys(data, ['source', 'level', 'message']) &&
                ['log', 'warn', 'error', 'info'].includes(data.level) && isBoundedString(data.message)) {
              this.addLog(data.level, data.message);
            }
          } else if (data.source === 'frontide-console-result' &&
              Number.isSafeInteger(data.id) &&
              ((hasKeys(data, ['source', 'id', 'message']) && isBoundedString(data.message)) ||
               (hasKeys(data, ['source', 'id', 'error']) && isBoundedString(data.error)))) {
            const pending = this.pendingEvals.get(data.id);
            if (!pending) return;
            clearTimeout(pending.timeout);
            this.pendingEvals.delete(data.id);
            if (data.error !== undefined) this.addLog('error', data.error);
            else this.addLog('log', `← ${data.message}`);
          }
        });

        document.getElementById('btn-clear-console').addEventListener('click', () => this.clear());
        document.getElementById('console-filter-level').addEventListener('change', (e) => {
          this.filter = e.target.value;
          this.render();
        });

        document.getElementById('console-eval-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const input = document.getElementById('console-eval-input');
          const expr = input.value.trim();
          if (!expr) return;
          input.value = '';

          this.addLog('command', `> ${expr}`);
          const id = ++this.nextEvalId;
          const timeout = setTimeout(() => {
            this.pendingEvals.delete(id);
            this.addLog('error', 'La vista previa no respondió a la evaluación.');
          }, 3000);
          this.pendingEvals.set(id, { timeout });
          document.getElementById('preview-iframe').contentWindow.postMessage({
            source: 'frontide-console-eval',
            id,
            expression: expr
          }, '*');
        });
      },

      addLog(level, message) {
        const time = new Date().toLocaleTimeString('es-ES', { hour12: false });
        this.logs.push({ level, message, time });
        if (this.logs.length > 250) this.logs.shift();
        this.render();
      },

      clear() {
        this.logs = [];
        this.render();
      },

      render() {
        const container = document.getElementById('console-output');
        const badge = document.getElementById('console-count-badge');
        badge.textContent = this.logs.length;

        const filtered = this.filter === 'all'
          ? this.logs
          : this.logs.filter(l => l.level === this.filter || l.level === 'command');

        container.innerHTML = filtered.map(item => {
          const styles = {
            log: 'text-[#cccccc] border-[#2d2d2d]',
            info: 'text-sky-300 border-[#2d2d2d]',
            warn: 'text-amber-300 bg-amber-950/30 border-amber-800/50',
            error: 'text-rose-300 bg-rose-950/35 border-rose-800/60',
            command: 'text-sky-400 border-[#2d2d2d] font-semibold'
          };
          return `
            <div class="px-2 py-1 rounded border-b ${styles[item.level] || styles.log} flex items-start gap-2 whitespace-pre-wrap break-all">
              <span class="text-[10px] text-[#777] shrink-0 mt-0.5">[${item.time}]</span>
              <span class="flex-1">${Utils.escapeHtml(item.message)}</span>
            </div>
          `;
        }).join('');

        container.scrollTop = container.scrollHeight;
      }
    };

    // ----------------------------------------------------------------------------
    // MÓDULO 6: BIBLIOTECA DE PROMPTS (CRUD INDEXEDDB SIN IA INTEGRADA)
    // ----------------------------------------------------------------------------
    const PromptLibrary = {
      prompts: [],

      seedPrompts: [
        {
          id: 'p-1',
          title: 'Página HTML básica',
          category: 'HTML/Estructura',
          content: 'Crea un index.html sencillo con encabezado, contenido principal y pie de página.'
        },
        {
          id: 'p-2',
          title: 'Ordenar código JS',
          category: 'Refactorización',
          content: 'Ordena este código JavaScript para que sea más fácil de leer y agrega comentarios cortos.'
        },
        {
          id: 'p-3',
          title: 'Corregir error',
          category: 'Depuración',
          content: 'Encuentra el error en este código, dime qué falla y dame la versión corregida.'
        }
      ],

      async init() {
        const stored = await StorageDB.getAll('prompts');
        if (stored.length === 0) {
          for (const p of this.seedPrompts) {
            await StorageDB.put('prompts', p);
          }
          this.prompts = [...this.seedPrompts];
        } else {
          this.prompts = stored;
        }

        document.getElementById('btn-add-prompt').addEventListener('click', () => this.openPromptModal());
        document.getElementById('prompt-search-input').addEventListener('input', () => this.render());
        document.getElementById('prompt-category-filter').addEventListener('change', () => this.render());

        this.render();
      },

      openPromptModal(existing = null) {
        const isEdit = Boolean(existing);
        const categories = ['HTML/Estructura', 'CSS/Diseño', 'JavaScript/Lógica', 'Depuración', 'Refactorización', 'HTML/Sin alcance', 'HTML/Publicitario', 'HTML/Sistema de gestión', 'HTML/Aplicación'];
        const options = categories
          .map(c => `<option value="${c}" ${existing && existing.category === c ? 'selected' : ''}>${c}</option>`)
          .join('');

        Modal.open({
          title: isEdit ? 'Editar Prompt' : 'Nuevo Prompt Técnico',
          bodyHtml: `
            <div>
              <label class="block text-[#bbbbbb] mb-1">Título del prompt:</label>
              <input id="p-modal-title" type="text" value="${existing ? Utils.escapeHtml(existing.title) : ''}" placeholder="Ej. Generador de formulario accesible" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
            </div>
            <div>
              <label class="block text-[#bbbbbb] mb-1">Categoría:</label>
              <select id="p-modal-cat" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white">${options}</select>
            </div>
            <div>
              <label class="block text-[#bbbbbb] mb-1">Instrucción para Claude / ChatGPT / Gemini:</label>
              <textarea id="p-modal-content" rows="6" placeholder="Escribe las instrucciones detalladas..." class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white font-mono text-xs">${existing ? Utils.escapeHtml(existing.content) : ''}</textarea>
            </div>
          `,
          confirmText: isEdit ? 'Guardar Cambios' : 'Guardar Prompt',
          onConfirm: async () => {
            const title = document.getElementById('p-modal-title').value.trim();
            const category = document.getElementById('p-modal-cat').value;
            const content = document.getElementById('p-modal-content').value.trim();

            if (!title || !content) {
              Utils.toast('Completa el título y el contenido del prompt', 'warn');
              return false;
            }

            const record = {
              id: isEdit ? existing.id : 'prompt-' + Date.now(),
              title,
              category,
              content
            };
            await StorageDB.put('prompts', record);
            this.prompts = await StorageDB.getAll('prompts');
            this.render();
            Utils.toast(isEdit ? 'Prompt actualizado' : 'Prompt guardado en IndexedDB', 'success');
          }
        });
      },

      async deletePrompt(id) {
        await StorageDB.delete('prompts', id);
        this.prompts = this.prompts.filter(p => p.id !== id);
        this.render();
        Utils.toast('Prompt eliminado', 'info');
      },

      render() {
        const container = document.getElementById('prompt-list-container');
        const query = document.getElementById('prompt-search-input').value.toLowerCase().trim();
        const cat = document.getElementById('prompt-category-filter').value;

        const filtered = this.prompts.filter(p => {
          const matchCat = cat === 'ALL' || p.category === cat;
          const matchText = !query || p.title.toLowerCase().includes(query) || p.content.toLowerCase().includes(query);
          return matchCat && matchText;
        });

        if (filtered.length === 0) {
          container.innerHTML = `<p class="text-xs text-[#858585] text-center py-6">No hay prompts que coincidan con el filtro.</p>`;
          return;
        }

        container.innerHTML = '';
        filtered.forEach(p => {
          const card = document.createElement('div');
          card.className = 'p-2.5 rounded bg-[#1e1e1e] border border-[#3e3e42] space-y-2';
          card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
              <div>
                <span class="inline-block text-[10px] px-1.5 py-0.5 rounded bg-[#2d2d2d] text-sky-400 border border-[#3e3e42] mb-1">${Utils.escapeHtml(p.category)}</span>
                <h4 class="text-xs font-semibold text-white leading-snug">${Utils.escapeHtml(p.title)}</h4>
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <button class="btn-edit-p p-1 hover:bg-[#3c3c3c] rounded text-[#cccccc]" title="Editar">
                  <i data-lucide="pencil" class="w-3 h-3"></i>
                </button>
                <button class="btn-del-p p-1 hover:bg-rose-900 rounded text-rose-400" title="Eliminar">
                  <i data-lucide="trash-2" class="w-3 h-3"></i>
                </button>
              </div>
            </div>
            <p class="text-[11px] text-[#aaaaaa] line-clamp-3 font-mono bg-[#252526] p-1.5 rounded border border-[#333]">${Utils.escapeHtml(p.content)}</p>
            <button class="btn-copy-p w-full py-1.5 rounded bg-[#007acc] hover:bg-[#0062a3] text-white text-xs font-medium flex items-center justify-center gap-1.5 transition">
              <i data-lucide="copy" class="w-3.5 h-3.5"></i>
              <span>Copiar Prompt</span>
            </button>
          `;

          card.querySelector('.btn-copy-p').addEventListener('click', () => {
            Utils.copyToClipboard(p.content, 'Prompt copiado para usar en Claude / ChatGPT / Gemini');
          });
          card.querySelector('.btn-edit-p').addEventListener('click', () => this.openPromptModal(p));
          card.querySelector('.btn-del-p').addEventListener('click', () => {
            Modal.open({
              title: 'Eliminar Prompt',
              bodyHtml: `<p>¿Eliminar el prompt <strong>${Utils.escapeHtml(p.title)}</strong>?</p>`,
              confirmText: 'Eliminar',
              onConfirm: () => this.deletePrompt(p.id)
            });
          });

          container.appendChild(card);
        });

        lucide.createIcons({ root: container });
      }
    };

    // ----------------------------------------------------------------------------
    // MÓDULO 7: HERRAMIENTAS CSS (COLORES/GRADIENTES, SOMBRAS, FLEXBOX, GRID)
    // ----------------------------------------------------------------------------
    const CssTools = {
      activeTab: 'colors',
      state: {
        color1: '#007acc',
        color2: '#10b981',
        gradType: 'linear',
        gradAngle: 135,
        shadowX: 0,
        shadowY: 10,
        shadowBlur: 25,
        shadowSpread: -5,
        shadowOpacity: 0.45,
        shadowColor: '#000000',
        flexDir: 'row',
        flexJustify: 'space-between',
        flexAlign: 'center',
        flexWrap: 'wrap',
        flexGap: 12,
        gridCols: 3,
        gridRows: 2,
        gridGap: 12
      },

      init() {
        document.querySelectorAll('.css-subtab').forEach(btn => {
          btn.addEventListener('click', () => {
            document.querySelectorAll('.css-subtab').forEach(b => {
              b.classList.remove('border-[#007acc]', 'text-white', 'font-medium');
              b.classList.add('border-transparent', 'text-[#858585]');
            });
            btn.classList.add('border-[#007acc]', 'text-white', 'font-medium');
            btn.classList.remove('border-transparent', 'text-[#858585]');
            this.activeTab = btn.dataset.csstab;
            this.render();
          });
        });
        this.render();
      },

      hexToRgb(hex) {
        const clean = hex.replace('#', '');
        const bigint = parseInt(clean, 16);
        const r = (bigint >> 16) & 255;
        const g = (bigint >> 8) & 255;
        const b = bigint & 255;
        return { r, g, b };
      },

      hexToHsl(hex) {
        let { r, g, b } = this.hexToRgb(hex);
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        let h, s, l = (max + min) / 2;
        if (max === min) { h = s = 0; }
        else {
          const d = max - min;
          s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
          switch (max) {
            case r: h = (g - b) / d + (g < b ? 6 : 0); break;
            case g: h = (b - r) / d + 2; break;
            case b: h = (r - g) / d + 4; break;
          }
          h /= 6;
        }
        return `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
      },

      getGeneratedCss() {
        const s = this.state;
        if (this.activeTab === 'colors') {
          const rgb = this.hexToRgb(s.color1);
          const hsl = this.hexToHsl(s.color1);
          const bg = s.gradType === 'linear'
            ? `linear-gradient(${s.gradAngle}deg, ${s.color1}, ${s.color2})`
            : `radial-gradient(circle, ${s.color1}, ${s.color2})`;
          return `/* Color base: ${s.color1} | rgb(${rgb.r}, ${rgb.g}, ${rgb.b}) | ${hsl} */\nbackground: ${bg};`;
        }
        if (this.activeTab === 'shadow') {
          const { r, g, b } = this.hexToRgb(s.shadowColor);
          return `box-shadow: ${s.shadowX}px ${s.shadowY}px ${s.shadowBlur}px ${s.shadowSpread}px rgba(${r}, ${g}, ${b}, ${s.shadowOpacity});`;
        }
        if (this.activeTab === 'flex') {
          return `display: flex;\nflex-direction: ${s.flexDir};\njustify-content: ${s.flexJustify};\nalign-items: ${s.flexAlign};\nflex-wrap: ${s.flexWrap};\ngap: ${s.flexGap}px;`;
        }
        if (this.activeTab === 'grid') {
          return `display: grid;\ngrid-template-columns: repeat(${s.gridCols}, minmax(0, 1fr));\ngrid-template-rows: repeat(${s.gridRows}, auto);\ngap: ${s.gridGap}px;`;
        }
        return '';
      },

      render() {
        const body = document.getElementById('csstools-body');
        const s = this.state;
        const cssCode = this.getGeneratedCss();

        let controlsHtml = '';

        if (this.activeTab === 'colors') {
          const previewBg = s.gradType === 'linear'
            ? `linear-gradient(${s.gradAngle}deg, ${s.color1}, ${s.color2})`
            : `radial-gradient(circle, ${s.color1}, ${s.color2})`;

          controlsHtml = `
            <div class="h-16 rounded border border-[#454545]" style="background: ${previewBg}"></div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-[11px] text-[#bbbbbb] mb-1">Color 1 (${s.color1})</label>
                <input type="color" data-bind="color1" value="${s.color1}" class="w-full h-8 bg-[#3c3c3c] rounded cursor-pointer" />
              </div>
              <div>
                <label class="block text-[11px] text-[#bbbbbb] mb-1">Color 2 (${s.color2})</label>
                <input type="color" data-bind="color2" value="${s.color2}" class="w-full h-8 bg-[#3c3c3c] rounded cursor-pointer" />
              </div>
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-[11px] text-[#bbbbbb] mb-1">Tipo</label>
                <select data-bind="gradType" class="w-full px-2 py-1 rounded bg-[#3c3c3c] border border-[#454545] text-white text-xs">
                  <option value="linear" ${s.gradType === 'linear' ? 'selected' : ''}>Linear</option>
                  <option value="radial" ${s.gradType === 'radial' ? 'selected' : ''}>Radial</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] text-[#bbbbbb] mb-1">Ángulo: ${s.gradAngle}°</label>
                <input type="range" min="0" max="360" data-bind="gradAngle" value="${s.gradAngle}" class="w-full" />
              </div>
            </div>
          `;
        } else if (this.activeTab === 'shadow') {
          const { r, g, b } = this.hexToRgb(s.shadowColor);
          const boxShadowVal = `${s.shadowX}px ${s.shadowY}px ${s.shadowBlur}px ${s.shadowSpread}px rgba(${r}, ${g}, ${b}, ${s.shadowOpacity})`;
          controlsHtml = `
            <div class="h-24 rounded bg-[#e5e7eb] flex items-center justify-center p-4">
              <div class="w-24 h-12 bg-white rounded" style="box-shadow: ${boxShadowVal}"></div>
            </div>
            <div class="space-y-2">
              <div>
                <label class="flex justify-between text-[11px]"><span>Desplazamiento X</span><span>${s.shadowX}px</span></label>
                <input type="range" min="-40" max="40" data-bind="shadowX" value="${s.shadowX}" class="w-full" />
              </div>
              <div>
                <label class="flex justify-between text-[11px]"><span>Desplazamiento Y</span><span>${s.shadowY}px</span></label>
                <input type="range" min="-40" max="40" data-bind="shadowY" value="${s.shadowY}" class="w-full" />
              </div>
              <div>
                <label class="flex justify-between text-[11px]"><span>Desenfoque (Blur)</span><span>${s.shadowBlur}px</span></label>
                <input type="range" min="0" max="80" data-bind="shadowBlur" value="${s.shadowBlur}" class="w-full" />
              </div>
              <div>
                <label class="flex justify-between text-[11px]"><span>Extensión (Spread)</span><span>${s.shadowSpread}px</span></label>
                <input type="range" min="-25" max="25" data-bind="shadowSpread" value="${s.shadowSpread}" class="w-full" />
              </div>
              <div class="grid grid-cols-2 gap-2 items-center">
                <div>
                  <label class="block text-[11px]">Opacidad: ${s.shadowOpacity}</label>
                  <input type="range" min="0" max="1" step="0.05" data-bind="shadowOpacity" value="${s.shadowOpacity}" class="w-full" />
                </div>
                <div>
                  <label class="block text-[11px]">Color sombra</label>
                  <input type="color" data-bind="shadowColor" value="${s.shadowColor}" class="w-full h-7 bg-[#3c3c3c] rounded" />
                </div>
              </div>
            </div>
          `;
        } else if (this.activeTab === 'flex') {
          controlsHtml = `
            <div class="h-28 rounded bg-[#141414] border border-[#3e3e42] p-2 overflow-auto" style="display:flex;flex-direction:${s.flexDir};justify-content:${s.flexJustify};align-items:${s.flexAlign};flex-wrap:${s.flexWrap};gap:${s.flexGap}px;">
              <div class="px-2.5 py-1.5 bg-[#007acc] text-white rounded text-xs font-bold">1</div>
              <div class="px-2.5 py-2.5 bg-emerald-600 text-white rounded text-xs font-bold">2</div>
              <div class="px-2.5 py-1 bg-amber-600 text-white rounded text-xs font-bold">3</div>
            </div>
            <div class="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label class="block text-[11px] text-[#bbbbbb] mb-1">flex-direction</label>
                <select data-bind="flexDir" class="w-full px-1.5 py-1 rounded bg-[#3c3c3c] border border-[#454545] text-white">
                  ${['row', 'row-reverse', 'column', 'column-reverse'].map(v => `<option value="${v}" ${s.flexDir === v ? 'selected' : ''}>${v}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="block text-[11px] text-[#bbbbbb] mb-1">justify-content</label>
                <select data-bind="flexJustify" class="w-full px-1.5 py-1 rounded bg-[#3c3c3c] border border-[#454545] text-white">
                  ${['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'].map(v => `<option value="${v}" ${s.flexJustify === v ? 'selected' : ''}>${v}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="block text-[11px] text-[#bbbbbb] mb-1">align-items</label>
                <select data-bind="flexAlign" class="w-full px-1.5 py-1 rounded bg-[#3c3c3c] border border-[#454545] text-white">
                  ${['stretch', 'flex-start', 'center', 'flex-end', 'baseline'].map(v => `<option value="${v}" ${s.flexAlign === v ? 'selected' : ''}>${v}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="block text-[11px] text-[#bbbbbb] mb-1">gap: ${s.flexGap}px</label>
                <input type="range" min="0" max="32" data-bind="flexGap" value="${s.flexGap}" class="w-full" />
              </div>
            </div>
          `;
        } else if (this.activeTab === 'grid') {
          const totalCells = s.gridCols * s.gridRows;
          const cells = Array.from({ length: totalCells }, (_, i) =>
            `<div class="bg-[#007acc]/80 border border-sky-400/50 rounded flex items-center justify-center text-[11px] font-bold text-white py-1.5">${i + 1}</div>`
          ).join('');
          controlsHtml = `
            <div class="rounded bg-[#141414] border border-[#3e3e42] p-2" style="display:grid;grid-template-columns:repeat(${s.gridCols}, minmax(0,1fr));gap:${s.gridGap}px;">
              ${cells}
            </div>
            <div class="space-y-2">
              <div>
                <label class="flex justify-between text-[11px]"><span>Columnas (1fr)</span><span>${s.gridCols}</span></label>
                <input type="range" min="1" max="6" data-bind="gridCols" value="${s.gridCols}" class="w-full" />
              </div>
              <div>
                <label class="flex justify-between text-[11px]"><span>Filas</span><span>${s.gridRows}</span></label>
                <input type="range" min="1" max="4" data-bind="gridRows" value="${s.gridRows}" class="w-full" />
              </div>
              <div>
                <label class="flex justify-between text-[11px]"><span>Gap</span><span>${s.gridGap}px</span></label>
                <input type="range" min="0" max="28" data-bind="gridGap" value="${s.gridGap}" class="w-full" />
              </div>
            </div>
          `;
        }

        body.innerHTML = `
          ${controlsHtml}
          <div class="pt-2 border-t border-[#3e3e42] space-y-2">
            <label class="block text-[11px] font-semibold text-[#bbbbbb]">Código CSS Generado:</label>
            <pre class="p-2 rounded bg-[#141414] border border-[#333] font-mono text-[11px] text-emerald-300 overflow-x-auto selectable">${Utils.escapeHtml(cssCode)}</pre>
            <div class="grid grid-cols-2 gap-1.5">
              <button id="btn-css-copy" class="py-1.5 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-xs flex items-center justify-center gap-1">
                <i data-lucide="copy" class="w-3.5 h-3.5"></i> Copiar CSS
              </button>
              <button id="btn-css-insert" class="py-1.5 rounded bg-[#007acc] hover:bg-[#0062a3] text-white text-xs flex items-center justify-center gap-1">
                <i data-lucide="arrow-right-to-line" class="w-3.5 h-3.5"></i> Insertar
              </button>
            </div>
          </div>
        `;

        body.querySelectorAll('[data-bind]').forEach(el => {
          const eventName = el.tagName === 'SELECT' ? 'change' : 'input';
          el.addEventListener(eventName, (e) => {
            const key = e.target.dataset.bind;
            const val = e.target.type === 'range' ? Number(e.target.value) : e.target.value;
            this.state[key] = val;
            this.render();
          });
        });

        document.getElementById('btn-css-copy').addEventListener('click', () => {
          Utils.copyToClipboard(this.getGeneratedCss(), 'Reglas CSS copiadas');
        });
        document.getElementById('btn-css-insert').addEventListener('click', () => {
          EditorManager.insertTextAtCursor(this.getGeneratedCss() + '\n');
        });

        lucide.createIcons({ root: body });
      }
    };

    // ----------------------------------------------------------------------------
    // MÓDULO 8: BIBLIOTECA DE COMPONENTES REUTILIZABLES
    // ----------------------------------------------------------------------------
    const ComponentLibrary = {
      components: [
        {
          id: 'comp-btn',
          name: 'Botones Variantes (Primario / Secundario / Outline)',
          category: 'Botones',
          html: `<div class="btn-group">\n  <button class="btn btn-primary">Guardar Cambios</button>\n  <button class="btn btn-outline">Cancelar</button>\n</div>`,
          css: `.btn-group { display: flex; gap: 0.75rem; }\n.btn { padding: 0.55rem 1.1rem; border-radius: 6px; font-weight: 600; cursor: pointer; border: 1px solid transparent; }\n.btn-primary { background: #2563eb; color: #fff; }\n.btn-primary:hover { background: #1d4ed8; }\n.btn-outline { background: transparent; border-color: #64748b; color: inherit; }`,
          js: `document.querySelectorAll('.btn').forEach(b => b.addEventListener('click', () => console.log('Clic en:', b.textContent)));`
        },
        {
          id: 'comp-card',
          name: 'Tarjeta de Producto / Servicio Responsiva',
          category: 'Tarjetas',
          html: `<article class="ui-card">\n  <div class="ui-card-body">\n    <span class="ui-badge">Destacado</span>\n    <h3 class="ui-card-title">Plan Profesional</h3>\n    <p class="ui-card-text">Incluye despliegue continuo, métricas en tiempo real y soporte técnico.</p>\n    <button class="btn btn-primary">Seleccionar</button>\n  </div>\n</article>`,
          css: `.ui-card { max-width: 340px; border: 1px solid #334155; border-radius: 10px; overflow: hidden; background: #1e293b; color: #f8fafc; }\n.ui-card-body { padding: 1.25rem; display: flex; flex-direction: column; gap: 0.75rem; }\n.ui-badge { align-self: flex-start; font-size: 0.75rem; background: #0284c7; padding: 0.2rem 0.5rem; border-radius: 4px; }\n.ui-card-title { font-size: 1.15rem; margin: 0; }\n.ui-card-text { font-size: 0.9rem; color: #94a3b8; margin: 0; }`,
          js: `// Lógica opcional de tarjeta`
        },
        {
          id: 'comp-form',
          name: 'Formulario con Validación Nativa JS',
          category: 'Formularios',
          html: `<form id="contact-form" class="ui-form" novalidate>\n  <label>Correo electrónico\n    <input type="email" name="email" required placeholder="usuario@dominio.com" />\n  </label>\n  <label>Mensaje\n    <textarea name="message" required minlength="10" rows="3"></textarea>\n  </label>\n  <button type="submit" class="btn btn-primary">Enviar</button>\n  <p id="form-feedback"></p>\n</form>`,
          css: `.ui-form { display: flex; flex-direction: column; gap: 0.9rem; max-width: 380px; }\n.ui-form label { display: flex; flex-direction: column; gap: 0.35rem; font-size: 0.875rem; }\n.ui-form input, .ui-form textarea { padding: 0.55rem; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: #fff; }`,
          js: `const form = document.getElementById('contact-form');\nif (form) {\n  form.addEventListener('submit', (e) => {\n    e.preventDefault();\n    const fb = document.getElementById('form-feedback');\n    if (!form.checkValidity()) {\n      fb.textContent = 'Por favor completa los campos correctamente.';\n      return;\n    }\n    fb.textContent = 'Formulario enviado con éxito.';\n    form.reset();\n  });\n}`
        },
        {
          id: 'comp-modal',
          name: 'Modal Accesible (<dialog> HTML5)',
          category: 'Modales',
          html: `<button id="open-dialog-btn" class="btn btn-primary">Abrir Modal</button>\n<dialog id="native-modal" class="ui-dialog">\n  <h3>Confirmación de Acción</h3>\n  <p>Este modal utiliza el elemento nativo &lt;dialog&gt; con soporte de tecla Escape.</p>\n  <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:1rem;">\n    <button id="close-dialog-btn" class="btn btn-outline">Cerrar</button>\n  </div>\n</dialog>`,
          css: `.ui-dialog { border: 1px solid #475569; border-radius: 10px; padding: 1.5rem; background: #1e293b; color: #f8fafc; max-width: 400px; }\n.ui-dialog::backdrop { background: rgba(0, 0, 0, 0.65); }`,
          js: `const dlg = document.getElementById('native-modal');\ndocument.getElementById('open-dialog-btn')?.addEventListener('click', () => dlg.showModal());\ndocument.getElementById('close-dialog-btn')?.addEventListener('click', () => dlg.close());`
        }
      ],

      init() {
        document.getElementById('comp-search-input').addEventListener('input', () => this.render());
        this.render();
      },

      render() {
        const container = document.getElementById('component-list-container');
        const q = document.getElementById('comp-search-input').value.toLowerCase().trim();
        const list = this.components.filter(c =>
          !q || c.name.toLowerCase().includes(q) || c.category.toLowerCase().includes(q)
        );

        container.innerHTML = '';
        list.forEach(comp => {
          const card = document.createElement('div');
          card.className = 'p-2.5 rounded bg-[#1e1e1e] border border-[#3e3e42] space-y-2';
          card.innerHTML = `
            <div>
              <span class="text-[10px] px-1.5 py-0.5 rounded bg-[#2d2d2d] text-amber-300 border border-[#3e3e42]">${Utils.escapeHtml(comp.category)}</span>
              <h4 class="text-xs font-semibold text-white mt-1">${Utils.escapeHtml(comp.name)}</h4>
            </div>
            <div class="flex items-center gap-1 text-[11px]">
              <button data-code="html" class="code-tab px-2 py-0.5 rounded bg-[#007acc] text-white">HTML</button>
              <button data-code="css" class="code-tab px-2 py-0.5 rounded bg-[#2d2d2d] text-[#cccccc]">CSS</button>
              <button data-code="js" class="code-tab px-2 py-0.5 rounded bg-[#2d2d2d] text-[#cccccc]">JS</button>
            </div>
            <pre class="comp-code-box p-2 rounded bg-[#141414] border border-[#333] font-mono text-[11px] text-[#d4d4d4] max-h-32 overflow-auto selectable">${Utils.escapeHtml(comp.html)}</pre>
            <div class="grid grid-cols-2 gap-1.5">
              <button class="btn-comp-copy py-1 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-xs flex items-center justify-center gap-1">
                <i data-lucide="copy" class="w-3 h-3"></i> Copiar
              </button>
              <button class="btn-comp-insert py-1 rounded bg-[#007acc] hover:bg-[#0062a3] text-white text-xs flex items-center justify-center gap-1">
                <i data-lucide="arrow-right-to-line" class="w-3 h-3"></i> Insertar
              </button>
            </div>
          `;

          let selectedLang = 'html';
          const codeBox = card.querySelector('.comp-code-box');

          card.querySelectorAll('.code-tab').forEach(tab => {
            tab.addEventListener('click', () => {
              card.querySelectorAll('.code-tab').forEach(t => {
                t.classList.remove('bg-[#007acc]', 'text-white');
                t.classList.add('bg-[#2d2d2d]', 'text-[#cccccc]');
              });
              tab.classList.add('bg-[#007acc]', 'text-white');
              tab.classList.remove('bg-[#2d2d2d]', 'text-[#cccccc]');
              selectedLang = tab.dataset.code;
              codeBox.textContent = comp[selectedLang];
            });
          });

          card.querySelector('.btn-comp-copy').addEventListener('click', () => {
            Utils.copyToClipboard(comp[selectedLang], `Código ${selectedLang.toUpperCase()} copiado`);
          });
          card.querySelector('.btn-comp-insert').addEventListener('click', () => {
            EditorManager.insertTextAtCursor(comp[selectedLang] + '\n');
          });

          container.appendChild(card);
        });

        lucide.createIcons({ root: container });
      }
    };

    // ----------------------------------------------------------------------------
    // MÓDULO 9: ZIP MANAGER (IMPORTACIÓN Y EXPORTACIÓN CON JSZIP)
    // ----------------------------------------------------------------------------
    const ZipManager = {
      init() {
        document.getElementById('btn-export-zip').addEventListener('click', () => this.exportProject());
        const fileInput = document.getElementById('input-zip-file');
        document.getElementById('btn-import-zip').addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', (e) => {
          if (e.target.files && e.target.files[0]) {
            this.importProject(e.target.files[0]);
            e.target.value = '';
          }
        });
      },

      async exportProject() {
        try {
          const zip = new JSZip();
          FileSystemManager.folders.forEach(folder => {
            zip.folder(folder);
          });
          FileSystemManager.files.forEach((record, path) => {
            zip.file(path, record.content);
          });

          const blob = await zip.generateAsync({ type: 'blob' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'proyecto-frontend.zip';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          Utils.toast('Proyecto exportado como proyecto-frontend.zip', 'success');
        } catch (err) {
          Utils.toast('Error al generar ZIP: ' + err.message, 'error');
        }
      },

      async importProject(file) {
        try {
          const zip = await JSZip.loadAsync(file);
          const allowedExt = /\.(html|htm|css|js|mjs|json|svg|txt|md|sql|db|sqlite|sqlite3|yml|yaml|env|bak|dmp|conf|rules|csv)$/i;

          await StorageDB.clearStore('files');
          await StorageDB.clearStore('folders');
          FileSystemManager.files.clear();
          FileSystemManager.folders.clear();
          FileSystemManager.openTabs = [];
          FileSystemManager.activeFile = null;
          FileSystemManager.dirtyFiles.clear();

          // Detectar si todo viene envuelto en una única carpeta raíz
          const entryNames = Object.keys(zip.files).filter(k => !k.startsWith('__MACOSX'));
          const topDirs = new Set(entryNames.map(n => n.split('/')[0]));
          const stripPrefix = topDirs.size === 1 && entryNames.every(n => n.includes('/'))
            ? Array.from(topDirs)[0] + '/'
            : '';

          for (const rawName of entryNames) {
            const zipObj = zip.files[rawName];
            if (!isSafeZipEntry(rawName)) {
              throw new Error('El ZIP contiene una ruta insegura con ../');
            }
            const cleanName = stripPrefix && rawName.startsWith(stripPrefix)
              ? rawName.slice(stripPrefix.length)
              : rawName;

            if (!cleanName) continue;

            if (zipObj.dir) {
              const folderPath = FileSystemManager.normalizePath(cleanName);
              if (folderPath) {
                FileSystemManager.folders.add(folderPath);
                await StorageDB.put('folders', { path: folderPath });
              }
            } else if (allowedExt.test(cleanName)) {
              const filePath = FileSystemManager.normalizePath(cleanName);
              const content = await zipObj.async('string');
              const record = { path: filePath, content, updatedAt: Date.now() };
              FileSystemManager.files.set(filePath, record);
              await StorageDB.put('files', record);

              const parts = filePath.split('/');
              if (parts.length > 1) {
                for (let i = 1; i < parts.length; i++) {
                  const fp = parts.slice(0, i).join('/');
                  FileSystemManager.folders.add(fp);
                  await StorageDB.put('folders', { path: fp });
                }
              }
            }
          }

          FileSystemManager.expandedFolders = new Set(FileSystemManager.folders);
          FileSystemManager.updateHtmlEntrySelector();
          FileSystemManager.renderTree();

          const firstFile = FileSystemManager.files.has('index.html')
            ? 'index.html'
            : Array.from(FileSystemManager.files.keys())[0];
          if (firstFile) FileSystemManager.openFile(firstFile);

          PreviewLiveServer.triggerReload(true);
          Utils.toast(`ZIP importado (${FileSystemManager.files.size} archivos)`, 'success');
        } catch (err) {
          Utils.toast('Error al importar ZIP: ' + err.message, 'error');
        }
      }
    };

    // ----------------------------------------------------------------------------
    // MÓDULO 10: LAYOUT SPLITTERS Y NAVEGACIÓN DE UI
    // ----------------------------------------------------------------------------
    const LayoutManager = {
      init() {
        // Activity Bar switching
        document.querySelectorAll('.activity-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (typeof ExtensionsManager !== 'undefined' && ExtensionsManager.enabled.has('zen-mode')) {
              ExtensionsManager.toggle('zen-mode');
            }
            const wasActive = btn.classList.contains('active');
            document.querySelectorAll('.activity-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            const target = btn.dataset.panel;
            document.querySelectorAll('.sidebar-view').forEach(v => v.classList.add('hidden'));
            document.getElementById(`panel-${target}`).classList.remove('hidden');

            if (this.isCompact()) {
              if (wasActive && document.body.classList.contains('sidebar-open')) {
                this.closeSidebar();
              } else {
                this.openSidebar();
              }
            } else {
              const sidebar = document.getElementById('sidebar-container');
              if (sidebar.classList.contains('hidden')) {
                sidebar.classList.remove('hidden');
                const r = document.getElementById('resizer-sidebar');
                if (r) r.classList.remove('hidden');
              }
            }
          });
        });

        // Drawer lateral en pantallas compactas (<1024px)
        const backdrop = document.getElementById('sidebar-backdrop');
        if (backdrop) backdrop.addEventListener('click', () => this.closeSidebar());
        const mq = window.matchMedia('(max-width: 1023px)');
        const onBreakpoint = () => {
          if (!mq.matches) {
            this.closeSidebar();
          } else {
            const sidebar = document.getElementById('sidebar-container');
            if (sidebar) sidebar.classList.remove('hidden');
            const r = document.getElementById('resizer-sidebar');
            if (r) r.classList.remove('hidden');
          }
        };
        if (mq.addEventListener) mq.addEventListener('change', onBreakpoint);
        else if (mq.addListener) mq.addListener(onBreakpoint);

        const btnToggleSidebar = document.getElementById('btn-toggle-sidebar');
        if (btnToggleSidebar) btnToggleSidebar.addEventListener('click', () => this.toggleSidebar());

        // Split Pane 1: Sidebar <-> Workspace
        this.bindHorizontalResizer(
          document.getElementById('resizer-sidebar'),
          document.getElementById('sidebar-container'),
          180,
          500,
          'left'
        );

        // Split Pane 2: Editor <-> Preview
        this.bindHorizontalResizer(
          document.getElementById('resizer-preview'),
          document.getElementById('right-pane'),
          260,
          900,
          'right'
        );

        // Split Pane 3: Preview <-> Console
        this.bindVerticalResizer(
          document.getElementById('resizer-console'),
          document.getElementById('console-pane'),
          90,
          520
        );

        // Split Pane 4: Editor <-> Terminal
        this.bindVerticalResizer(
          document.getElementById('resizer-term'),
          document.getElementById('term-pane'),
          120,
          760
        );

        const togglePreview = (show) => {
          const pane = document.getElementById('right-pane');
          const resizer = document.getElementById('resizer-preview');
          const open = show === undefined ? pane.classList.contains('hidden') : show;
          pane.classList.toggle('hidden', !open);
          resizer.classList.toggle('hidden', !open);
          setTimeout(() => {
            window.dispatchEvent(new Event('resize'));
            try { monaco.editor.getEditors().forEach(e => e.layout()); } catch (e) {}
          }, 60);
        };
        document.getElementById('btn-toggle-preview').addEventListener('click', () => togglePreview());
        document.getElementById('btn-collapse-preview').addEventListener('click', () => togglePreview(false));

        document.getElementById('btn-toggle-console').addEventListener('click', () => {
          const pane = document.getElementById('console-pane');
          const out = document.getElementById('console-output');
          const form = document.getElementById('console-eval-form');
          const collapsed = !out.classList.contains('hidden');
          out.classList.toggle('hidden', collapsed);
          form.classList.toggle('hidden', collapsed);
          if (collapsed) {
            pane.dataset.prevHeight = pane.style.height || '';
            pane.style.height = '32px';
            pane.classList.remove('min-h-[110px]');
          } else {
            pane.style.height = pane.dataset.prevHeight || '';
            pane.classList.add('min-h-[110px]');
          }
        });
      },

      isCompact() {
        return window.matchMedia('(max-width: 1023px)').matches;
      },

      openSidebar() {
        if (this.isCompact()) document.body.classList.add('sidebar-open');
      },

      closeSidebar() {
        document.body.classList.remove('sidebar-open');
      },

      toggleSidebar() {
        if (this.isCompact()) {
          document.body.classList.toggle('sidebar-open');
          return;
        }
        const sidebar = document.getElementById('sidebar-container');
        const resizer = document.getElementById('resizer-sidebar');
        const hidden = sidebar.classList.toggle('hidden');
        if (resizer) resizer.classList.toggle('hidden', hidden);
        setTimeout(() => {
          window.dispatchEvent(new Event('resize'));
          try { monaco.editor.getEditors().forEach(e => e.layout()); } catch (e) {}
        }, 60);
      },

      bindHorizontalResizer(resizer, targetEl, minW, maxW, side) {
        let isDragging = false;
        resizer.addEventListener('mousedown', () => {
          isDragging = true;
          resizer.classList.add('active');
          document.body.style.cursor = 'col-resize';
          document.getElementById('preview-iframe').style.pointerEvents = 'none';
        });

        window.addEventListener('mousemove', (e) => {
          if (!isDragging) return;
          if (side === 'left') {
            const newWidth = Math.min(maxW, Math.max(minW, e.clientX - 48));
            targetEl.style.width = `${newWidth}px`;
          } else {
            const newWidth = Math.min(maxW, Math.max(minW, window.innerWidth - e.clientX));
            targetEl.style.width = `${newWidth}px`;
          }
        });

        window.addEventListener('mouseup', () => {
          if (!isDragging) return;
          isDragging = false;
          resizer.classList.remove('active');
          document.body.style.cursor = '';
          document.getElementById('preview-iframe').style.pointerEvents = 'auto';
        });
      },

      bindVerticalResizer(resizer, targetEl, minH, maxH) {
        let isDragging = false;
        resizer.addEventListener('mousedown', () => {
          isDragging = true;
          resizer.classList.add('active');
          document.body.style.cursor = 'row-resize';
          document.getElementById('preview-iframe').style.pointerEvents = 'none';
        });

        window.addEventListener('mousemove', (e) => {
          if (!isDragging) return;
          const newHeight = Math.min(maxH, Math.max(minH, window.innerHeight - e.clientY));
          targetEl.style.height = `${newHeight}px`;
        });

        window.addEventListener('mouseup', () => {
          if (!isDragging) return;
          isDragging = false;
          resizer.classList.remove('active');
          document.body.style.cursor = '';
          document.getElementById('preview-iframe').style.pointerEvents = 'auto';
        });
      }
    };


    // ----------------------------------------------------------------------------
    // MÓDULO 11: TERMINAL (xterm.js + puente local), AGENTES IA Y SINCRONIZACIÓN DE CARPETA
    // ----------------------------------------------------------------------------
    const $id = (i) => document.getElementById(i);
    const relayout = () => setTimeout(() => { window.dispatchEvent(new Event('resize')); try { monaco.editor.getEditors().forEach(e => e.layout()); } catch (e) {} }, 60);

    const Term = {
      term: null, fit: null, ws: null, token: '', manual: false, retry: 0, _rt: null, _first: true,
      permitted: localStorage.getItem('frontide_term_ok') === '1' || sessionStorage.getItem('frontide_term_ok') === '1',
      requestPermission(onAllowed) {
        if (this.permitted) { onAllowed && onAllowed(); return; }
        Modal.open({
          title: 'Permiso para usar el Terminal',
          bodyHtml: `<p class="text-xs text-[#cccccc] leading-relaxed">¿Deseas activar el acceso al terminal de tu computadora para trabajar con agentes IA?</p>
                     <p class="text-[11px] text-[#aaaaaa]">Si solo vas a programar páginas web en el editor, no lo necesitas. Para conectar el terminal necesitarás tener <code>frontide-bridge.js</code> corriendo en tu PC.</p>`,
          confirmText: 'Permitir terminal',
          onConfirm: () => {
            this.permitted = true;
            localStorage.setItem('frontide_term_ok', '1');
            sessionStorage.setItem('frontide_term_ok', '1');
            onAllowed && onAllowed();
          }
        });
      },
      toggle(show) {
        const p = $id('term-pane');
        const r = $id('resizer-term');
        const open = show === undefined ? p.classList.contains('hidden') : show;
        if (open && !this.permitted) {
          this.requestPermission(() => this.toggle(true));
          return;
        }
        p.classList.toggle('hidden', !open);
        if (r) r.classList.toggle('hidden', !open);
        if (open) { this.ensure(); setTimeout(() => { try { this.fit.fit(); } catch (e) {} this.term && this.term.focus(); }, 80); }
        relayout();
      },
      expandToggle() {
        const p = $id('term-pane');
        const expanded = p.dataset.expanded === '1';
        if (expanded) {
          p.style.height = p.dataset.prevHeight || '';
          p.dataset.expanded = '0';
        } else {
          p.dataset.prevHeight = p.style.height || '';
          p.style.height = '75vh';
          p.dataset.expanded = '1';
        }
        setTimeout(() => { try { this.fit.fit(); } catch (e) {} this.term && this.term.focus(); }, 60);
        relayout();
      },
      ensure() {
        if (this.term) return;
        if (!window.Terminal) {
          const box = $id('term-xterm');
          box.innerHTML = '<div class="flex flex-col h-full"><pre id="fb-term-out" class="flex-1 overflow-y-auto text-[11px] font-mono text-[#cccccc] p-1.5 whitespace-pre-wrap selectable m-0"></pre><form id="fb-term-form" class="flex items-center border-t border-[#3e3e42] bg-[#252526] px-2 h-7 shrink-0"><span class="text-emerald-400 font-mono mr-1.5">&gt;</span><input id="fb-term-in" type="text" placeholder="Escribe un comando y pulsa Enter..." class="flex-1 bg-transparent text-xs font-mono text-white focus:outline-none" /></form></div>';
          const out = $id('fb-term-out'), inp = $id('fb-term-in');
          const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07/g, '');
          $id('fb-term-form').addEventListener('submit', (e) => {
            e.preventDefault();
            const cmd = inp.value;
            inp.value = '';
            this.send({ type: 'input', data: cmd + '\r' });
          });
          this.term = {
            cols: 100, rows: 24,
            write: (d) => { out.textContent += stripAnsi(d); out.scrollTop = out.scrollHeight; },
            writeln: (d) => { out.textContent += stripAnsi(d) + '\n'; out.scrollTop = out.scrollHeight; },
            clear: () => { out.textContent = ''; },
            focus: () => inp.focus()
          };
          this.fit = { fit: () => {} };
          this.term.writeln('FrontIDE Terminal (modo integrado sin xterm.js).');
          return;
        }
        this.term = new Terminal({ fontSize: 12, cursorBlink: true, convertEol: true, theme: { background: '#1e1e1e' } });
        this.fit = new FitAddon.FitAddon();
        this.term.loadAddon(this.fit);
        this.term.open($id('term-xterm'));
        this.term.onData(d => this.send({ type: 'input', data: d }));
        new ResizeObserver(() => { try { this.fit.fit(); } catch (e) {} this.send({ type: 'resize', cols: this.term.cols, rows: this.term.rows }); }).observe($id('term-xterm'));
        this.term.writeln('FrontIDE Terminal. Abre el puente con  Iniciar-FrontIDE.bat  o  node bridge/frontide-bridge.js ./mi-proyecto');
        this.term.writeln('El token se rellena solo si abres el enlace que imprime el puente.\r\n');
      },
      state(t, c) { const s = $id('term-state'); s.textContent = t; s.className = 'px-1.5 rounded bg-[#3c3c3c] ' + c; },
      connected() { return this.ws && this.ws.readyState === 1; },
      send(o) { if (this.connected()) this.ws.send(JSON.stringify(o)); },
      wsUrl(tok) {
        const proto = location.protocol === 'https:' ? 'wss' : 'ws';
        if (location.protocol === 'http:' || location.protocol === 'https:') {
          return proto + '://' + location.host + '/?token=' + encodeURIComponent(tok);
        }
        return 'ws://127.0.0.1:' + (window.__FRONTIDE_PORT__ || 5501) + '/?token=' + encodeURIComponent(tok);
      },
      connect() {
        this.ensure();
        const tok = $id('term-token').value.trim();
        if (!tok) return Utils.toast('Pega el token que imprime el puente', 'warn');
        this.token = tok;
        this.manual = false;
        this._first = true;
        this._open();
      },
      _open() {
        if (this.ws) { try { this.ws.close(); } catch (e) {} }
        this.state('conectando', 'text-amber-300');
        try { this.ws = new WebSocket(this.wsUrl(this.token)); } catch (e) { this.state('error', 'text-rose-400'); return Utils.toast('No se pudo abrir el socket', 'error'); }
        this.ws.onopen = () => {
          this.retry = 0;
          this.state('conectado', 'text-emerald-400');
          if (this._first) { this.term.clear(); this._first = false; }
          this.send({ type: 'resize', cols: this.term.cols, rows: this.term.rows });
          this.term.focus();
        };
        this.ws.onmessage = (e) => this.term.write(e.data);
        this.ws.onclose = () => {
          this.state('desconectado', 'text-amber-300');
          if (!this.manual && this.token) this.scheduleReconnect();
        };
        this.ws.onerror = () => {
          this.state('error', 'text-rose-400');
          if (this.retry === 0) Utils.toast('Puente no disponible o token incorrecto', 'error');
        };
      },
      scheduleReconnect() {
        clearTimeout(this._rt);
        if (this.retry >= 20) { this.state('sin puente', 'text-rose-400'); return; }
        this.retry++;
        this._rt = setTimeout(() => { if (!this.manual && this.token && !this.connected()) this._open(); }, Math.min(3000 * this.retry, 10000));
      },
      disconnect() { this.manual = true; clearTimeout(this._rt); if (this.ws) { try { this.ws.close(); } catch (e) {} } this.state('desconectado', 'text-amber-300'); },
      run(cmd) {
        this.toggle(true);
        if (!this.connected()) { Utils.toast('Conecta primero el terminal al puente local', 'warn'); return; }
        this.send({ type: 'input', data: cmd + '\r' });
      }
    };

    const AGENTS = {
      oc: {
        name: 'OpenCode', docs: 'https://opencode.ai/docs',
        note: 'Según la guía oficial actual (OpenCode 2). Los gestores de paquetes de Windows no están soportados en esta versión: usa npm o WSL.',
        install: {
          win: [['npm (Node.js)', 'npm install -g @opencode/cli'], ['Versión 1 (scoop)', 'scoop install opencode']],
          mac: [['Script oficial', 'curl -fsSL https://opencode.ai/v2/install | bash'], ['Homebrew', 'brew install anomalyco/tap/opencode-v2'], ['npm', 'npm install -g @opencode/cli']],
          lin: [['Script oficial', 'curl -fsSL https://opencode.ai/v2/install | bash'], ['npm', 'npm install -g @opencode/cli']]
        },
        run: [['Verificar instalación', 'opencode --version'], ['Abrir en terminal (TUI)', 'opencode'], ['Interfaz web (v2)', 'opencode pair'], ['Interfaz web (v1)', 'opencode web']],
        ui: true
      },
      gh: {
        name: 'GitHub Copilot CLI', docs: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli',
        note: 'Requiere suscripción activa de GitHub Copilot. Con npm necesitas Node.js 22 o superior. Copilot CLI funciona dentro del terminal; no tiene interfaz web propia.',
        install: {
          win: [['WinGet', 'winget install GitHub.Copilot'], ['npm', 'npm install -g @github/copilot']],
          mac: [['Homebrew', 'brew install copilot-cli'], ['Script oficial', 'curl -fsSL https://gh.io/copilot-install | bash'], ['npm', 'npm install -g @github/copilot']],
          lin: [['Script oficial', 'curl -fsSL https://gh.io/copilot-install | bash'], ['Homebrew', 'brew install copilot-cli'], ['npm', 'npm install -g @github/copilot']]
        },
        run: [['Iniciar Copilot (luego escribe /login)', 'copilot']],
        ui: false
      },
      ollama: {
        name: 'Ollama', docs: 'https://ollama.com/download', downloadUrl: 'https://ollama.com/download',
        note: 'Descarga y ejecuta modelos de IA directamente en tu computadora.',
        install: {
          win: [['WinGet (Terminal)', 'winget install Ollama.Ollama'], ['Abrir descarga oficial (.exe)', 'start https://ollama.com/download/windows']],
          mac: [['Homebrew', 'brew install ollama'], ['Abrir descarga oficial', 'open https://ollama.com/download/mac']],
          lin: [['Script oficial', 'curl -fsSL https://ollama.com/install.sh | sh']]
        },
        run: [['Ver versión', 'ollama --version'], ['Iniciar servidor local', 'ollama serve'], ['Descargar modelo ligero (llama3.2)', 'ollama pull llama3.2'], ['Descargar modelo de código (qwen2.5-coder)', 'ollama pull qwen2.5-coder:7b'], ['Chatear en terminal', 'ollama run llama3.2']],
        ui: false
      }
    };

    const EXTRA_PROMPTS = [{"id":"seed2-0","title":"Página libre en un solo HTML","category":"HTML/Sin alcance","content":"Crea un archivo index.html completo (HTML, CSS y JS juntos) con un diseño limpio y algo interactivo."},{"id":"seed2-1","title":"Pantalla de ejemplo rápida","category":"HTML/Sin alcance","content":"Haz una pantalla sencilla y bonita con datos de ejemplo en index.html, css/styles.css y js/app.js."},{"id":"seed2-2","title":"Landing sencilla","category":"HTML/Publicitario","content":"Crea una página de presentación para [PRODUCTO] con título, 3 beneficios y un botón de acción."},{"id":"seed2-3","title":"Banner con oferta","category":"HTML/Publicitario","content":"Haz una página corta de oferta para [OFERTA] con un contador regresivo simple y botón de contacto."},{"id":"seed2-4","title":"Correo HTML simple","category":"HTML/Publicitario","content":"Crea un correo HTML sencillo de máximo 600px de ancho con título, texto corto y un botón."},{"id":"seed2-5","title":"Lista con agregar y borrar","category":"HTML/Sistema de gestión","content":"Crea una tabla o lista para gestionar [ELEMENTOS] donde se pueda agregar, buscar y borrar guardando en localStorage."},{"id":"seed2-6","title":"Panel con tarjetas","category":"HTML/Sistema de gestión","content":"Haz un panel simple con 4 tarjetas de resumen arriba y una tabla de datos abajo."},{"id":"seed2-7","title":"Agenda de citas simple","category":"HTML/Sistema de gestión","content":"Crea una agenda básica para anotar nombre, fecha y hora de citas guardadas en localStorage."},{"id":"seed2-8","title":"Lista de tareas","category":"HTML/Aplicación","content":"Haz una app sencilla de tareas: escribir tarea, marcar como hecha y borrar, guardando en localStorage."},{"id":"seed2-9","title":"Calculadora / conversor","category":"HTML/Aplicación","content":"Crea una herramienta simple para calcular o convertir [UNIDAD] mostrando el resultado al instante."},{"id":"seed2-10","title":"Juego simple en canvas","category":"HTML/Aplicación","content":"Haz un juego corto y divertido en un solo index.html usando canvas y teclas de flecha."},{"id":"seed2-11","title":"Menú de navegación adaptable","category":"HTML/Estructura","content":"Crea una barra de navegación fija con logo a la izquierda, enlaces a la derecha y menú hamburguesa en móvil."},{"id":"seed2-12","title":"Sección Hero principal","category":"HTML/Estructura","content":"Diseña una portada (Hero) para [WEB] con título grande, subtítulo corto, dos botones e imagen o ilustración al lado."},{"id":"seed2-13","title":"Pie de página (Footer)","category":"HTML/Estructura","content":"Crea un footer limpio con 3 columnas (empresa, enlaces, contacto), iconos de redes y copyright."},{"id":"seed2-14","title":"Portafolio personal","category":"HTML/Estructura","content":"Haz una página de portafolio web con sección Sobre mí, 6 tarjetas de proyectos y formulario de contacto."},{"id":"seed2-15","title":"Tabla de precios (3 planes)","category":"HTML/Publicitario","content":"Crea una sección de precios con 3 planes (Básico, Pro, Empresa), destacando el plan recomendado y botón de elegir."},{"id":"seed2-16","title":"Página de restaurante o negocio","category":"HTML/Publicitario","content":"Diseña una web para [NEGOCIO] con portada, menú o servicios en tarjetas, horarios, mapa/dirección y botón de WhatsApp."},{"id":"seed2-17","title":"Modo claro y oscuro (CSS)","category":"CSS/Diseño","content":"Agrega un botón para cambiar entre modo claro y oscuro usando variables CSS y guardando la preferencia en localStorage."},{"id":"seed2-18","title":"Tarjetas modernas con hover","category":"CSS/Diseño","content":"Mejora el CSS de estas tarjetas con bordes suaves, sombra sutil y un efecto elegante al pasar el mouse."},{"id":"seed2-19","title":"Hacer página adaptable a móvil","category":"CSS/Diseño","content":"Revisa este CSS y agrega media queries para que se vea ordenado y legible en celulares y tablets."},{"id":"seed2-20","title":"Galería de imágenes en Grid","category":"CSS/Diseño","content":"Crea una galería de fotos responsiva con CSS Grid que ajuste las columnas automáticamente y abra la imagen en grande al hacer clic."},{"id":"seed2-21","title":"Formulario de contacto con validación","category":"JavaScript/Lógica","content":"Crea un formulario (nombre, correo, mensaje) que valide los campos en JavaScript y muestre un aviso claro al enviar."},{"id":"seed2-22","title":"Buscador y filtro en vivo","category":"JavaScript/Lógica","content":"Agrega un buscador en JavaScript que filtre las tarjetas o filas de la página al instante mientras el usuario escribe."},{"id":"seed2-23","title":"Preguntas frecuentes (Acordeón)","category":"JavaScript/Lógica","content":"Haz una sección de preguntas frecuentes (FAQ) donde al hacer clic en cada pregunta se abra o cierre su respuesta."},{"id":"seed2-24","title":"Tienda simple con carrito","category":"HTML/Aplicación","content":"Crea un catálogo de productos en tarjetas con botón Agregar al carrito, contador de artículos y total a pagar."}];

    const AgentsKit = {
      async init() {
        const render = () => this.render();
        $id('agent-os').addEventListener('change', render);
        $id('agent-which').addEventListener('change', render);
        $id('agent-skill-select').addEventListener('change', render);
        $id('btn-toggle-term').addEventListener('click', () => Term.toggle());
        $id('term-expand').addEventListener('click', () => Term.expandToggle());
        $id('term-close').addEventListener('click', () => Term.toggle(false));
        $id('term-connect').addEventListener('click', () => Term.connect());
        $id('btn-link-folder').addEventListener('click', () => Sync.link());
        $id('agent-close').addEventListener('click', () => $id('agent-ui').classList.add('hidden'));
        $id('agent-go').addEventListener('click', () => { $id('agent-frame').src = $id('agent-url').value.trim(); });
        window.addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === '`') { e.preventDefault(); Term.toggle(); } });
        const ua = navigator.userAgent;
        $id('agent-os').value = /Mac/i.test(ua) ? 'mac' : /Linux/i.test(ua) ? 'lin' : 'win';
        this.render();
        await this.mergePrompts();
        $id('term-check-tools').addEventListener('click', () => {
          const os = $id('agent-os').value;
          const cmd = os === 'win'
            ? 'foreach ($c in "node","npm","python","git","ollama") { $f=Get-Command $c -ErrorAction SilentlyContinue; Write-Output "$c : $(if($f){"OK"}else{"NO"})" }'
            : 'for c in node npm python3 git ollama; do command -v $c >/dev/null && echo "$c : OK" || echo "$c : NO"; done';
          Term.run(cmd);
        });
        $id('term-install-git').addEventListener('click', () => {
          const os = $id('agent-os').value;
          Term.run(os === 'win' ? 'winget install Git.Git' : os === 'mac' ? 'brew install git' : 'sudo apt install -y git');
        });
        $id('term-clear').addEventListener('click', () => { if (Term.term) Term.term.clear(); });
        const urlTok = new URLSearchParams(window.location.search).get('token') || window.__FRONTIDE_TOKEN__ || '';
        if (urlTok) {
          Term.permitted = true;
          sessionStorage.setItem('frontide_term_ok', '1');
          $id('term-token').value = urlTok;
          Term.toggle(true);
          setTimeout(() => Term.connect(), 150);
        }
      },
      cmdRow(label, cmd) {
        const d = document.createElement('div');
        d.className = 'rounded bg-[#1e1e1e] border border-[#3e3e42] p-2 space-y-1.5';
        d.innerHTML = `<div class="text-[10px] text-sky-400">${Utils.escapeHtml(label)}</div><code class="block text-[11px] font-mono bg-[#252526] p-1.5 rounded border border-[#333] break-all selectable">${Utils.escapeHtml(cmd)}</code><div class="flex gap-1"><button class="c flex-1 py-1 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-[11px]">Copiar</button><button class="r flex-1 py-1 rounded bg-[#007acc] hover:bg-[#0062a3] text-white text-[11px]">Ejecutar en terminal</button></div>`;
        d.querySelector('.c').onclick = () => Utils.copyToClipboard(cmd, 'Comando copiado');
        d.querySelector('.r').onclick = () => Term.run(cmd);
        return d;
      },
      syncSkillSelect() {
        const sel = $id('agent-skill-select');
        if (!sel || typeof SkillsLibrary === 'undefined') return;
        const prev = sel.value;
        sel.innerHTML = '<option value="">(Sin skill seleccionada)</option>';
        SkillsLibrary.skills.forEach(s => {
          const opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = 'Skill: ' + s.name;
          sel.appendChild(opt);
        });
        if (prev && SkillsLibrary.skills.some(s => s.id === prev)) sel.value = prev;
      },
      render() {
        this.syncSkillSelect();
        const agentKey = $id('agent-which').value;
        const a = AGENTS[agentKey], os = $id('agent-os').value, box = $id('agents-body');
        box.innerHTML = '';
        const h = (t) => { const e = document.createElement('div'); e.className = 'text-[11px] font-semibold uppercase tracking-wider text-[#bbbbbb] pt-1'; e.textContent = t; box.appendChild(e); };
        const info = document.createElement('div');
        info.className = 'text-[11px] text-[#aaaaaa] leading-relaxed';
        info.innerHTML = Utils.escapeHtml(a.note) + ` <a class="text-sky-400 underline" target="_blank" rel="noopener" href="${a.docs}">Guía oficial</a>`;
        box.appendChild(info);
        if (a.downloadUrl) {
          const dl = document.createElement('a');
          dl.href = a.downloadUrl;
          dl.target = '_blank';
          dl.rel = 'noopener';
          dl.className = 'block w-full text-center py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium';
          dl.textContent = 'Descargar ' + a.name + ' (Web oficial)';
          box.appendChild(dl);
        }
        const skillId = $id('agent-skill-select').value;
        const skill = skillId && typeof SkillsLibrary !== 'undefined' ? SkillsLibrary.skills.find(s => s.id === skillId) : null;
        if (skill) {
          h('Trabajar con skill: ' + skill.name);
          const slug = SkillsLibrary.slugify(skill.name);
          const path = `skills/${slug}/SKILL.md`;
          const instr = `Lee y sigue las instrucciones de ${path}`;
          const cmd = agentKey === 'ollama'
            ? (os === 'win' ? `Get-Content "${path}" -Raw | ollama run llama3.2` : `cat "${path}" | ollama run llama3.2`)
            : (agentKey === 'oc' ? `opencode run "${instr}"` : `copilot -p "${instr}"`);
          const card = document.createElement('div');
          card.className = 'rounded bg-[#1e1e1e] border border-emerald-700/60 p-2 space-y-1.5';
          card.innerHTML = `<div class="text-[10px] text-emerald-400">Guarda ${Utils.escapeHtml(path)} y ejecuta con ${Utils.escapeHtml(a.name)}</div><code class="block text-[11px] font-mono bg-[#252526] p-1.5 rounded border border-[#333] break-all selectable">${Utils.escapeHtml(cmd)}</code><div class="flex gap-1"><button class="sk-run flex-1 py-1 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-medium">Ejecutar con skill</button><button class="sk-instr px-2 py-1 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-[11px]" title="Copiar instrucción para pegar en el chat">Copiar texto</button></div>`;
          card.querySelector('.sk-run').onclick = async () => {
            await SkillsLibrary.saveToProject(skill);
            if (Term.connected()) Term.run(cmd);
            else Utils.copyToClipboard(cmd, 'Skill guardada y comando copiado. Conecta la terminal y pégalo');
          };
          card.querySelector('.sk-instr').onclick = async () => {
            await SkillsLibrary.saveToProject(skill);
            Utils.copyToClipboard(instr, 'Instrucción copiada');
          };
          box.appendChild(card);
        }
        h('1. Instalar localmente'); a.install[os].forEach(([l, c]) => box.appendChild(this.cmdRow(l, c)));
        h('2. Usar'); a.run.forEach(([l, c]) => box.appendChild(this.cmdRow(l, c)));
        if (a.ui) {
          h('3. Ver la interfaz aquí');
          const b = document.createElement('button');
          b.className = 'w-full py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium';
          b.textContent = 'Abrir panel de la interfaz';
          b.onclick = () => { $id('agent-ui').classList.remove('hidden'); $id('agent-frame').src = $id('agent-url').value.trim(); };
          box.appendChild(b);
        }
      },
      async mergePrompts() {
        const byId = new Map(PromptLibrary.prompts.map(p => [p.id, p]));
        const allSeeds = [...PromptLibrary.seedPrompts, ...EXTRA_PROMPTS];
        for (const p of allSeeds) {
          const existing = byId.get(p.id);
          if (!existing || (existing.content && existing.content.length > 160)) {
            await StorageDB.put('prompts', p);
          }
        }
        PromptLibrary.prompts = await StorageDB.getAll('prompts');
        PromptLibrary.render();
      }
    };

    // ----------------------------------------------------------------------------
    // FRAMEWORKS DE BACKEND (INSTALAR, EJECUTAR Y USAR EN EL PROYECTO)
    // ----------------------------------------------------------------------------
    const BACKEND_FRAMEWORKS = {
      express: {
        name: 'Express (Node.js)',
        lang: 'JavaScript / Node.js',
        docs: 'https://expressjs.com/',
        desc: 'Framework minimalista y el más usado para crear APIs y servidores web con Node.js.',
        note: 'Express no incluye CORS por defecto: instala `cors` y úsalo para que tu frontend pueda llamar la API.',
        install: {
          win: [['Crear carpeta', 'mkdir mi-api'], ['Entrar', 'cd mi-api'], ['Inicializar proyecto', 'npm init -y'], ['Instalar Express + CORS', 'npm install express cors']],
          mac: [['Crear carpeta', 'mkdir mi-api'], ['Entrar', 'cd mi-api'], ['Inicializar proyecto', 'npm init -y'], ['Instalar Express + CORS', 'npm install express cors']],
          lin: [['Crear carpeta', 'mkdir mi-api'], ['Entrar', 'cd mi-api'], ['Inicializar proyecto', 'npm init -y'], ['Instalar Express + CORS', 'npm install express cors']]
        },
        run: [['Ejecutar servidor', 'node server.js'], ['Recarga automática (nodemon)', 'npx nodemon server.js']],
        use: [
          ['server.js', `const express = require('express');
const cors = require('cors');
const app = express();
app.use(cors());
app.use(express.json());
app.get('/api/hola', (req, res) => res.json({ ok: true, msg: 'Hola' }));
app.listen(3000, () => console.log('http://localhost:3000'));`],
          ['Consumir desde el frontend', `fetch('http://localhost:3000/api/hola').then(r => r.json()).then(console.log);`]
        ]
      },
      nest: {
        name: 'NestJS',
        lang: 'TypeScript / Node.js',
        docs: 'https://docs.nestjs.com/',
        desc: 'Framework estructurado y escalable para Node.js, con inyección de dependencias y arquitectura modular.',
        note: 'Activa CORS en src/main.ts para permitir llamadas desde tu frontend.',
        install: {
          win: [['Instalar CLI', 'npm install -g @nestjs/cli'], ['Crear proyecto', 'nest new mi-api'], ['Entrar', 'cd mi-api']],
          mac: [['Instalar CLI', 'npm install -g @nestjs/cli'], ['Crear proyecto', 'nest new mi-api'], ['Entrar', 'cd mi-api']],
          lin: [['Instalar CLI', 'sudo npm install -g @nestjs/cli'], ['Crear proyecto', 'nest new mi-api'], ['Entrar', 'cd mi-api']]
        },
        run: [['Modo desarrollo', 'npm run start:dev'], ['Modo producción', 'npm run start:prod']],
        use: [
          ['Controlador (src/app.controller.ts)', `import { Controller, Get } from '@nestjs/common';

@Controller('api')
export class AppController {
  @Get('hola')
  hola() { return { ok: true, msg: 'Hola' }; }
}`],
          ['Habilitar CORS (src/main.ts)', `app.enableCors();`],
          ['Consumir desde el frontend', `fetch('http://localhost:3000/api/hola').then(r => r.json()).then(console.log);`]
        ]
      },
      fastapi: {
        name: 'FastAPI',
        lang: 'Python',
        docs: 'https://fastapi.tiangolo.com/',
        desc: 'Framework moderno y rápido para APIs en Python, con validación automática y documentación interactiva.',
        note: 'Añade CORSMiddleware para permitir peticiones desde tu frontend.',
        install: {
          win: [['Entorno virtual', 'python -m venv venv'], ['Activar', 'venv\\Scripts\\activate'], ['Instalar', 'pip install fastapi uvicorn']],
          mac: [['Entorno virtual', 'python3 -m venv venv'], ['Activar', 'source venv/bin/activate'], ['Instalar', 'pip install fastapi uvicorn']],
          lin: [['Entorno virtual', 'python3 -m venv venv'], ['Activar', 'source venv/bin/activate'], ['Instalar', 'pip install fastapi uvicorn']]
        },
        run: [['Servidor con recarga', 'uvicorn main:app --reload'], ['Documentación interactiva', 'abre http://localhost:8000/docs']],
        use: [
          ['main.py', `from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=['*'], allow_methods=['*'], allow_headers=['*'])

@app.get('/api/hola')
def hola():
    return {'ok': True, 'msg': 'Hola'}`],
          ['Consumir desde el frontend', `fetch('http://localhost:8000/api/hola').then(r => r.json()).then(console.log);`]
        ]
      },
      django: {
        name: 'Django',
        lang: 'Python',
        docs: 'https://www.djangoproject.com/',
        desc: 'Framework completo de Python con ORM, panel de administración y todo lo necesario para apps web.',
        note: 'Para CORS instala `django-cors-headers` y añádelo en INSTALLED_APPS y MIDDLEWARE.',
        install: {
          win: [['Instalar', 'pip install django'], ['Crear proyecto', 'django-admin startproject mi_api'], ['Entrar', 'cd mi_api'], ['Crear app', 'python manage.py startapp core']],
          mac: [['Instalar', 'pip3 install django'], ['Crear proyecto', 'django-admin startproject mi_api'], ['Entrar', 'cd mi_api'], ['Crear app', 'python3 manage.py startapp core']],
          lin: [['Instalar', 'pip3 install django'], ['Crear proyecto', 'django-admin startproject mi_api'], ['Entrar', 'cd mi_api'], ['Crear app', 'python3 manage.py startapp core']]
        },
        run: [['Migrar base de datos', 'python manage.py migrate'], ['Servidor de desarrollo', 'python manage.py runserver']],
        use: [
          ['Vista (core/views.py)', `from django.http import JsonResponse

def hola(request):
    return JsonResponse({'ok': True, 'msg': 'Hola'})`],
          ['Ruta (mi_api/urls.py)', `from django.urls import path
from core.views import hola

urlpatterns = [path('api/hola', hola)]`],
          ['CORS (instalar)', `pip install django-cors-headers`]
        ]
      },
      flask: {
        name: 'Flask',
        lang: 'Python',
        docs: 'https://flask.palletsprojects.com/',
        desc: 'Microframework ligero y flexible de Python, ideal para APIs y proyectos pequeños o medianos.',
        note: 'Usa Flask-CORS para permitir llamadas desde el navegador.',
        install: {
          win: [['Instalar', 'pip install flask flask-cors']],
          mac: [['Instalar', 'pip3 install flask flask-cors']],
          lin: [['Instalar', 'pip3 install flask flask-cors']]
        },
        run: [['Servidor con debug', 'flask --app app run --debug']],
        use: [
          ['app.py', `from flask import Flask, jsonify
from flask_cors import CORS

app = Flask(__name__)
CORS(app)

@app.get('/api/hola')
def hola():
    return jsonify(ok=True, msg='Hola')`],
          ['Consumir desde el frontend', `fetch('http://localhost:5000/api/hola').then(r => r.json()).then(console.log);`]
        ]
      },
      laravel: {
        name: 'Laravel',
        lang: 'PHP',
        docs: 'https://laravel.com/docs',
        desc: 'Framework PHP elegante y completo, con rutas, ORM Eloquent, autenticación y mucho más.',
        note: 'Requiere PHP y Composer instalados. Configura CORS en config/cors.php.',
        install: {
          win: [['Instalar Composer', 'descarga Composer desde getcomposer.org'], ['Crear proyecto', 'composer create-project laravel/laravel mi-api'], ['Entrar', 'cd mi-api']],
          mac: [['Instalar Composer', 'brew install composer'], ['Crear proyecto', 'composer create-project laravel/laravel mi-api'], ['Entrar', 'cd mi-api']],
          lin: [['Instalar Composer', 'sudo apt install composer'], ['Crear proyecto', 'composer create-project laravel/laravel mi-api'], ['Entrar', 'cd mi-api']]
        },
        run: [['Servidor de desarrollo', 'php artisan serve']],
        use: [
          ['Ruta (routes/api.php)', `use Illuminate\\Support\\Facades\\Route;

Route::get('/hola', fn() => response()->json(['ok' => true, 'msg' => 'Hola']));`],
          ['CORS (config/cors.php)', `paths => ['api/*'], allowed_origins => ['*']`],
          ['Consumir desde el frontend', `fetch('http://localhost:8000/api/hola').then(r => r.json()).then(console.log);`]
        ]
      },
      spring: {
        name: 'Spring Boot',
        lang: 'Java',
        docs: 'https://spring.io/projects/spring-boot',
        desc: 'Framework Java para aplicaciones empresariales y APIs robustas, con enorme ecosistema.',
        note: 'Requiere Java 17 o superior. Puedes generar el proyecto en start.spring.io.',
        install: {
          win: [['Generar proyecto', 'abre https://start.spring.io'], ['Descargar', 'descomprime el .zip en tu carpeta']],
          mac: [['Generar proyecto', 'abre https://start.spring.io'], ['Descargar', 'unzip demo.zip']],
          lin: [['Generar proyecto', 'abre https://start.spring.io'], ['Descargar', 'unzip demo.zip']]
        },
        run: [['Ejecutar (Windows)', '.\\mvnw spring-boot:run'], ['Ejecutar (mac/Linux)', './mvnw spring-boot:run']],
        use: [
          ['Controlador', `@RestController
@RequestMapping("/api")
public class HolaController {
  @GetMapping("/hola")
  public Map<String, Object> hola() {
    return Map.of("ok", true, "msg", "Hola");
  }
}`],
          ['CORS', `@CrossOrigin(origins = "*")`]
        ]
      },
      dotnet: {
        name: 'ASP.NET Core',
        lang: 'C# / .NET',
        docs: 'https://learn.microsoft.com/aspnet/core',
        desc: 'Framework de Microsoft para APIs y apps web de alto rendimiento con C#.',
        note: 'Requiere el SDK de .NET instalado (dotnet.microsoft.com).',
        install: {
          win: [['Instalar SDK', 'descarga .NET SDK desde dotnet.microsoft.com'], ['Crear API', 'dotnet new webapi -n MiApi'], ['Entrar', 'cd MiApi']],
          mac: [['Instalar SDK', 'brew install --cask dotnet-sdk'], ['Crear API', 'dotnet new webapi -n MiApi'], ['Entrar', 'cd MiApi']],
          lin: [['Instalar SDK', 'sudo apt install dotnet-sdk-8.0'], ['Crear API', 'dotnet new webapi -n MiApi'], ['Entrar', 'cd MiApi']]
        },
        run: [['Ejecutar', 'dotnet run']],
        use: [
          ['Endpoint (Program.cs, Minimal API)', `app.MapGet("/api/hola", () => new { ok = true, msg = "Hola" });`],
          ['CORS (Program.cs)', `builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod()));
app.UseCors();`]
        ]
      },
      gin: {
        name: 'Go (Gin)',
        lang: 'Go',
        docs: 'https://gin-gonic.com/docs/',
        desc: 'Framework web rápido y ligero para Go, ideal para APIs de alto rendimiento.',
        note: 'Requiere Go instalado. Gin no trae CORS: añade el middleware de gin-contrib/cors si lo necesitas.',
        install: {
          win: [['Iniciar módulo', 'go mod init mi-api'], ['Instalar Gin', 'go get github.com/gin-gonic/gin']],
          mac: [['Iniciar módulo', 'go mod init mi-api'], ['Instalar Gin', 'go get github.com/gin-gonic/gin']],
          lin: [['Iniciar módulo', 'go mod init mi-api'], ['Instalar Gin', 'go get github.com/gin-gonic/gin']]
        },
        run: [['Ejecutar', 'go run main.go']],
        use: [
          ['main.go', `package main

import "github.com/gin-gonic/gin"

func main() {
  r := gin.Default()
  r.GET("/api/hola", func(c *gin.Context) {
    c.JSON(200, gin.H{"ok": true, "msg": "Hola"})
  })
  r.Run(":8080")
}`],
          ['Consumir desde el frontend', `fetch('http://localhost:8080/api/hola').then(r => r.json()).then(console.log);`]
        ]
      },
      rails: {
        name: 'Ruby on Rails',
        lang: 'Ruby',
        docs: 'https://guides.rubyonrails.org/',
        desc: 'Framework Ruby con convención sobre configuración, ideal para APIs y apps completas.',
        note: 'Requiere Ruby y Rails. Para CORS usa la gema rack-cors en config/initializers/cors.rb.',
        install: {
          win: [['Instalar Rails', 'gem install rails'], ['Crear API', 'rails new mi-api --api'], ['Entrar', 'cd mi-api']],
          mac: [['Instalar Rails', 'gem install rails'], ['Crear API', 'rails new mi-api --api'], ['Entrar', 'cd mi-api']],
          lin: [['Instalar Rails', 'gem install rails'], ['Crear API', 'rails new mi-api --api'], ['Entrar', 'cd mi-api']]
        },
        run: [['Servidor', 'rails server']],
        use: [
          ['Ruta (config/routes.rb)', `Rails.application.routes.draw do
  get '/api/hola', to: proc { [200, {'Content-Type'=>'application/json'}, ['{"ok":true,"msg":"Hola"}']] }
end`],
          ['CORS', `gem 'rack-cors' + config/initializers/cors.rb`],
          ['Consumir desde el frontend', `fetch('http://localhost:3000/api/hola').then(r => r.json()).then(console.log);`]
        ]
      }
    };

    const BackendKit = {
      init() {
        const sel = $id('backend-which');
        if (!sel) return;
        sel.innerHTML = '';
        Object.entries(BACKEND_FRAMEWORKS).forEach(([key, f]) => {
          const opt = document.createElement('option');
          opt.value = key;
          opt.textContent = f.name;
          sel.appendChild(opt);
        });
        const ua = navigator.userAgent;
        $id('backend-os').value = /Mac/i.test(ua) ? 'mac' : /Linux/i.test(ua) ? 'lin' : 'win';
        sel.addEventListener('change', () => this.render());
        $id('backend-os').addEventListener('change', () => this.render());
        this.render();
      },
      codeRow(label, code) {
        const d = document.createElement('div');
        d.className = 'rounded bg-[#1e1e1e] border border-[#3e3e42] p-2 space-y-1.5';
        d.innerHTML = `<div class="text-[10px] text-violet-400">${Utils.escapeHtml(label)}</div><pre class="text-[10px] font-mono bg-[#252526] p-1.5 rounded border border-[#333] whitespace-pre-wrap break-words selectable text-[#d4d4d4]">${Utils.escapeHtml(code)}</pre><button class="c w-full py-1 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-[11px]">Copiar</button>`;
        d.querySelector('.c').onclick = () => Utils.copyToClipboard(code, 'Código copiado');
        return d;
      },
      render() {
        const key = $id('backend-which').value;
        const f = BACKEND_FRAMEWORKS[key];
        const os = $id('backend-os').value;
        const box = $id('backend-body');
        if (!f || !box) return;
        box.innerHTML = '';
        const h = (t) => { const e = document.createElement('div'); e.className = 'text-[11px] font-semibold uppercase tracking-wider text-[#bbbbbb] pt-1'; e.textContent = t; box.appendChild(e); };
        const info = document.createElement('div');
        info.className = 'text-[11px] text-[#aaaaaa] leading-relaxed';
        info.innerHTML = `<span class="text-[10px] text-violet-400">${Utils.escapeHtml(f.lang)}</span><br>${Utils.escapeHtml(f.desc)} <a class="text-sky-400 underline" target="_blank" rel="noopener" href="${f.docs}">Documentación oficial</a>`;
        box.appendChild(info);
        if (f.note) { const n = document.createElement('p'); n.className = 'text-[10px] text-amber-300/90 leading-relaxed'; n.textContent = f.note; box.appendChild(n); }
        h('1. Instalar');
        f.install[os].forEach(([l, c]) => box.appendChild(AgentsKit.cmdRow(l, c)));
        h('2. Crear / ejecutar');
        f.run.forEach(([l, c]) => box.appendChild(AgentsKit.cmdRow(l, c)));
        if (f.use && f.use.length) {
          h('3. Usarlo en tu proyecto');
          f.use.forEach(([l, c]) => box.appendChild(this.codeRow(l, c)));
        }
      }
    };

    // ----------------------------------------------------------------------------
    // FRAMEWORKS DE DISEÑO (CSS Y COMPONENTES PARA EL FRONTEND)
    // ----------------------------------------------------------------------------
    const DESIGN_FRAMEWORKS = {
      tailwind: {
        name: 'Tailwind CSS',
        type: 'Utility-first CSS',
        docs: 'https://tailwindcss.com/docs',
        desc: 'Construye interfaces con clases pequeñas y componibles directamente en el HTML.',
        cdn: '<script src="https://cdn.tailwindcss.com"></script>',
        install: [['Proyecto con npm', 'npm install -D tailwindcss'], ['Crear configuración', 'npx tailwindcss init']],
        use: ['Agregar un enlace CDN en una página HTML', 'https://cdn.tailwindcss.com'],
        example: `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Ejemplo Tailwind</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
  <main class="max-w-md w-full rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-xl">
    <span class="text-sm text-sky-400">FrontIDE + Tailwind</span>
    <h1 class="mt-2 text-3xl font-bold">Diseño listo para adaptar</h1>
    <p class="mt-3 text-slate-300">Una tarjeta responsiva creada con clases de utilidad.</p>
    <button class="mt-5 rounded-lg bg-sky-500 px-4 py-2 font-semibold hover:bg-sky-400">Comenzar</button>
  </main>
</body>
</html>`
      },
      bootstrap: {
        name: 'Bootstrap',
        type: 'Framework CSS y componentes',
        docs: 'https://getbootstrap.com/docs/',
        desc: 'Sistema maduro con grid, componentes responsivos y utilidades listas para usar.',
        cdn: '<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet">',
        install: [['Instalar con npm', 'npm install bootstrap'], ['Importar los estilos', 'import "bootstrap/dist/css/bootstrap.min.css";']],
        use: ['Agregar el CSS por CDN', 'https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css'],
        example: `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Ejemplo Bootstrap</title>
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet">
</head>
<body class="bg-dark text-white min-vh-100 d-flex align-items-center">
  <main class="container">
    <div class="card border-0 shadow-lg p-4 text-dark mx-auto" style="max-width: 420px">
      <span class="text-primary">FrontIDE + Bootstrap</span>
      <h1 class="h2 mt-2">Componentes rápidos</h1>
      <p class="text-secondary">Grid, tarjetas y utilidades con una integración sencilla.</p>
      <button class="btn btn-primary">Comenzar</button>
    </div>
  </main>
</body>
</html>`
      },
      bulma: {
        name: 'Bulma',
        type: 'Framework CSS modular',
        docs: 'https://bulma.io/documentation/',
        desc: 'Framework CSS moderno basado en Flexbox, con una sintaxis clara y sin JavaScript.',
        cdn: '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bulma@1.0.2/css/bulma.min.css">',
        install: [['Instalar con npm', 'npm install bulma']],
        use: ['Agregar el CSS por CDN', 'https://cdn.jsdelivr.net/npm/bulma@1.0.2/css/bulma.min.css'],
        example: `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Ejemplo Bulma</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bulma@1.0.2/css/bulma.min.css">
</head>
<body>
  <section class="hero is-fullheight is-dark">
    <div class="hero-body">
      <div class="box" style="max-width: 420px">
        <p class="has-text-primary">FrontIDE + Bulma</p>
        <h1 class="title mt-2">Un diseño limpio</h1>
        <p class="subtitle">Flexbox, componentes y clases semánticas.</p>
        <button class="button is-primary">Comenzar</button>
      </div>
    </div>
  </section>
</body>
</html>`
      },
      daisy: {
        name: 'daisyUI',
        type: 'Componentes para Tailwind',
        docs: 'https://daisyui.com/docs/',
        desc: 'Añade componentes visuales a Tailwind CSS con temas personalizables.',
        cdn: '<link href="https://cdn.jsdelivr.net/npm/daisyui@4.12.23/dist/full.min.css" rel="stylesheet">',
        install: [['Instalar con npm', 'npm install -D daisyui'], ['Añadir al plugin', 'plugins: [require("daisyui")]']],
        use: ['Usar junto con Tailwind', 'class="btn btn-primary"'],
        example: `<!DOCTYPE html>
<html lang="es" data-theme="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Ejemplo daisyUI</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link href="https://cdn.jsdelivr.net/npm/daisyui@4.12.23/dist/full.min.css" rel="stylesheet">
</head>
<body class="min-h-screen grid place-items-center bg-base-200 p-6">
  <article class="card w-full max-w-md bg-base-100 shadow-xl">
    <div class="card-body">
      <h1 class="card-title">FrontIDE + daisyUI</h1>
      <p>Componentes listos con temas y Tailwind CSS.</p>
      <div class="card-actions justify-end"><button class="btn btn-primary">Comenzar</button></div>
    </div>
  </article>
</body>
</html>`
      },
      pico: {
        name: 'Pico CSS',
        type: 'CSS semántico minimalista',
        docs: 'https://picocss.com/docs',
        desc: 'Estiliza elementos HTML semánticos sin clases obligatorias ni configuración compleja.',
        cdn: '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css">',
        install: [['Instalar con npm', 'npm install @picocss/pico']],
        use: ['Agregar el CSS por CDN', 'https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css'],
        example: `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Ejemplo Pico CSS</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css">
</head>
<body>
  <main class="container">
    <article>
      <h1>FrontIDE + Pico CSS</h1>
      <p>Estilos elegantes para HTML semántico sin clases adicionales.</p>
      <button>Comenzar</button>
    </article>
  </main>
</body>
</html>`
      },
      foundation: {
        name: 'Foundation',
        type: 'Framework responsive',
        docs: 'https://get.foundation/sites/docs/',
        desc: 'Framework responsive avanzado para aplicaciones y sitios con un amplio conjunto de componentes.',
        cdn: '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/foundation-sites@6.8.1/dist/css/foundation.min.css">',
        install: [['Instalar con npm', 'npm install foundation-sites']],
        use: ['Agregar el CSS por CDN', 'https://cdn.jsdelivr.net/npm/foundation-sites@6.8.1/dist/css/foundation.min.css'],
        example: `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Ejemplo Foundation</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/foundation-sites@6.8.1/dist/css/foundation.min.css">
</head>
<body class="grid-container">
  <main class="grid-x align-center-middle" style="min-height: 100vh">
    <article class="cell medium-6 callout secondary">
      <span class="label primary">FrontIDE</span>
      <h1>Foundation</h1>
      <p>Una interfaz adaptable construida con el sistema de grid responsive.</p>
      <button class="button primary">Comenzar</button>
    </article>
  </main>
</body>
</html>`
      }
    };

    const DesignKit = {
      init() {
        const sel = $id('design-which');
        if (!sel) return;
        Object.entries(DESIGN_FRAMEWORKS).forEach(([key, framework]) => {
          const option = document.createElement('option');
          option.value = key;
          option.textContent = framework.name;
          sel.appendChild(option);
        });
        sel.addEventListener('change', () => this.render());
        this.render();
      },
      render() {
        const framework = DESIGN_FRAMEWORKS[$id('design-which').value];
        const box = $id('design-body');
        if (!framework || !box) return;
        box.innerHTML = '';
        const heading = (text) => {
          const el = document.createElement('div');
          el.className = 'text-[11px] font-semibold uppercase tracking-wider text-[#bbbbbb] pt-1';
          el.textContent = text;
          box.appendChild(el);
        };
        const info = document.createElement('div');
        info.className = 'text-[11px] text-[#aaaaaa] leading-relaxed';
        info.innerHTML = `<span class="text-[10px] text-pink-400">${Utils.escapeHtml(framework.type)}</span><br>${Utils.escapeHtml(framework.desc)} <a class="text-sky-400 underline" target="_blank" rel="noopener" href="${framework.docs}">Documentación oficial</a>`;
        box.appendChild(info);
        heading('1. Instalar');
        framework.install.forEach(([label, command]) => box.appendChild(AgentsKit.cmdRow(label, command)));
        heading('2. Integrar');
        framework.use.forEach(([label, code]) => box.appendChild(BackendKit.codeRow(label, code)));
        heading('3. Página de ejemplo');
        const example = document.createElement('div');
        example.className = 'rounded bg-[#1e1e1e] border border-[#3e3e42] p-2 space-y-1.5';
        example.innerHTML = `<div class="text-[10px] text-pink-400">Crear archivo HTML con el diseño aplicado</div><code class="block text-[11px] font-mono bg-[#252526] p-1.5 rounded border border-[#333] break-all selectable">ejemplos/${Utils.escapeHtml($id('design-which').value)}.html</code><button class="w-full py-1.5 rounded bg-pink-700 hover:bg-pink-600 text-white text-[11px] font-medium">Crear en el proyecto</button>`;
        example.querySelector('button').onclick = () => {
          const path = `ejemplos/${$id('design-which').value}.html`;
          FileSystemManager.createFile(path, framework.example);
        };
        box.appendChild(example);
      }
    };

    // ----------------------------------------------------------------------------
    // CONECTAR CON GITHUB (LOGIN + REPOSITORIO + PUSH)
    // ----------------------------------------------------------------------------
    const GitHubKit = {
      init() {
        const btn = $id('btn-github');
        if (btn) btn.addEventListener('click', () => this.open());
      },
      osCmd() {
        const ua = navigator.userAgent;
        return /Mac/i.test(ua) ? 'brew install gh' : /Linux/i.test(ua) ? 'sudo apt install -y gh' : 'winget install GitHub.cli';
      },
      open() {
        const body = `
          <p class="text-[11px] text-[#aaaaaa] leading-relaxed">Conecta este proyecto con GitHub para guardar y subir tu código. Los comandos se ejecutan en el <strong>Terminal</strong>, así que conéctalo primero al puente local (botón Terminal).</p>
          <div id="gh-status" class="text-[11px] text-[#cccccc] bg-[#1e1e1e] border border-[#3e3e42] rounded p-2">Estado: sin comprobar.</div>
          <div class="flex gap-2">
            <button id="gh-check" class="flex-1 py-1.5 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-xs">Comprobar estado</button>
            <a href="https://github.com" target="_blank" rel="noopener" class="flex-1 text-center py-1.5 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-xs">Abrir GitHub</a>
          </div>
          <div class="space-y-1.5">
            <div class="text-[11px] font-semibold uppercase tracking-wider text-[#bbbbbb]">1. Iniciar sesión</div>
            <button id="gh-login" class="w-full py-1.5 rounded bg-[#007acc] hover:bg-[#0062a3] text-white text-xs font-medium">Iniciar sesión con GitHub (gh auth login)</button>
            <button id="gh-install" class="w-full py-1.5 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-xs">Instalar GitHub CLI si no lo tienes</button>
          </div>
          <div class="space-y-1.5">
            <div class="text-[11px] font-semibold uppercase tracking-wider text-[#bbbbbb]">2. Conectar repositorio</div>
            <input id="gh-repo" type="text" placeholder="https://github.com/usuario/repo.git" class="w-full px-2 py-1 rounded bg-[#3c3c3c] border border-[#454545] text-xs text-white" />
            <input id="gh-msg" type="text" placeholder="Mensaje del commit (opcional)" class="w-full px-2 py-1 rounded bg-[#3c3c3c] border border-[#454545] text-xs text-white" />
            <button id="gh-connect" class="w-full py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium">Conectar y subir (init + commit + push)</button>
          </div>
          <p class="text-[10px] text-[#858585]">Requiere Git y GitHub CLI instalados. Si ya tenías un remoto, se actualizará la URL.</p>`;
        Modal.open({ title: 'Conectar con GitHub', bodyHtml: body, showCancel: true, confirmText: 'Cerrar', onRender: () => this.bind() });
      },
      bind() {
        const run = (cmd) => {
          if (!Term.connected()) { Utils.toast('Conecta primero el Terminal al puente local', 'warn'); return false; }
          Term.run(cmd); return true;
        };
        const setStatus = (t) => { const el = $id('gh-status'); if (el) el.textContent = t; };
        $id('gh-check').onclick = () => { if (run('gh auth status')) setStatus('Estado: revisa el Terminal (gh auth status).'); };
        $id('gh-login').onclick = () => { if (run('gh auth login')) setStatus('Iniciando sesión: sigue las instrucciones en el Terminal.'); };
        $id('gh-install').onclick = () => { run(this.osCmd()); };
        $id('gh-connect').onclick = () => {
          const repo = $id('gh-repo').value.trim();
          const msg = $id('gh-msg').value.trim() || 'update';
          const repoPart = '[A-Za-z0-9][A-Za-z0-9_.-]*';
          const repoPattern = new RegExp(`^(?:https://github\\.com/${repoPart}/${repoPart}(?:\\.git)?|git@github\\.com:${repoPart}/${repoPart}(?:\\.git)?|ssh://git@github\\.com/${repoPart}/${repoPart}(?:\\.git)?)$`);
          if (!repo) return Utils.toast('Pega la URL del repositorio de GitHub', 'warn');
          if (!repoPattern.test(repo) || repo.split('/').some(part => part === '..' || part === '.')) {
            return Utils.toast('URL inválida. Usa https://github.com/usuario/repositorio(.git) o git@github.com:usuario/repositorio(.git).', 'error');
          }
          if (msg.length > 200 || /[;&|`$\r\n]/.test(msg) || /[\u0000-\u001f\u007f]/.test(msg)) {
            return Utils.toast('El mensaje del commit no puede incluir ;, &, |, `, $, ni saltos de línea (máximo 200 caracteres).', 'error');
          }
          if (!Term.connected()) return Utils.toast('Conecta primero el Terminal al puente local', 'warn');
          const os = $id('agent-os').value;
          const quote = value => Utils.shellQuote(value, os);
          Term.run('git init');
          Term.run('git remote remove origin');
          Term.run(`git remote add origin ${quote(repo)}`);
          Term.run('git add -A');
          Term.run(`git commit -m ${quote(msg)}`);
          Term.run('git push -u origin main');
          setStatus('Subiendo cambios... revisa el Terminal.');
        };
      }
    };

    // ----------------------------------------------------------------------------
    // BASES DE DATOS (INSTALAR, CONECTAR, RESPALDAR Y CREAR ARCHIVOS DE EJEMPLO)
    // ----------------------------------------------------------------------------
    const DATABASES = {
      postgres: {
        name: 'PostgreSQL',
        type: 'Relacional (SQL)',
        docs: 'https://www.postgresql.org/docs/',
        desc: 'Base de datos relacional robusta y de código abierto, muy usada en producción.',
        note: 'En Windows añade la carpeta bin de PostgreSQL al PATH para usar psql y pg_dump.',
        install: {
          win: [['Instalar', 'winget install PostgreSQL.PostgreSQL'], ['Verificar', 'psql --version']],
          mac: [['Instalar', 'brew install postgresql@16'], ['Iniciar servicio', 'brew services start postgresql@16']],
          lin: [['Instalar', 'sudo apt install postgresql postgresql-contrib'], ['Iniciar servicio', 'sudo service postgresql start']]
        },
        run: [['Crear base de datos', 'createdb mi_db'], ['Abrir consola', 'psql -d mi_db']],
        connect: [['Cadena de conexión', 'postgresql://postgres:clave@localhost:5432/mi_db'], ['Consola', 'psql -U postgres -d mi_db']],
        export: [['Respaldo', 'pg_dump -U postgres mi_db > respaldo.sql'], ['Restaurar', 'psql -U postgres mi_db < respaldo.sql']],
        files: [
          { path: 'db/schema.sql', label: 'Esquema SQL', content: `CREATE TABLE usuarios (\n  id SERIAL PRIMARY KEY,\n  nombre VARCHAR(100) NOT NULL,\n  email VARCHAR(150) UNIQUE NOT NULL,\n  creado_en TIMESTAMP DEFAULT NOW()\n);\n\nINSERT INTO usuarios (nombre, email) VALUES ('Ana', 'ana@example.com');` },
          { path: 'db/docker-compose.yml', label: 'Docker Compose', content: `services:\n  postgres:\n    image: postgres:16\n    environment:\n      POSTGRES_PASSWORD: clave\n      POSTGRES_DB: mi_db\n    ports:\n      - "5432:5432"\n    volumes:\n      - pgdata:/var/lib/postgresql/data\nvolumes:\n  pgdata:` }
        ]
      },
      mysql: {
        name: 'MySQL',
        type: 'Relacional (SQL)',
        docs: 'https://dev.mysql.com/doc/',
        desc: 'Base de datos relacional muy popular, rápida y con amplio ecosistema.',
        note: 'Durante la instalación define la contraseña de root. Usa esa clave en la cadena de conexión.',
        install: {
          win: [['Instalar', 'winget install Oracle.MySQL'], ['Verificar', 'mysql --version']],
          mac: [['Instalar', 'brew install mysql'], ['Iniciar servicio', 'brew services start mysql']],
          lin: [['Instalar', 'sudo apt install mysql-server'], ['Iniciar servicio', 'sudo service mysql start']]
        },
        run: [['Abrir consola', 'mysql -u root -p'], ['Crear base de datos', 'CREATE DATABASE mi_db;']],
        connect: [['Cadena de conexión', 'mysql://root:clave@localhost:3306/mi_db'], ['Consola', 'mysql -u root -p mi_db']],
        export: [['Respaldo', 'mysqldump -u root -p mi_db > respaldo.sql'], ['Restaurar', 'mysql -u root -p mi_db < respaldo.sql']],
        files: [
          { path: 'db/schema.sql', label: 'Esquema SQL', content: `CREATE TABLE usuarios (\n  id INT AUTO_INCREMENT PRIMARY KEY,\n  nombre VARCHAR(100) NOT NULL,\n  email VARCHAR(150) UNIQUE NOT NULL,\n  creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n);\n\nINSERT INTO usuarios (nombre, email) VALUES ('Ana', 'ana@example.com');` },
          { path: 'db/docker-compose.yml', label: 'Docker Compose', content: `services:\n  mysql:\n    image: mysql:8\n    environment:\n      MYSQL_ROOT_PASSWORD: clave\n      MYSQL_DATABASE: mi_db\n    ports:\n      - "3306:3306"\n    volumes:\n      - mysqldata:/var/lib/mysql\nvolumes:\n  mysqldata:` }
        ]
      },
      mariadb: {
        name: 'MariaDB',
        type: 'Relacional (SQL)',
        docs: 'https://mariadb.com/kb/en/documentation/',
        desc: 'Fork de MySQL totalmente compatible, open source y muy usado en servidores Linux.',
        note: 'Compatible con MySQL; muchos comandos son idénticos.',
        install: {
          win: [['Instalar', 'winget install MariaDB.Server']],
          mac: [['Instalar', 'brew install mariadb'], ['Iniciar servicio', 'brew services start mariadb']],
          lin: [['Instalar', 'sudo apt install mariadb-server'], ['Iniciar servicio', 'sudo service mariadb start']]
        },
        run: [['Abrir consola', 'mariadb -u root -p']],
        connect: [['Cadena de conexión', 'mysql://root:clave@localhost:3306/mi_db'], ['Consola', 'mariadb -u root -p mi_db']],
        export: [['Respaldo', 'mariadb-dump -u root -p mi_db > respaldo.sql'], ['Restaurar', 'mariadb -u root -p mi_db < respaldo.sql']],
        files: [
          { path: 'db/schema.sql', label: 'Esquema SQL', content: `CREATE TABLE usuarios (\n  id INT AUTO_INCREMENT PRIMARY KEY,\n  nombre VARCHAR(100) NOT NULL,\n  email VARCHAR(150) UNIQUE NOT NULL\n);` }
        ]
      },
      sqlite: {
        name: 'SQLite',
        type: 'Relacional embebida (archivo)',
        docs: 'https://www.sqlite.org/docs.html',
        desc: 'Base de datos en un solo archivo, sin servidor. Ideal para apps locales y prototipos.',
        note: 'No necesita servidor: toda la base de datos vive en un archivo .db o .sqlite.',
        install: {
          win: [['Instalar', 'winget install SQLite.SQLite']],
          mac: [['Instalar', 'brew install sqlite']],
          lin: [['Instalar', 'sudo apt install sqlite3']]
        },
        run: [['Abrir o crear', 'sqlite3 mi.db'], ['Ejecutar script', 'sqlite3 mi.db < db/schema.sql']],
        connect: [['Archivo', 'mi.db (sin servidor)'], ['Consola', 'sqlite3 mi.db']],
        export: [['Respaldo', `sqlite3 mi.db ".backup 'respaldo.db'"`], ['Volcar SQL', `sqlite3 mi.db ".dump" > respaldo.sql`]],
        files: [
          { path: 'db/schema.sql', label: 'Esquema SQL (SQLite)', content: `CREATE TABLE usuarios (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  nombre TEXT NOT NULL,\n  email TEXT UNIQUE NOT NULL,\n  creado_en TEXT DEFAULT CURRENT_TIMESTAMP\n);\n\nINSERT INTO usuarios (nombre, email) VALUES ('Ana', 'ana@example.com');` }
        ]
      },
      mongodb: {
        name: 'MongoDB',
        type: 'NoSQL (documentos)',
        docs: 'https://www.mongodb.com/docs/',
        desc: 'Base de datos NoSQL orientada a documentos JSON, flexible y escalable.',
        note: 'Guarda documentos BSON; usa mongosh para la consola y mongodump para respaldos.',
        install: {
          win: [['Instalar', 'winget install MongoDB.Server']],
          mac: [['Instalar', 'brew tap mongodb/brew && brew install mongodb-community'], ['Iniciar servicio', 'brew services start mongodb-community']],
          lin: [['Instalar', 'sudo apt install mongodb-org'], ['Iniciar servicio', 'sudo service mongod start']]
        },
        run: [['Iniciar servidor', 'mongod --dbpath ./data'], ['Consola', 'mongosh']],
        connect: [['Cadena de conexión', 'mongodb://localhost:27017/mi_db'], ['Consola', 'mongosh "mongodb://localhost:27017/mi_db"']],
        export: [['Respaldo', 'mongodump --db mi_db --out ./respaldo'], ['Restaurar', 'mongorestore ./respaldo']],
        files: [
          { path: 'db/mongo-init.js', label: 'Script de inicio', content: `db = db.getSiblingDB('mi_db');\ndb.usuarios.insertMany([\n  { nombre: 'Ana', email: 'ana@example.com' },\n  { nombre: 'Luis', email: 'luis@example.com' }\n]);` },
          { path: 'db/docker-compose.yml', label: 'Docker Compose', content: `services:\n  mongo:\n    image: mongo:7\n    ports:\n      - "27017:27017"\n    volumes:\n      - mongodata:/data/db\nvolumes:\n  mongodata:` }
        ]
      },
      redis: {
        name: 'Redis',
        type: 'Clave-valor (en memoria)',
        docs: 'https://redis.io/docs/',
        desc: 'Almacén clave-valor en memoria, ultrarrápido; se usa como caché, colas y sesiones.',
        note: 'En Windows puedes usar Memurai (compatible con Redis) o Docker.',
        install: {
          win: [['Instalar (compatible)', 'winget install Memurai.MemuraiDeveloper']],
          mac: [['Instalar', 'brew install redis'], ['Iniciar servicio', 'brew services start redis']],
          lin: [['Instalar', 'sudo apt install redis-server'], ['Iniciar servicio', 'sudo service redis-server start']]
        },
        run: [['Iniciar servidor', 'redis-server'], ['Consola', 'redis-cli']],
        connect: [['Cadena de conexión', 'redis://localhost:6379'], ['Consola', 'redis-cli -h localhost -p 6379']],
        export: [['Guardar en disco', 'redis-cli SAVE'], ['Exportar RDB', 'redis-cli --rdb respaldo.rdb']],
        files: [
          { path: 'db/docker-compose.yml', label: 'Docker Compose', content: `services:\n  redis:\n    image: redis:7\n    ports:\n      - "6379:6379"\n    volumes:\n      - redisdata:/data\nvolumes:\n  redisdata:` },
          { path: 'db/redis.conf', label: 'Configuración', content: `port 6379\nappendonly yes\nsave 60 1\ndir /data` }
        ]
      },
      sqlserver: {
        name: 'SQL Server',
        type: 'Relacional (SQL)',
        docs: 'https://learn.microsoft.com/sql/',
        desc: 'Base de datos relacional de Microsoft, muy usada en entornos empresariales .NET.',
        note: 'La forma más sencilla en macOS/Linux es con Docker.',
        install: {
          win: [['Instalar', 'winget install Microsoft.SQLServer.2022.Developer']],
          mac: [['Con Docker', `docker run -e "ACCEPT_EULA=Y" -e "MSSQL_SA_PASSWORD=Clave12345" -p 1433:1433 -d mcr.microsoft.com/mssql/server:2022-latest`]],
          lin: [['Con Docker', `docker run -e "ACCEPT_EULA=Y" -e "MSSQL_SA_PASSWORD=Clave12345" -p 1433:1433 -d mcr.microsoft.com/mssql/server:2022-latest`]]
        },
        run: [['Consola', 'sqlcmd -S localhost -U sa -P Clave12345']],
        connect: [['Cadena de conexión', 'Server=localhost,1433;Database=mi_db;User Id=sa;Password=Clave12345;'], ['Consola', 'sqlcmd -S localhost -U sa -P Clave12345']],
        export: [['Respaldo', `sqlcmd -S localhost -U sa -P Clave12345 -Q "BACKUP DATABASE mi_db TO DISK='respaldo.bak'"`]],
        files: [
          { path: 'db/schema.sql', label: 'Esquema SQL', content: `CREATE TABLE usuarios (\n  id INT IDENTITY(1,1) PRIMARY KEY,\n  nombre NVARCHAR(100) NOT NULL,\n  email NVARCHAR(150) UNIQUE NOT NULL,\n  creado_en DATETIME DEFAULT GETDATE()\n);` },
          { path: 'db/docker-compose.yml', label: 'Docker Compose', content: `services:\n  sqlserver:\n    image: mcr.microsoft.com/mssql/server:2022-latest\n    environment:\n      ACCEPT_EULA: "Y"\n      MSSQL_SA_PASSWORD: Clave12345\n    ports:\n      - "1433:1433"` }
        ]
      },
      oracle: {
        name: 'Oracle Database',
        type: 'Relacional (SQL)',
        docs: 'https://docs.oracle.com/en/database/',
        desc: 'Base de datos relacional empresarial de Oracle, orientada a grandes sistemas.',
        note: 'Para practicar, usa la imagen Docker Oracle XE.',
        install: {
          win: [['Con Docker', 'docker run -d -p 1521:1521 -e ORACLE_PASSWORD=clave gvenzl/oracle-xe']],
          mac: [['Con Docker', 'docker run -d -p 1521:1521 -e ORACLE_PASSWORD=clave gvenzl/oracle-xe']],
          lin: [['Con Docker', 'docker run -d -p 1521:1521 -e ORACLE_PASSWORD=clave gvenzl/oracle-xe']]
        },
        run: [['Consola', 'sqlplus usuario/clave@localhost:1521/XEPDB1']],
        connect: [['Cadena de conexión', 'oracle://usuario:clave@localhost:1521/XEPDB1'], ['Consola', 'sqlplus usuario/clave@localhost:1521/XEPDB1']],
        export: [['Exportar (expdp)', 'expdp usuario/clave DIRECTORY=DATA_PUMP_DIR DUMPFILE=respaldo.dmp']],
        files: [
          { path: 'db/schema.sql', label: 'Esquema SQL', content: `CREATE TABLE usuarios (\n  id NUMBER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,\n  nombre VARCHAR2(100) NOT NULL,\n  email VARCHAR2(150) UNIQUE NOT NULL\n);` }
        ]
      },
      supabase: {
        name: 'Supabase',
        type: 'PostgreSQL en la nube (BaaS)',
        docs: 'https://supabase.com/docs',
        desc: 'Backend como servicio sobre PostgreSQL: base de datos, auth, storage y APIs al instante.',
        note: 'Necesitas una cuenta en supabase.com; el CLI permite trabajar en local y volcar el esquema.',
        install: {
          win: [['Instalar CLI', 'npm install -g supabase'], ['Iniciar sesión', 'supabase login']],
          mac: [['Instalar CLI', 'npm install -g supabase'], ['Iniciar sesión', 'supabase login']],
          lin: [['Instalar CLI', 'npm install -g supabase'], ['Iniciar sesión', 'supabase login']]
        },
        run: [['Iniciar local', 'supabase start'], ['Ver estado', 'supabase status']],
        connect: [['Variables', 'SUPABASE_URL / SUPABASE_ANON_KEY (ver db/.env.example)'], ['Consola SQL', 'supabase db psql']],
        export: [['Volcar SQL', 'supabase db dump -f respaldo.sql']],
        files: [
          { path: 'db/supabase.sql', label: 'Esquema SQL', content: `CREATE TABLE usuarios (\n  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,\n  nombre TEXT NOT NULL,\n  email TEXT UNIQUE NOT NULL,\n  creado_en TIMESTAMPTZ DEFAULT NOW()\n);` },
          { path: 'db/.env.example', label: 'Variables de entorno', content: `SUPABASE_URL=https://tu-proyecto.supabase.co\nSUPABASE_ANON_KEY=tu_clave_publica` }
        ]
      },
      firebase: {
        name: 'Firebase (Firestore)',
        type: 'NoSQL en la nube (BaaS)',
        docs: 'https://firebase.google.com/docs/firestore',
        desc: 'Base de datos de documentos en la nube de Google, con SDK para web y móvil.',
        note: 'Requiere una cuenta de Firebase y el CLI (firebase-tools).',
        install: {
          win: [['Instalar CLI', 'npm install -g firebase-tools'], ['Iniciar sesión', 'firebase login']],
          mac: [['Instalar CLI', 'npm install -g firebase-tools'], ['Iniciar sesión', 'firebase login']],
          lin: [['Instalar CLI', 'npm install -g firebase-tools'], ['Iniciar sesión', 'firebase login']]
        },
        run: [['Inicializar', 'firebase init firestore'], ['Emuladores', 'firebase emulators:start']],
        connect: [['SDK web', 'firebase.initializeApp({...})'], ['Consola web', 'https://console.firebase.google.com']],
        export: [['Exportar datos', 'firebase firestore:export ./respaldo'], ['Importar', 'firebase firestore:import ./respaldo']],
        files: [
          { path: 'firebase.json', label: 'Configuración', content: `{\n  "firestore": {\n    "rules": "firestore.rules"\n  },\n  "emulators": {\n    "firestore": { "port": 8080 },\n    "ui": { "enabled": true }\n  }\n}` },
          { path: 'firestore.rules', label: 'Reglas de seguridad', content: `rules_version = '2';\nservice cloud.firestore {\n  match /databases/{database}/documents {\n    match /{document=**} {\n      allow read, write: if false;\n    }\n  }\n}` }
        ]
      }
    };

    const DatabaseKit = {
      init() {
        const sel = $id('db-which');
        if (!sel) return;
        sel.innerHTML = '';
        Object.entries(DATABASES).forEach(([key, d]) => {
          const opt = document.createElement('option');
          opt.value = key;
          opt.textContent = d.name;
          sel.appendChild(opt);
        });
        const ua = navigator.userAgent;
        $id('db-os').value = /Mac/i.test(ua) ? 'mac' : /Linux/i.test(ua) ? 'lin' : 'win';
        sel.addEventListener('change', () => this.render());
        $id('db-os').addEventListener('change', () => this.render());
        this.render();
      },
      download(filename, content) {
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename.split('/').pop();
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        Utils.toast('Archivo descargado: ' + a.download, 'success');
      },
      fileRow(file) {
        const d = document.createElement('div');
        d.className = 'rounded bg-[#1e1e1e] border border-[#3e3e42] p-2 space-y-1.5';
        d.innerHTML = `<div class="text-[10px] text-cyan-400">${Utils.escapeHtml(file.label)}</div><code class="block text-[11px] font-mono bg-[#252526] p-1.5 rounded border border-[#333] break-all selectable">${Utils.escapeHtml(file.path)}</code><div class="flex gap-1"><button class="create flex-1 py-1 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-[11px]">Crear en el proyecto</button><button class="dl flex-1 py-1 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-[11px]">Descargar</button></div>`;
        d.querySelector('.create').onclick = () => FileSystemManager.createFile(file.path, file.content);
        d.querySelector('.dl').onclick = () => this.download(file.path, file.content);
        return d;
      },
      render() {
        const key = $id('db-which').value;
        const d = DATABASES[key];
        const os = $id('db-os').value;
        const box = $id('db-body');
        if (!d || !box) return;
        box.innerHTML = '';
        const h = (t) => { const e = document.createElement('div'); e.className = 'text-[11px] font-semibold uppercase tracking-wider text-[#bbbbbb] pt-1'; e.textContent = t; box.appendChild(e); };
        const info = document.createElement('div');
        info.className = 'text-[11px] text-[#aaaaaa] leading-relaxed';
        info.innerHTML = `<span class="text-[10px] text-cyan-400">${Utils.escapeHtml(d.type)}</span><br>${Utils.escapeHtml(d.desc)} <a class="text-sky-400 underline" target="_blank" rel="noopener" href="${d.docs}">Documentación oficial</a>`;
        box.appendChild(info);
        if (d.note) { const n = document.createElement('p'); n.className = 'text-[10px] text-amber-300/90 leading-relaxed'; n.textContent = d.note; box.appendChild(n); }
        h('1. Instalar');
        d.install[os].forEach(([l, c]) => box.appendChild(AgentsKit.cmdRow(l, c)));
        h('2. Ejecutar');
        d.run.forEach(([l, c]) => box.appendChild(AgentsKit.cmdRow(l, c)));
        h('3. Conectar / usar');
        d.connect.forEach(([l, c]) => box.appendChild(BackendKit.codeRow(l, c)));
        h('4. Respaldar / exportar');
        d.export.forEach(([l, c]) => box.appendChild(AgentsKit.cmdRow(l, c)));
        if (d.files && d.files.length) {
          h('5. Crear archivo de ejemplo');
          d.files.forEach(f => box.appendChild(this.fileRow(f)));
        }
      }
    };

    const SkillsLibrary = {
      skills: [],
      seedSkills: [
        {
          id: 'sk-1',
          name: 'html-simple',
          description: 'Reglas para crear páginas HTML limpias y rápidas',
          content: '# Skill: HTML Simple\n\n- Usa HTML5 semántico y código fácil de leer.\n- Mantén los estilos CSS claros y ordenados.\n- Evita dependencias innecesarias.'
        },
        {
          id: 'sk-uipro-banner',
          name: 'banner-design',
          description: 'Diseño de banners para redes sociales, anuncios, portadas web e impresión',
          content: '# Diseño de Banners\n\n- Crea banners para Facebook, X, LinkedIn, YouTube, Instagram, Google Display o portada web.\n- Usa estilos variados (minimalista, degradado, tipografía llamativa, 3D, neón, vidrio).\n- Respeta jerarquía visual, contraste y dimensiones exactas de cada plataforma.'
        },
        {
          id: 'sk-uipro-brand',
          name: 'brand',
          description: 'Identidad visual, voz de marca, mensajes y consistencia de estilo',
          content: '# Identidad de Marca\n\n- Define tono de voz, paleta de colores y reglas visuales coherentes.\n- Revisa que textos, botones y recursos gráficos mantengan el mismo estilo.\n- Úsala al crear guías de estilo o contenido de marca.'
        },
        {
          id: 'sk-uipro-design',
          name: 'design',
          description: 'Diseño integral: marca, tokens, UI, logos, presentaciones, banners e iconos',
          content: '# Diseño Integral\n\n- Abarca identidad de marca, tokens de diseño, estilos UI, logos SVG, presentaciones HTML, banners e iconos.\n- Adapta cada pieza a la plataforma destino manteniendo unidad visual y buena legibilidad.'
        },
        {
          id: 'sk-uipro-ds',
          name: 'design-system',
          description: 'Tokens de diseño, variables CSS, escalas de tipografía y especificaciones UI',
          content: '# Sistema de Diseño\n\n- Organiza tokens en tres niveles: primitivos, semánticos y de componente.\n- Usa variables CSS consistentes para colores, espaciado, radios y tipografía.\n- Documenta estados de cada componente (normal, hover, focus, deshabilitado).'
        },
        {
          id: 'sk-uipro-slides',
          name: 'slides',
          description: 'Presentaciones estratégicas en HTML con Chart.js y diseño responsivo',
          content: '# Presentaciones HTML\n\n- Diseña diapositivas claras en HTML con diseño responsivo y gráficos (Chart.js).\n- Usa poco texto por diapositiva, títulos directos y datos visuales fáciles de entender.'
        },
        {
          id: 'sk-uipro-styling',
          name: 'ui-styling',
          description: 'Interfaces accesibles y modernas con Tailwind CSS, componentes y modo oscuro',
          content: '# Estilos UI\n\n- Construye interfaces limpias y accesibles con Tailwind CSS y componentes reutilizables.\n- Incluye diseño responsivo, modo oscuro/claro, modales, formularios y tablas bien alineadas.'
        },
        {
          id: 'sk-uipro-max',
          name: 'ui-ux-pro-max',
          description: 'Guía UI/UX para web y móvil: estilos, paletas, fuentes, accesibilidad y animaciones',
          content: '# UI/UX Pro Max\n\n- Aplica buenas prácticas de estructura UI, contraste, accesibilidad, tipografía y espaciado.\n- Úsala al diseñar páginas nuevas, mejorar componentes, elegir paletas o pulir la experiencia de usuario.'
        }
      ],
      async init() {
        const stored = await StorageDB.getAll('skills');
        const byId = new Map(stored.map(s => [s.id, s]));
        for (const s of this.seedSkills) {
          if (!byId.has(s.id)) await StorageDB.put('skills', s);
        }
        this.skills = await StorageDB.getAll('skills');
        $id('btn-add-skill').addEventListener('click', () => this.openModal());
        $id('btn-upload-skill').addEventListener('click', () => $id('skill-file-input').click());
        $id('skill-file-input').addEventListener('change', (e) => this.handleUpload(e.target.files));
        $id('btn-upload-skill-folder').addEventListener('click', () => $id('skill-folder-input').click());
        $id('skill-folder-input').addEventListener('change', (e) => this.handleUpload(e.target.files));
        $id('skill-search-input').addEventListener('input', () => this.render());
        this.render();
      },
      parseSkillText(raw, fallbackName, relPath = '') {
        let content = raw.trim();
        let name = fallbackName;
        let description = relPath ? 'Importado desde ' + relPath : '';
        const fm = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
        if (fm) {
          const meta = fm[1];
          content = fm[2].trim();
          const nm = meta.match(/^name:\s*(.+)$/im);
          const ds = meta.match(/^description:\s*(.+)$/im);
          if (nm) name = nm[1].trim().replace(/^['"]|['"]$/g, '');
          if (ds) description = ds[1].trim().replace(/^['"]|['"]$/g, '');
        }
        return { name, description, content };
      },
      async handleUpload(fileList) {
        let files = Array.from(fileList || []).filter(f => /\.(md|txt|markdown)$/i.test(f.name));
        if (!files.length) return Utils.toast('No se encontraron archivos .md o .txt en la selección', 'warn');
        const hasSkillMd = files.some(f => /^skill\.md$/i.test(f.name));
        if (hasSkillMd && files.length > 5) {
          files = files.filter(f => /^skill\.md$/i.test(f.name));
        }
        const existingNames = new Set(this.skills.map(s => s.name.toLowerCase()));
        let added = 0;
        for (const file of files) {
          const raw = (await file.text()).trim();
          if (!raw) continue;
          const rel = file.webkitRelativePath || file.name;
          const parts = rel.split('/').filter(Boolean);
          let base = file.name.replace(/\.[^.]+$/, '');
          if (/^(skill|readme)$/i.test(base) && parts.length >= 2) {
            base = parts[parts.length - 2];
          }
          const parsed = this.parseSkillText(raw, base, rel);
          if (existingNames.has(parsed.name.toLowerCase())) continue;
          existingNames.add(parsed.name.toLowerCase());
          const record = {
            id: 'sk-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            name: parsed.name,
            description: parsed.description,
            content: parsed.content
          };
          await StorageDB.put('skills', record);
          added++;
        }
        $id('skill-file-input').value = '';
        $id('skill-folder-input').value = '';
        this.skills = await StorageDB.getAll('skills');
        this.render();
        Utils.toast(`Se importaron ${added} skill(s) al panel de Skills`, 'success');
      },
      slugify(str) {
        return (str || 'mi-skill').toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '') || 'mi-skill';
      },
      openModal(existing = null) {
        const isEdit = Boolean(existing);
        Modal.open({
          title: isEdit ? 'Editar Skill' : 'Nueva Skill',
          bodyHtml: `
            <div>
              <label class="block text-[#bbbbbb] mb-1">Nombre de la skill:</label>
              <input id="sk-modal-name" type="text" value="${existing ? Utils.escapeHtml(existing.name) : ''}" placeholder="Ej. diseno-tarjetas" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
            </div>
            <div>
              <label class="block text-[#bbbbbb] mb-1">Descripción corta:</label>
              <input id="sk-modal-desc" type="text" value="${existing ? Utils.escapeHtml(existing.description || '') : ''}" placeholder="Para qué sirve esta skill" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
            </div>
            <div>
              <label class="block text-[#bbbbbb] mb-1">Contenido (Markdown / instrucciones):</label>
              <textarea id="sk-modal-content" rows="6" placeholder="# Reglas..." class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white font-mono text-xs">${existing ? Utils.escapeHtml(existing.content) : ''}</textarea>
            </div>
          `,
          confirmText: isEdit ? 'Guardar Cambios' : 'Guardar Skill',
          onConfirm: async () => {
            const name = $id('sk-modal-name').value.trim();
            const description = $id('sk-modal-desc').value.trim();
            const content = $id('sk-modal-content').value.trim();
            if (!name || !content) { Utils.toast('Completa el nombre y el contenido', 'warn'); return false; }
            const record = { id: isEdit ? existing.id : 'sk-' + Date.now(), name, description, content };
            await StorageDB.put('skills', record);
            this.skills = await StorageDB.getAll('skills');
            this.render();
            Utils.toast(isEdit ? 'Skill actualizada' : 'Skill guardada', 'success');
          }
        });
      },
      async saveToProject(skill) {
        const slug = this.slugify(skill.name);
        const path = `skills/${slug}/SKILL.md`;
        const md = `---\nname: ${skill.name}\ndescription: ${skill.description || ''}\n---\n\n${skill.content}\n`;
        if (FileSystemManager.files.has(path)) {
          const rec = { path, content: md, updatedAt: Date.now() };
          FileSystemManager.files.set(path, rec);
          await StorageDB.put('files', rec);
          FileSystemManager.openFile(path);
          Utils.toast(`Skill actualizada en ${path}`, 'success');
        } else {
          await FileSystemManager.createFile(path, md);
        }
        return path;
      },
      async useWithOllama(skill) {
        const path = await this.saveToProject(skill);
        const os = ($id('agent-os') && $id('agent-os').value) || 'win';
        const cmd = os === 'win'
          ? `Get-Content "${path}" -Raw | ollama run llama3.2`
          : `cat "${path}" | ollama run llama3.2`;
        if (Term.connected()) {
          Term.run(cmd);
        } else {
          Utils.copyToClipboard(cmd, 'Comando copiado. Conecta la terminal y pégalo para que Ollama lea la skill');
        }
      },
      async deleteSkill(id) {
        await StorageDB.delete('skills', id);
        this.skills = this.skills.filter(s => s.id !== id);
        this.render();
        Utils.toast('Skill eliminada', 'info');
      },
      render() {
        const box = $id('skill-list-container');
        const q = $id('skill-search-input').value.toLowerCase().trim();
        const list = this.skills.filter(s => !q || s.name.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q) || s.content.toLowerCase().includes(q));
        if (!list.length) {
          box.innerHTML = '<p class="text-xs text-[#858585] text-center py-6">No hay skills guardadas.</p>';
          return;
        }
        box.innerHTML = '';
        list.forEach(s => {
          const card = document.createElement('div');
          card.className = 'p-2.5 rounded bg-[#1e1e1e] border border-[#3e3e42] space-y-2';
          card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0 flex-1">
                <h4 class="text-xs font-semibold text-white break-words">${Utils.escapeHtml(s.name)}</h4>
                ${s.description ? `<p class="text-[11px] text-[#aaaaaa] mt-0.5 break-words">${Utils.escapeHtml(s.description)}</p>` : ''}
              </div>
              <div class="flex items-center gap-1 shrink-0">
                <button class="sk-edit p-1 hover:bg-[#3c3c3c] rounded text-[#cccccc]" title="Editar"><i data-lucide="pencil" class="w-3 h-3"></i></button>
                <button class="sk-del p-1 hover:bg-rose-900 rounded text-rose-400" title="Eliminar"><i data-lucide="trash-2" class="w-3 h-3"></i></button>
              </div>
            </div>
            <pre class="w-full max-w-full overflow-hidden text-[11px] text-[#aaaaaa] line-clamp-3 font-mono bg-[#252526] p-1.5 rounded border border-[#333] whitespace-pre-wrap break-words">${Utils.escapeHtml(s.content)}</pre>
            <div class="flex gap-1">
              <button class="sk-save flex-1 py-1 rounded bg-[#007acc] hover:bg-[#0062a3] text-white text-[11px] font-medium">Guardar en código</button>
              <button class="sk-ollama px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-[11px]" title="Enviar a Ollama en la terminal">Ollama</button>
              <button class="sk-copy px-2 py-1 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-[11px]">Copiar</button>
            </div>
          `;
          card.querySelector('.sk-edit').onclick = () => this.openModal(s);
          card.querySelector('.sk-del').onclick = () => this.deleteSkill(s.id);
          card.querySelector('.sk-save').onclick = () => this.saveToProject(s);
          card.querySelector('.sk-ollama').onclick = () => this.useWithOllama(s);
          card.querySelector('.sk-copy').onclick = () => Utils.copyToClipboard(s.content, 'Skill copiada');
          box.appendChild(card);
        });
        lucide.createIcons({ root: box });
        if (typeof AgentsKit !== 'undefined' && AgentsKit.syncSkillSelect) AgentsKit.syncSkillSelect();
      }
    };

    const ApiKeyVault = {
      items: [],
      storeKey: 'encrypted_api_keys',
      cryptoVersion: 2,
      pbkdf2Iterations: 600000,
      async init() {
        const allMeta = await StorageDB.getAll('meta');
        const found = allMeta.find(m => m.key === this.storeKey);
        this.items = found && Array.isArray(found.value) ? found.value : [];
        $id('btn-add-apikey').addEventListener('click', () => this.openAddModal());
        $id('btn-upload-apikeys').addEventListener('click', () => $id('apikey-file-input').click());
        $id('apikey-file-input').addEventListener('change', (e) => this.handleFileUpload(e.target.files[0]));
        this.render();
      },
      async persist() {
        await StorageDB.put('meta', { key: this.storeKey, value: this.items });
      },
      toB64(buf) {
        return btoa(String.fromCharCode(...new Uint8Array(buf)));
      },
      fromB64(b64) {
        return Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      },
      async deriveKey(password, salt, iterations = this.pbkdf2Iterations) {
        const enc = new TextEncoder();
        const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
        return crypto.subtle.deriveKey(
          { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
          base,
          { name: 'AES-GCM', length: 256 },
          false,
          ['encrypt', 'decrypt']
        );
      },
      async encryptText(plain, password) {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const key = await this.deriveKey(password, salt);
        const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
        return {
          version: this.cryptoVersion,
          iterations: this.pbkdf2Iterations,
          salt: this.toB64(salt),
          iv: this.toB64(iv),
          data: this.toB64(cipher)
        };
      },
      async decryptText(payload, password) {
        const version = payload.version === undefined ? 1 : payload.version;
        const iterations = version === 1 ? (payload.iterations || 100000) : payload.iterations;
        if ((version !== 1 && version !== this.cryptoVersion) ||
            !Number.isSafeInteger(iterations) || iterations < 100000 || iterations > 1000000) {
          throw new Error('Unsupported or invalid encrypted payload version');
        }
        const key = await this.deriveKey(password, this.fromB64(payload.salt), iterations);
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: this.fromB64(payload.iv) }, key, this.fromB64(payload.data));
        return new TextDecoder().decode(plain);
      },
      openAddModal() {
        Modal.open({
          title: 'Guardar API Key Cifrada (AES-256)',
          bodyHtml: `
            <div>
              <label class="block text-[#bbbbbb] mb-1">Proveedor:</label>
              <select id="ak-provider" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white">
                <option value="OPENAI_API_KEY">OpenAI (OPENAI_API_KEY)</option>
                <option value="GEMINI_API_KEY">Google Gemini (GEMINI_API_KEY)</option>
                <option value="ANTHROPIC_API_KEY">Anthropic Claude (ANTHROPIC_API_KEY)</option>
                <option value="GROQ_API_KEY">Groq (GROQ_API_KEY)</option>
                <option value="CUSTOM">Otro (personalizado)</option>
              </select>
            </div>
            <div id="ak-custom-wrap" class="hidden">
              <label class="block text-[#bbbbbb] mb-1">Nombre de variable:</label>
              <input id="ak-custom-name" type="text" placeholder="MI_API_KEY" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white font-mono" />
            </div>
            <div>
              <label class="block text-[#bbbbbb] mb-1">API Key:</label>
              <input id="ak-secret" type="password" placeholder="sk-... / AIza..." class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white font-mono" />
            </div>
            <div>
              <label class="block text-[#bbbbbb] mb-1">Clave maestra para cifrar:</label>
              <input id="ak-pass" type="password" placeholder="Tu PIN o contraseña secreta" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
            </div>
          `,
          confirmText: 'Cifrar y Guardar',
          onConfirm: async () => {
            const prov = $id('ak-provider').value;
            const envName = prov === 'CUSTOM' ? $id('ak-custom-name').value.trim().toUpperCase() : prov;
            const secret = $id('ak-secret').value.trim();
            const pass = $id('ak-pass').value;
            if (!envName || !secret || !pass) { Utils.toast('Completa la variable, la API Key y la clave maestra', 'warn'); return false; }
            const encrypted = await this.encryptText(secret, pass);
            this.items.push({ id: 'ak-' + Date.now(), envName, encrypted, createdAt: Date.now() });
            await this.persist();
            this.render();
            Utils.toast(`${envName} cifrada y guardada`, 'success');
          }
        });
        setTimeout(() => {
          const sel = $id('ak-provider');
          if (sel) sel.onchange = () => $id('ak-custom-wrap').classList.toggle('hidden', sel.value !== 'CUSTOM');
        }, 20);
      },
      async handleFileUpload(file) {
        if (!file) return;
        const text = await file.text();
        $id('apikey-file-input').value = '';
        const pairs = [];
        try {
          const obj = JSON.parse(text);
          if (obj && typeof obj === 'object') {
            Object.entries(obj).forEach(([k, v]) => { if (typeof v === 'string' && v.trim()) pairs.push([k.trim(), v.trim()]); });
          }
        } catch (e) {
          text.split(/\r?\n/).forEach(line => {
            const clean = line.trim();
            if (!clean || clean.startsWith('#')) return;
            const idx = clean.indexOf('=');
            if (idx > 0) {
              const k = clean.slice(0, idx).replace(/^export\s+/i, '').trim();
              const v = clean.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
              if (k && v) pairs.push([k, v]);
            }
          });
        }
        if (!pairs.length) return Utils.toast('No se encontraron API Keys válidas en el archivo', 'warn');
        Modal.open({
          title: `Cifrar ${pairs.length} API Key(s) de ${file.name}`,
          bodyHtml: `
            <p class="text-xs text-[#cccccc]">Se detectaron: <code class="text-sky-400">${Utils.escapeHtml(pairs.map(p => p[0]).join(', '))}</code></p>
            <div>
              <label class="block text-[#bbbbbb] mb-1">Clave maestra para cifrar todas:</label>
              <input id="ak-batch-pass" type="password" placeholder="Tu contraseña maestra" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
            </div>
          `,
          confirmText: 'Cifrar y Guardar',
          onConfirm: async () => {
            const pass = $id('ak-batch-pass').value;
            if (!pass) { Utils.toast('Ingresa una clave maestra', 'warn'); return false; }
            for (const [envName, secret] of pairs) {
              const encrypted = await this.encryptText(secret, pass);
              this.items.push({ id: 'ak-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5), envName, encrypted, createdAt: Date.now() });
            }
            await this.persist();
            this.render();
            Utils.toast(`${pairs.length} API Key(s) cifradas y guardadas`, 'success');
          }
        });
      },
      unlockItem(item) {
        Modal.open({
          title: `Desbloquear ${item.envName}`,
          bodyHtml: `
            <div>
              <label class="block text-[#bbbbbb] mb-1">Ingresa tu clave maestra:</label>
              <input id="ak-unlock-pass" type="password" placeholder="Clave maestra" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
            </div>
            <label class="flex items-start gap-2 text-[11px] text-amber-200">
              <input id="ak-copy-command" type="checkbox" class="mt-0.5" />
              <span>Copiar el comando en vez de enviarlo al terminal. El comando contiene la clave; si lo ejecutas, podría quedar en el historial.</span>
            </label>
          `,
          confirmText: 'Enviar al terminal / Copiar',
          onConfirm: async () => {
            const pass = $id('ak-unlock-pass').value;
            if (!pass) { Utils.toast('Ingresa la clave maestra', 'warn'); return false; }
            let secret;
            try {
              secret = await this.decryptText(item.encrypted, pass);
            } catch (e) {
              Utils.toast('Clave maestra incorrecta', 'error');
              return false;
            }
            if (!/^[A-Z_][A-Z0-9_]*$/.test(item.envName)) {
              Utils.toast('Nombre de variable de entorno inválido; no se ejecutó ningún comando.', 'error');
              return false;
            }
            if (/[\r\n\u0000]/.test(secret)) {
              Utils.toast('La clave contiene saltos de línea o caracteres no compatibles; no se ejecutó ningún comando.', 'error');
              return false;
            }
            const os = ($id('agent-os') && $id('agent-os').value) || 'win';
            const quotedSecret = Utils.shellQuote(secret, os);
            const cmd = os === 'win' ? `$env:${item.envName}=${quotedSecret}` : `export ${item.envName}=${quotedSecret}`;
            if ($id('ak-copy-command').checked || !Term.connected()) {
              Utils.copyToClipboard(cmd, `Comando seguro para ${item.envName} copiado`);
            } else {
              Term.run(cmd);
              Utils.toast(`${item.envName} cargada. Aviso: la API key podría quedar en el historial del terminal.`, 'warn');
            }
          }
        });
      },
      async removeItem(id) {
        this.items = this.items.filter(i => i.id !== id);
        await this.persist();
        this.render();
        Utils.toast('API Key eliminada', 'info');
      },
      render() {
        const box = $id('apikeys-list');
        if (!box) return;
        if (!this.items.length) {
          box.innerHTML = '<p class="text-[11px] text-[#858585]">Sin API Keys guardadas. Se cifran con AES-256 en tu navegador.</p>';
          return;
        }
        box.innerHTML = '';
        this.items.forEach(item => {
          const row = document.createElement('div');
          row.className = 'flex items-center justify-between gap-1.5 p-1.5 rounded bg-[#1e1e1e] border border-[#3e3e42]';
          row.innerHTML = `
            <div class="min-w-0">
              <div class="font-mono text-white truncate">${Utils.escapeHtml(item.envName)}</div>
              <div class="text-[10px] text-emerald-400">Cifrada AES-256</div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button class="ak-use px-1.5 py-0.5 rounded bg-[#007acc] hover:bg-[#0062a3] text-white text-[10px]">Usar</button>
              <button class="ak-del p-1 hover:bg-rose-900 rounded text-rose-400" title="Eliminar"><i data-lucide="trash-2" class="w-3 h-3"></i></button>
            </div>
          `;
          row.querySelector('.ak-use').onclick = () => this.unlockItem(item);
          row.querySelector('.ak-del').onclick = () => this.removeItem(item.id);
          box.appendChild(row);
        });
        lucide.createIcons({ root: box });
      }
    };

    const McpConnector = {
      storeKey: 'mcp_servers',
      servers: [],
      async init() {
        const allMeta = await StorageDB.getAll('meta');
        const found = allMeta.find(m => m.key === this.storeKey);
        let removedPlaintextTokens = false;
        this.servers = found && Array.isArray(found.value) ? found.value.map(server => {
          if (typeof server.token === 'string' && server.token) {
            removedPlaintextTokens = true;
            const { token, ...safeServer } = server;
            return { ...safeServer, tokenEncrypted: null };
          }
          return server;
        }) : [];
        if (removedPlaintextTokens) {
          await this.persist();
          Utils.toast('Se eliminó un token MCP que estaba guardado sin cifrar. Vuelve a ingresarlo para guardarlo cifrado.', 'warn');
        }
        $id('btn-add-mcp').addEventListener('click', () => this.openAddModal());
        this.render();
      },
      async persist() {
        await StorageDB.put('meta', { key: this.storeKey, value: this.servers });
      },
      openAddModal() {
        Modal.open({
          title: 'Conectar Servidor MCP',
          bodyHtml: `
            <div>
              <label class="block text-[#bbbbbb] mb-1">Nombre del MCP:</label>
              <input id="mcp-name" type="text" placeholder="Ej. mi-servidor-mcp" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />
            </div>
            <div>
              <label class="block text-[#bbbbbb] mb-1">Tipo de conexión:</label>
              <select id="mcp-type" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white">
                <option value="http">HTTP / SSE (URL remota o local)</option>
                <option value="stdio">Comando local (stdio / npx / node)</option>
              </select>
            </div>
            <div>
              <label id="mcp-target-label" class="block text-[#bbbbbb] mb-1">URL del MCP:</label>
              <input id="mcp-target" type="text" placeholder="http://127.0.0.1:3000/mcp" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white font-mono text-xs" />
            </div>
            <div>
              <label class="block text-[#bbbbbb] mb-1">Token Bearer (opcional):</label>
              <input id="mcp-token" type="password" placeholder="Opcional" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white font-mono text-xs" />
            </div>
            <div>
              <label class="block text-[#bbbbbb] mb-1">Clave maestra para cifrar el token:</label>
              <input id="mcp-token-pass" type="password" placeholder="Obligatoria si ingresas un token" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white text-xs" />
            </div>
          `,
          confirmText: 'Guardar MCP',
          onConfirm: async () => {
            const name = $id('mcp-name').value.trim();
            const type = $id('mcp-type').value;
            const target = $id('mcp-target').value.trim();
            const token = $id('mcp-token').value.trim();
            const tokenPassword = $id('mcp-token-pass').value;
            if (!name || !target) { Utils.toast('Completa el nombre y la URL o comando', 'warn'); return false; }
            if (type === 'stdio' && !Utils.parseMcpCommand(target)) {
              Utils.toast('Comando MCP inválido. Usa un ejecutable permitido (npx, node, python, uvx, docker, deno o bun) y argumentos sin metacaracteres de shell.', 'error');
              return false;
            }
            if (type === 'http' && !isSafeMcpHttpTarget(target)) {
              Utils.toast('URL MCP inválida. Usa una URL http:// o https://.', 'error');
              return false;
            }
            if (token && !tokenPassword) {
              Utils.toast('Ingresa una clave maestra para cifrar el token MCP.', 'warn');
              return false;
            }
            const tokenEncrypted = token ? await ApiKeyVault.encryptText(token, tokenPassword) : null;
            this.servers.push({ id: 'mcp-' + Date.now(), name, type, target, tokenEncrypted, status: 'guardado' });
            await this.persist();
            this.render();
            Utils.toast('MCP guardado', 'success');
          }
        });
        setTimeout(() => {
          const sel = $id('mcp-type'), lbl = $id('mcp-target-label'), inp = $id('mcp-target');
          if (sel) sel.onchange = () => {
            const isStd = sel.value === 'stdio';
            lbl.textContent = isStd ? 'Comando (ej. npx -y ...):' : 'URL del MCP:';
            inp.placeholder = isStd ? 'npx -y @modelcontextprotocol/server-filesystem .' : 'http://127.0.0.1:3000/mcp';
          };
        }, 20);
      },
      async connectServer(srv) {
        if (srv.type === 'stdio') {
          const parts = Utils.parseMcpCommand(srv.target);
          if (!parts) {
            Utils.toast('No se ejecutó el comando MCP: formato inseguro o no compatible.', 'error');
            return;
          }
          if (Term.connected()) {
            const os = $id('agent-os').value;
            const args = parts.map(part => Utils.shellQuote(part, os)).join(' ');
            Term.run((os === 'win' ? '& ' : '') + args);
          }
          else {
            const cfg = JSON.stringify({ mcpServers: { [srv.name]: { command: parts[0], args: parts.slice(1) } } }, null, 2);
            Utils.copyToClipboard(cfg, 'Config JSON mcpServers copiada (o conecta el terminal para ejecutarlo)');
          }
          return;
        }
        try {
          const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream' };
          if (srv.tokenEncrypted) {
            const token = await this.unlockToken(srv);
            if (token === null) return;
            headers['Authorization'] = 'Bearer ' + token;
          }
          const res = await fetch(srv.target, {
            method: 'POST',
            headers,
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'FrontIDE', version: '1.0' } } })
          });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          srv.status = 'conectado';
          await this.persist();
          this.render();
          Utils.toast(`MCP ${srv.name} conectado`, 'success');
        } catch (err) {
          srv.status = 'error';
          this.render();
          Utils.toast(`No se pudo conectar a ${srv.name}: ${err.message}`, 'error');
        }
      },
      unlockToken(srv) {
        return new Promise(resolve => {
          let settled = false;
          const finish = value => {
            if (settled) return;
            settled = true;
            $id('app-modal').classList.add('hidden');
            resolve(value);
          };
          Modal.open({
            title: `Desbloquear token MCP: ${srv.name}`,
            bodyHtml: '<label class="block text-[#bbbbbb] mb-1">Clave maestra:</label><input id="mcp-unlock-pass" type="password" class="w-full px-2.5 py-1.5 rounded bg-[#3c3c3c] border border-[#555] text-white" />',
            confirmText: 'Conectar',
            onConfirm: () => {
              const password = $id('mcp-unlock-pass').value;
              if (!password) {
                Utils.toast('Ingresa la clave maestra.', 'warn');
                return false;
              }
              ApiKeyVault.decryptText(srv.tokenEncrypted, password)
                .then(finish)
                .catch(() => Utils.toast('Clave maestra incorrecta.', 'error'));
              return false;
            }
          });
          $id('modal-close-btn').onclick = () => finish(null);
          $id('modal-cancel-btn').onclick = () => finish(null);
        });
      },
      render() {
        const box = $id('mcp-list');
        if (!box) return;
        if (!this.servers.length) {
          box.innerHTML = '<p class="text-[11px] text-[#858585]">Sin servidores MCP. Pulsa + MCP para conectar el tuyo.</p>';
          return;
        }
        box.innerHTML = '';
        this.servers.forEach(s => {
          const row = document.createElement('div');
          row.className = 'flex items-center justify-between gap-1 p-1.5 rounded bg-[#1e1e1e] border border-[#3e3e42]';
          const badge = s.status === 'conectado' ? 'text-emerald-400' : s.status === 'error' ? 'text-rose-400' : 'text-[#858585]';
          row.innerHTML = `
            <div class="min-w-0 flex-1">
              <div class="text-white font-medium truncate">${Utils.escapeHtml(s.name)} <span class="text-[10px] ${badge}">(${Utils.escapeHtml(s.status || 'guardado')})</span></div>
              <div class="text-[10px] text-[#858585] font-mono truncate">${Utils.escapeHtml(s.target)}</div>
            </div>
            <button class="mcp-go px-1.5 py-0.5 rounded bg-[#007acc] hover:bg-[#0062a3] text-white text-[10px]">${s.type === 'stdio' ? 'Usar' : 'Conectar'}</button>
            <button class="mcp-del px-1 text-rose-400 hover:text-rose-300 text-xs" title="Eliminar">×</button>
          `;
          row.querySelector('.mcp-go').onclick = () => this.connectServer(s);
          row.querySelector('.mcp-del').onclick = async () => { this.servers = this.servers.filter(x => x.id !== s.id); await this.persist(); this.render(); };
          box.appendChild(row);
        });
      }
    };

    const ExtensionsManager = {
      storeKey: 'editor_extensions',
      enabled: new Set(['html-snippets', 'css-snippets', 'js-snippets', 'auto-close-tags', 'word-wrap', 'bracket-colors', 'selection-highlight', 'linked-editing', 'color-picker', 'live-linter']),
      disposables: [],
      autoCloseBound: false,
      autoSaveTimer: null,
      lintTimer: null,
      catalog: [
        { id: 'live-linter', name: 'Validador en vivo (JS y HTML)', desc: 'Subraya errores de sintaxis JS y etiquetas HTML en tiempo real.' },
        { id: 'linked-editing', name: 'Edición enlazada de etiquetas', desc: 'Al cambiar <div> cambia </div> automáticamente al mismo tiempo.' },
        { id: 'color-picker', name: 'Selector de color en código', desc: 'Muestra cuadritos de color clicables junto a #hex y rgb() en CSS/HTML.' },
        { id: 'emmet-expand', name: 'Emmet rápido (Alt+E)', desc: 'Expande abreviaturas como div.card o ul>li*3 en HTML al pulsar Alt+E.' },
        { id: 'lorem-ipsum', name: 'Generador Lorem Ipsum', desc: 'Escribe lorem o lorem-p en el editor para insertar texto de relleno.' },
        { id: 'code-stats', name: 'Contador de líneas y caracteres', desc: 'Muestra el total de líneas y caracteres junto a la posición del cursor.' },
        { id: 'zen-mode', name: 'Modo Zen (Sin distracciones)', desc: 'Oculta barra lateral y vista previa para enfocarte solo en el código.' },
        { id: 'code-rulers', name: 'Regla guía (80/100) y ligaduras', desc: 'Activa ligaduras de fuente y guías verticales de 80 y 100 columnas.' },
        { id: 'html-snippets', name: 'Snippets HTML y Emmet', desc: 'Autocompleta !, card, nav, form, grid, flex y btn en HTML.' },
        { id: 'css-snippets', name: 'Snippets CSS rápidos', desc: 'Autocompleta flex-center, grid-auto, card, var, media y btn en CSS.' },
        { id: 'js-snippets', name: 'Snippets JavaScript', desc: 'Autocompleta fn, afn, clg, fetch, dom, ev, ls-get y ls-set en JS.' },
        { id: 'auto-close-tags', name: 'Auto-cerrar etiquetas HTML', desc: 'Inserta </etiqueta> automáticamente al escribir >.' },
        { id: 'auto-format', name: 'Auto-formatear al guardar', desc: 'Ejecuta Prettier automáticamente cada vez que guardas (Ctrl+S).' },
        { id: 'word-wrap', name: 'Ajuste de línea (Word Wrap)', desc: 'Ajusta líneas largas al ancho del editor sin scroll horizontal.' },
        { id: 'minimap', name: 'Minimapa de código', desc: 'Muestra la vista en miniatura a la derecha del editor.' },
        { id: 'sticky-scroll', name: 'Sticky Scroll', desc: 'Mantiene fija arriba la función o etiqueta actual al hacer scroll.' },
        { id: 'bracket-colors', name: 'Llaves con colores y guías', desc: 'Colorea pares de () {} [] y muestra guías de indentación.' },
        { id: 'selection-highlight', name: 'Resaltar coincidencias', desc: 'Resalta en el archivo todas las ocurrencias de la palabra seleccionada.' },
        { id: 'line-highlight', name: 'Resaltar línea activa', desc: 'Resalta toda la fila donde está el cursor.' },
        { id: 'smooth-cursor', name: 'Cursor y scroll suaves', desc: 'Activa animación fluida en el cursor y al desplazarse.' },
        { id: 'render-whitespace', name: 'Mostrar espacios ocultos', desc: 'Muestra puntos para espacios y flechas para tabulaciones.' },
        { id: 'auto-save', name: 'Auto-guardado (1.5 s)', desc: 'Guarda automáticamente los cambios al dejar de escribir.' },
        { id: 'light-theme', name: 'Tema claro del editor', desc: 'Cambia el editor entre modo oscuro y claro.' },
        { id: 'font-large', name: 'Fuente grande (16px)', desc: 'Aumenta el tamaño de letra del editor a 16px.' }
      ],
      async init() {
        const allMeta = await StorageDB.getAll('meta');
        const found = allMeta.find(m => m.key === this.storeKey);
        if (found && Array.isArray(found.value)) this.enabled = new Set(found.value);
        $id('ext-search-input').addEventListener('input', () => this.render());
        this.bindEditorHooks();
        this.applyAll();
        this.render();
      },
      async persist() {
        await StorageDB.put('meta', { key: this.storeKey, value: Array.from(this.enabled) });
      },
      bindEditorHooks() {
        if (this.autoCloseBound || !EditorManager.editor) return;
        this.autoCloseBound = true;
        const ed = EditorManager.editor;
        const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
        ed.onDidChangeModelContent((ev) => {
          if (this.enabled.has('auto-save') && !EditorManager.isSwitching && FileSystemManager.activeFile) {
            clearTimeout(this.autoSaveTimer);
            this.autoSaveTimer = setTimeout(() => EditorManager.saveActiveFile(false), 1500);
          }
          if (!this.enabled.has('auto-close-tags') || EditorManager.isSwitching) return;
          const model = ed.getModel();
          if (!model || model.getLanguageId() !== 'html') return;
          const ch = ev.changes && ev.changes[0];
          if (!ch || ch.text !== '>') return;
          const pos = ed.getPosition();
          if (!pos) return;
          const line = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
          const m = line.match(/<([a-zA-Z][a-zA-Z0-9-]*)(?:\s[^>]*)?>$/);
          if (!m || line.endsWith('/>')) return;
          const tag = m[1].toLowerCase();
          if (voidTags.has(tag)) return;
          setTimeout(() => {
            ed.executeEdits('auto-close', [{
              range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column),
              text: `</${m[1]}>`
            }]);
            ed.setPosition(pos);
          }, 0);
        });
        ed.onDidChangeModelContent(() => {
          clearTimeout(this.lintTimer);
          this.lintTimer = setTimeout(() => this.runLinter(), 400);
          this.updateStats();
        });
        ed.onDidChangeModel(() => {
          setTimeout(() => { this.runLinter(); this.updateStats(); }, 50);
        });
        ed.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.KeyE, () => {
          if (this.enabled.has('emmet-expand')) this.expandEmmet();
        });
        window.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && this.enabled.has('zen-mode')) this.toggle('zen-mode');
        });
      },
      expandEmmet() {
        const ed = EditorManager.editor;
        const model = ed && ed.getModel();
        if (!model || model.getLanguageId() !== 'html') return;
        const pos = ed.getPosition();
        const line = model.getLineContent(pos.lineNumber);
        const before = line.slice(0, pos.column - 1);
        const m = before.match(/([a-zA-Z0-9.#>*_-]+)$/);
        if (!m) return;
        const abbr = m[1];
        const parts = abbr.split('>');
        const buildNode = (token) => {
          const mul = token.match(/\*(\d+)$/);
          const count = mul ? Math.min(20, Number(mul[1])) : 1;
          const clean = mul ? token.slice(0, -mul[0].length) : token;
          const idM = clean.match(/#([a-zA-Z0-9_-]+)/);
          const classes = (clean.match(/\.([a-zA-Z0-9_-]+)/g) || []).map(c => c.slice(1));
          const tag = (clean.replace(/[#\.][a-zA-Z0-9_-]+/g, '') || 'div');
          let attrs = (idM ? ` id="${idM[1]}"` : '') + (classes.length ? ` class="${classes.join(' ')}"` : '');
          return { tag, attrs, count };
        };
        let html = '';
        if (parts.length === 1) {
          const n = buildNode(parts[0]);
          html = Array.from({ length: n.count }, () => `<${n.tag}${n.attrs}></${n.tag}>`).join('\n');
        } else {
          const parent = buildNode(parts[0]);
          const child = buildNode(parts[1]);
          const inner = Array.from({ length: child.count }, () => `  <${child.tag}${child.attrs}></${child.tag}>`).join('\n');
          html = `<${parent.tag}${parent.attrs}>\n${inner}\n</${parent.tag}>`;
        }
        ed.executeEdits('emmet', [{
          range: new monaco.Range(pos.lineNumber, pos.column - abbr.length, pos.lineNumber, pos.column),
          text: html
        }]);
      },
      runLinter() {
        const ed = EditorManager.editor;
        const model = ed && ed.getModel();
        if (!model || typeof monaco === 'undefined') return;
        if (!this.enabled.has('live-linter')) {
          monaco.editor.setModelMarkers(model, 'frontide-linter', []);
          return;
        }
        const lang = model.getLanguageId();
        const text = model.getValue();
        const markers = [];
        if (lang === 'javascript') {
          try { new Function(text); } catch (err) {
            markers.push({
              severity: monaco.MarkerSeverity.Error,
              message: err.message,
              startLineNumber: 1, startColumn: 1,
              endLineNumber: 1, endColumn: 20
            });
          }
        } else if (lang === 'html') {
          if (text.trim() && !/<!doctype\s+html>/i.test(text)) {
            markers.push({
              severity: monaco.MarkerSeverity.Warning,
              message: 'Falta <!DOCTYPE html> al inicio del documento',
              startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 10
            });
          }
        }
        monaco.editor.setModelMarkers(model, 'frontide-linter', markers);
      },
      updateStats() {
        const el = $id('editor-cursor-pos');
        const ed = EditorManager.editor;
        const model = ed && ed.getModel();
        if (!el || !model || !this.enabled.has('code-stats')) return;
        const base = el.textContent.split(' | ')[0];
        el.textContent = `${base} | ${model.getLineCount()} líneas · ${model.getValueLength()} chars`;
      },
      applyAll() {
        const ed = EditorManager.editor;
        if (!ed || typeof monaco === 'undefined') return;
        ed.updateOptions({
          wordWrap: this.enabled.has('word-wrap') ? 'on' : 'off',
          minimap: { enabled: this.enabled.has('minimap') },
          bracketPairColorization: { enabled: this.enabled.has('bracket-colors') },
          guides: { indentation: this.enabled.has('bracket-colors') },
          stickyScroll: { enabled: this.enabled.has('sticky-scroll') },
          renderWhitespace: this.enabled.has('render-whitespace') ? 'all' : 'none',
          cursorSmoothCaretAnimation: this.enabled.has('smooth-cursor') ? 'on' : 'off',
          smoothScrolling: this.enabled.has('smooth-cursor'),
          renderLineHighlight: this.enabled.has('line-highlight') ? 'all' : 'line',
          occurrencesHighlight: this.enabled.has('selection-highlight') ? 'singleFile' : 'off',
          selectionHighlight: this.enabled.has('selection-highlight'),
          linkedEditing: this.enabled.has('linked-editing'),
          colorDecorators: this.enabled.has('color-picker'),
          fontLigatures: this.enabled.has('code-rulers'),
          rulers: this.enabled.has('code-rulers') ? [80, 100] : [],
          fontSize: this.enabled.has('font-large') ? 16 : 14
        });
        monaco.editor.setTheme(this.enabled.has('light-theme') ? 'vs' : 'vs-dark');
        this.runLinter();
        this.updateStats();

        const zen = this.enabled.has('zen-mode');
        const sb = $id('sidebar-container'), rp = $id('right-pane'), r1 = $id('resizer-sidebar'), r2 = $id('resizer-preview');
        if (sb && rp) {
          if (zen) {
            rp.dataset.wasOpen = rp.classList.contains('hidden') ? '0' : '1';
            sb.classList.add('hidden');
            if (r1) r1.classList.add('hidden');
            rp.classList.add('hidden');
            if (r2) r2.classList.add('hidden');
          } else {
            sb.classList.remove('hidden');
            if (r1) r1.classList.remove('hidden');
            if (rp.dataset.wasOpen === '1') {
              rp.classList.remove('hidden');
              if (r2) r2.classList.remove('hidden');
            }
          }
          let zenBtn = $id('btn-exit-zen');
          if (zen && !zenBtn) {
            zenBtn = document.createElement('button');
            zenBtn.id = 'btn-exit-zen';
            zenBtn.className = 'fixed bottom-4 right-4 z-50 px-3 py-1.5 rounded bg-[#007acc] hover:bg-[#0062a3] text-white text-xs font-medium shadow-lg';
            zenBtn.textContent = 'Salir del Modo Zen (Esc)';
            zenBtn.onclick = () => this.toggle('zen-mode');
            document.body.appendChild(zenBtn);
          } else if (!zen && zenBtn) {
            zenBtn.remove();
          }
          setTimeout(() => { try { ed.layout(); } catch (e) {} }, 60);
        }

        this.disposables.forEach(d => d.dispose());
        this.disposables = [];
        const reg = (lang, listFn) => {
          this.disposables.push(monaco.languages.registerCompletionItemProvider(lang, {
            provideCompletionItems: (model, position) => {
              const word = model.getWordUntilPosition(position);
              const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
              const mk = (label, insertText, doc) => ({
                label, kind: monaco.languages.CompletionItemKind.Snippet,
                insertText, insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                documentation: doc, range
              });
              return { suggestions: listFn(mk) };
            }
          }));
        };
        if (this.enabled.has('html-snippets')) {
          reg('html', (mk) => [
            mk('!', '<!DOCTYPE html>\n<html lang="es">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>${1:Mi Página}</title>\n</head>\n<body>\n  ${0}\n</body>\n</html>', 'Plantilla HTML5'),
            mk('card', '<div class="card">\n  <h3>${1:Título}</h3>\n  <p>${2:Descripción}</p>\n</div>', 'Tarjeta HTML'),
            mk('nav', '<nav>\n  <a href="#${1:inicio}">${2:Inicio}</a>\n  <a href="#${3:contacto}">${4:Contacto}</a>\n</nav>', 'Barra de navegación'),
            mk('form', '<form>\n  <label>${1:Nombre}</label>\n  <input type="text" placeholder="${2:Escribe aquí}" required />\n  <button type="submit">${3:Enviar}</button>\n</form>', 'Formulario básico'),
            mk('btn', '<button type="button" onclick="${1:}">${2:Aceptar}</button>', 'Botón'),
            mk('flex', '<div style="display:flex;gap:12px;align-items:center;">\n  ${0}\n</div>', 'Contenedor Flex'),
            mk('grid', '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;">\n  ${0}\n</div>', 'Contenedor Grid')
          ]);
        }
        if (this.enabled.has('css-snippets')) {
          reg('css', (mk) => [
            mk('flex-center', 'display: flex;\njustify-content: center;\nalign-items: center;\ngap: ${1:12px};', 'Centrado con Flexbox'),
            mk('grid-auto', 'display: grid;\ngrid-template-columns: repeat(auto-fit, minmax(${1:220px}, 1fr));\ngap: ${2:16px};', 'Grid responsivo'),
            mk('card', 'background: ${1:#1e293b};\nborder-radius: ${2:12px};\npadding: ${3:1.5rem};\nbox-shadow: 0 8px 24px rgba(0,0,0,0.2);', 'Estilo de tarjeta'),
            mk('var', ':root {\n  --${1:primary}: ${2:#3b82f6};\n}', 'Variables CSS'),
            mk('media', '@media (max-width: ${1:768px}) {\n  ${0}\n}', 'Media Query móvil'),
            mk('btn', 'padding: 10px 18px;\nborder: none;\nborder-radius: 8px;\ncursor: pointer;\nbackground: ${1:#007acc};\ncolor: #fff;', 'Estilo de botón')
          ]);
        }
        if (this.enabled.has('js-snippets')) {
          reg('javascript', (mk) => [
            mk('fn', 'function ${1:nombre}(${2:params}) {\n  ${0}\n}', 'Función'),
            mk('afn', 'const ${1:nombre} = (${2:params}) => {\n  ${0}\n};', 'Función flecha'),
            mk('clg', 'console.log(${1:valor});', 'Console log'),
            mk('fetch', 'const res = await fetch(\'${1:url}\');\nconst data = await res.json();', 'Fetch JSON'),
            mk('dom', 'const ${1:el} = document.querySelector(\'${2:#id}\');', 'Seleccionar elemento DOM'),
            mk('ev', '${1:el}.addEventListener(\'${2:click}\', (e) => {\n  ${0}\n});', 'Event Listener'),
            mk('ls-get', 'JSON.parse(localStorage.getItem(\'${1:clave}\') || \'[]\')', 'Leer localStorage'),
            mk('ls-set', 'localStorage.setItem(\'${1:clave}\', JSON.stringify(${2:valor}));', 'Guardar en localStorage')
          ]);
        }
        if (this.enabled.has('lorem-ipsum')) {
          ['html', 'javascript', 'css'].forEach(l => reg(l, (mk) => [
            mk('lorem', 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.', 'Texto Lorem corto'),
            mk('lorem-p', 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam.', 'Párrafo Lorem Ipsum')
          ]));
        }
      },
      async toggle(id) {
        if (this.enabled.has(id)) this.enabled.delete(id);
        else this.enabled.add(id);
        await this.persist();
        this.applyAll();
        this.render();
      },
      render() {
        const box = $id('ext-list-container');
        if (!box) return;
        const q = ($id('ext-search-input').value || '').toLowerCase().trim();
        $id('ext-active-count').textContent = `${this.enabled.size} activas`;
        const list = this.catalog.filter(x => !q || x.name.toLowerCase().includes(q) || x.desc.toLowerCase().includes(q));
        if (!list.length) {
          box.innerHTML = '<p class="text-xs text-[#858585] text-center py-6">No hay extensiones que coincidan.</p>';
          return;
        }
        box.innerHTML = '';
        list.forEach(ext => {
          const on = this.enabled.has(ext.id);
          const card = document.createElement('div');
          card.className = 'p-2.5 rounded bg-[#1e1e1e] border border-[#3e3e42] space-y-1.5';
          card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
              <div class="text-xs font-semibold text-white">${Utils.escapeHtml(ext.name)}</div>
              <span class="text-[10px] px-1.5 py-0.5 rounded ${on ? 'bg-emerald-950 text-emerald-300 border border-emerald-700' : 'bg-[#2d2d2d] text-[#858585]'}">${on ? 'Activa' : 'Inactiva'}</span>
            </div>
            <p class="text-[11px] text-[#aaaaaa] leading-snug">${Utils.escapeHtml(ext.desc)}</p>
            <button class="ext-toggle w-full py-1 rounded text-[11px] font-medium ${on ? 'bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white' : 'bg-[#007acc] hover:bg-[#0062a3] text-white'}">${on ? 'Desactivar' : 'Activar'}</button>
          `;
          card.querySelector('.ext-toggle').onclick = () => this.toggle(ext.id);
          box.appendChild(card);
        });
      }
    };

    const TaskConnector = {
      storeKey: 'agent_app_tasks',
      tasks: [],
      async init() {
        const allMeta = await StorageDB.getAll('meta');
        const found = allMeta.find(m => m.key === this.storeKey);
        this.tasks = found && Array.isArray(found.value) ? found.value : [];
        $id('agent-task-form').addEventListener('submit', async (e) => {
          e.preventDefault();
          const inp = $id('agent-task-input');
          const text = inp.value.trim();
          if (!text) return;
          this.tasks.push({ id: 't-' + Date.now(), text, done: false });
          inp.value = '';
          await this.persist();
          this.render();
        });
        $id('btn-sync-tasks-md').addEventListener('click', () => this.syncMarkdown(true));
        this.render();
      },
      async persist() {
        await StorageDB.put('meta', { key: this.storeKey, value: this.tasks });
      },
      async syncMarkdown(openIt = false) {
        const lines = ['# Tareas de la App', ''];
        if (!this.tasks.length) lines.push('- [ ] Sin tareas pendientes');
        else this.tasks.forEach(t => lines.push(`- [${t.done ? 'x' : ' '}] ${t.text}`));
        const md = lines.join('\n') + '\n';
        const path = 'TASKS.md';
        if (FileSystemManager.files.has(path)) {
          const rec = { path, content: md, updatedAt: Date.now() };
          FileSystemManager.files.set(path, rec);
          await StorageDB.put('files', rec);
          if (openIt) FileSystemManager.openFile(path);
        } else {
          await FileSystemManager.createFile(path, md);
        }
        if (openIt) Utils.toast('TASKS.md guardado en el proyecto', 'success');
      },
      async sendToAgent(task) {
        await this.syncMarkdown(false);
        const agentKey = $id('agent-which').value;
        const os = $id('agent-os').value;
        const skillId = $id('agent-skill-select').value;
        const skill = skillId && typeof SkillsLibrary !== 'undefined' ? SkillsLibrary.skills.find(s => s.id === skillId) : null;
        let skillRef = '';
        if (skill) {
          const path = await SkillsLibrary.saveToProject(skill);
          skillRef = ` siguiendo la skill en ${path}`;
        }
        const prompt = `Desarrolla esta tarea en la app${skillRef}: ${task.text}. Revisa TASKS.md y los archivos del proyecto.`;
        const safe = prompt.replace(/"/g, '\\"');
        let cmd = '';
        if (agentKey === 'ollama') {
          cmd = os === 'win'
            ? `"${safe}" | ollama run llama3.2`
            : `printf "%s\n" "${safe}" | ollama run llama3.2`;
        } else if (agentKey === 'oc') {
          cmd = `opencode run "${safe}"`;
        } else {
          cmd = `copilot -p "${safe}"`;
        }
        if (Term.connected()) {
          Term.run(cmd);
          Utils.toast('Tarea enviada al agente en la terminal', 'success');
        } else {
          Utils.copyToClipboard(cmd, 'TASKS.md actualizado y comando copiado. Conecta la terminal y pégalo');
        }
      },
      render() {
        const box = $id('agent-tasks-list');
        if (!box) return;
        if (!this.tasks.length) {
          box.innerHTML = '<p class="text-[11px] text-[#858585]">Agrega tareas para que los agentes las desarrollen en tu app.</p>';
          return;
        }
        box.innerHTML = '';
        this.tasks.forEach(t => {
          const row = document.createElement('div');
          row.className = 'flex items-center justify-between gap-1 p-1.5 rounded bg-[#1e1e1e] border border-[#3e3e42]';
          row.innerHTML = `
            <button class="tk-done text-xs px-1 ${t.done ? 'text-emerald-400' : 'text-[#858585] hover:text-white'}" title="Marcar hecha">${t.done ? '☑' : '☐'}</button>
            <span class="flex-1 truncate ${t.done ? 'line-through text-[#858585]' : 'text-white'}" title="${Utils.escapeHtml(t.text)}">${Utils.escapeHtml(t.text)}</span>
            <button class="tk-send px-1.5 py-0.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-[10px]" title="Enviar tarea al agente seleccionado">Enviar</button>
            <button class="tk-del px-1 text-rose-400 hover:text-rose-300 text-xs" title="Eliminar">×</button>
          `;
          row.querySelector('.tk-done').onclick = async () => { t.done = !t.done; await this.persist(); this.render(); };
          row.querySelector('.tk-send').onclick = () => this.sendToAgent(t);
          row.querySelector('.tk-del').onclick = async () => { this.tasks = this.tasks.filter(x => x.id !== t.id); await this.persist(); this.render(); };
          box.appendChild(row);
        });
      }
    };

    const AppInstaller = {
      deferredPrompt: null,
      init() {
        if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
          navigator.serviceWorker.register('sw.js').catch(() => {});
        }

        window.addEventListener('beforeinstallprompt', (e) => {
          e.preventDefault();
          this.deferredPrompt = e;
        });

        if ($id('btn-brand-download')) $id('btn-brand-download').addEventListener('click', () => this.installApp());
        if ($id('btn-activity-download')) $id('btn-activity-download').addEventListener('click', () => this.installApp());
      },
      async installApp() {
        if (this.deferredPrompt) {
          this.deferredPrompt.prompt();
          await this.deferredPrompt.userChoice;
          this.deferredPrompt = null;
          return;
        }
        const isHttp = location.protocol.startsWith('http');
        Modal.open({
          title: 'Instalar FrontIDE como App Web',
          bodyHtml: isHttp
            ? `<p class="text-xs text-[#cccccc] leading-relaxed">Para instalar FrontIDE como aplicación con su <code>favicon.ico</code>:</p>
               <ul class="text-xs text-[#aaaaaa] list-disc pl-4 space-y-1">
                 <li>Haz clic en el icono <strong>Instalar</strong> en la barra de direcciones de Chrome/Edge.</li>
                 <li>O abre el menú del navegador (<strong>⋮</strong>) → <strong>Guardar y compartir</strong> → <strong>Instalar página como aplicación</strong>.</li>
               </ul>`
            : `<p class="text-xs text-[#cccccc] leading-relaxed">Los navegadores no permiten instalar una App Web desde <code>file://</code>.</p>
               <p class="text-xs text-[#aaaaaa]">Abre <strong>Iniciar-FrontIDE.bat</strong> (o ejecuta <code>node bridge\\frontide-bridge.js</code>) para abrir FrontIDE en <code>http://127.0.0.1:5501</code> y luego pulsa aquí para instalarla como App Web.</p>`,
          confirmText: 'Entendido',
          onConfirm: () => {}
        });
      }
    };

    // Sincronización bidireccional con una carpeta real del disco (File System Access API: Chrome / Edge)
    const Sync = {
      root: null, timer: null, silent: false, mt: {},
      exts: /\.(html?|css|js|mjs|json|md|txt|svg|sql|db|sqlite|sqlite3|yml|yaml|env|bak|dmp|conf|rules|csv)$/i, skip: /^(node_modules|\.git)$/,
      async link() {
        if (!window.showDirectoryPicker) return Utils.toast('Vincular carpetas requiere Chrome o Edge', 'warn');
        try { this.root = await showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { return; }
        const had = await this.pull(true);
        if (!had) { for (const f of FileSystemManager.files.values()) await this.write(f); }
        clearInterval(this.timer);
        this.timer = setInterval(() => this.pull(), 2000);
        $id('link-folder-label').textContent = 'Carpeta vinculada: ' + this.root.name;
        Utils.toast('Carpeta vinculada. Los cambios del agente aparecerán en el editor', 'success');
      },
      async walk(dir, pre, out) {
        for await (const [name, h] of dir.entries()) {
          if (this.skip.test(name)) continue;
          if (h.kind === 'directory') { out.folders.push(pre + name); await this.walk(h, pre + name + '/', out); }
          else if (this.exts.test(name)) out.files.push([pre + name, h]);
        }
      },
      async pull(first) {
        if (!this.root) return 0;
        const out = { files: [], folders: [] }, FS = FileSystemManager, changed = [];
        try { await this.walk(this.root, '', out); } catch (e) { return 0; }
        this.silent = true;
        try {
          for (const f of out.folders) if (!FS.folders.has(f)) { FS.folders.add(f); await StorageDB.put('folders', { path: f }); changed.push(f); }
          for (const [p, h] of out.files) {
            const file = await h.getFile();
            if (this.mt[p] === file.lastModified) continue;
            this.mt[p] = file.lastModified;
            const text = await file.text(), cur = FS.files.get(p);
            if (cur && cur.content === text) continue;
            const rec = { path: p, content: text, updatedAt: Date.now() };
            FS.files.set(p, rec); await StorageDB.put('files', rec); changed.push(p);
          }
        } finally { this.silent = false; }
        if (changed.length) {
          FS.renderTree(); try { FS.updateHtmlEntrySelector(); } catch (e) {}
          if (FS.activeFile && changed.includes(FS.activeFile)) EditorManager.loadFile(FS.activeFile);
          PreviewLiveServer.renderPreview(true);
          if (!first) Utils.toast('Cambios desde disco: ' + changed.length + ' archivo(s)', 'info');
        }
        return out.files.length;
      },
      async write(rec) {
        let dir = this.root; const parts = rec.path.split('/'), name = parts.pop();
        for (const d of parts) dir = await dir.getDirectoryHandle(d, { create: true });
        const fh = await dir.getFileHandle(name, { create: true }), w = await fh.createWritable();
        await w.write(rec.content); await w.close();
        this.mt[rec.path] = (await fh.getFile()).lastModified;
      }
    };
    const _dbPut = StorageDB.put.bind(StorageDB);
    StorageDB.put = async function (s, i) {
      await _dbPut(s, i);
      if (s === 'files') {
        if (Sync.root && !Sync.silent) Sync.write(i).catch(() => {});
        if (typeof VersionHistory !== 'undefined' && VersionHistory.ready) VersionHistory.record(i.path, i.content, 'guardado');
      }
    };

    const VersionHistory = {
      storeKey: 'file_version_history',
      entries: [],
      ready: false,
      _saveTimer: null,
      async init() {
        const allMeta = await StorageDB.getAll('meta');
        const found = allMeta.find(m => m.key === this.storeKey);
        this.entries = found && Array.isArray(found.value) ? found.value : [];
        this.ready = true;
        $id('history-search-input').addEventListener('input', () => this.render());
        $id('history-filter').addEventListener('change', () => this.render());
        $id('btn-clear-history').addEventListener('click', async () => {
          this.entries = [];
          await this.persist();
          this.render();
          Utils.toast('Historial vaciado', 'info');
        });
        this.render();
      },
      async persist() {
        await _dbPut('meta', { key: this.storeKey, value: this.entries });
      },
      record(path, content, kind = 'guardado') {
        if (!path || typeof content !== 'string') return;
        const lastSame = this.entries.find(e => e.path === path);
        if (lastSame && lastSame.content === content && lastSame.kind === kind) return;
        this.entries.unshift({
          id: 'vh-' + Date.now() + '-' + Math.random().toString(36).slice(2, 5),
          path,
          content,
          kind,
          ts: Date.now()
        });
        if (this.entries.length > 80) this.entries.length = 80;
        clearTimeout(this._saveTimer);
        this._saveTimer = setTimeout(() => { this.persist().catch(() => {}); this.render(); }, 150);
      },
      async restore(entry) {
        const FS = FileSystemManager;
        const parts = entry.path.split('/');
        for (let i = 1; i < parts.length; i++) {
          const fp = parts.slice(0, i).join('/');
          if (!FS.folders.has(fp)) {
            FS.folders.add(fp);
            await StorageDB.put('folders', { path: fp });
          }
          FS.expandedFolders.add(fp);
        }
        const rec = { path: entry.path, content: entry.content, updatedAt: Date.now() };
        FS.files.set(entry.path, rec);
        await _dbPut('files', rec);
        if (Sync.root && !Sync.silent) Sync.write(rec).catch(() => {});
        FS.dirtyFiles.delete(entry.path);
        FS.updateHtmlEntrySelector();
        FS.renderTree();
        FS.openFile(entry.path);
        EditorManager.loadFile(entry.path);
        PreviewLiveServer.triggerReload(true);
        Utils.toast(`Restaurado: ${entry.path}`, 'success');
      },
      preview(entry) {
        Modal.open({
          title: `Vista previa: ${entry.path}`,
          bodyHtml: `<pre class="max-h-72 overflow-auto text-[11px] font-mono bg-[#1e1e1e] p-2 rounded border border-[#3e3e42] text-[#cccccc] whitespace-pre-wrap selectable">${Utils.escapeHtml(entry.content)}</pre>`,
          confirmText: 'Recuperar esta versión',
          onConfirm: () => this.restore(entry)
        });
      },
      render() {
        const box = $id('history-list-container');
        if (!box) return;
        const q = ($id('history-search-input').value || '').toLowerCase().trim();
        const mode = $id('history-filter').value;
        const active = FileSystemManager.activeFile;
        const list = this.entries.filter(e => {
          if (q && !e.path.toLowerCase().includes(q)) return false;
          if (mode === 'eliminado' && e.kind !== 'eliminado') return false;
          if (mode === 'active' && e.path !== active) return false;
          return true;
        });
        if (!list.length) {
          box.innerHTML = '<p class="text-xs text-[#858585] text-center py-6">Sin versiones guardadas aún.</p>';
          return;
        }
        box.innerHTML = '';
        list.forEach(e => {
          const d = new Date(e.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          const isDel = e.kind === 'eliminado';
          const card = document.createElement('div');
          card.className = 'p-2 rounded bg-[#1e1e1e] border border-[#3e3e42] space-y-1.5';
          card.innerHTML = `
            <div class="flex items-center justify-between gap-1">
              <span class="text-xs font-mono text-white truncate" title="${Utils.escapeHtml(e.path)}">${Utils.escapeHtml(e.path)}</span>
              <span class="text-[10px] px-1.5 py-0.5 rounded shrink-0 ${isDel ? 'bg-rose-950 text-rose-300 border border-rose-700' : 'bg-sky-950 text-sky-300 border border-sky-700'}">${isDel ? 'Eliminado' : 'Guardado'}</span>
            </div>
            <div class="text-[10px] text-[#858585]">${d} · ${e.content.split('\n').length} líneas</div>
            <div class="flex gap-1">
              <button class="vh-rest flex-1 py-1 rounded bg-[#007acc] hover:bg-[#0062a3] text-white text-[11px] font-medium">Recuperar</button>
              <button class="vh-view px-2 py-1 rounded bg-[#3c3c3c] hover:bg-[#4a4a4a] text-white text-[11px]">Ver</button>
            </div>
          `;
          card.querySelector('.vh-rest').onclick = () => this.restore(e);
          card.querySelector('.vh-view').onclick = () => this.preview(e);
          box.appendChild(card);
        });
      }
    };

    // ----------------------------------------------------------------------------
    // ONBOARDING: TÉRMINOS, ELECCIÓN DE APP/WEB Y PERMISO DEL TERMINAL
    // ----------------------------------------------------------------------------
    const FEEDBACK_EMAIL = ''; // <-- Pon aquí tu correo para recibir errores/opiniones
    const Feedback = {
      send(message, email, type = 'Error/Opinión') {
        const msg = String(message || '').trim();
        const from = String(email || '').trim();
        if (!msg) { Utils.toast('Escribe un mensaje antes de enviar', 'warn'); return false; }
        if (!FEEDBACK_EMAIL.trim()) {
          Utils.toast('El correo de soporte no está configurado. No se abrió el correo.', 'warn');
          return false;
        }
        const subject = encodeURIComponent('FrontIDE — ' + type);
        const body = encodeURIComponent(msg + (from ? '\n\nContacto: ' + from : '') + '\n\n— Enviado desde FrontIDE');
        window.location.href = 'mailto:' + encodeURIComponent(FEEDBACK_EMAIL.trim()) + '?subject=' + subject + '&body=' + body;
        return true;
      }
    };
    const TERMS_VERSION = '2';
    const TERMS_HTML = [
      '<p><strong>1.</strong> FrontIDE es una herramienta de desarrollo que se ejecuta en tu navegador. Tus archivos y claves se guardan localmente en tu equipo (IndexedDB / localStorage).</p>',
      '<p><strong>2.</strong> Eres responsable del contenido que crees y de las credenciales / API keys que introduzcas. No compartas tus claves.</p>',
      '<p><strong>3.</strong> El software se ofrece "tal cual", sin garantías. El autor no se hace responsable de pérdidas de datos o daños derivados de su uso.</p>',
      '<p><strong>4.</strong> El uso de agentes de IA, terminal y conexiones MCP es bajo tu responsabilidad; revisa los comandos antes de ejecutarlos.</p>',
      '<p><strong>5.</strong> Puedes enviar errores u opiniones desde esta tarjeta; se abrirá tu cliente de correo.</p>',
      '<p><strong>6. Licencia propietaria.</strong> FrontIDE y sus materiales originales están reservados a su titular. Sin autorización escrita, no se permite copiarlos, modificarlos, redistribuirlos, sublicenciarlos ni comercializarlos. Comprar o recibir una copia no transfiere esos derechos; los derechos de uso para compradores deben constar en un acuerdo de licencia escrito independiente. Los componentes de terceros conservan sus propias licencias. Consulta el archivo LICENSE para el texto completo.</p>',
      '<p><strong>7.</strong> Al aceptar, confirmas que entiendes y aceptas estos términos.</p>'
    ].join('');

    const WelcomeGate = {
      TERMS_KEY: 'frontide_terms_v' + TERMS_VERSION,
      deferredPrompt: null,
      init() {
        this.el = $id('welcome-gate');
        if (!this.el) return;
        $id('wg-terms').innerHTML = TERMS_HTML;

        window.addEventListener('beforeinstallprompt', (e) => {
          e.preventDefault();
          this.deferredPrompt = e;
          this.refresh();
        });
        window.addEventListener('appinstalled', () => { this.deferredPrompt = null; this.refresh(); });
        try {
          window.matchMedia('(display-mode: standalone)').addEventListener('change', () => this.refresh());
        } catch (e) {}

        $id('wg-accept').checked = localStorage.getItem(this.TERMS_KEY) === 'accepted';
        $id('wg-term-ok').checked = localStorage.getItem('frontide_term_ok') === '1';
        $id('wg-web-risk').checked = localStorage.getItem('frontide_web_risk_v1') === 'accepted';
        $id('wg-accept').addEventListener('change', () => this.refresh());
        $id('wg-term-ok').addEventListener('change', () => this.refresh());
        $id('wg-web-risk').addEventListener('change', () => this.refresh());
        $id('wg-install-btn').addEventListener('click', () => this.install());
        $id('wg-recheck-btn').addEventListener('click', () => this.refresh());
        $id('wg-send').addEventListener('click', () => this.sendFeedback());
        $id('wg-continue').addEventListener('click', () => this.finish());
        if ($id('btn-show-terms')) $id('btn-show-terms').addEventListener('click', () => { this.el.classList.remove('hidden'); this.refresh(); });

        this.refresh();
        const accepted = localStorage.getItem(this.TERMS_KEY) === 'accepted';
        if (!accepted || !this.isAppReady()) this.el.classList.remove('hidden');
      },
      isStandalone() {
        return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
      },
      isLocalHost() {
        return location.hostname === '127.0.0.1' || location.hostname === 'localhost';
      },
      isAppReady() {
        return this.isStandalone() || this.isLocalHost();
      },
      install() {
        const dp = this.deferredPrompt || (typeof AppInstaller !== 'undefined' ? AppInstaller.deferredPrompt : null);
        if (dp) {
          dp.prompt();
          Promise.resolve(dp.userChoice).then(() => {
            this.deferredPrompt = null;
            if (typeof AppInstaller !== 'undefined') AppInstaller.deferredPrompt = null;
            this.refresh();
          });
          return;
        }
        if (typeof AppInstaller !== 'undefined' && AppInstaller.installApp) AppInstaller.installApp();
      },
      refresh() {
        const accepted = $id('wg-accept').checked;
        const termOk = $id('wg-term-ok').checked;
        const webRiskOk = $id('wg-web-risk').checked;
        const appOk = this.isAppReady() || webRiskOk;
        const standalone = this.isStandalone();
        const status = $id('wg-install-status');
        const installBtn = $id('wg-install-btn');
        installBtn.classList.remove('hidden');
        if (standalone) {
          status.innerHTML = '<span class="text-emerald-400">✓ App instalada y abierta en modo aplicación.</span>';
        } else if (webRiskOk) {
          status.innerHTML = '<span class="text-amber-300">✓ Versión web seleccionada; confirmaste que asumes los riesgos.</span>';
        } else if (appOk) {
          status.innerHTML = 'Abierta en localhost. Puedes instalarla como aplicación con el botón "Instalar app".';
        } else if (location.protocol === 'file:') {
          status.innerHTML = '<span class="text-amber-300">Abre la app con Iniciar-FrontIDE.bat (http://127.0.0.1) para poder instalarla.</span>';
        } else if (this.deferredPrompt) {
          status.innerHTML = 'Pulsa "Instalar app" para instalarla.';
        } else {
          status.innerHTML = 'Usa el menú del navegador → "Instalar aplicación", luego pulsa "Ya la instalé / Revisar".';
        }
        $id('wg-continue').disabled = !(accepted && termOk && appOk);
      },
      sendFeedback() {
        Feedback.send($id('wg-msg').value, $id('wg-email').value, 'Error/Opinión');
      },
      finish() {
        localStorage.setItem(this.TERMS_KEY, 'accepted');
        localStorage.setItem('frontide_term_ok', '1');
        if ($id('wg-web-risk').checked) localStorage.setItem('frontide_web_risk_v1', 'accepted');
        sessionStorage.setItem('frontide_term_ok', '1');
        Term.permitted = true;
        this.el.classList.add('hidden');
        Utils.toast('¡Listo! Términos aceptados y permisos concedidos.', 'success');
      }
    };

    // PANEL DE AYUDA: FEEDBACK POR CORREO, INSTALAR APP Y TÉRMINOS
    const HelpKit = {
      init() {
        const send = $id('help-send');
        const warning = $id('help-feedback-warning');
        const emailConfigured = Boolean(FEEDBACK_EMAIL.trim());
        if (warning) warning.classList.toggle('hidden', emailConfigured);
        if (send) send.disabled = !emailConfigured;
        if (send) send.addEventListener('click', () => this.send());
        const install = $id('help-install-btn');
        if (install) install.addEventListener('click', () => {
          if (typeof AppInstaller !== 'undefined' && AppInstaller.installApp) AppInstaller.installApp();
        });
        const terms = $id('help-terms-btn');
        if (terms) terms.addEventListener('click', () => {
          const gate = $id('welcome-gate');
          if (gate) {
            gate.classList.remove('hidden');
            if (typeof WelcomeGate !== 'undefined') WelcomeGate.refresh();
          }
        });
      },
      send() {
        const ok = Feedback.send($id('help-msg').value, $id('help-email').value, $id('help-type').value);
        if (ok) Utils.toast('Abriendo tu cliente de correo...', 'info');
      }
    };

    // ----------------------------------------------------------------------------
    // INICIALIZACIÓN PRINCIPAL DE LA APLICACIÓN
    // ----------------------------------------------------------------------------
    window.addEventListener('DOMContentLoaded', async () => {
      try {
        lucide.createIcons();
        LayoutManager.init();
        ConsoleManager.init();
        PreviewLiveServer.init();
        ZipManager.init();

        await StorageDB.init();
        await EditorManager.init();
        await FileSystemManager.init();
        await PromptLibrary.init();
        await SkillsLibrary.init();
        await AgentsKit.init();
        BackendKit.init();
        DesignKit.init();
        DatabaseKit.init();
        await ApiKeyVault.init();
        await McpConnector.init();
        await ExtensionsManager.init();
        await TaskConnector.init();
        await VersionHistory.init();
        AppInstaller.init();
        WelcomeGate.init();
        GitHubKit.init();
        HelpKit.init();

        // Botones globales de barra superior y explorador
        document.getElementById('btn-new-file').addEventListener('click', () => FileSystemManager.promptCreateFile());
        document.getElementById('btn-new-folder').addEventListener('click', () => FileSystemManager.promptCreateFolder());
        document.getElementById('btn-collapse-all').addEventListener('click', () => {
          FileSystemManager.expandedFolders.clear();
          FileSystemManager.renderTree();
        });

        document.getElementById('btn-save-now').addEventListener('click', () => EditorManager.saveActiveFile(true));

        document.getElementById('btn-new-project').addEventListener('click', () => {
          Modal.open({
            title: 'Nuevo Proyecto Base',
            bodyHtml: '<p>Se reemplazarán los archivos actuales por una plantilla limpia con <code>index.html</code>, <code>css/styles.css</code> y <code>js/app.js</code>. ¿Continuar?</p>',
            confirmText: 'Crear Nuevo Proyecto',
            onConfirm: () => FileSystemManager.resetToTemplate(true)
          });
        });

        // Atajo global Ctrl+S / Cmd+S fuera de Monaco
        window.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            EditorManager.saveActiveFile(true);
          }
        });

        PreviewLiveServer.renderPreview(true);
      } catch (error) {
        console.error('Error iniciando FrontIDE:', error);
        Utils.toast('Error al inicializar el entorno: ' + error.message, 'error');
      }
    });

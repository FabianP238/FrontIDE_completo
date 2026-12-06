export function normalizeWorkspacePath(raw) {
  const normalized = String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/+/g, '/');
  if (!normalized || normalized.startsWith('/') || normalized.includes('\u0000')) return '';
  const segments = normalized.split('/');
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) return '';
  return normalized;
}

export function isSafeZipEntry(rawName) {
  const normalized = String(rawName || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalized || normalized.includes('\u0000')) return false;
  return !normalized.split('/').some(segment => segment === '' || segment === '.' || segment === '..');
}

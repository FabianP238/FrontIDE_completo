export function resolveRelativeWorkspacePath(baseHtmlPath, refPath) {
  if (!refPath || /^(https?:|data:|blob:|\/\/|#)/i.test(refPath)) return null;
  const cleanRef = String(refPath).trim().replace(/\\/g, '/').split('?')[0].split('#')[0];
  if (!cleanRef || cleanRef.includes('\u0000')) return null;
  const baseParts = cleanRef.startsWith('/')
    ? []
    : String(baseHtmlPath).replace(/\\/g, '/').split('/').slice(0, -1);
  for (const part of cleanRef.replace(/^\/+/, '').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!baseParts.length) return null;
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return baseParts.join('/');
}

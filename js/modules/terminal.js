export function quotePowerShell(value) {
  return "'" + String(value).replace(/'/g, "''") + "'";
}

export function quoteBash(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'";
}

export function parseMcpCommand(target) {
  const text = String(target || '').trim();
  if (!text || text.length > 500 || !/^[A-Za-z0-9_./:@-]+(?:\s+[A-Za-z0-9_./:@-]+)*$/.test(text)) return null;
  const parts = text.split(/\s+/);
  if (!/^(npx|node|python|python3|uvx|docker|deno|bun)(?:\.cmd)?$/i.test(parts[0])) return null;
  if (parts.some(part => !/^[A-Za-z0-9_./:@-]+$/.test(part))) return null;
  return parts;
}

export function isSafeMcpHttpTarget(target) {
  try {
    const url = new URL(target);
    return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname);
  } catch {
    return false;
  }
}

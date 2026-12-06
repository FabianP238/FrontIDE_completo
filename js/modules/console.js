export function validatePreviewMessage(event, iframeWindow) {
  const data = event.data;
  if (event.source !== iframeWindow || !data || typeof data !== 'object') return null;
  if (typeof data.source !== 'string' || Object.keys(data).length > 6) return null;
  if (data.source === 'frontide-console') {
    if (data.level === 'clear' && Object.keys(data).length === 2) return data;
    if (['log', 'warn', 'error', 'info'].includes(data.level) &&
        typeof data.message === 'string' && new TextEncoder().encode(data.message).byteLength <= 16384) return data;
  }
  if (data.source === 'frontide-console-result' && Number.isSafeInteger(data.id)) {
    if (typeof data.message === 'string' && new TextEncoder().encode(data.message).byteLength <= 16384) return data;
    if (typeof data.error === 'string' && new TextEncoder().encode(data.error).byteLength <= 16384) return data;
  }
  return null;
}

export const VAULT_VERSION = 2;
export const PBKDF2_ITERATIONS = 600000;

export function payloadIterations(payload) {
  if (payload.version === undefined) return payload.iterations || 100000;
  return payload.iterations;
}

export function isSupportedPayload(payload) {
  if (!payload || typeof payload !== 'object') return false;
  const version = payload.version === undefined ? 1 : payload.version;
  const iterations = payloadIterations(payload);
  return (version === 1 || version === VAULT_VERSION) &&
    Number.isSafeInteger(iterations) && iterations >= 100000 && iterations <= 1000000 &&
    typeof payload.salt === 'string' && typeof payload.iv === 'string' && typeof payload.data === 'string';
}

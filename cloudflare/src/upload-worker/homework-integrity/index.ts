import { deriveIntegrityAttemptTokenKey } from '../../../../shared/integrity/attemptTokenCrypto.ts';

const encoder = new TextEncoder();

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
};

const fromBase64Url = (value: string): Uint8Array => {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

export interface IntegrityAttemptTokenClaims {
  readonly v: 1;
  readonly uid: string;
  readonly attemptId: string;
  readonly exp: number;
}

export async function issueIntegrityAttemptToken(
  secret: string,
  claims: Omit<IntegrityAttemptTokenClaims, 'v'>,
): Promise<string> {
  const key = await deriveIntegrityAttemptTokenKey(secret);
  const encoded = toBase64Url(encoder.encode(JSON.stringify({ v: 1, ...claims })));
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(encoded));
  return `${encoded}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifyIntegrityAttemptToken(
  secret: string,
  token: string,
  now = Date.now(),
): Promise<IntegrityAttemptTokenClaims | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, signature] = parts;
    if (!encoded || !signature) return null;
    const key = await deriveIntegrityAttemptTokenKey(secret);
    const sigBytes = fromBase64Url(signature);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      Uint8Array.from(sigBytes) as unknown as BufferSource,
      encoder.encode(encoded),
    );
    if (!valid) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(encoded))) as Partial<IntegrityAttemptTokenClaims>;
    if (
      claims.v !== 1
      || typeof claims.uid !== 'string'
      || typeof claims.attemptId !== 'string'
      || typeof claims.exp !== 'number'
      || !Number.isSafeInteger(claims.exp)
      || claims.exp <= now
    ) {
      return null;
    }
    return claims as IntegrityAttemptTokenClaims;
  } catch {
    return null;
  }
}

export { deriveIntegrityAttemptTokenKey };

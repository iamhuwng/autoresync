import { importPKCS8, SignJWT } from 'jose';
import type { ResultHandlesWorkerEnv } from './types.ts';

const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/firebase.database',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/datastore',
].join(' ');

interface CachedTokenEntry {
  readonly accessToken: string;
  readonly expiresAtMs: number;
  readonly identityKey: string;
}

interface CachedPrivateKeyEntry {
  readonly key: Awaited<ReturnType<typeof importPKCS8>>;
  readonly fingerprint: string;
}

let cachedPrivateKey: CachedPrivateKeyEntry | null = null;
let cachedToken: CachedTokenEntry | null = null;

export class ResultHandlesUpstreamError extends Error {
  constructor(readonly code: string, readonly status = 503) {
    super(code);
    this.name = 'ResultHandlesUpstreamError';
  }
}

export const resetResultHandlesOAuthCacheForTests = (): void => {
  cachedPrivateKey = null;
  cachedToken = null;
};

const parseServiceAccount = (env: ResultHandlesWorkerEnv): {
  readonly clientEmail: string;
  readonly privateKeyPem: string;
  readonly cacheFingerprint: string;
} => {
  const expectedIdentity = typeof env.RESULT_HANDLES_SERVICE_IDENTITY === 'string'
    ? env.RESULT_HANDLES_SERVICE_IDENTITY.trim()
    : '';
  const rawJson = typeof env.RESULT_HANDLES_GOOGLE_SA_KEY === 'string'
    ? env.RESULT_HANDLES_GOOGLE_SA_KEY.trim()
    : '';
  if (!expectedIdentity || !rawJson) {
    throw new ResultHandlesUpstreamError('service_account_unconfigured', 503);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new ResultHandlesUpstreamError('service_account_invalid', 503);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ResultHandlesUpstreamError('service_account_invalid', 503);
  }

  const record = parsed as Record<string, unknown>;
  const clientEmail = typeof record.client_email === 'string' ? record.client_email.trim() : '';
  const privateKeyPem = typeof record.private_key === 'string'
    ? record.private_key.replace(/\\n/gu, '\n').trim()
    : '';

  if (!clientEmail || clientEmail !== expectedIdentity || !privateKeyPem) {
    throw new ResultHandlesUpstreamError('service_account_identity_mismatch', 503);
  }

  return {
    clientEmail,
    privateKeyPem,
    cacheFingerprint: `${clientEmail}:${rawJson.length}:${privateKeyPem.slice(0, 48)}:${privateKeyPem.slice(-32)}`,
  };
};

export const getResultHandlesServiceAccessToken = async (input: {
  readonly env: ResultHandlesWorkerEnv;
  readonly fetchImpl: typeof fetch;
  readonly now: () => number;
  readonly chargeSubrequest: (label: string) => void;
}): Promise<string> => {
  const { clientEmail, privateKeyPem, cacheFingerprint } = parseServiceAccount(input.env);
  const nowMs = input.now();

  if (
    cachedToken
    && cachedToken.identityKey === cacheFingerprint
    && cachedToken.expiresAtMs > nowMs + 30_000
  ) {
    return cachedToken.accessToken;
  }

  let signingKey: Awaited<ReturnType<typeof importPKCS8>>;
  if (cachedPrivateKey && cachedPrivateKey.fingerprint === cacheFingerprint) {
    signingKey = cachedPrivateKey.key;
  } else {
    try {
      signingKey = await importPKCS8(privateKeyPem, 'RS256');
    } catch {
      throw new ResultHandlesUpstreamError('service_account_key_invalid', 503);
    }
    cachedPrivateKey = { key: signingKey, fingerprint: cacheFingerprint };
  }

  const issuedAt = Math.floor(nowMs / 1000);
  const assertion = await new SignJWT({ scope: OAUTH_SCOPES })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(clientEmail)
    .setSubject(clientEmail)
    .setAudience(OAUTH_TOKEN_URL)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + 3600)
    .sign(signingKey);

  input.chargeSubrequest('google_oauth_token');
  let response: Response;
  try {
    response = await input.fetchImpl.call(globalThis, OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
      redirect: 'manual',
    });
  } catch {
    throw new ResultHandlesUpstreamError('oauth_upstream_unreachable', 503);
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new ResultHandlesUpstreamError('oauth_token_exchange_failed', 503);
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await response.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('invalid');
    }
    body = parsed as Record<string, unknown>;
  } catch {
    throw new ResultHandlesUpstreamError('oauth_token_response_invalid', 503);
  }

  const accessToken = typeof body.access_token === 'string' ? body.access_token.trim() : '';
  if (!accessToken) {
    throw new ResultHandlesUpstreamError('oauth_token_missing', 503);
  }
  const expiresInSec = typeof body.expires_in === 'number' && Number.isFinite(body.expires_in)
    ? Math.max(60, Math.min(3600, body.expires_in))
    : 3600;

  cachedToken = {
    accessToken,
    expiresAtMs: nowMs + expiresInSec * 1000,
    identityKey: cacheFingerprint,
  };
  return accessToken;
};

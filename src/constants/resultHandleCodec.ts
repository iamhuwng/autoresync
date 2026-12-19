/**
 * Opaque Result Handle Codec (rh1_<kid>_<base64url>)
 *
 * Pure zero-DOM, zero-React, zero-Firebase WebCrypto leaf module shared between
 * the frontend dual-read consumers and Cloudflare Workers.
 *
 * Cryptographic Construction — Deterministic Authenticated Encryption (DAE):
 *   - Master key: 256-bit secret per `kid` in RESULT_HANDLE_KEYRING.
 *   - k_enc = HKDF-SHA-256(masterKey, salt="luyentap-rh1", info="enc:" + kid) -> AES-256-GCM
 *   - k_iv  = HKDF-SHA-256(masterKey, salt="luyentap-rh1", info="iv:"  + kid) -> HMAC-SHA-256
 *   - aad   = UTF8("rh1:" + kid)
 *   - framed = (0x00 || utf8) when utf8.length <= 96, else (0x01 || deflate-raw(utf8))
 *   - iv    = HMAC-SHA-256(k_iv, aad || 0x00 || framed)[0..12]
 *   - handle = "rh1_" + kid + "_" + base64url(iv || ciphertext || gcmTag)
 *
 * Security model note:
 *   This is Deterministic Authenticated Encryption (not full misuse-resistant RFC 8452 SIV).
 *   Deterministic equality for the same (kid, target) is an intentional protocol property
 *   (stable URLs, notification replay deduplication) and rotating `activeKid` breaks
 *   cross-epoch equality. Decrypting a handle NEVER grants authorization on its own;
 *   every Worker mint/resolve endpoint MUST enforce live caller authorization.
 */

export const OPAQUE_RESULT_HANDLE_PATTERN = /^rh1_[a-z0-9]{1,12}_[A-Za-z0-9_-]{38,1600}$/u;
export const OPAQUE_RESULT_HANDLE_MAX_LENGTH = 1632;

const KID_PATTERN = /^[a-z0-9]{1,12}$/u;
const RTDB_RESULT_ID_PATTERN = /^[A-Za-z0-9_%!~*'():@.-]{1,768}$/u;
const FORBIDDEN_RESULT_ID_SEQUENCE = /\.\.|%(?![0-9A-Fa-f]{2})|%(?:2f|5c|00)/iu;
const BOOK_SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,159}$/u;
const BOOK_GROUP_KEY_PATTERN = /^g_[A-Za-z0-9_-]{4,638}$/u;
const BOOK_CONTEXT_KINDS = new Set(['public', 'course', 'class'] as const);

const HKDF_SALT = 'luyentap-rh1';
const COMPRESSION_THRESHOLD_BYTES = 96;
const FRAME_RAW = 0x00;
const FRAME_DEFLATE_RAW = 0x01;
const IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const MIN_DECODED_BYTES = IV_BYTES + 1 + GCM_TAG_BYTES;
const MAX_DECODED_BYTES = 2048;
const MAX_DECOMPRESSED_BYTES = 2048;
const MASTER_KEY_BYTES = 32;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export type OpaqueBookResultContextKind = 'public' | 'course' | 'class';

export interface OpaqueBookResultAddress {
  readonly bookId: string;
  readonly studentId: string;
  readonly groupKey: string;
  readonly homeworkId?: string;
  readonly contextKind?: OpaqueBookResultContextKind;
  readonly contextId?: string;
}

export type OpaqueResultTarget =
  | {
    readonly kind: 'rtdb_result';
    readonly resultId: string;
  }
  | {
    readonly kind: 'book_result';
    readonly address: OpaqueBookResultAddress;
  };

export interface ResultHandleKeyring {
  readonly activeKid: string;
  readonly keys: Readonly<Record<string, string>>;
}

interface DerivedKeyPair {
  readonly encKey: CryptoKey;
  readonly ivKey: CryptoKey;
}

const derivedKeyCache = new Map<string, Promise<DerivedKeyPair>>();
const MAX_DERIVED_KEY_CACHE_ENTRIES = 32;

const asPlainRecord = (value: unknown): Record<string, unknown> | null => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
);

const concatBytes = (...parts: readonly Uint8Array[]): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
};

const encodeBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
};

const decodeBase64 = (encoded: string): Uint8Array | null => {
  if (typeof encoded !== 'string' || encoded.length === 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded) || encoded.length % 4 !== 0) {
    return null;
  }
  try {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
};

const decodeBase64Url = (encoded: string): Uint8Array | null => {
  if (typeof encoded !== 'string' || encoded.length === 0) return null;
  if (!/^[A-Za-z0-9_-]+$/u.test(encoded) || encoded.length % 4 === 1) {
    return null;
  }
  const normalized = encoded.replace(/-/gu, '+').replace(/_/gu, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  return decodeBase64(padded);
};

export const isOpaqueResultHandle = (value: unknown): value is string => (
  typeof value === 'string' && OPAQUE_RESULT_HANDLE_PATTERN.test(value)
);

export const isValidRtdbResultId = (value: unknown): value is string => (
  typeof value === 'string'
  && value !== '.'
  && value !== '..'
  && RTDB_RESULT_ID_PATTERN.test(value)
  && !FORBIDDEN_RESULT_ID_SEQUENCE.test(value)
);

export const isValidBookResultAddress = (value: unknown): value is OpaqueBookResultAddress => {
  const record = asPlainRecord(value);
  if (!record) return false;

  const { bookId, studentId, groupKey, homeworkId, contextKind, contextId } = record;
  if (
    typeof bookId !== 'string' || !BOOK_SAFE_ID_PATTERN.test(bookId) || bookId.includes('..')
    || typeof studentId !== 'string' || !BOOK_SAFE_ID_PATTERN.test(studentId) || studentId.includes('..')
    || typeof groupKey !== 'string' || !BOOK_GROUP_KEY_PATTERN.test(groupKey)
  ) {
    return false;
  }

  const hasHomework = homeworkId !== undefined;
  const hasContextKind = contextKind !== undefined;
  const hasContextId = contextId !== undefined;

  if (hasHomework && (hasContextKind || hasContextId)) {
    return false;
  }
  if (hasHomework) {
    return typeof homeworkId === 'string' && BOOK_SAFE_ID_PATTERN.test(homeworkId) && !homeworkId.includes('..');
  }
  if (hasContextKind || hasContextId) {
    return (
      typeof contextKind === 'string'
      && BOOK_CONTEXT_KINDS.has(contextKind as OpaqueBookResultContextKind)
      && typeof contextId === 'string'
      && BOOK_SAFE_ID_PATTERN.test(contextId)
      && !contextId.includes('..')
    );
  }
  return true;
};

export const isValidOpaqueResultTarget = (value: unknown): value is OpaqueResultTarget => {
  const record = asPlainRecord(value);
  if (!record) return false;
  if (record.kind === 'rtdb_result') {
    return isValidRtdbResultId(record.resultId);
  }
  if (record.kind === 'book_result') {
    return isValidBookResultAddress(record.address);
  }
  return false;
};

const normalizeBookAddress = (address: OpaqueBookResultAddress): OpaqueBookResultAddress => Object.freeze({
  bookId: address.bookId,
  studentId: address.studentId,
  groupKey: address.groupKey,
  ...(address.homeworkId !== undefined ? { homeworkId: address.homeworkId } : {}),
  ...(address.contextKind !== undefined && address.contextId !== undefined
    ? { contextKind: address.contextKind, contextId: address.contextId }
    : {}),
});

export const parseResultHandleKeyring = (rawJson: string): ResultHandleKeyring => {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    throw new Error('result_handle_keyring_missing');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('result_handle_keyring_invalid_json');
  }

  const record = asPlainRecord(parsed);
  if (!record) {
    throw new Error('result_handle_keyring_invalid_shape');
  }

  const activeKid = record.activeKid;
  if (typeof activeKid !== 'string' || !KID_PATTERN.test(activeKid)) {
    throw new Error('result_handle_keyring_invalid_active_kid');
  }

  const rawKeys = asPlainRecord(record.keys);
  if (!rawKeys) {
    throw new Error('result_handle_keyring_invalid_keys');
  }

  const keyEntries = Object.entries(rawKeys);
  if (keyEntries.length === 0 || keyEntries.length > 32) {
    throw new Error('result_handle_keyring_invalid_key_count');
  }

  const validatedKeys: Record<string, string> = {};
  for (const [kid, rawKey] of keyEntries) {
    if (!KID_PATTERN.test(kid)) {
      throw new Error(`result_handle_keyring_invalid_kid:${kid}`);
    }
    if (typeof rawKey !== 'string') {
      throw new Error(`result_handle_keyring_invalid_key:${kid}`);
    }
    const decoded = decodeBase64(rawKey.trim());
    if (!decoded || decoded.byteLength !== MASTER_KEY_BYTES) {
      throw new Error(`result_handle_keyring_invalid_key_length:${kid}`);
    }
    validatedKeys[kid] = rawKey.trim();
  }

  if (!Object.prototype.hasOwnProperty.call(validatedKeys, activeKid)) {
    throw new Error('result_handle_keyring_active_kid_missing');
  }

  return Object.freeze({
    activeKid,
    keys: Object.freeze(validatedKeys),
  });
};

const getDerivedKeys = (kid: string, keyBase64: string): Promise<DerivedKeyPair> => {
  const cacheKey = `${kid}:${keyBase64}`;
  const existing = derivedKeyCache.get(cacheKey);
  if (existing) return existing;

  const promise = (async (): Promise<DerivedKeyPair> => {
    const rawKey = decodeBase64(keyBase64);
    if (!rawKey || rawKey.byteLength !== MASTER_KEY_BYTES) {
      throw new Error(`result_handle_keyring_invalid_key_length:${kid}`);
    }
    const hkdfKey = await crypto.subtle.importKey(
      'raw',
      rawKey as BufferSource,
      'HKDF',
      false,
      ['deriveKey'],
    );
    const salt = textEncoder.encode(HKDF_SALT);
    const [encKey, ivKey] = await Promise.all([
      crypto.subtle.deriveKey(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: salt as BufferSource,
          info: textEncoder.encode(`enc:${kid}`) as BufferSource,
        },
        hkdfKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt'],
      ),
      crypto.subtle.deriveKey(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: salt as BufferSource,
          info: textEncoder.encode(`iv:${kid}`) as BufferSource,
        },
        hkdfKey,
        { name: 'HMAC', hash: 'SHA-256', length: 256 },
        false,
        ['sign'],
      ),
    ]);
    return { encKey, ivKey };
  })();

  if (derivedKeyCache.size >= MAX_DERIVED_KEY_CACHE_ENTRIES) {
    const oldestKey = derivedKeyCache.keys().next().value;
    if (oldestKey !== undefined) {
      derivedKeyCache.delete(oldestKey);
    }
  }
  derivedKeyCache.set(cacheKey, promise);
  promise.catch(() => {
    derivedKeyCache.delete(cacheKey);
  });
  return promise;
};

const deflateRaw = async (input: Uint8Array): Promise<Uint8Array> => {
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  const writePromise = (async () => {
    await writer.write(input as BufferSource);
    await writer.close();
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    chunks.push(value);
  }
  await writePromise;

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
};

const inflateRawBounded = async (
  compressed: Uint8Array,
  maxBytes: number,
): Promise<Uint8Array | null> => {
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();

  const writePromise = (async () => {
    try {
      await writer.write(compressed as BufferSource);
      await writer.close();
    } catch {
      // Expected if reader cancels early on zip-bomb or malformed stream.
    }
  })();

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        await writer.abort().catch(() => {});
        await writePromise;
        return null;
      }
      chunks.push(value);
    }
    await writePromise;
  } catch {
    await reader.cancel().catch(() => {});
    await writer.abort().catch(() => {});
    await writePromise;
    return null;
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
};

const serializeCanonicalTuple = (target: OpaqueResultTarget): Uint8Array => {
  if (target.kind === 'rtdb_result') {
    return textEncoder.encode(JSON.stringify(['r', target.resultId]));
  }
  const { bookId, studentId, groupKey, homeworkId, contextKind, contextId } = target.address;
  const tuple = contextKind !== undefined && contextId !== undefined
    ? ['b', bookId, studentId, groupKey, contextKind, contextId]
    : homeworkId !== undefined
      ? ['b', bookId, studentId, groupKey, homeworkId]
      : ['b', bookId, studentId, groupKey];
  return textEncoder.encode(JSON.stringify(tuple));
};

const parseCanonicalTuple = (bytes: Uint8Array): OpaqueResultTarget | null => {
  let json: string;
  try {
    json = textDecoder.decode(bytes);
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length < 2 || !parsed.every((item) => typeof item === 'string')) {
    return null;
  }

  const tag = parsed[0];
  if (tag === 'r') {
    if (parsed.length !== 2) return null;
    const resultId = parsed[1]!;
    if (!isValidRtdbResultId(resultId)) return null;
    return Object.freeze({ kind: 'rtdb_result', resultId });
  }

  if (tag === 'b') {
    if (parsed.length !== 4 && parsed.length !== 5 && parsed.length !== 6) return null;
    const bookId = parsed[1]!;
    const studentId = parsed[2]!;
    const groupKey = parsed[3]!;
    const address: OpaqueBookResultAddress = parsed.length === 6
      ? {
        bookId,
        studentId,
        groupKey,
        contextKind: parsed[4] as OpaqueBookResultContextKind,
        contextId: parsed[5]!,
      }
      : parsed.length === 5
        ? { bookId, studentId, groupKey, homeworkId: parsed[4]! }
        : { bookId, studentId, groupKey };
    if (!isValidBookResultAddress(address)) return null;
    return Object.freeze({ kind: 'book_result', address: normalizeBookAddress(address) });
  }

  return null;
};

export const mintOpaqueResultHandle = async (
  target: OpaqueResultTarget,
  keyring: ResultHandleKeyring,
): Promise<string> => {
  if (!isValidOpaqueResultTarget(target)) {
    throw new Error('result_handle_target_invalid');
  }
  if (!KID_PATTERN.test(keyring.activeKid)) {
    throw new Error('result_handle_keyring_invalid_active_kid');
  }
  const keyBase64 = Object.prototype.hasOwnProperty.call(keyring.keys, keyring.activeKid)
    ? keyring.keys[keyring.activeKid]
    : undefined;
  if (!keyBase64) {
    throw new Error('result_handle_keyring_active_kid_missing');
  }

  const utf8Bytes = serializeCanonicalTuple(target);
  if (utf8Bytes.byteLength > MAX_DECOMPRESSED_BYTES) {
    throw new Error('result_handle_payload_too_large');
  }

  const framed = utf8Bytes.byteLength <= COMPRESSION_THRESHOLD_BYTES
    ? concatBytes(new Uint8Array([FRAME_RAW]), utf8Bytes)
    : concatBytes(new Uint8Array([FRAME_DEFLATE_RAW]), await deflateRaw(utf8Bytes));

  const { encKey, ivKey } = await getDerivedKeys(keyring.activeKid, keyBase64);
  const aad = textEncoder.encode(`rh1:${keyring.activeKid}`);
  const ivInput = concatBytes(aad, new Uint8Array([0x00]), framed);
  const macBuffer = await crypto.subtle.sign('HMAC', ivKey, ivInput as BufferSource);
  const iv = new Uint8Array(macBuffer, 0, IV_BYTES);

  const encryptedBuffer = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
      additionalData: aad as BufferSource,
      tagLength: GCM_TAG_BYTES * 8,
    },
    encKey,
    framed as BufferSource,
  );
  const combined = concatBytes(iv, new Uint8Array(encryptedBuffer));
  if (combined.byteLength > MAX_DECODED_BYTES) {
    throw new Error('result_handle_encoded_too_large');
  }

  const handle = `rh1_${keyring.activeKid}_${encodeBase64Url(combined)}`;
  if (!OPAQUE_RESULT_HANDLE_PATTERN.test(handle)) {
    throw new Error('result_handle_format_overflow');
  }
  return handle;
};

export const decryptOpaqueResultHandle = async (
  handle: string,
  keyring: ResultHandleKeyring,
): Promise<OpaqueResultTarget | null> => {
  if (!isOpaqueResultHandle(handle)) return null;

  const firstSep = handle.indexOf('_');
  const secondSep = handle.indexOf('_', firstSep + 1);
  if (firstSep !== 3 || secondSep <= firstSep + 1) return null;

  const kid = handle.slice(firstSep + 1, secondSep);
  const encodedPayload = handle.slice(secondSep + 1);
  if (!KID_PATTERN.test(kid)) return null;

  const keyBase64 = Object.prototype.hasOwnProperty.call(keyring.keys, kid)
    ? keyring.keys[kid]
    : undefined;
  if (!keyBase64) return null;

  const raw = decodeBase64Url(encodedPayload);
  if (!raw || raw.byteLength < MIN_DECODED_BYTES || raw.byteLength > MAX_DECODED_BYTES) {
    return null;
  }

  const iv = raw.subarray(0, IV_BYTES);
  const ciphertextWithTag = raw.subarray(IV_BYTES);
  const aad = textEncoder.encode(`rh1:${kid}`);

  let framed: Uint8Array;
  try {
    const { encKey } = await getDerivedKeys(kid, keyBase64);
    const decrypted = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
        additionalData: aad as BufferSource,
        tagLength: GCM_TAG_BYTES * 8,
      },
      encKey,
      ciphertextWithTag as BufferSource,
    );
    framed = new Uint8Array(decrypted);
  } catch {
    return null;
  }

  if (framed.byteLength < 2) return null;

  const flag = framed[0];
  const body = framed.subarray(1);
  let plaintextBytes: Uint8Array | null;
  if (flag === FRAME_RAW) {
    if (body.byteLength > MAX_DECOMPRESSED_BYTES) return null;
    plaintextBytes = body;
  } else if (flag === FRAME_DEFLATE_RAW) {
    plaintextBytes = await inflateRawBounded(body, MAX_DECOMPRESSED_BYTES);
    if (!plaintextBytes) return null;
  } else {
    return null;
  }

  return parseCanonicalTuple(plaintextBytes);
};

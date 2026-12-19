import { describe, expect, it } from 'vitest';
import {
  OPAQUE_RESULT_HANDLE_PATTERN,
  decryptOpaqueResultHandle,
  isOpaqueResultHandle,
  isValidBookResultAddress,
  isValidRtdbResultId,
  mintOpaqueResultHandle,
  parseResultHandleKeyring,
  type OpaqueResultTarget,
} from './resultHandleCodec';
import { buildRoute } from './routes';
import {
  NOTIFICATION_MAX_BYTES,
  buildBoundedNotificationRecord,
  utf8ByteLength,
} from '../services/notificationTemplates';

const makeKeyBase64 = (fillByte: number): string => {
  const bytes = new Uint8Array(32);
  bytes.fill(fillByte);
  for (let i = 0; i < 32; i += 1) {
    bytes[i] = (fillByte + i * 7) & 0xff;
  }
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
};

const KEY_K1 = makeKeyBase64(0x11);
const KEY_K2 = makeKeyBase64(0x5a);

const KEYRING_K1 = parseResultHandleKeyring(JSON.stringify({
  activeKid: 'k1',
  keys: { k1: KEY_K1 },
}));

const KEYRING_ROTATED = parseResultHandleKeyring(JSON.stringify({
  activeKid: 'k2',
  keys: { k1: KEY_K1, k2: KEY_K2 },
}));

const KEYRING_K2_ONLY = parseResultHandleKeyring(JSON.stringify({
  activeKid: 'k2',
  keys: { k2: KEY_K2 },
}));

const encodeBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
};

const decodeBase64Url = (value: string): Uint8Array => {
  const normalized = value.replace(/-/gu, '+').replace(/_/gu, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

const deriveEncAndIvKeys = async (kid: string, keyBase64: string) => {
  const rawKey = Uint8Array.from(atob(keyBase64), (c) => c.charCodeAt(0));
  const hkdfKey = await crypto.subtle.importKey('raw', rawKey, 'HKDF', false, ['deriveKey']);
  const salt = new TextEncoder().encode('luyentap-rh1');
  const [encKey, ivKey] = await Promise.all([
    crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode(`enc:${kid}`) },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    ),
    crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode(`iv:${kid}`) },
      hkdfKey,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign'],
    ),
  ]);
  return { encKey, ivKey };
};

const deflateRawForTest = async (input: Uint8Array): Promise<Uint8Array> => {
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

describe('resultHandleCodec', () => {
  it('validates keyring JSON strictly and rejects malformed keys', () => {
    expect(KEYRING_K1.activeKid).toBe('k1');
    expect(KEYRING_K1.keys.k1).toBe(KEY_K1);

    expect(() => parseResultHandleKeyring('')).toThrow(/missing/u);
    expect(() => parseResultHandleKeyring('not-json')).toThrow(/invalid_json/u);
    expect(() => parseResultHandleKeyring(JSON.stringify({ activeKid: 'K1', keys: { K1: KEY_K1 } }))).toThrow(/active_kid/u);
    expect(() => parseResultHandleKeyring(JSON.stringify({ activeKid: 'k2', keys: { k1: KEY_K1 } }))).toThrow(/active_kid_missing/u);
    expect(() => parseResultHandleKeyring(JSON.stringify({ activeKid: 'k1', keys: { k1: btoa('short-key') } }))).toThrow(/key_length/u);
    expect(() => parseResultHandleKeyring(JSON.stringify({ activeKid: 'k1', keys: {} }))).toThrow(/key_count/u);
  });

  it('round-trips RTDB and all Book scope variants deterministically', async () => {
    const targets: readonly OpaqueResultTarget[] = [
      { kind: 'rtdb_result', resultId: '-NxResultId_12345' },
      { kind: 'rtdb_result', resultId: 'res%2Ewith%2Eencoded%2Edots' },
      {
        kind: 'book_result',
        address: {
          bookId: 'book-1',
          studentId: 'student-1',
          groupKey: 'g_activity_abc123',
        },
      },
      {
        kind: 'book_result',
        address: {
          bookId: 'book-1',
          studentId: 'student-1',
          groupKey: 'g_activity_abc123',
          homeworkId: 'hw-99',
        },
      },
      {
        kind: 'book_result',
        address: {
          bookId: 'book-1',
          studentId: 'student-1',
          groupKey: 'g_activity_abc123',
          contextKind: 'public',
          contextId: 'public_0123456789abcdef',
        },
      },
      {
        kind: 'book_result',
        address: {
          bookId: 'book-1',
          studentId: 'student-1',
          groupKey: 'g_activity_abc123',
          contextKind: 'course',
          contextId: 'cm-course-42',
        },
      },
      {
        kind: 'book_result',
        address: {
          bookId: 'book-1',
          studentId: 'student-1',
          groupKey: 'g_activity_abc123',
          contextKind: 'class',
          contextId: 'cls-placement-7',
        },
      },
    ];

    for (const target of targets) {
      const handleA = await mintOpaqueResultHandle(target, KEYRING_K1);
      const handleB = await mintOpaqueResultHandle(target, KEYRING_K1);
      expect(handleA).toBe(handleB);
      expect(OPAQUE_RESULT_HANDLE_PATTERN.test(handleA)).toBe(true);
      expect(isOpaqueResultHandle(handleA)).toBe(true);
      expect(handleA.startsWith('rh1_k1_')).toBe(true);
      expect(handleA).not.toContain('%');
      expect(handleA).not.toContain('.');

      const decrypted = await decryptOpaqueResultHandle(handleA, KEYRING_K1);
      expect(decrypted).toEqual(target);
    }
  });

  it('uses 0x00 raw framing <= 96 bytes and 0x01 deflate-raw framing > 96 bytes', async () => {
    // ["r","<88 chars>"] -> 8 + 88 = 96 bytes exact (raw 0x00)
    const idAt96 = 'a'.repeat(88);
    // ["r","<89 chars>"] -> 8 + 89 = 97 bytes (deflate-raw 0x01)
    const idAt97 = 'a'.repeat(89);

    const handle96 = await mintOpaqueResultHandle({ kind: 'rtdb_result', resultId: idAt96 }, KEYRING_K1);
    const handle97 = await mintOpaqueResultHandle({ kind: 'rtdb_result', resultId: idAt97 }, KEYRING_K1);

    const { encKey } = await deriveEncAndIvKeys('k1', KEY_K1);
    const aad = new TextEncoder().encode('rh1:k1');

    const raw96 = decodeBase64Url(handle96.slice('rh1_k1_'.length));
    const framed96 = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: raw96.subarray(0, 12), additionalData: aad },
      encKey,
      raw96.subarray(12),
    ));
    expect(framed96[0]).toBe(0x00);
    expect(framed96.byteLength).toBe(1 + 96);

    const raw97 = decodeBase64Url(handle97.slice('rh1_k1_'.length));
    const framed97 = new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: raw97.subarray(0, 12), additionalData: aad },
      encKey,
      raw97.subarray(12),
    ));
    expect(framed97[0]).toBe(0x01);
    expect(framed97.byteLength).toBeLessThan(framed96.byteLength);

    expect(await decryptOpaqueResultHandle(handle96, KEYRING_K1)).toEqual({ kind: 'rtdb_result', resultId: idAt96 });
    expect(await decryptOpaqueResultHandle(handle97, KEYRING_K1)).toEqual({ kind: 'rtdb_result', resultId: idAt97 });
  });

  it('rejects zip-bomb payloads that decompress past 2048 bytes', async () => {
    const { encKey, ivKey } = await deriveEncAndIvKeys('k1', KEY_K1);
    const aad = new TextEncoder().encode('rh1:k1');
    const hugeJson = new TextEncoder().encode(JSON.stringify(['r', 'a'.repeat(6000)]));
    const compressed = await deflateRawForTest(hugeJson);
    // Compressed buffer is tiny (well under 2048B), but decompresses to > 6000B.
    expect(compressed.byteLength).toBeLessThan(128);

    const framed = new Uint8Array(1 + compressed.byteLength);
    framed[0] = 0x01;
    framed.set(compressed, 1);

    const ivInput = new Uint8Array(aad.byteLength + 1 + framed.byteLength);
    ivInput.set(aad, 0);
    ivInput[aad.byteLength] = 0x00;
    ivInput.set(framed, aad.byteLength + 1);
    const iv = new Uint8Array(await crypto.subtle.sign('HMAC', ivKey, ivInput), 0, 12);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      encKey,
      framed,
    ));
    const combined = new Uint8Array(12 + encrypted.byteLength);
    combined.set(iv, 0);
    combined.set(encrypted, 12);
    const bombHandle = `rh1_k1_${encodeBase64Url(combined)}`;

    expect(isOpaqueResultHandle(bombHandle)).toBe(true);
    expect(await decryptOpaqueResultHandle(bombHandle, KEYRING_K1)).toBeNull();
  });

  it('supports 2-kid rotation cleanly and rejects retired keys', async () => {
    const target: OpaqueResultTarget = { kind: 'rtdb_result', resultId: 'result-rotation-1' };
    const oldHandle = await mintOpaqueResultHandle(target, KEYRING_K1);
    const newHandle = await mintOpaqueResultHandle(target, KEYRING_ROTATED);

    expect(oldHandle.startsWith('rh1_k1_')).toBe(true);
    expect(newHandle.startsWith('rh1_k2_')).toBe(true);
    expect(oldHandle).not.toBe(newHandle);

    // Rotated keyring decrypts both k1 and k2 handles
    expect(await decryptOpaqueResultHandle(oldHandle, KEYRING_ROTATED)).toEqual(target);
    expect(await decryptOpaqueResultHandle(newHandle, KEYRING_ROTATED)).toEqual(target);

    // Once k1 is retired from keyring, old handle fails closed
    expect(await decryptOpaqueResultHandle(oldHandle, KEYRING_K2_ONLY)).toBeNull();
    expect(await decryptOpaqueResultHandle(newHandle, KEYRING_K2_ONLY)).toEqual(target);
  });

  it('rejects tampered kid/AAD, IV, ciphertext, and GCM tag', async () => {
    const handle = await mintOpaqueResultHandle({ kind: 'rtdb_result', resultId: 'result-tamper-1' }, KEYRING_ROTATED);
    const payload = handle.slice('rh1_k2_'.length);
    const raw = decodeBase64Url(payload);

    // 1. Swapped kid (AAD mismatch)
    expect(await decryptOpaqueResultHandle(`rh1_k1_${payload}`, KEYRING_ROTATED)).toBeNull();

    // 2. Flipped IV bit
    const flippedIv = raw.slice();
    flippedIv[0] ^= 0x01;
    expect(await decryptOpaqueResultHandle(`rh1_k2_${encodeBase64Url(flippedIv)}`, KEYRING_ROTATED)).toBeNull();

    // 3. Flipped ciphertext bit
    const flippedCipher = raw.slice();
    flippedCipher[14] ^= 0x80;
    expect(await decryptOpaqueResultHandle(`rh1_k2_${encodeBase64Url(flippedCipher)}`, KEYRING_ROTATED)).toBeNull();

    // 4. Flipped GCM tag bit
    const flippedTag = raw.slice();
    flippedTag[flippedTag.length - 1] ^= 0x04;
    expect(await decryptOpaqueResultHandle(`rh1_k2_${encodeBase64Url(flippedTag)}`, KEYRING_ROTATED)).toBeNull();

    // 5. Truncated payload
    expect(await decryptOpaqueResultHandle(`rh1_k2_${encodeBase64Url(raw.subarray(0, 20))}`, KEYRING_ROTATED)).toBeNull();
  });

  it('rejects unsafe RTDB IDs and invalid Book addresses on mint and post-decrypt', async () => {
    for (const badId of [
      '',
      '.',
      '..',
      'a/b',
      'a\\b',
      'a\0b',
      'a..b',
      'a%2fb',
      'a%5cb',
      'a%00b',
      'a%ZZb',
      'x'.repeat(769),
    ]) {
      expect(isValidRtdbResultId(badId)).toBe(false);
      await expect(mintOpaqueResultHandle({ kind: 'rtdb_result', resultId: badId }, KEYRING_K1))
        .rejects.toThrow(/target_invalid/u);
    }

    expect(isValidBookResultAddress({
      bookId: 'book-1',
      studentId: 'student-1',
      groupKey: 'g_valid_key',
      homeworkId: 'hw-1',
      contextKind: 'course',
      contextId: 'ctx-1',
    })).toBe(false);

    expect(isValidBookResultAddress({
      bookId: 'book-1',
      studentId: 'student-1',
      groupKey: 'not_g_prefixed',
    })).toBe(false);

    expect(isValidBookResultAddress({
      bookId: 'book-1',
      studentId: 'student-1',
      groupKey: 'g_valid_key',
      contextKind: 'course',
    })).toBe(false);
  });

  it('supports max 768-char RTDB ID and max 638-char Book groupKey', async () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
    const pseudoRandom = (len: number) =>
      Array.from({ length: len }, (_, i) => alphabet[(i * 37 + 13) % alphabet.length]).join('');

    const maxRtdbTarget: OpaqueResultTarget = {
      kind: 'rtdb_result',
      resultId: pseudoRandom(768),
    };
    const rtdbHandle = await mintOpaqueResultHandle(maxRtdbTarget, KEYRING_K1);
    expect(isOpaqueResultHandle(rtdbHandle)).toBe(true);
    expect(await decryptOpaqueResultHandle(rtdbHandle, KEYRING_K1)).toEqual(maxRtdbTarget);

    const maxBookTarget: OpaqueResultTarget = {
      kind: 'book_result',
      address: {
        bookId: `b${pseudoRandom(159)}`,
        studentId: `s${pseudoRandom(159)}`,
        groupKey: `g_${pseudoRandom(636)}`,
        contextKind: 'course',
        contextId: `c${pseudoRandom(159)}`,
      },
    };
    expect(maxBookTarget.address.groupKey.length).toBe(638);
    const bookHandle = await mintOpaqueResultHandle(maxBookTarget, KEYRING_K1);
    expect(isOpaqueResultHandle(bookHandle)).toBe(true);
    expect(await decryptOpaqueResultHandle(bookHandle, KEYRING_K1)).toEqual(maxBookTarget);
  });

  it('keeps long listening_solo__ notifications comfortably within NOTIFICATION_MAX_BYTES (1024)', async () => {
    const longListeningId =
      'listening_solo__student_uid_0123456789abcdef__material_listening_v2_cambridge_ielts_19_test_04_section_01__homework_assignment_2026_week_14__1771234567890';
    expect(longListeningId.length).toBeGreaterThan(140);

    const handle = await mintOpaqueResultHandle({ kind: 'rtdb_result', resultId: longListeningId }, KEYRING_K1);
    const link = buildRoute('RESULT_DETAIL', { resultId: handle });

    const record = buildBoundedNotificationRecord({
      id: 'notif_listening_solo_12345678',
      type: 'success',
      title: 'Listening result ready',
      link,
      createdAt: 1771234567890,
      renderMessage: () => 'Your Listening practice score and review are ready to inspect.',
    });

    expect(record).not.toBeNull();
    expect(utf8ByteLength(JSON.stringify(record))).toBeLessThanOrEqual(NOTIFICATION_MAX_BYTES);
  });
});

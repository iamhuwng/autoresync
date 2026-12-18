const HKDF_SALT = 'luyentap-integrity-v2';
const HKDF_INFO = 'homework-integrity-beacon-v1';

/**
 * Derive a non-exportable 256-bit HMAC-SHA256 CryptoKey from LISTENING_DELIVERY_SECRET
 * via HKDF-SHA256 (ADR-0002, zero new Wrangler bindings).
 */
export async function deriveIntegrityAttemptTokenKey(secret: string): Promise<CryptoKey> {
    if (typeof secret !== 'string' || secret.trim().length === 0) {
        throw new Error('Integrity attempt token secret is required');
    }
    const encoder = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
        'raw',
        encoder.encode(secret),
        'HKDF',
        false,
        ['deriveKey'],
    );
    return crypto.subtle.deriveKey(
        {
            name: 'HKDF',
            hash: 'SHA-256',
            salt: encoder.encode(HKDF_SALT),
            info: encoder.encode(HKDF_INFO),
        },
        baseKey,
        {
            name: 'HMAC',
            hash: 'SHA-256',
            length: 256,
        },
        false,
        ['sign', 'verify'],
    );
}

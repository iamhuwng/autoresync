export const isRecord = (value: unknown): value is Record<string, any> =>
    Boolean(value && typeof value === 'object' && !Array.isArray(value));

export function decodeFirestoreValue(value: unknown): unknown {
    if (!isRecord(value)) return undefined;
    if ('stringValue' in value) return String(value.stringValue ?? '');
    if ('integerValue' in value) return Number(value.integerValue ?? 0);
    if ('doubleValue' in value) return Number(value.doubleValue ?? 0);
    if ('booleanValue' in value) return Boolean(value.booleanValue);
    if ('timestampValue' in value) return String(value.timestampValue ?? '');
    if ('nullValue' in value) return null;
    if (isRecord(value.arrayValue)) {
        const values = Array.isArray(value.arrayValue.values) ? value.arrayValue.values : [];
        return values.map(decodeFirestoreValue);
    }
    if (isRecord(value.mapValue)) return decodeFirestoreFields(value.mapValue.fields);
    return undefined;
}

export function decodeFirestoreFields(fields: unknown): Record<string, unknown> {
    if (!isRecord(fields)) return {};
    return Object.fromEntries(
        Object.entries(fields).map(([key, value]) => [key, decodeFirestoreValue(value)]),
    );
}

export function decodeFirestoreDocument<T = Record<string, unknown>>(document: unknown): T | null {
    if (!isRecord(document) || !isRecord(document.fields)) return null;
    return decodeFirestoreFields(document.fields) as T;
}

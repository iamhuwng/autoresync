export class ServiceHttpError extends Error {
    constructor(
        readonly statusCode: number,
        readonly code: string,
        message: string,
    ) {
        super(message);
        this.name = 'ServiceHttpError';
    }
}

export function assertSafeId(value: unknown, fieldName: string): string {
    const id = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z0-9_-]{1,128}$/u.test(id)) {
        throw new ServiceHttpError(400, 'INVALID_ID', `Invalid ${fieldName}.`);
    }
    return id;
}

/**
 * Pilot Destination Allowlist & Disposable Project Guard (Runtime-Agnostic)
 *
 * Enforces deny-by-default pilot destination rules and hard-refuses production
 * (`temp-a1437`) and shared spare (`luyentap-pdf-qa-20261021`) Firebase projects.
 * Works identically in Node and Cloudflare Workers without Node-only imports.
 */

export type ExternalNotificationRuntimeMode = 'disposable-spare' | 'production';

export const ZALO_DISPOSABLE_PROJECT_ID = 'luyentap-zalo-qa-20261207';

export const ZALO_DISPOSABLE_RTDB_ORIGIN =
    'https://luyentap-zalo-qa-20261207-default-rtdb.asia-southeast1.firebasedatabase.app';

export const PRODUCTION_FIREBASE_PROJECT_ID = 'temp-a1437';

export const PRODUCTION_RTDB_ORIGIN = 'https://temp-a1437-default-rtdb.firebaseio.com';

export const PRODUCTION_APP_ORIGIN = 'https://kahut1.web.app';

const PRODUCTION_ZALO_CHAT_ID_PATTERN = /^[A-Za-z0-9._:-]{3,128}$/u;

export const ZALO_FORBIDDEN_PROJECT_IDS: readonly string[] = Object.freeze([
    'temp-a1437',
    'luyentap-pdf-qa-20261021',
]);

const HARDCODED_BLOCKED_EMAIL_DOMAINS: readonly string[] = Object.freeze(['test.com']);
const HARDCODED_BLOCKED_EMAIL_ADDRESSES: readonly string[] = Object.freeze(['student@test.com']);

export type PilotDestinationKind = 'email' | 'zalo-user' | 'zalo-group';

export interface PilotDestinationAllowlist {
    readonly schemaVersion: number;
    readonly environment: string;
    readonly project: string;
    readonly policy: string;
    readonly emailAllowlist: readonly string[];
    readonly zaloUserIdAllowlist: readonly string[];
    readonly zaloGroupIdAllowlist: readonly string[];
    readonly blockedEmailDomains: readonly string[];
    readonly blockedEmailAddresses: readonly string[];
}

function normalizeEmail(value: unknown): string {
    return String(value ?? '').trim().toLowerCase();
}

export function assertDisposableProject(
    projectId: unknown,
    context = 'External notification target',
): string {
    const normalized = String(projectId ?? '').trim();
    if (!normalized) {
        throw new Error(`${context} requires a Firebase project ID.`);
    }
    if (ZALO_FORBIDDEN_PROJECT_IDS.includes(normalized)) {
        throw new Error(
            `Refusing ${context} "${normalized}". Production and shared spare projects are forbidden; only ${ZALO_DISPOSABLE_PROJECT_ID} is allowed.`,
        );
    }
    if (normalized !== ZALO_DISPOSABLE_PROJECT_ID) {
        throw new Error(
            `Refusing ${context} "${normalized}". Only disposable project ${ZALO_DISPOSABLE_PROJECT_ID} is allowed.`,
        );
    }
    return normalized;
}

export function assertDisposableDatabaseUrl(databaseUrl: unknown): string {
    const normalized = String(databaseUrl ?? '').trim().replace(/\/+$/, '');
    if (!normalized) {
        throw new Error('ExternalNotificationStore requires a Firebase RTDB URL.');
    }
    let parsed: URL;
    try {
        parsed = new URL(normalized);
    } catch {
        throw new Error(`Invalid RTDB URL "${normalized}".`);
    }
    for (const forbidden of ZALO_FORBIDDEN_PROJECT_IDS) {
        if (parsed.hostname.includes(forbidden)) {
            throw new Error(
                `Refusing RTDB URL targeting forbidden project "${forbidden}". Only ${ZALO_DISPOSABLE_PROJECT_ID} is allowed.`,
            );
        }
    }
    if (parsed.origin !== ZALO_DISPOSABLE_RTDB_ORIGIN || (parsed.pathname !== '/' && parsed.pathname !== '')) {
        throw new Error(
            `Refusing RTDB URL "${normalized}". Exact origin ${ZALO_DISPOSABLE_RTDB_ORIGIN} is required.`,
        );
    }
    return parsed.origin;
}

export function assertProductionProject(
    projectId: unknown,
    context = 'External notification production target',
): string {
    const normalized = String(projectId ?? '').trim();
    if (normalized !== PRODUCTION_FIREBASE_PROJECT_ID) {
        throw new Error(
            `Refusing ${context} "${normalized}". Production mode requires exact project ${PRODUCTION_FIREBASE_PROJECT_ID}.`,
        );
    }
    return normalized;
}

export function assertProductionDatabaseUrl(databaseUrl: unknown): string {
    const normalized = String(databaseUrl ?? '').trim().replace(/\/+$/, '');
    let parsed: URL;
    try {
        parsed = new URL(normalized);
    } catch {
        throw new Error(`Invalid RTDB URL "${normalized}".`);
    }
    if (parsed.origin !== PRODUCTION_RTDB_ORIGIN || (parsed.pathname !== '/' && parsed.pathname !== '')) {
        throw new Error(
            `Refusing RTDB URL "${normalized}". Production mode requires exact origin ${PRODUCTION_RTDB_ORIGIN}.`,
        );
    }
    return parsed.origin;
}

export function assertRuntimeProject(
    projectId: unknown,
    runtimeMode: ExternalNotificationRuntimeMode = 'disposable-spare',
    context = 'External notification target',
): string {
    return runtimeMode === 'production'
        ? assertProductionProject(projectId, context)
        : assertDisposableProject(projectId, context);
}

export function assertRuntimeDatabaseUrl(
    databaseUrl: unknown,
    runtimeMode: ExternalNotificationRuntimeMode = 'disposable-spare',
): string {
    return runtimeMode === 'production'
        ? assertProductionDatabaseUrl(databaseUrl)
        : assertDisposableDatabaseUrl(databaseUrl);
}

export function isValidProductionZaloChatId(chatId: unknown): boolean {
    return PRODUCTION_ZALO_CHAT_ID_PATTERN.test(String(chatId ?? '').trim());
}

export function isBlockedSyntheticEmail(email: unknown): boolean {
    const normalized = normalizeEmail(email);
    if (!normalized || !normalized.includes('@')) return true;
    const domain = normalized.split('@')[1] ?? '';
    return (
        HARDCODED_BLOCKED_EMAIL_ADDRESSES.includes(normalized) ||
        HARDCODED_BLOCKED_EMAIL_DOMAINS.includes(domain)
    );
}

export function validatePilotAllowlist(
    config: PilotDestinationAllowlist,
): PilotDestinationAllowlist {
    if (config?.schemaVersion !== 1) {
        throw new Error('Pilot destination allowlist schemaVersion must be 1.');
    }
    assertDisposableProject(config.project, 'Pilot destination allowlist project');
    if (config.environment !== 'disposable-spare') {
        throw new Error(
            `Pilot destination allowlist environment must be "disposable-spare" (got "${config.environment}").`,
        );
    }
    if (config.policy !== 'deny-by-default') {
        throw new Error('Pilot destination allowlist must use deny-by-default policy.');
    }

    const arrayKeys: readonly (keyof PilotDestinationAllowlist)[] = [
        'emailAllowlist',
        'zaloUserIdAllowlist',
        'zaloGroupIdAllowlist',
        'blockedEmailDomains',
        'blockedEmailAddresses',
    ];
    for (const key of arrayKeys) {
        if (!Array.isArray(config[key])) {
            throw new Error(`Pilot destination allowlist field ${key} must be an array.`);
        }
    }

    const blockedAddresses = new Set([
        ...HARDCODED_BLOCKED_EMAIL_ADDRESSES,
        ...config.blockedEmailAddresses.map(normalizeEmail),
    ]);
    const blockedDomains = new Set([
        ...HARDCODED_BLOCKED_EMAIL_DOMAINS,
        ...config.blockedEmailDomains.map(normalizeEmail),
    ]);
    for (const rawEmail of config.emailAllowlist) {
        const email = normalizeEmail(rawEmail);
        const domain = email.split('@')[1] ?? '';
        if (!email || !email.includes('@') || blockedAddresses.has(email) || blockedDomains.has(domain)) {
            throw new Error(
                `Pilot email allowlist contains a blocked or invalid address: ${email || '<empty>'}.`,
            );
        }
    }
    return config;
}

export function isPilotEmailAllowed(
    email: unknown,
    config: PilotDestinationAllowlist,
): boolean {
    validatePilotAllowlist(config);
    const normalizedEmail = normalizeEmail(email);
    const domain = normalizedEmail.split('@')[1] ?? '';
    if (!normalizedEmail || !domain) return false;
    if (HARDCODED_BLOCKED_EMAIL_ADDRESSES.includes(normalizedEmail)) return false;
    if (HARDCODED_BLOCKED_EMAIL_DOMAINS.includes(domain)) return false;
    if (config.blockedEmailAddresses.map(normalizeEmail).includes(normalizedEmail)) return false;
    if (config.blockedEmailDomains.map(normalizeEmail).includes(domain)) return false;
    return config.emailAllowlist.map(normalizeEmail).includes(normalizedEmail);
}

export function isPilotZaloUserAllowed(
    userId: unknown,
    config: PilotDestinationAllowlist,
): boolean {
    validatePilotAllowlist(config);
    const trimmed = String(userId ?? '').trim();
    return Boolean(trimmed) && config.zaloUserIdAllowlist.includes(trimmed);
}

export function isPilotZaloGroupAllowed(
    groupId: unknown,
    config: PilotDestinationAllowlist,
): boolean {
    validatePilotAllowlist(config);
    const trimmed = String(groupId ?? '').trim();
    return Boolean(trimmed) && config.zaloGroupIdAllowlist.includes(trimmed);
}

export function isPilotDestinationAllowed(
    kind: PilotDestinationKind,
    value: unknown,
    config: PilotDestinationAllowlist,
): boolean {
    if (kind === 'email') return isPilotEmailAllowed(value, config);
    if (kind === 'zalo-user') return isPilotZaloUserAllowed(value, config);
    if (kind === 'zalo-group') return isPilotZaloGroupAllowed(value, config);
    return false;
}

export function assertPilotDestinationAllowed(
    kind: PilotDestinationKind,
    value: string,
    config: PilotDestinationAllowlist,
): string {
    if (!isPilotDestinationAllowed(kind, value, config)) {
        throw new Error(`Pilot destination denied by allowlist (${kind}).`);
    }
    return value.trim();
}

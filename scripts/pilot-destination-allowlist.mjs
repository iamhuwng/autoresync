import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  zaloDisposableFirebaseProject,
  zaloForbiddenFirebaseProjects,
} from './zalo-disposable-config.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultConfigPath = path.resolve(scriptDir, '../config/pilot-destination-allowlist.json');

export function loadPilotDestinationAllowlist(env = process.env) {
  const overridePath = String(env.PILOT_DESTINATION_ALLOWLIST_FILE ?? '').trim();
  const targetPath = overridePath ? path.resolve(overridePath) : defaultConfigPath;
  return Object.freeze(JSON.parse(readFileSync(targetPath, 'utf8')));
}

export const PILOT_DESTINATION_ALLOWLIST = loadPilotDestinationAllowlist();

const normalize = (value) => String(value ?? '').trim().toLowerCase();

export function validatePilotDestinationAllowlist(config = PILOT_DESTINATION_ALLOWLIST) {
  if (config?.schemaVersion !== 1) throw new Error('Pilot destination allowlist schemaVersion must be 1.');
  if (zaloForbiddenFirebaseProjects.includes(config?.project)) {
    throw new Error(`Pilot destination allowlist refuses forbidden project ${config.project}; only disposable spare project ${zaloDisposableFirebaseProject} is allowed.`);
  }
  if (config.environment !== 'disposable-spare' || config.project !== zaloDisposableFirebaseProject) {
    throw new Error(`Pilot destination allowlist must target disposable spare project ${zaloDisposableFirebaseProject}.`);
  }
  if (config.policy !== 'deny-by-default') throw new Error('Pilot destination allowlist must use deny-by-default policy.');
  for (const key of ['emailAllowlist', 'zaloUserIdAllowlist', 'zaloGroupIdAllowlist', 'blockedEmailDomains', 'blockedEmailAddresses']) {
    if (!Array.isArray(config[key])) throw new Error(`Pilot destination allowlist field ${key} must be an array.`);
  }
  const blockedAddresses = new Set(config.blockedEmailAddresses.map(normalize));
  const blockedDomains = new Set(config.blockedEmailDomains.map(normalize));
  for (const email of config.emailAllowlist.map(normalize)) {
    const domain = email.split('@')[1] ?? '';
    if (!email || !email.includes('@') || blockedAddresses.has(email) || blockedDomains.has(domain)) {
      throw new Error(`Pilot email allowlist contains a blocked or invalid address: ${email || '<empty>'}.`);
    }
  }
  return config;
}

export function isPilotEmailAllowed(email, config = PILOT_DESTINATION_ALLOWLIST) {
  validatePilotDestinationAllowlist(config);
  const normalizedEmail = normalize(email);
  const domain = normalizedEmail.split('@')[1] ?? '';
  return Boolean(normalizedEmail)
    && !config.blockedEmailAddresses.map(normalize).includes(normalizedEmail)
    && !config.blockedEmailDomains.map(normalize).includes(domain)
    && config.emailAllowlist.map(normalize).includes(normalizedEmail);
}

export function isPilotZaloUserAllowed(userId, config = PILOT_DESTINATION_ALLOWLIST) {
  validatePilotDestinationAllowlist(config);
  return Boolean(String(userId ?? '').trim()) && config.zaloUserIdAllowlist.includes(String(userId).trim());
}

export function isPilotZaloGroupAllowed(groupId, config = PILOT_DESTINATION_ALLOWLIST) {
  validatePilotDestinationAllowlist(config);
  return Boolean(String(groupId ?? '').trim()) && config.zaloGroupIdAllowlist.includes(String(groupId).trim());
}

export function assertPilotDestinationAllowed(kind, value, config = PILOT_DESTINATION_ALLOWLIST) {
  const checks = {
    email: isPilotEmailAllowed,
    'zalo-user': isPilotZaloUserAllowed,
    'zalo-group': isPilotZaloGroupAllowed,
  };
  const allowed = checks[kind]?.(value, config) ?? false;
  if (!allowed) throw new Error(`Pilot destination denied by the allowlist (${kind}).`);
  return value;
}

export function main() {
  const config = validatePilotDestinationAllowlist();
  console.log(JSON.stringify({
    status: 'READY',
    project: config.project,
    emailCount: config.emailAllowlist.length,
    zaloUserCount: config.zaloUserIdAllowlist.length,
    zaloGroupCount: config.zaloGroupIdAllowlist.length,
    blockedDomainCount: config.blockedEmailDomains.length,
  }));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();

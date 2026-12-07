import { pathToFileURL } from 'node:url';
import { SPARE_DEV_ACCOUNTS as ZALO_DISPOSABLE_ACCOUNTS_FIXTURES } from './dev-account-fixtures.mjs';
import { defaultGoogleAccessToken } from './spare-sync-from-live.mjs';
import {
  assertZaloDisposableProject,
  zaloDisposableDatabaseUrl,
  zaloDisposableFirebaseProject,
} from './zalo-disposable-config.mjs';

export const ZALO_DISPOSABLE_ACCOUNTS = ZALO_DISPOSABLE_ACCOUNTS_FIXTURES;

export function parseZaloProvisionArgs(argv = []) {
  let project = zaloDisposableFirebaseProject;
  let json = false;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--project') project = argv[++index];
    else if (flag === '--json') json = true;
    else throw new Error(`Unknown argument: ${flag}`);
  }
  if (!project) throw new Error('Missing value for --project.');
  assertZaloDisposableProject(project, 'Zalo disposable account provisioning target');
  return { project, json };
}

async function readResponse(response, description) {
  const text = await response.text();
  let body;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) {
    const error = new Error(`${description} failed (HTTP ${response.status}): ${typeof body === 'string' ? body : JSON.stringify(body)}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}

const isMissingAuthAccount = (error) => error?.body?.error?.message === 'USER_NOT_FOUND';

async function upsertAuthAccount(fetchImpl, authUrl, account, headers, project) {
  try {
    await readResponse(await fetchImpl(authUrl, {
      method: 'POST', redirect: 'error', headers,
      body: JSON.stringify({
        localId: account.uid,
        email: account.email,
        password: account.password,
        emailVerified: true,
        disableUser: false,
        displayName: account.displayName,
      }),
    }), `Disposable Auth update for ${account.email}`);
    return 'updated';
  } catch (error) {
    if (!isMissingAuthAccount(error)) throw error;
    const batchCreateUrl = `https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:batchCreate`;
    const result = await readResponse(await fetchImpl(batchCreateUrl, {
      method: 'POST', redirect: 'error', headers,
      body: JSON.stringify({
        allowOverwrite: false,
        users: [{
          localId: account.uid,
          email: account.email,
          rawPassword: account.password,
          emailVerified: true,
          displayName: account.displayName,
        }],
      }),
    }), `Disposable Auth create for ${account.email}`);
    if (Array.isArray(result?.error) && result.error.length > 0) {
      throw new Error(`Disposable Auth create for ${account.email} returned errors: ${JSON.stringify(result.error)}`);
    }
    return 'created';
  }
}

export async function provisionZaloDisposableAccounts(options = {}, deps = {}) {
  const project = assertZaloDisposableProject(
    options.project ?? zaloDisposableFirebaseProject,
    'Zalo disposable account provisioning target',
  );
  const fetchImpl = deps.fetchImpl ?? fetch;
  const getAccessToken = deps.getAccessToken ?? (() => defaultGoogleAccessToken());
  const token = String(await getAccessToken()).trim();
  if (!token) throw new Error('Google access token is unavailable.');
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'x-goog-user-project': project,
  };
  const authUrl = `https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:update`;
  const databaseUrl = zaloDisposableDatabaseUrl;
  const results = [];
  for (const account of ZALO_DISPOSABLE_ACCOUNTS) {
    const authOperation = await upsertAuthAccount(fetchImpl, authUrl, account, headers, project);
    await readResponse(await fetchImpl(`${databaseUrl}/users/${encodeURIComponent(account.uid)}.json`, {
      method: 'PATCH', redirect: 'error', headers,
      body: JSON.stringify({
        uid: account.uid,
        email: account.email,
        displayName: account.displayName,
        role: account.role,
        status: 'active',
        forceReauth: false,
        ...(account.pilotScenario ? { pilotScenario: account.pilotScenario, pilotDestinationType: account.pilotDestinationType } : {}),
      }),
    }), `Disposable RTDB profile update for ${account.uid}`);
    results.push({ uid: account.uid, email: account.email, role: account.role, project, authOperation });
  }
  return { status: 'PROVISIONED', project, accounts: results };
}

export async function main(argv = process.argv.slice(2), deps = {}) {
  const options = parseZaloProvisionArgs(argv);
  const result = await provisionZaloDisposableAccounts(options, deps);
  if (options.json) console.log(JSON.stringify(result));
  else console.log(`PROVISIONED: ${result.accounts.map(account => `${account.email} (${account.uid})`).join(', ')} on ${result.project}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await main(); } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

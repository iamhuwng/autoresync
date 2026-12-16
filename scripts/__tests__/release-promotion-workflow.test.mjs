import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflow = readFileSync(path.join(root, '.github/workflows/release-promotion-phase3.yml'), 'utf8');
const safety = readFileSync(path.join(root, '.github/workflows/release-safety.yml'), 'utf8');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

function jobSection(name, nextName) {
  const marker = `\n  ${name}:`;
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, `missing job ${name}`);
  const end = nextName ? workflow.indexOf(`\n  ${nextName}:`, start + marker.length) : workflow.length;
  return workflow.slice(start, end === -1 ? workflow.length : end);
}

test('promotion workflow is manual, protected-main-only, and serialized', () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:/mu);
  assert.doesNotMatch(workflow, /^  (?:push|pull_request|pull_request_target|repository_dispatch|schedule|workflow_run):/mu);
  assert.match(workflow, /operation:\n\s+description:[\s\S]*required: true\n\s+default: publish\n\s+type: choice\n\s+options:\n\s+- publish\n\s+- health\n\s+- plan\n\s+- verify-existing/u);
  assert.match(workflow, /objective:\n\s+description:[\s\S]*required: false/u);
  assert.match(workflow, /operation_id:/u);
  assert.match(workflow, /expected_manifest_sha256:/u);
  assert.match(workflow, /expected_revision:/u);
  assert.match(workflow, /group: \$\{\{ \(inputs\.operation == 'health' \|\| inputs\.operation == 'plan'\) && 'luyentap-hosting-read-only' \|\| 'luyentap-hosting-production' \}\}/u);
  assert.match(workflow, /cancel-in-progress: false/u);
});

test('workflow retires split release cards, changelog PRs, and write permissions', () => {
  for (const forbidden of [
    'release-promotion.mjs',
    'release-archive.mjs',
    'release-verification-bundle.mjs',
    'release-browser-gate.mjs',
    'release-changelog.mjs',
    'codex/changelog-',
    'gh release',
    'gh pr create',
    'contents: write',
    'pull-requests: write',
    'verification_tag',
    'verification_sha256',
    'approved-release-card',
    'playwright install',
    '\n  prepare:',
    '\n  promote:',
    'LUYENTAP_QUALIFICATION_FIREBASE_API_KEY',
  ]) {
    assert.equal(workflow.includes(forbidden), false, `unexpected retired reference: ${forbidden}`);
  }
});

test('preflight job covers read-only health and plan with read-only federation and Cloudflare read token only', () => {
  const preflight = jobSection('preflight', 'publish');
  assert.match(preflight, /github\.repository == 'iamhuwng\/autoresync' && github\.ref == 'refs\/heads\/main' && \(inputs\.operation == 'health' \|\| inputs\.operation == 'plan'\)/u);
  assert.doesNotMatch(preflight, /environment:\s*\n\s+name: production/u);
  assert.doesNotMatch(preflight, /LUYENTAP_PRODUCTION_|LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN|deploy:hosting|build:production/u);
  assert.match(preflight, /LUYENTAP_RELEASE_GOOGLE_WORKLOAD_IDENTITY_PROVIDER/u);
  assert.match(preflight, /LUYENTAP_RELEASE_GOOGLE_SERVICE_ACCOUNT/u);
  assert.match(preflight, /LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN/u);
  assert.match(preflight, /release-plan\.mjs --dependency-health/u);
  assert.match(preflight, /observeHostingProvider\(\)/u);
  assert.match(preflight, /release-plan\.mjs --json --env-file/u);
});

test('publish is a single serialized job with preflight observation, localhost readback, Cloudflare versioned deploy, and rollback summary', () => {
  const publish = jobSection('publish', 'recover');
  assert.match(publish, /github\.repository == 'iamhuwng\/autoresync' && github\.ref == 'refs\/heads\/main' && inputs\.operation == 'publish'/u);
  assert.match(publish, /permissions:\n\s+contents: read\n\s+id-token: write/u);
  assert.match(publish, /# Post-launch, the repo owner can add a human-only required reviewer in GitHub Settings -> Environments -> production without modifying this workflow\.\n\s+environment:\n\s+name: production\n\s+url: https:\/\/hocthem\.net/u);
  assert.match(publish, /npm --prefix cloudflare ci --no-audit --no-fund/u);
  assert.match(publish, /LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN: \$\{\{ secrets\.LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN \}\}/u);
  assert.match(publish, /live_fingerprint=\$\{observation\.fingerprint\}/u);
  assert.equal((publish.match(/observeHosting\(\)/gu) || []).length, 1);
  assert.match(publish, /await observeHostingProvider\(\)/u);
  assert.match(publish, /liveProviderIdentity = `\$\{provider\.provider\.version\}@\$\{provider\.provider\.releaseTime\}`/u);
  assert.doesNotMatch(publish, /live_fingerprint: observation\.manifest\?\.envFingerprint/u);
  assert.match(publish, /assess\(\{[\s\S]*target: 'hosting'/u);
  assert.match(publish, /writeFileSync\(receipt,[\s\S]*if \(!\['PASS', 'NOT_APPLICABLE'\]\.includes\(assessment\.decision\)\)[\s\S]*console\.error\(/u);
  assert.equal((publish.match(/npm run build:production/gu) || []).length, 1);
  assert.match(publish, /vite\.js preview --host localhost --port 5173 --strictPort/u);
  assert.match(publish, /release-local-readback\.mjs "\$preview_origin"/u);
  assert.match(publish, /assertHostingArtifact[\s\S]*scripts\/release-evidence\.mjs/u);
  assert.match(publish, /npm run deploy:hosting -- --deploy-built/u);
  assert.match(publish, /LUYENTAP_RELEASE_OBSERVED_PROVIDER_IDENTITY:/u);
  assert.match(publish, /LUYENTAP_RELEASE_ASSESSMENT_FILE: tmp\/release-receipts\/ci-\$\{\{ github\.run_id \}\}\.json/u);
  assert.doesNotMatch(publish, /Require protected main to remain the checked-out source/u);
  assert.match(publish, /GITHUB_STEP_SUMMARY/u);
  assert.match(publish, /cloudflare-wrangler versions deploy <prior-version-id>@100% --config cloudflare\/wrangler\.web\.jsonc/u);
  assert.match(publish, /retention-days: 14/u);
});

test('publish saves hidden sourcemaps outside dist, uploads after artifact validation when configured, and always cleans up', () => {
  const publish = jobSection('publish', 'recover');
  assert.match(publish, /Build the production artifact once[\s\S]*LUYENTAP_SAVE_SOURCEMAPS_DIR: \$\{\{ runner\.temp \}\}\/sourcemaps[\s\S]*run: npm run build:production/u);
  const artifactStepIndex = publish.indexOf('- name: Test and validate the exact production artifact over localhost HTTP');
  const uploadStepIndex = publish.indexOf('- name: Upload hidden source maps to Sentry when configured');
  const publishStepIndex = publish.indexOf('- name: Publish the verified artifact');
  assert.notEqual(artifactStepIndex, -1);
  assert.notEqual(uploadStepIndex, -1);
  assert.notEqual(publishStepIndex, -1);
  assert.ok(artifactStepIndex < uploadStepIndex, 'Sentry sourcemap upload must run after localhost artifact verification');
  assert.ok(uploadStepIndex < publishStepIndex, 'Sentry sourcemap upload must run before Hosting publication');

  const uploadSection = publish.slice(uploadStepIndex, publishStepIndex);
  assert.match(uploadSection, /continue-on-error: true/u);
  assert.match(uploadSection, /SENTRY_AUTH_TOKEN: \$\{\{ secrets\.SENTRY_AUTH_TOKEN \}\}/u);
  assert.match(uploadSection, /SENTRY_ORG: \$\{\{ vars\.SENTRY_ORG \}\}/u);
  assert.match(uploadSection, /SENTRY_PROJECT: \$\{\{ vars\.SENTRY_PROJECT \}\}/u);
  assert.match(uploadSection, /SOURCEMAPS_DIR: \$\{\{ runner\.temp \}\}\/sourcemaps/u);
  assert.match(uploadSection, /RELEASE_SHA: \$\{\{ github\.sha \}\}/u);
  assert.match(uploadSection, /trap 'rm -rf "\$SOURCEMAPS_DIR"' EXIT/u);
  assert.match(uploadSection, /npx --yes @sentry\/cli@2\.43\.0 sourcemaps upload --org "\$SENTRY_ORG" --project "\$SENTRY_PROJECT" --release "\$RELEASE_SHA" "\$SOURCEMAPS_DIR"/u);
  assert.match(uploadSection, /Skipping sourcemap upload because SENTRY_AUTH_TOKEN\/SENTRY_ORG\/SENTRY_PROJECT are not configured\./u);
  assert.match(uploadSection, /Clean up temporary source maps[\s\S]*if: \$\{\{ always\(\) \}\}[\s\S]*rm -rf "\$\{\{ runner\.temp \}\}\/sourcemaps"/u);
  assert.doesNotMatch(publish, /runner\.temp\}\/sourcemaps[\s\S]*upload-artifact/u);
  assert.match(publish, /VITE_SENTRY_DSN_VAR: \$\{\{ vars\.VITE_SENTRY_DSN \}\}/u);
  assert.match(publish, /grep -q '\^VITE_SENTRY_DSN=' "\$RUNNER_TEMP\/\.env\.production"/u);
});

test('recover validates optional bindings and verifies live Hosting without rebuilding or redeploying', () => {
  const recover = jobSection('recover');
  assert.match(recover, /github\.repository == 'iamhuwng\/autoresync' && github\.ref == 'refs\/heads\/main' && inputs\.operation == 'verify-existing'/u);
  assert.match(recover, /environment:\n\s+name: production\n\s+url: https:\/\/hocthem\.net/u);
  assert.match(recover, /\[\[ "\$OPERATION_ID" =~ \^\[0-9a-f\]\{8\}-/u);
  assert.match(recover, /\[\[ "\$EXPECTED_MANIFEST" =~ \^\[0-9a-f\]\{64\}\$ \]\]/u);
  assert.match(recover, /\[\[ "\$EXPECTED_REVISION" =~ \^\[0-9a-f\]\{40\}\$ \]\]/u);
  assert.match(recover, /if \[ "\$\{#args\[@\]\}" -eq 0 \]; then\n\s+args\+=\(--expected-revision "\$GITHUB_SHA" --expected-tree "\$\(git rev-parse 'HEAD\^\{tree\}'\)"\)/u);
  assert.doesNotMatch(recover, /args=\(--expected-revision "\$GITHUB_SHA"/u);
  assert.match(recover, /LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN/u);
  assert.match(recover, /npm run release:verify-existing --/u);
  assert.doesNotMatch(recover, /build:production|deploy:hosting|firebase deploy|wrangler.*versions deploy|LUYENTAP_PRODUCTION_ENV|LUYENTAP_RELEASE_CLOUDFLARE_WEB_DEPLOY_TOKEN/u);
  assert.match(recover, /retention-days: 14/u);
});

test('release-safety CI and package scripts remove retired changelog, rebuild, and ceremonial tests', () => {
  for (const retired of [
    'release-changelog.mjs --check',
    'release-promotion.test.mjs',
    'release-verification-bundle.test.mjs',
    'release-archive.test.mjs',
    'release-changelog-recorder.test.mjs',
    'change-records.test.mjs',
    'deployed-homework-rebuild',
  ]) {
    assert.equal(safety.includes(retired), false, `release-safety.yml still references ${retired}`);
  }
  assert.doesNotMatch(pkg.scripts['test:scripts:node'], /release-promotion\.test\.mjs|release-verification-bundle\.test\.mjs/u);
});

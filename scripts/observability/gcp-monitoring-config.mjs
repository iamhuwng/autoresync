#!/usr/bin/env node

/**
 * LuyenTap Phase 3A GCP Cloud Monitoring Regime A Configuration & Dry-Run Plan Generator
 *
 * Usage:
 *   node scripts/observability/gcp-monitoring-config.mjs --dry-run [options]
 *
 * Options:
 *   --dry-run                             Print the validated Regime A monitoring plan as JSON (0 mutations)
 *   --project <id>                        GCP/Firebase project ID (default: temp-a1437)
 *   --origin <url>                        Canonical production probe origin (default: https://kahut1.web.app)
 *   --check2-id <id>                      Real GCP-generated Check 2 check_id (default: <RECORD_REAL_CHECK_2_ID>)
 *   --check3-id <id>                      Real GCP-generated Check 3 check_id (default: <RECORD_REAL_CHECK_3_ID>)
 *   --synthetic-metric-mode <mode>        'gcp-uptime' (default; requires GCP Synthetic Monitors) or 'gha-custom' (custom Cloud Monitoring metrics published by GHA)
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_GCP_PROJECT_ID = 'temp-a1437';
export const DEFAULT_CANONICAL_ORIGIN = 'https://kahut1.web.app';
export const DEFAULT_CHECK2_PLACEHOLDER_ID = '<RECORD_REAL_CHECK_2_ID>';
export const DEFAULT_CHECK3_PLACEHOLDER_ID = '<RECORD_REAL_CHECK_3_ID>';
export const SYNTHETIC_METRIC_MODES = Object.freeze(['gcp-uptime', 'gha-custom']);
export const GHA_CUSTOM_METRIC_TYPES = Object.freeze({
  check2: 'custom.googleapis.com/luyentap/synthetic/login_launch_heartbeat',
  check3: 'custom.googleapis.com/luyentap/synthetic/reading_v2_submit',
});
export const UPTIME_CHECK_REGIONS = Object.freeze([
  'asia-pacific',
  'usa-iowa',
  'europe',
]);

export const SLO_DEFINITIONS = Object.freeze({
  slo1: Object.freeze({
    id: 'slo1',
    name: 'Hosting Shell Availability',
    targetRatio: 0.995,
    targetPercent: 99.5,
    rollingWindowDays: 28,
    evaluatedMinutes: 40_320,
    errorBudgetBadMinutes: 201,
    probes: Object.freeze(['check1a', 'check1b']),
    quorumRegions: '2/3',
    timeoutSeconds: 5,
    countingPolicy: 'honest_counting_use_gcp_alert_snoozes_never_subtract_maintenance',
  }),
  slo2: Object.freeze({
    id: 'slo2',
    name: 'Core Test Launch',
    targetRatio: 0.995,
    targetPercent: 99.5,
    rollingWindowDays: 28,
    cadenceMinutes: 5,
    evaluatedRuns: 8_064,
    errorBudgetFailedRuns: 40,
    probe: 'check2',
    rumTransitionEligibleAttempts28d: 1_000,
  }),
  slo3: Object.freeze({
    id: 'slo3',
    name: 'Submission Integrity',
    targetRatio: 0.99,
    targetPercent: 99.0,
    rollingWindowDays: 28,
    cadenceMinutes: 15,
    evaluatedRuns: 2_688,
    errorBudgetFailedRuns: 26,
    approximatePlanBudgetFailedRuns: 27,
    probe: 'check3',
    includesClientTransportFailures: true,
    engines: Object.freeze({
      tier1: Object.freeze([
        Object.freeze({
          engine: 'reading-v2',
          worker: 'r2-backup-worker',
          endpoint: '/api/reading-v2/submit',
        }),
        Object.freeze({
          engine: 'listening-v2',
          worker: 'r2-upload-signer',
          endpoint: '/api/listening-v2/submit',
        }),
        Object.freeze({
          engine: 'book-activity',
          worker: 'luyentap-book-pdf-prod',
          endpoint: '/api/book-activity/submit',
        }),
      ]),
      tier2: Object.freeze([
        Object.freeze({
          engine: 'thcs-thpt',
          transport: 'client-rtdb-with-sentry-failure-telemetry',
        }),
        Object.freeze({
          engine: 'writing',
          transport: 'client-rtdb-with-sentry-failure-telemetry',
        }),
      ]),
    }),
  }),
});

export const REGIME_A_ALERTING = Object.freeze({
  owner: 'iamhuwng',
  timezone: 'Asia/Ho_Chi_Minh',
  businessHours: Object.freeze({
    start: '07:00',
    end: '22:00',
    channels: Object.freeze(['email', 'mobile_push_or_sms']),
  }),
  overnight: Object.freeze({
    channels: Object.freeze(['email_only']),
    pagingEnabled: false,
  }),
  burnRateAlertsActive: false,
  phase3BUnlockTriggers: Object.freeze({
    secondHumanBackupOwner: true,
    orTrafficThreshold: Object.freeze({
      minDau: 100,
      minEligibleAttempts28d: 1_000,
      requiresTier2ParityDetector: true,
    }),
  }),
});

export const SENTRY_METRIC_ALERT_SPEC = Object.freeze({
  tierRequired: 'team',
  pricingUsd: Object.freeze({
    annualMonthly: 26,
    onDemandMonthly: 29,
  }),
  dataset: 'errors',
  aggregate: 'count()',
  query: 'event.type:error environment:production action:attempt_submit outcome:failure',
  timeWindowMinutes: 15,
  criticalThreshold: 3,
  owner: 'iamhuwng',
});

export function buildGcpMonitoringPlan({
  projectId = DEFAULT_GCP_PROJECT_ID,
  canonicalOrigin = DEFAULT_CANONICAL_ORIGIN,
  check2Id = DEFAULT_CHECK2_PLACEHOLDER_ID,
  check3Id = DEFAULT_CHECK3_PLACEHOLDER_ID,
  syntheticMetricMode = 'gcp-uptime',
  notificationChannels = [],
} = {}) {
  if (typeof projectId !== 'string' || !projectId.trim()) {
    throw new Error('projectId must be a non-empty string.');
  }
  const parsedOrigin = new URL(canonicalOrigin);
  if (parsedOrigin.protocol !== 'https:') {
    throw new Error(`canonicalOrigin must use https:, received ${parsedOrigin.protocol}`);
  }
  if (typeof check2Id !== 'string' || !check2Id.trim()) {
    throw new Error('check2Id must be a non-empty string.');
  }
  if (typeof check3Id !== 'string' || !check3Id.trim()) {
    throw new Error('check3Id must be a non-empty string.');
  }
  if (!SYNTHETIC_METRIC_MODES.includes(syntheticMetricMode)) {
    throw new Error(
      `Unsupported syntheticMetricMode "${syntheticMetricMode}". Expected one of: ${SYNTHETIC_METRIC_MODES.join(', ')}.`,
    );
  }
  if (!Array.isArray(notificationChannels)) {
    throw new Error('notificationChannels must be an array of channel resource names.');
  }

  const host = parsedOrigin.hostname;
  const cleanProjectId = projectId.trim();
  const cleanCheck2Id = check2Id.trim();
  const cleanCheck3Id = check3Id.trim();
  const channels = [...notificationChannels];
  const isGhaCustomMode = syntheticMetricMode === 'gha-custom';
  const check2Filter = isGhaCustomMode
    ? `metric.type="${GHA_CUSTOM_METRIC_TYPES.check2}"`
    : `metric.type="monitoring.googleapis.com/uptime_check/check_passed" AND metric.label.check_id="${cleanCheck2Id}"`;
  const check3Filter = isGhaCustomMode
    ? `metric.type="${GHA_CUSTOM_METRIC_TYPES.check3}"`
    : `metric.type="monitoring.googleapis.com/uptime_check/check_passed" AND metric.label.check_id="${cleanCheck3Id}"`;
  const check2Aligner = isGhaCustomMode ? 'ALIGN_MEAN' : 'ALIGN_FRACTION_TRUE';
  const check3Aligner = isGhaCustomMode ? 'ALIGN_MEAN' : 'ALIGN_FRACTION_TRUE';
  const syntheticMetricPrerequisite = isGhaCustomMode
    ? 'Requires GitHub Actions scheduled synthetic runner to publish custom Cloud Monitoring metrics (login_launch_heartbeat and reading_v2_submit) before enabling these policies.'
    : 'Requires GCP Cloud Monitoring Synthetic Monitors (Checks 2 & 3) emitting uptime_check/check_passed with recorded check2Id/check3Id; do NOT enable while running only the GHA RTDB shadow runner.';

  const uptimeChecks = [
    {
      id: 'check1a',
      displayName: 'LuyenTap Prod Shell HTML (Check 1a)',
      periodSeconds: 60,
      timeoutSeconds: 5,
      selectedRegions: [...UPTIME_CHECK_REGIONS],
      monitoredResource: {
        type: 'uptime_url',
        labels: {
          project_id: cleanProjectId,
          host,
        },
      },
      httpCheck: {
        path: '/',
        port: 443,
        useSsl: true,
        validateSsl: true,
        requestMethod: 'GET',
        acceptedResponseStatusCodes: [{ statusValue: 200 }],
      },
      contentMatchers: [
        {
          content: '<div id="root">',
          matcher: 'CONTAINS_STRING',
        },
      ],
    },
    {
      id: 'check1b',
      displayName: 'LuyenTap Prod Release Manifest (Check 1b)',
      periodSeconds: 60,
      timeoutSeconds: 5,
      selectedRegions: [...UPTIME_CHECK_REGIONS],
      monitoredResource: {
        type: 'uptime_url',
        labels: {
          project_id: cleanProjectId,
          host,
        },
      },
      httpCheck: {
        path: '/.well-known/luyentap-release.json',
        port: 443,
        useSsl: true,
        validateSsl: true,
        requestMethod: 'GET',
        acceptedResponseStatusCodes: [{ statusValue: 200 }],
      },
      contentMatchers: [
        {
          content: cleanProjectId,
          matcher: 'MATCHES_JSON_PATH',
          jsonPathMatcher: {
            jsonPath: '$.project',
            jsonMatcher: 'EXACT_MATCH',
          },
        },
      ],
      matcherLimitationNote:
        'GCP Cloud Monitoring HTTP Uptime Checks permit at most one content matcher; scripts/observability/synthetics.mjs --check 1b additionally enforces schemaVersion === 1 and 40-hex revision.',
    },
  ];

  const alertPolicies = [
    {
      displayName: 'LuyenTap Prod Shell Availability (Checks 1a/1b)',
      combiner: 'OR',
      notificationChannels: channels,
      sloId: 'slo1',
      maxAlertLatencyMinutes: 10,
      conditions: [
        {
          displayName: 'Checks 1a/1b failing in >= 2/3 regions for 180s (3 consecutive minutes)',
          conditionThreshold: {
            filter: `metric.type="monitoring.googleapis.com/uptime_check/check_passed" AND resource.type="uptime_url" AND resource.label.host="${host}"`,
            aggregations: [
              {
                alignmentPeriod: '60s',
                perSeriesAligner: 'ALIGN_NEXT_OLDER',
                crossSeriesReducer: 'REDUCE_COUNT_FALSE',
                groupByFields: ['metric.label.check_id'],
              },
            ],
            comparison: 'COMPARISON_GE',
            thresholdValue: 2,
            duration: '180s',
            trigger: { count: 1 },
          },
        },
      ],
    },
    {
      displayName: 'LuyenTap Core Test Launch (Check 2)',
      combiner: 'OR',
      notificationChannels: channels,
      sloId: 'slo2',
      maxAlertLatencyMinutes: 12,
      prerequisiteNote: syntheticMetricPrerequisite,
      conditions: [
        {
          displayName: 'Check 2 fails 2 consecutive 5-minute runs',
          conditionThreshold: {
            filter: check2Filter,
            aggregations: [
              {
                alignmentPeriod: '300s',
                perSeriesAligner: check2Aligner,
              },
            ],
            comparison: 'COMPARISON_LT',
            thresholdValue: 1,
            duration: '600s',
            trigger: { count: 1 },
          },
        },
      ],
    },
    {
      displayName: 'LuyenTap Reading V2 Submission Integrity (Check 3)',
      combiner: 'OR',
      notificationChannels: channels,
      sloId: 'slo3',
      prerequisiteNote: syntheticMetricPrerequisite,
      conditions: [
        {
          displayName: 'Check 3 fails 2 consecutive 15-minute runs',
          conditionThreshold: {
            filter: check3Filter,
            aggregations: [
              {
                alignmentPeriod: '900s',
                perSeriesAligner: check3Aligner,
              },
            ],
            comparison: 'COMPARISON_LT',
            thresholdValue: 1,
            duration: '1800s',
            trigger: { count: 1 },
          },
        },
      ],
    },
    {
      displayName: 'LuyenTap Synthetic Heartbeat Missing',
      combiner: 'OR',
      notificationChannels: channels,
      prerequisiteNote: syntheticMetricPrerequisite,
      conditions: [
        {
          displayName: 'Check 2 synthetic heartbeat metric absent for 900s',
          conditionAbsent: {
            filter: check2Filter,
            duration: '900s',
            aggregations: [
              {
                alignmentPeriod: '300s',
                perSeriesAligner: 'ALIGN_COUNT',
              },
            ],
            trigger: { count: 1 },
          },
        },
      ],
    },
  ];

  return {
    schemaVersion: 1,
    projectId: cleanProjectId,
    canonicalOrigin: parsedOrigin.origin,
    syntheticMetricMode,
    syntheticMetricPrerequisite,
    slos: SLO_DEFINITIONS,
    regimeA: REGIME_A_ALERTING,
    sentryMetricAlert: SENTRY_METRIC_ALERT_SPEC,
    uptimeChecks,
    alertPolicies,
    burnRateAlertsActive: false,
    budgetAlertsUsd: [15, 30, 45],
    hardMonthlySpendCapUsd: 50,
  };
}

export function parseMonitoringArgs(argv = []) {
  const opts = {
    dryRun: false,
    projectId: DEFAULT_GCP_PROJECT_ID,
    canonicalOrigin: DEFAULT_CANONICAL_ORIGIN,
    check2Id: DEFAULT_CHECK2_PLACEHOLDER_ID,
    check3Id: DEFAULT_CHECK3_PLACEHOLDER_ID,
    syntheticMetricMode: 'gcp-uptime',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--project' && argv[i + 1]) {
      opts.projectId = argv[++i];
    } else if (arg === '--origin' && argv[i + 1]) {
      opts.canonicalOrigin = argv[++i];
    } else if (arg === '--check2-id' && argv[i + 1]) {
      opts.check2Id = argv[++i];
    } else if (arg === '--check3-id' && argv[i + 1]) {
      opts.check3Id = argv[++i];
    } else if (arg === '--synthetic-metric-mode' && argv[i + 1]) {
      opts.syntheticMetricMode = argv[++i];
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }

  if (!SYNTHETIC_METRIC_MODES.includes(opts.syntheticMetricMode)) {
    throw new Error(
      `Unsupported --synthetic-metric-mode "${opts.syntheticMetricMode}". Expected one of: ${SYNTHETIC_METRIC_MODES.join(', ')}.`,
    );
  }

  if (!opts.dryRun) {
    throw new Error(
      'Only --dry-run is enabled in Phase 3A configuration preview; pass --dry-run to inspect the GCP Monitoring plan without mutating remote resources.',
    );
  }

  return opts;
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseMonitoringArgs(argv);
  const plan = buildGcpMonitoringPlan({
    projectId: opts.projectId,
    canonicalOrigin: opts.canonicalOrigin,
    check2Id: opts.check2Id,
    check3Id: opts.check3Id,
    syntheticMetricMode: opts.syntheticMetricMode,
  });
  console.log(JSON.stringify(plan, null, 2));
  return plan;
}

const isCliEntry =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isCliEntry) {
  try {
    main();
    process.exitCode = 0;
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2));
    process.exitCode = 1;
  }
}

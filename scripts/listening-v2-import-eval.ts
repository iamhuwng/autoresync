import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LISTENING_V2_GOLD_FIXTURES } from '../src/services/listening-v2/import/fixtures/gold';
import { LISTENING_V2_IMPORT_PROMPT_VERSION } from '../src/services/listening-v2/import/listeningV2ImportPrompt';
import { parseListeningV2ImportJson } from '../src/services/listening-v2/import/listeningV2ImportParser';
import {
  scoreListeningV2ImportAgainstGold,
  type ListeningV2GoldFixture,
  type ListeningV2ImportFieldScore,
} from '../src/services/listening-v2/import/listeningV2ImportScoring';
import { extractSingleListeningV2Part } from '../src/services/listening-v2/import/listeningV2ImportSession';
import { analyzeListeningV2Source } from '../src/services/listening-v2/import/listeningV2ImportSourceZones';
import { applyListeningV2ImportTextHygiene } from '../src/services/listening-v2/import/listeningV2ImportTextHygiene';
import { LISTENING_V2_TASK_TAXONOMY, type ListeningV2EngineeringFamily } from '../src/types/listeningV2Taxonomy';

const DEFAULT_LIVE_LIMIT = 8;
const HARD_LIVE_LIMIT = 16;
const INPUT_NEURONS_PER_M = 9_091;
const OUTPUT_NEURONS_PER_M = 27_273;

interface EvalCliArgs {
  readonly allowLiveWorkersAi: boolean;
  readonly liveLimit: number;
  readonly tags: readonly string[];
  readonly endpoint?: string;
  readonly token?: string;
  readonly scoreDir?: string;
}

interface FixtureEvalReportRow {
  readonly fixtureId: string;
  readonly partNumber: number;
  readonly families: readonly ListeningV2EngineeringFamily[];
  readonly sourceHash: string;
  readonly ok: boolean;
  readonly errorCode?: string;
  readonly attempts: number;
  readonly latencyMs?: number;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly estimatedNeurons?: number;
  readonly score?: ListeningV2ImportFieldScore;
}

function getFixtureFamilies(fixture: ListeningV2GoldFixture): readonly ListeningV2EngineeringFamily[] {
  const set = new Set<ListeningV2EngineeringFamily>();
  for (const part of fixture.goldIr.parts) {
    for (const group of part.groups) set.add(LISTENING_V2_TASK_TAXONOMY[group.taskType].family);
  }
  return [...set];
}

function summarizeByTaskFamily(rows: readonly FixtureEvalReportRow[]) {
  const buckets = new Map<ListeningV2EngineeringFamily, { count: number; covSum: number; fidSum: number; failed: number }>();
  for (const row of rows) {
    for (const fam of row.families) {
      const b = buckets.get(fam) ?? { count: 0, covSum: 0, fidSum: 0, failed: 0 };
      b.count += 1;
      if (row.ok && row.score) { b.covSum += row.score.questionCoverage; b.fidSum += row.score.structuralFidelity; }
      else b.failed += 1;
      buckets.set(fam, b);
    }
  }
  return Object.fromEntries(
    [...buckets.entries()].map(([fam, b]) => {
      const avgCoverage = b.count > 0 ? Number((b.covSum / b.count).toFixed(4)) : 0;
      const avgFidelity = b.count > 0 ? Number((b.fidSum / b.count).toFixed(4)) : 0;
      return [fam, { fixtureCount: b.count, avgQuestionCoverage: avgCoverage, avgStructuralFidelity: avgFidelity, qualified: b.failed === 0 && avgCoverage === 1 && avgFidelity >= 0.9 }];
    }),
  );
}

function parseCliArgs(argv: readonly string[]): EvalCliArgs {
  let allowLiveWorkersAi = false;
  let liveLimit = DEFAULT_LIVE_LIMIT;
  let tags: string[] = [];
  let endpoint = process.env.LISTENING_V2_EVAL_ENDPOINT;
  let token = process.env.LISTENING_V2_EVAL_TOKEN;
  let scoreDir: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--allow-live-workers-ai') allowLiveWorkersAi = true;
    else if (arg === '--live-limit' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isInteger(n) && n >= 1) liveLimit = Math.min(HARD_LIVE_LIMIT, n);
    } else if (arg === '--tags' && argv[i + 1]) {
      tags = argv[++i]!.split(',').map((t) => t.trim()).filter(Boolean);
    } else if (arg === '--endpoint' && argv[i + 1]) endpoint = argv[++i];
    else if (arg === '--token' && argv[i + 1]) token = argv[++i];
    else if (arg === '--score-dir' && argv[i + 1]) scoreDir = argv[++i];
  }

  return { allowLiveWorkersAi, liveLimit, tags, endpoint, token, scoreDir };
}

function sha256Short(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 12);
}

function estimateNeurons(promptTokens = 3_500, completionTokens = 2_000): number {
  return Math.round(
    (promptTokens * INPUT_NEURONS_PER_M + completionTokens * OUTPUT_NEURONS_PER_M) / 1_000_000,
  );
}

function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

async function runScoreDirMode(
  fixtures: readonly ListeningV2GoldFixture[],
  scoreDir: string,
): Promise<readonly FixtureEvalReportRow[]> {
  const rows: FixtureEvalReportRow[] = [];
  for (const fixture of fixtures) {
    const filePath = path.join(scoreDir, `${fixture.id}.json`);
    let raw: string;
    try {
      raw = await readFile(filePath, 'utf8');
    } catch {
      rows.push({
        fixtureId: fixture.id, partNumber: fixture.partNumber, families: getFixtureFamilies(fixture), sourceHash: sha256Short(fixture.sourceText),
        ok: false, errorCode: 'missing_output_file', attempts: 0,
      });
      continue;
    }
    const parsed = parseListeningV2ImportJson(raw);
    if (!parsed.ok) {
      rows.push({
        fixtureId: fixture.id, partNumber: fixture.partNumber, families: getFixtureFamilies(fixture), sourceHash: sha256Short(fixture.sourceText),
        ok: false, errorCode: parsed.errors[0]?.code ?? 'parse_failed', attempts: 1,
      });
      continue;
    }
    const cleaned = applyListeningV2ImportTextHygiene(parsed.data).ir;
    rows.push({
      fixtureId: fixture.id, partNumber: fixture.partNumber, families: getFixtureFamilies(fixture), sourceHash: sha256Short(fixture.sourceText),
      ok: true, attempts: 1, score: scoreListeningV2ImportAgainstGold(cleaned, fixture.goldIr),
    });
  }
  return rows;
}

async function runLiveWorkersAiMode(
  fixtures: readonly ListeningV2GoldFixture[],
  args: EvalCliArgs,
): Promise<readonly FixtureEvalReportRow[]> {
  if (!args.endpoint || !args.token) {
    throw new Error('Live probe requires --endpoint <workerBaseUrl> and --token <firebaseJwt> (or LISTENING_V2_EVAL_ENDPOINT / LISTENING_V2_EVAL_TOKEN).');
  }
  const planned = fixtures.slice(0, args.liveLimit);
  const preEstimate = planned.length * estimateNeurons();
  console.log(
    `[listening-v2-import-eval] Live Workers AI probe: ${planned.length} fixture(s), cap=${args.liveLimit} (hard max ${HARD_LIVE_LIMIT}), estimated ~${preEstimate} Neurons.`,
  );

  const rows: FixtureEvalReportRow[] = [];
  let callsUsed = 0;

  for (const fixture of planned) {
    if (callsUsed >= args.liveLimit) break;
    const remainingBudget = args.liveLimit - callsUsed;
    const zoned = analyzeListeningV2Source(fixture.sourceText, {
      defaultPartNumber: fixture.partNumber,
      sourceChannel: fixture.sourceChannel,
      externalAnswerKeyText: fixture.answerKeyText || undefined,
    });
    const partText = zoned.parts[0]?.text ?? zoned.questionZone;
    const scopedKey = zoned.parts[0]?.filteredAnswerKey ?? (fixture.answerKeyText || undefined);
    const startedAt = Date.now();
    const cp = await extractSingleListeningV2Part({
      checkpoint: {
        partNumber: fixture.partNumber,
        sourceText: partText,
        ...(scopedKey ? { filteredAnswerKey: scopedKey } : {}),
        status: 'pending',
        attempts: 0,
        expectedRange: zoned.parts[0]?.expectedRange
          ? { start: zoned.parts[0].expectedRange.start, end: zoned.parts[0].expectedRange.end }
          : fixture.expectedRange,
      },
      answerKeyText: scopedKey,
      deps: {
        workerBaseUrl: args.endpoint,
        getAuthToken: async () => args.token!,
        maxRepairAttempts: remainingBudget >= 2 ? 1 : 0,
      },
    });
    const latencyMs = Date.now() - startedAt;
    callsUsed += cp.attempts;

    const pt = cp.usage?.promptTokens;
    const ct = cp.usage?.completionTokens;
    rows.push({
      fixtureId: fixture.id,
      partNumber: fixture.partNumber,
      families: getFixtureFamilies(fixture),
      sourceHash: sha256Short(fixture.sourceText),
      ok: cp.status === 'ready' && Boolean(cp.ir),
      ...(cp.errorCode ? { errorCode: cp.errorCode } : {}),
      attempts: cp.attempts,
      latencyMs,
      ...(pt !== undefined ? { promptTokens: pt } : {}),
      ...(ct !== undefined ? { completionTokens: ct } : {}),
      ...(pt !== undefined || ct !== undefined ? { estimatedNeurons: estimateNeurons(pt ?? 0, ct ?? 0) } : {}),
      ...(cp.ir ? { score: scoreListeningV2ImportAgainstGold(cp.ir, fixture.goldIr) } : {}),
    });

    if (cp.errorCode === 'ai_quota_exhausted') break;
  }

  return rows;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const selected = args.tags.length > 0
    ? LISTENING_V2_GOLD_FIXTURES.filter((f) => args.tags.some((t) => f.tags.includes(t)))
    : [...LISTENING_V2_GOLD_FIXTURES];

  let mode: 'offline-gold' | 'score-dir' | 'live-workers-ai' = 'offline-gold';
  let rows: readonly FixtureEvalReportRow[];

  if (args.scoreDir) {
    mode = 'score-dir';
    rows = await runScoreDirMode(selected, args.scoreDir);
  } else if (args.allowLiveWorkersAi) {
    mode = 'live-workers-ai';
    rows = await runLiveWorkersAiMode(selected, args);
  } else {
    rows = selected.map((fixture) => {
      const cleaned = applyListeningV2ImportTextHygiene(fixture.goldIr).ir;
      return {
        fixtureId: fixture.id,
        partNumber: fixture.partNumber,
        families: getFixtureFamilies(fixture),
        sourceHash: sha256Short(fixture.sourceText),
        ok: true,
        attempts: 0,
        score: scoreListeningV2ImportAgainstGold(cleaned, fixture.goldIr),
      };
    });
  }

  const latencies = rows.map((r) => r.latencyMs).filter((n): n is number => typeof n === 'number');
  const totalNeurons = rows.reduce((sum, r) => sum + (r.estimatedNeurons ?? 0), 0);
  const byTaskFamily = summarizeByTaskFamily(rows);
  const report = {
    mode,
    promptVersion: LISTENING_V2_IMPORT_PROMPT_VERSION,
    generatedAt: new Date().toISOString(),
    fixtureCount: rows.length,
    passedCount: rows.filter((r) => r.ok && (r.score?.questionCoverage === 1) && ((r.score?.structuralFidelity ?? 0) >= 0.9)).length,
    latencyP50Ms: percentile(latencies, 50),
    latencyP95Ms: percentile(latencies, 95),
    measuredNeurons: totalNeurons,
    byTaskFamily,
    rows,
  };

  const outDir = path.resolve(process.cwd(), 'output', 'listening-v2-import-eval');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `eval-${mode}-${Date.now()}.json`);
  await writeFile(outFile, JSON.stringify(report, null, 2), 'utf8');
  console.log(`[listening-v2-import-eval] mode=${mode} passed=${report.passedCount}/${report.fixtureCount} neurons=${totalNeurons} report=${outFile}`);
}

void main().catch((err) => {
  console.error('[listening-v2-import-eval] failed:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

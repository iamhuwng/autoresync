import type {
  ThcsAnswerInferenceInput,
  ThcsCompromiseInput,
  ThcsRepairInput,
} from '../../../cloudflare/src/ai-gateway/tasks/index.ts';
import { run, type AiPortResult } from './client';

export type ThcsGatewayTaskId =
  | 'thcs.repair'
  | 'thcs.compromise'
  | 'thcs.answerInference';

export interface ThcsPortCallOptions {
  readonly exclude?: readonly string[];
  readonly signal?: AbortSignal;
}

/**
 * Call `thcs.repair` (`light`, plain text) through the AI gateway port.
 * Caller manages cumulative `exclude` retries and session budget via `thcs-retry-manager`.
 */
export function runThcsRepairViaPort(
  input: ThcsRepairInput,
  opts: ThcsPortCallOptions = {},
): Promise<AiPortResult<string>> {
  return run<string>('thcs.repair', input, {
    responseFormat: 'text',
    exclude: opts.exclude,
    signal: opts.signal,
  });
}

/**
 * Call `thcs.compromise` (`light`, plain text) through the AI gateway port.
 * Caller manages cumulative `exclude` retries and session budget via `thcs-retry-manager`.
 */
export function runThcsCompromiseViaPort(
  input: ThcsCompromiseInput,
  opts: ThcsPortCallOptions = {},
): Promise<AiPortResult<string>> {
  return run<string>('thcs.compromise', input, {
    responseFormat: 'text',
    exclude: opts.exclude,
    signal: opts.signal,
  });
}

/**
 * Call `thcs.answerInference` (`heavyThenLight`, plain text) through the AI gateway port.
 * Caller manages cumulative `exclude` retries and session budget via `thcs-retry-manager`.
 */
export function runThcsAnswerInferenceViaPort(
  input: ThcsAnswerInferenceInput,
  opts: ThcsPortCallOptions = {},
): Promise<AiPortResult<string>> {
  return run<string>('thcs.answerInference', input, {
    responseFormat: 'text',
    exclude: opts.exclude,
    signal: opts.signal,
  });
}

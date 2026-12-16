import type { ModelId, ProviderName, RouteName } from './routing.ts';

export type AiUserRole = 'student' | 'teacher' | 'super_admin';
export type ResponseFormat = 'text' | 'json';

export interface PromptImage {
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly data: string;
}

export interface RenderedPrompt {
  readonly system: string;
  readonly user: string;
  readonly images?: readonly PromptImage[];
}

export type TaskInputValidationResult<TInput> =
  | { readonly ok: true; readonly value: TInput }
  | { readonly ok: false; readonly message?: string };

export interface TaskDefinition<TInput = unknown> {
  readonly id: string;
  readonly version: number;
  readonly roles: readonly AiUserRole[];
  readonly route: RouteName;
  readonly responseFormat: ResponseFormat;
  readonly minOutputTokens: number;
  readonly requestedOutputTokens: number;
  readonly validateInput: (raw: unknown) => TaskInputValidationResult<TInput>;
  readonly buildPrompt: (input: TInput) => RenderedPrompt;
}

export type AttemptOutcome =
  | 'ok'
  | 'no_keys'
  | 'rate_limited'
  | 'daily_exhausted'
  | 'key_unavailable'
  | 'auth'
  | 'too_large'
  | 'invalid_provider_output'
  | 'config_error'
  | 'busy'
  | 'server'
  | 'blocked'
  | 'truncated'
  | 'timeout';

export interface AttemptRecord {
  readonly model: string;
  readonly outcome: AttemptOutcome;
}

export interface TokenUsage {
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
}

export interface AiRunMetaSuccess {
  readonly provider: ProviderName;
  readonly model: ModelId;
  readonly taskVersion: number;
  readonly usage?: TokenUsage;
  readonly attempts: readonly AttemptRecord[];
}

export interface AiRunMetaError {
  readonly attempts: readonly AttemptRecord[];
}

export type AiRunErrorCode =
  | 'denied'
  | 'invalid_request'
  | 'too_large'
  | 'rate_limited'
  | 'unavailable'
  | 'truncated'
  | 'blocked';

export interface AiRunSuccessResponse {
  readonly text: string;
  readonly meta: AiRunMetaSuccess;
}

export interface AiRunErrorResponse {
  readonly error: AiRunErrorCode;
  readonly retryAfter?: number;
  readonly meta: AiRunMetaError;
}

export type AiRunResponse = AiRunSuccessResponse | AiRunErrorResponse;

export const TOKENS_PER_BYTE = 0.5;
export const INBOUND_MAX_BYTES = 180_000;
export const INBOUND_MULTIMODAL_MAX_BYTES = 300_000;
export const RELAY_MAX_BYTES = 320_000;

export type ProviderName = 'groq' | 'workers-ai' | 'gemini';
export type DailyResetWindow = 'pacific-midnight' | 'utc-midnight';
export type RouteName = 'light' | 'heavy' | 'heavyThenLight' | 'listeningImport' | 'listeningPdfOcr';
export type ModelId =
  | 'groq/qwen3.8-27b'
  | 'cf/gemma-4-26b-a4b-it'
  | 'gemini/gemini-3.5-flash-lite';

export interface ModelProfile {
  readonly id: ModelId;
  readonly providerModel: string;
  readonly provider: ProviderName;
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
  readonly json: boolean;
  readonly requestsPerMinute: number | null;
  readonly requestsPerDay: number | null;
  readonly tokensPerMinute: number | null;
  readonly dailyReset: DailyResetWindow;
  readonly providerParams: Readonly<Record<string, unknown>>;
}

export const models: Readonly<Record<ModelId, ModelProfile>> = Object.freeze({
  'groq/qwen3.8-27b': Object.freeze({
    id: 'groq/qwen3.8-27b',
    providerModel: 'qwen/qwen3.8-27b',
    provider: 'groq',
    maxInputTokens: 131_072,
    maxOutputTokens: 16_384,
    json: true,
    requestsPerMinute: 60,
    requestsPerDay: 1_000,
    tokensPerMinute: 6_000,
    dailyReset: 'utc-midnight',
    providerParams: Object.freeze({
      reasoning_effort: 'none',
      temperature: 0.1,
    }),
  }),
  'cf/gemma-4-26b-a4b-it': Object.freeze({
    id: 'cf/gemma-4-26b-a4b-it',
    providerModel: '@cf/google/gemma-4-26b-a4b-it',
    provider: 'workers-ai',
    maxInputTokens: 256_000,
    maxOutputTokens: 16_384,
    json: false,
    requestsPerMinute: null,
    requestsPerDay: null,
    tokensPerMinute: null,
    dailyReset: 'utc-midnight',
    providerParams: Object.freeze({
      chat_template_kwargs: Object.freeze({ enable_thinking: false }),
      temperature: 0.1,
    }),
  }),
  'gemini/gemini-3.5-flash-lite': Object.freeze({
    id: 'gemini/gemini-3.5-flash-lite',
    providerModel: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    maxInputTokens: 1_000_000,
    maxOutputTokens: 65_536,
    json: true,
    requestsPerMinute: 15,
    requestsPerDay: 500,
    tokensPerMinute: 250_000,
    dailyReset: 'pacific-midnight',
    providerParams: Object.freeze({}),
  }),
});

export const routes: Readonly<Record<RouteName, readonly ModelId[]>> = Object.freeze({
  light: Object.freeze([
    'groq/qwen3.8-27b',
    'cf/gemma-4-26b-a4b-it',
    'gemini/gemini-3.5-flash-lite',
  ] as const),
  heavy: Object.freeze([
    'gemini/gemini-3.5-flash-lite',
  ] as const),
  heavyThenLight: Object.freeze([
    'gemini/gemini-3.5-flash-lite',
    'cf/gemma-4-26b-a4b-it',
    'groq/qwen3.8-27b',
  ] as const),
  listeningImport: Object.freeze([
    'cf/gemma-4-26b-a4b-it',
    'gemini/gemini-3.5-flash-lite',
  ] as const),
  listeningPdfOcr: Object.freeze([
    'gemini/gemini-3.5-flash-lite',
    'cf/gemma-4-26b-a4b-it',
  ] as const),
});

export const MODEL_IDS: readonly ModelId[] = Object.freeze(
  Object.keys(models) as ModelId[],
);

export function isKnownModelId(value: string): value is ModelId {
  return Object.prototype.hasOwnProperty.call(models, value);
}

/**
 * Pure ES2022 UTF-8 byte length matching TextEncoder without DOM/Node globals.
 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

import { GoogleGenAI } from '@google/genai';
import type {
  AIChatHistoryTurn,
  AIProviderId,
  AIStreamEvent,
  TokenUsage,
} from '../src/types/bloom.js';
import {
  PROVIDER_REGISTRY,
  assertTrustedCloudUrl,
  evaluateProviderConfig,
  isModelAuthorizedFree,
  isValidCloudflareAccountId,
  redactSecrets,
  validateOllamaBaseUrl,
} from './providerRegistry.js';

export interface ProviderStreamOptions {
  model: string;
  message: string;
  history: AIChatHistoryTurn[];
  systemInstruction: string;
  maxOutputTokens?: number;
  signal: AbortSignal;
  timeoutMs: number;
  onEvent: (event: AIStreamEvent) => void;
}

export interface ProviderHealthCheckResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  discoveredModels?: string[];
  verifiedLive: boolean;
}

export interface AIProviderAdapter {
  readonly id: AIProviderId;
  isConfigured(): boolean;
  getDefaultModel(): string;
  getDiscoveredLocalModels?(): string[];
  getDiscoveredModels?(): string[];
  streamChat(options: ProviderStreamOptions): Promise<{
    emittedAnyDelta: boolean;
    usage?: TokenUsage;
  }>;
  testConnection(signal: AbortSignal): Promise<ProviderHealthCheckResult>;
}

export interface RawStreamChunk {
  text?: string;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

export type GeminiStreamFactory = (params: {
  model: string;
  contents: Array<{ role: string; parts: Array<{ text: string }> }>;
  systemInstruction: string;
  maxOutputTokens?: number;
  abortSignal: AbortSignal;
}) => Promise<AsyncIterable<RawStreamChunk>>;

export type FetchLike = typeof fetch;

const MAX_HISTORY_TURNS = 20;
const MAX_MESSAGE_CHARS = 12_000;

export class GatewayError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly emittedAnyDelta: boolean;

  constructor(
    message: string,
    status: number,
    code: string,
    retryable: boolean,
    options?: { retryAfterMs?: number; emittedAnyDelta?: boolean },
  ) {
    super(redactSecrets(message));
    this.name = 'GatewayError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.retryAfterMs = options?.retryAfterMs;
    this.emittedAnyDelta = Boolean(options?.emittedAnyDelta);
  }
}

export function parseRetryAfterMs(headerValue: string | null | undefined): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.round(seconds * 1000), 120_000);
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(delta, 120_000);
  }
  return undefined;
}

export function classifyUpstreamError(
  err: unknown,
  context?: {
    providerName?: string;
    userAborted?: boolean;
    timedOut?: boolean;
    emittedAnyDelta?: boolean;
    retryAfterMs?: number;
  },
): GatewayError {
  const providerLabel = context?.providerName || 'the AI provider';
  const emitted = Boolean(context?.emittedAnyDelta);

  if (context?.userAborted) {
    return new GatewayError('Request cancelled.', 499, 'ABORTED', false, {
      emittedAnyDelta: emitted,
    });
  }
  if (context?.timedOut) {
    return new GatewayError(
      `${providerLabel} timed out before completing the response.`,
      504,
      'TIMEOUT',
      true,
      { emittedAnyDelta: emitted },
    );
  }
  if (err instanceof GatewayError) {
    if (emitted && !err.emittedAnyDelta) {
      return new GatewayError(err.message, err.status, err.code, err.retryable, {
        retryAfterMs: err.retryAfterMs,
        emittedAnyDelta: true,
      });
    }
    return err;
  }

  const maybeErr = err as { status?: number; code?: number | string; name?: string; message?: string };
  const numericStatus = Number(maybeErr?.status || maybeErr?.code || 0);
  const rawMessage = redactSecrets(maybeErr?.message || String(err));

  if (maybeErr?.name === 'AbortError' || /timed out|timeout|ETIMEDOUT/i.test(rawMessage)) {
    return new GatewayError(
      `${providerLabel} timed out before completing the response.`,
      504,
      'TIMEOUT',
      true,
      { emittedAnyDelta: emitted },
    );
  }

  if (numericStatus === 402 || /payment required|insufficient.?credits|billing/i.test(rawMessage)) {
    return new GatewayError(
      `${providerLabel} requires paid credits (HTTP 402). Blocked automatically to maintain ₹0 spend.`,
      402,
      'CREDITS_EXHAUSTED',
      false,
      { emittedAnyDelta: emitted },
    );
  }

  if (numericStatus === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(rawMessage)) {
    return new GatewayError(
      `${providerLabel} free-tier quota or rate limit was reached (HTTP 429).`,
      429,
      'QUOTA_EXHAUSTED',
      true,
      { retryAfterMs: context?.retryAfterMs, emittedAnyDelta: emitted },
    );
  }

  if (
    numericStatus === 503 ||
    numericStatus === 502 ||
    numericStatus === 504 ||
    /UNAVAILABLE|high demand|overloaded|ECONNREFUSED|fetch failed/i.test(rawMessage)
  ) {
    return new GatewayError(
      `${providerLabel} is temporarily unavailable (${numericStatus || 'network'}).`,
      503,
      'UPSTREAM_UNAVAILABLE',
      true,
      { retryAfterMs: context?.retryAfterMs, emittedAnyDelta: emitted },
    );
  }

  if (
    numericStatus === 401 ||
    numericStatus === 403 ||
    /API_KEY_INVALID|PERMISSION_DENIED|unauthorized|invalid api key/i.test(rawMessage)
  ) {
    return new GatewayError(
      `${providerLabel} rejected server credentials. Check environment secrets.`,
      502,
      'PROVIDER_AUTH_ERROR',
      false,
      { emittedAnyDelta: emitted },
    );
  }

  if (numericStatus === 404 || /NOT_FOUND|no longer available/i.test(rawMessage)) {
    return new GatewayError(
      `Requested model is unavailable on ${providerLabel}.`,
      502,
      'MODEL_NOT_FOUND',
      false,
      { emittedAnyDelta: emitted },
    );
  }

  return new GatewayError(
    `Unable to complete response via ${providerLabel} due to a temporary provider error.`,
    502,
    'UPSTREAM_ERROR',
    true,
    { emittedAnyDelta: emitted },
  );
}

function createAttemptSignal(parentSignal: AbortSignal, timeoutMs: number): {
  controller: AbortController;
  isTimedOut: () => boolean;
  cleanup: () => void;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (parentSignal.aborted) {
    controller.abort();
  } else {
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(100, timeoutMs));

  return {
    controller,
    isTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

function buildOpenAIMessages(
  systemInstruction: string,
  history: AIChatHistoryTurn[],
  message: string,
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const trimmed = history
    .slice(-MAX_HISTORY_TURNS)
    .filter((t) => t.content.trim().length > 0)
    .map((t) => ({
      role: t.role,
      content: t.content.slice(0, MAX_MESSAGE_CHARS),
    }));

  return [
    { role: 'system', content: systemInstruction },
    ...trimmed,
    { role: 'user', content: message.slice(0, MAX_MESSAGE_CHARS) },
  ];
}

/* ==========================================================================
   1. Google Gemini Native Adapter (@google/genai)
   ========================================================================== */

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GatewayError(
      'GEMINI_API_KEY is not configured in the server environment.',
      503,
      'PROVIDER_NOT_CONFIGURED',
      false,
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const defaultGeminiStreamFactory: GeminiStreamFactory = async ({
  model,
  contents,
  systemInstruction,
  maxOutputTokens,
  abortSignal,
}) => {
  const ai = getGeminiClient();
  return ai.models.generateContentStream({
    model,
    contents,
    config: {
      systemInstruction,
      ...(typeof maxOutputTokens === 'number' && maxOutputTokens > 0 ? { maxOutputTokens } : {}),
      abortSignal,
    },
  });
};

export class GeminiProviderAdapter implements AIProviderAdapter {
  readonly id: AIProviderId = 'gemini';
  private readonly streamFactory: GeminiStreamFactory;

  constructor(options?: { streamFactory?: GeminiStreamFactory }) {
    this.streamFactory = options?.streamFactory ?? defaultGeminiStreamFactory;
  }

  isConfigured(): boolean {
    return evaluateProviderConfig('gemini').configured;
  }

  getDefaultModel(): string {
    const configured = (process.env.BLOOM_AI_MODEL || '').trim();
    if (configured && isModelAuthorizedFree('gemini', configured).allowed) {
      return configured;
    }
    return PROVIDER_REGISTRY.gemini.defaultModel;
  }

  async streamChat(options: ProviderStreamOptions): Promise<{
    emittedAnyDelta: boolean;
    usage?: TokenUsage;
  }> {
    const allowed = isModelAuthorizedFree('gemini', options.model);
    if (!allowed.allowed) {
      throw new GatewayError(allowed.reason || 'Model not allowed.', 400, 'MODEL_NOT_ALLOWED', false);
    }

    const trimmedHistory = options.history
      .slice(-MAX_HISTORY_TURNS)
      .filter((turn) => turn.content.trim().length > 0)
      .map((turn) => ({
        role: turn.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: turn.content.slice(0, MAX_MESSAGE_CHARS) }],
      }));

    const contents = [
      ...trimmedHistory,
      {
        role: 'user',
        parts: [{ text: options.message.slice(0, MAX_MESSAGE_CHARS) }],
      },
    ];

    const attempt = createAttemptSignal(options.signal, options.timeoutMs);
    let emittedAnyDelta = false;
    let finalUsage: TokenUsage | undefined;

    try {
      const stream = await this.streamFactory({
        model: options.model,
        contents,
        systemInstruction: options.systemInstruction,
        maxOutputTokens: options.maxOutputTokens,
        abortSignal: attempt.controller.signal,
      });

      for await (const chunk of stream) {
        if (options.signal.aborted || attempt.isTimedOut()) {
          throw classifyUpstreamError(new Error('Aborted'), {
            providerName: 'Google Gemini',
            userAborted: options.signal.aborted,
            timedOut: attempt.isTimedOut() && !options.signal.aborted,
            emittedAnyDelta,
          });
        }

        const deltaText = chunk.text ?? '';
        if (deltaText.length > 0) {
          emittedAnyDelta = true;
          options.onEvent({ type: 'delta', text: deltaText });
        }

        if (chunk.usageMetadata) {
          finalUsage = {
            promptTokens: chunk.usageMetadata.promptTokenCount,
            completionTokens: chunk.usageMetadata.candidatesTokenCount,
            totalTokens: chunk.usageMetadata.totalTokenCount,
            source: 'actual',
          };
        }
      }

      options.onEvent({ type: 'done', usage: finalUsage, finishReason: 'stop' });
      return { emittedAnyDelta, usage: finalUsage };
    } catch (err) {
      throw classifyUpstreamError(err, {
        providerName: 'Google Gemini',
        userAborted: options.signal.aborted,
        timedOut: attempt.isTimedOut() && !options.signal.aborted,
        emittedAnyDelta,
      });
    } finally {
      attempt.cleanup();
    }
  }

  async testConnection(signal: AbortSignal): Promise<ProviderHealthCheckResult> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        latencyMs: 0,
        message: 'GEMINI_API_KEY is not configured.',
        verifiedLive: false,
      };
    }

    const started = Date.now();
    const attempt = createAttemptSignal(signal, 10_000);
    try {
      const ai = getGeminiClient();
      const page = await ai.models.list({ config: { pageSize: 5 } });
      const names: string[] = [];
      for await (const m of page) {
        if (m.name) names.push(m.name.replace(/^models\//, ''));
        if (names.length >= 5) break;
      }
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: 'Connected to Google Gemini API (free-tier allowlist active).',
        verifiedLive: true,
      };
    } catch (err) {
      const gwErr = classifyUpstreamError(err, {
        providerName: 'Google Gemini',
        userAborted: signal.aborted,
        timedOut: attempt.isTimedOut(),
      });
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: gwErr.message,
        verifiedLive: false,
      };
    } finally {
      attempt.cleanup();
    }
  }
}

/* ==========================================================================
   2. Shared OpenAI-Compatible Adapter
      Powers: Groq, OpenRouter (:free), Cloudflare Workers AI,
              NVIDIA NIM, Hugging Face Router, Pollinations
   ========================================================================== */

export interface OpenAICompatibleAdapterConfig {
  id: Exclude<AIProviderId, 'gemini' | 'ollama' | 'ai_horde'>;
  getBaseUrl: () => string;
  getApiKey: () => string;
  extraHeaders?: () => Record<string, string>;
  supportsStreamUsageOption?: boolean;
  fetchImpl?: FetchLike;
}

export class OpenAICompatibleAdapter implements AIProviderAdapter {
  readonly id: AIProviderId;
  private readonly cfg: OpenAICompatibleAdapterConfig;
  private readonly fetchImpl: FetchLike;

  constructor(cfg: OpenAICompatibleAdapterConfig) {
    this.id = cfg.id;
    this.cfg = cfg;
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return evaluateProviderConfig(this.id).configured;
  }

  getDefaultModel(): string {
    return PROVIDER_REGISTRY[this.id].defaultModel;
  }

  private getProviderName(): string {
    return PROVIDER_REGISTRY[this.id].name;
  }

  async streamChat(options: ProviderStreamOptions): Promise<{
    emittedAnyDelta: boolean;
    usage?: TokenUsage;
  }> {
    const configCheck = evaluateProviderConfig(this.id);
    if (!configCheck.configured) {
      throw new GatewayError(
        configCheck.blockedReason || `${this.getProviderName()} is not configured.`,
        503,
        'PROVIDER_NOT_CONFIGURED',
        false,
      );
    }

    const allowed = isModelAuthorizedFree(this.id, options.model);
    if (!allowed.allowed) {
      throw new GatewayError(
        allowed.reason || `Model "${options.model}" is not allowed.`,
        400,
        'MODEL_NOT_ALLOWED',
        false,
      );
    }

    const baseUrl = this.cfg.getBaseUrl().replace(/\/+$/, '');
    const endpoint = assertTrustedCloudUrl(`${baseUrl}/chat/completions`).toString();
    const apiKey = this.cfg.getApiKey();

    const bodyPayload: Record<string, unknown> = {
      model: options.model,
      messages: buildOpenAIMessages(options.systemInstruction, options.history, options.message),
      stream: true,
      temperature: 0.7,
    };

    if (typeof options.maxOutputTokens === 'number' && options.maxOutputTokens > 0) {
      bodyPayload.max_tokens = options.maxOutputTokens;
    }

    if (this.cfg.supportsStreamUsageOption !== false) {
      bodyPayload.stream_options = { include_usage: true };
    }

    // OpenRouter strict safety: never send paid fallback arrays
    if (this.id === 'openrouter') {
      bodyPayload.route = 'fallback';
      bodyPayload.models = [options.model];
    }

    const attempt = createAttemptSignal(options.signal, options.timeoutMs);
    let emittedAnyDelta = false;
    let finalUsage: TokenUsage | undefined;

    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: `Bearer ${apiKey}`,
          ...(this.cfg.extraHeaders ? this.cfg.extraHeaders() : {}),
        },
        body: JSON.stringify(bodyPayload),
        signal: attempt.controller.signal,
      });

      const retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'));

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw classifyUpstreamError(
          { status: response.status, message: errText || response.statusText },
          {
            providerName: this.getProviderName(),
            retryAfterMs,
            emittedAnyDelta,
          },
        );
      }

      const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();

      // Handle non-streaming JSON response gracefully if provider returns complete JSON
      if (contentType.includes('application/json')) {
        const json = (await response.json()) as {
          choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };
        const text = json?.choices?.[0]?.message?.content ?? '';
        if (text.length > 0) {
          emittedAnyDelta = true;
          options.onEvent({ type: 'delta', text });
        }
        if (json?.usage) {
          finalUsage = {
            promptTokens: json.usage.prompt_tokens,
            completionTokens: json.usage.completion_tokens,
            totalTokens: json.usage.total_tokens,
            source: 'actual',
          };
        }
        options.onEvent({
          type: 'done',
          usage: finalUsage,
          finishReason: json?.choices?.[0]?.finish_reason || 'stop',
        });
        return { emittedAnyDelta, usage: finalUsage };
      }

      if (!response.body) {
        throw new GatewayError(
          `${this.getProviderName()} returned an empty stream body.`,
          502,
          'UPSTREAM_ERROR',
          true,
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finishReason = 'stop';

      const processLine = (rawLine: string): boolean => {
        const line = rawLine.trim();
        if (!line || line.startsWith(':')) return false;
        if (!line.startsWith('data:')) return false;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') return true;

        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{
              delta?: { content?: string | null };
              finish_reason?: string | null;
            }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
            error?: { message?: string; code?: number | string };
          };

          if (parsed.error) {
            throw classifyUpstreamError(
              { status: Number(parsed.error.code || 502), message: parsed.error.message || 'Upstream error' },
              { providerName: this.getProviderName(), emittedAnyDelta },
            );
          }

          const delta = parsed.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            emittedAnyDelta = true;
            options.onEvent({ type: 'delta', text: delta });
          }

          if (parsed.choices?.[0]?.finish_reason) {
            finishReason = parsed.choices[0].finish_reason;
          }

          if (parsed.usage) {
            finalUsage = {
              promptTokens: parsed.usage.prompt_tokens,
              completionTokens: parsed.usage.completion_tokens,
              totalTokens: parsed.usage.total_tokens,
              source: 'actual',
            };
          }
        } catch (parseErr) {
          if (parseErr instanceof GatewayError) throw parseErr;
          // Ignore non-JSON SSE keepalive comments safely
        }
        return false;
      };

      try {
        while (true) {
          if (options.signal.aborted || attempt.isTimedOut()) {
            throw classifyUpstreamError(new Error('Aborted'), {
              providerName: this.getProviderName(),
              userAborted: options.signal.aborted,
              timedOut: attempt.isTimedOut() && !options.signal.aborted,
              emittedAnyDelta,
            });
          }

          const { value, done } = await reader.read();
          if (done) {
            buffer += decoder.decode();
            for (const line of buffer.split('\n')) {
              if (processLine(line)) break;
            }
            break;
          }

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          let sawDone = false;
          for (const line of lines) {
            if (processLine(line)) {
              sawDone = true;
              break;
            }
          }
          if (sawDone) break;
        }
      } finally {
        reader.releaseLock();
      }

      options.onEvent({ type: 'done', usage: finalUsage, finishReason });
      return { emittedAnyDelta, usage: finalUsage };
    } catch (err) {
      throw classifyUpstreamError(err, {
        providerName: this.getProviderName(),
        userAborted: options.signal.aborted,
        timedOut: attempt.isTimedOut() && !options.signal.aborted,
        emittedAnyDelta,
      });
    } finally {
      attempt.cleanup();
    }
  }

  async testConnection(signal: AbortSignal): Promise<ProviderHealthCheckResult> {
    const configCheck = evaluateProviderConfig(this.id);
    if (!configCheck.configured) {
      return {
        ok: false,
        latencyMs: 0,
        message: configCheck.blockedReason || `${this.getProviderName()} is not configured.`,
        verifiedLive: false,
      };
    }

    const started = Date.now();
    const attempt = createAttemptSignal(signal, 8_000);
    try {
      const baseUrl = this.cfg.getBaseUrl().replace(/\/+$/, '');
      const modelsUrl = assertTrustedCloudUrl(`${baseUrl}/models`).toString();
      const res = await this.fetchImpl(modelsUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.cfg.getApiKey()}`,
          ...(this.cfg.extraHeaders ? this.cfg.extraHeaders() : {}),
        },
        signal: attempt.controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        const gwErr = classifyUpstreamError(
          { status: res.status, message: errText || res.statusText },
          { providerName: this.getProviderName() },
        );
        return {
          ok: false,
          latencyMs: Date.now() - started,
          message: gwErr.message,
          verifiedLive: false,
        };
      }

      return {
        ok: true,
        latencyMs: Date.now() - started,
        message: `Connected to ${this.getProviderName()} (free-tier allowlist active).`,
        verifiedLive: true,
      };
    } catch (err) {
      const gwErr = classifyUpstreamError(err, {
        providerName: this.getProviderName(),
        userAborted: signal.aborted,
        timedOut: attempt.isTimedOut(),
      });
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: gwErr.message,
        verifiedLive: false,
      };
    } finally {
      attempt.cleanup();
    }
  }
}

/* ==========================================================================
   3. Ollama Local Native Adapter (Loopback-Only SSRF Protected)
      Supports local /api/tags discovery, /api/chat NDJSON streaming, cancellation
   ========================================================================== */

export class OllamaProviderAdapter implements AIProviderAdapter {
  readonly id: AIProviderId = 'ollama';
  private readonly fetchImpl: FetchLike;
  private discoveredModels: string[] = [];

  constructor(options?: { fetchImpl?: FetchLike }) {
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return validateOllamaBaseUrl(process.env.OLLAMA_BASE_URL).valid;
  }

  getDiscoveredLocalModels(): string[] {
    return [...this.discoveredModels];
  }

  getDefaultModel(): string {
    if (this.discoveredModels.length > 0) {
      const preferred = PROVIDER_REGISTRY.ollama.recommendedLocalModels?.find((m) =>
        this.discoveredModels.includes(m),
      );
      return preferred || this.discoveredModels[0];
    }
    return PROVIDER_REGISTRY.ollama.defaultModel;
  }

  async discoverModels(signal: AbortSignal): Promise<string[]> {
    const check = validateOllamaBaseUrl(process.env.OLLAMA_BASE_URL);
    if (!check.valid || !check.normalizedUrl) {
      return [];
    }
    const attempt = createAttemptSignal(signal, 5_000);
    try {
      const res = await this.fetchImpl(`${check.normalizedUrl}/api/tags`, {
        method: 'GET',
        signal: attempt.controller.signal,
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { models?: Array<{ name?: string }> };
      const names = (data.models || [])
        .map((m) => (typeof m.name === 'string' ? m.name.trim() : ''))
        .filter(Boolean);
      this.discoveredModels = names;
      return names;
    } catch {
      return [];
    } finally {
      attempt.cleanup();
    }
  }

  async streamChat(options: ProviderStreamOptions): Promise<{
    emittedAnyDelta: boolean;
    usage?: TokenUsage;
  }> {
    const check = validateOllamaBaseUrl(process.env.OLLAMA_BASE_URL);
    if (!check.valid || !check.normalizedUrl) {
      throw new GatewayError(
        check.reason || 'Ollama local runtime is not configured on loopback.',
        503,
        'LOCAL_PROVIDER_UNAVAILABLE',
        false,
      );
    }

    const allowed = isModelAuthorizedFree('ollama', options.model, this.discoveredModels);
    if (!allowed.allowed) {
      throw new GatewayError(allowed.reason || 'Ollama model not found.', 400, 'MODEL_NOT_ALLOWED', false);
    }

    const attempt = createAttemptSignal(options.signal, options.timeoutMs);
    let emittedAnyDelta = false;
    let finalUsage: TokenUsage | undefined;

    try {
      const res = await this.fetchImpl(`${check.normalizedUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: options.model,
          messages: buildOpenAIMessages(options.systemInstruction, options.history, options.message),
          stream: true,
          ...(typeof options.maxOutputTokens === 'number' && options.maxOutputTokens > 0
            ? { options: { num_predict: options.maxOutputTokens } }
            : {}),
        }),
        signal: attempt.controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw classifyUpstreamError(
          { status: res.status, message: errText || res.statusText },
          { providerName: 'Ollama (Local)', emittedAnyDelta },
        );
      }

      if (!res.body) {
        throw new GatewayError('Ollama returned an empty response stream.', 502, 'UPSTREAM_ERROR', true);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const processNdjson = (line: string): boolean => {
        const trimmed = line.trim();
        if (!trimmed) return false;
        try {
          const obj = JSON.parse(trimmed) as {
            message?: { content?: string };
            done?: boolean;
            prompt_eval_count?: number;
            eval_count?: number;
            error?: string;
          };
          if (obj.error) {
            throw new GatewayError(`Ollama error: ${obj.error}`, 502, 'UPSTREAM_ERROR', false, {
              emittedAnyDelta,
            });
          }
          const delta = obj.message?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            emittedAnyDelta = true;
            options.onEvent({ type: 'delta', text: delta });
          }
          if (obj.done) {
            if (typeof obj.prompt_eval_count === 'number' || typeof obj.eval_count === 'number') {
              const p = obj.prompt_eval_count ?? 0;
              const c = obj.eval_count ?? 0;
              finalUsage = {
                promptTokens: p,
                completionTokens: c,
                totalTokens: p + c,
                source: 'actual',
              };
            }
            return true;
          }
        } catch (err) {
          if (err instanceof GatewayError) throw err;
        }
        return false;
      };

      try {
        while (true) {
          if (options.signal.aborted || attempt.isTimedOut()) {
            throw classifyUpstreamError(new Error('Aborted'), {
              providerName: 'Ollama (Local)',
              userAborted: options.signal.aborted,
              timedOut: attempt.isTimedOut() && !options.signal.aborted,
              emittedAnyDelta,
            });
          }
          const { value, done } = await reader.read();
          if (done) {
            buffer += decoder.decode();
            for (const l of buffer.split('\n')) {
              if (processNdjson(l)) break;
            }
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          let finished = false;
          for (const l of lines) {
            if (processNdjson(l)) {
              finished = true;
              break;
            }
          }
          if (finished) break;
        }
      } finally {
        reader.releaseLock();
      }

      options.onEvent({ type: 'done', usage: finalUsage, finishReason: 'stop' });
      return { emittedAnyDelta, usage: finalUsage };
    } catch (err) {
      throw classifyUpstreamError(err, {
        providerName: 'Ollama (Local)',
        userAborted: options.signal.aborted,
        timedOut: attempt.isTimedOut() && !options.signal.aborted,
        emittedAnyDelta,
      });
    } finally {
      attempt.cleanup();
    }
  }

  async testConnection(signal: AbortSignal): Promise<ProviderHealthCheckResult> {
    const check = validateOllamaBaseUrl(process.env.OLLAMA_BASE_URL);
    if (!check.valid || !check.normalizedUrl) {
      return {
        ok: false,
        latencyMs: 0,
        message:
          check.reason ||
          'Ollama is offline/unconfigured in cloud preview. Connect on your local desktop runtime via http://127.0.0.1:11434.',
        verifiedLive: false,
      };
    }

    const started = Date.now();
    const models = await this.discoverModels(signal);
    if (models.length === 0) {
      // Distinguish reachable empty Ollama vs unreachable local runtime
      const attempt = createAttemptSignal(signal, 4_000);
      try {
        const res = await this.fetchImpl(`${check.normalizedUrl}/api/tags`, {
          method: 'GET',
          signal: attempt.controller.signal,
        });
        if (res.ok) {
          return {
            ok: true,
            latencyMs: Date.now() - started,
            message: 'Ollama local runtime reachable, but no models are installed yet (manual pull required).',
            discoveredModels: [],
            verifiedLive: true,
          };
        }
      } catch {
        // Offline / cloud preview cannot access owner localhost
      } finally {
        attempt.cleanup();
      }
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: 'Local Ollama runtime unreachable (expected in cloud preview; available on local desktop runtime).',
        verifiedLive: false,
      };
    }

    return {
      ok: true,
      latencyMs: Date.now() - started,
      message: `Connected to local Ollama (${models.length} model${models.length === 1 ? '' : 's'} discovered).`,
      discoveredModels: models,
      verifiedLive: true,
    };
  }
}

/* ==========================================================================
   4. AI Horde Native Async Adapter (Community Volunteer Grid — Strictly Opt-In)
      POST /api/v2/generate/text/async -> poll /status/{id} -> DELETE on abort
   ========================================================================== */

export class AIHordeProviderAdapter implements AIProviderAdapter {
  readonly id: AIProviderId = 'ai_horde';
  private readonly fetchImpl: FetchLike;
  private readonly pollIntervalMs: number;
  private discoveredModels: string[] = [];
  private lastDiscoveryAtMs = 0;

  constructor(options?: { fetchImpl?: FetchLike; pollIntervalMs?: number }) {
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.pollIntervalMs = options?.pollIntervalMs ?? 1_000;
  }

  isConfigured(): boolean {
    return evaluateProviderConfig('ai_horde').configured;
  }

  getDiscoveredModels(): string[] {
    return [...this.discoveredModels];
  }

  getDefaultModel(): string {
    if (this.discoveredModels.length > 0) {
      if (this.discoveredModels.includes(PROVIDER_REGISTRY.ai_horde.defaultModel)) {
        return PROVIDER_REGISTRY.ai_horde.defaultModel;
      }
      return this.discoveredModels[0];
    }
    return PROVIDER_REGISTRY.ai_horde.defaultModel;
  }

  private getClientAgent(): string {
    const raw = (process.env.AI_HORDE_CLIENT_AGENT || '').trim();
    // Official AI Horde Client-Agent format: app-name:version:contact-or-url
    if (raw && /^[^:\s]+:[^:\s]+:[^:\s]+/.test(raw)) {
      return raw;
    }
    return 'BloomAI:0.6:private-owner';
  }

  private getHeaders(): Record<string, string> {
    const apiKey = (process.env.AI_HORDE_API_KEY || '').trim();
    return {
      'Content-Type': 'application/json',
      apikey: apiKey,
      'Client-Agent': this.getClientAgent(),
    };
  }

  /**
   * Discover currently online free volunteer text models via official AI Horde v2 endpoint:
   * GET https://aihorde.net/api/v2/status/models?type=text
   */
  async discoverModels(signal: AbortSignal): Promise<string[]> {
    const attempt = createAttemptSignal(signal, 6_000);
    try {
      const url = assertTrustedCloudUrl('https://aihorde.net/api/v2/status/models?type=text').toString();
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Client-Agent': this.getClientAgent(),
        },
        signal: attempt.controller.signal,
      });
      if (!res.ok) return this.discoveredModels;
      const data = (await res.json()) as Array<{
        name?: string;
        count?: number;
        queued?: number;
        eta?: number;
      }>;
      if (!Array.isArray(data)) return this.discoveredModels;
      const online = data
        .filter((m) => typeof m?.name === 'string' && m.name.trim().length > 0 && Number(m.count || 0) > 0)
        .sort((a, b) => {
          const etaDiff = Number(a.eta || 999) - Number(b.eta || 999);
          if (etaDiff !== 0) return etaDiff;
          return Number(b.count || 0) - Number(a.count || 0);
        })
        .slice(0, 8)
        .map((m) => m.name!.trim());

      if (online.length > 0) {
        this.discoveredModels = online;
        this.lastDiscoveryAtMs = Date.now();
      }
      return [...this.discoveredModels];
    } catch {
      return [...this.discoveredModels];
    } finally {
      attempt.cleanup();
    }
  }

  private formatPrompt(systemInstruction: string, history: AIChatHistoryTurn[], message: string): string {
    // Keep prompt compact for volunteer KoboldCpp workers to cut queue/prefill latency and stop rambling
    const compactSystem = systemInstruction.replace(/\s+/g, ' ').trim().slice(0, 360);
    const lines = [
      `System: ${compactSystem} Reply directly and concisely in one turn; do not simulate further User messages.`,
    ];
    for (const turn of history.slice(-6)) {
      lines.push(`${turn.role === 'assistant' ? 'Assistant' : 'User'}: ${turn.content.slice(0, 1_000)}`);
    }
    lines.push(`User: ${message.slice(0, 2_500)}`);
    lines.push('Assistant:');
    return lines.join('\n');
  }

  private sanitizeOutput(raw: string): string {
    let cleaned = raw.replace(/^\s*(Assistant|Bloom)\s*:\s*/i, '');
    const cutMarkers = ['\nUser:', '\nSystem:', '\nHuman:', '<|eot_id|>', '</s>'];
    for (const marker of cutMarkers) {
      const idx = cleaned.indexOf(marker);
      if (idx !== -1) {
        cleaned = cleaned.slice(0, idx);
      }
    }
    return cleaned.trim();
  }

  async streamChat(options: ProviderStreamOptions): Promise<{
    emittedAnyDelta: boolean;
    usage?: TokenUsage;
  }> {
    if (!this.isConfigured()) {
      throw new GatewayError('AI_HORDE_API_KEY is not configured.', 503, 'PROVIDER_NOT_CONFIGURED', false);
    }

    // Refresh live online text models if cache is empty or stale (>5m)
    if (this.discoveredModels.length === 0 || Date.now() - this.lastDiscoveryAtMs > 5 * 60_000) {
      await this.discoverModels(options.signal);
    }

    const allowed = isModelAuthorizedFree('ai_horde', options.model, this.discoveredModels);
    if (!allowed.allowed) {
      throw new GatewayError(allowed.reason || 'Model not allowed.', 400, 'MODEL_NOT_ALLOWED', false);
    }

    // Prefer requested model if online, otherwise use lowest-ETA discovered online model
    const targetModels =
      this.discoveredModels.length > 0 && !this.discoveredModels.includes(options.model)
        ? [this.discoveredModels[0]]
        : [options.model];

    const submitUrl = assertTrustedCloudUrl('https://aihorde.net/api/v2/generate/text/async').toString();
    const attempt = createAttemptSignal(options.signal, options.timeoutMs);
    let jobId: string | null = null;
    let emittedAnyDelta = false;

    const cancelRemoteJob = async () => {
      if (!jobId) return;
      try {
        const cancelUrl = assertTrustedCloudUrl(
          `https://aihorde.net/api/v2/generate/text/status/${encodeURIComponent(jobId)}`,
        ).toString();
        await this.fetchImpl(cancelUrl, { method: 'DELETE', headers: this.getHeaders() });
      } catch {
        // Best-effort cancellation on community queue
      }
    };

    try {
      const submitRes = await this.fetchImpl(submitUrl, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          prompt: this.formatPrompt(options.systemInstruction, options.history, options.message),
          params: {
            max_context_length: 2048,
            max_length: Math.min(256, Math.max(80, options.maxOutputTokens ?? 160)),
            temperature: 0.65,
            rep_pen: 1.12,
            stop_sequence: ['\nUser:', '\n\nUser:', '\nSystem:', '\nAssistant:', '<|eot_id|>', '</s>'],
          },
          models: targetModels,
          trusted_workers: false,
        }),
        signal: attempt.controller.signal,
      });

      if (!submitRes.ok) {
        const errText = await submitRes.text().catch(() => '');
        throw classifyUpstreamError(
          { status: submitRes.status, message: errText || submitRes.statusText },
          { providerName: 'AI Horde' },
        );
      }

      const submitData = (await submitRes.json()) as { id?: string };
      if (!submitData.id) {
        throw new GatewayError('AI Horde did not return a job ID.', 502, 'UPSTREAM_ERROR', true);
      }
      jobId = submitData.id;

      const statusUrl = assertTrustedCloudUrl(
        `https://aihorde.net/api/v2/generate/text/status/${encodeURIComponent(jobId)}`,
      ).toString();

      while (true) {
        if (options.signal.aborted || attempt.isTimedOut()) {
          await cancelRemoteJob();
          throw classifyUpstreamError(new Error('Aborted'), {
            providerName: 'AI Horde',
            userAborted: options.signal.aborted,
            timedOut: attempt.isTimedOut() && !options.signal.aborted,
          });
        }

        const statusRes = await this.fetchImpl(statusUrl, {
          method: 'GET',
          headers: this.getHeaders(),
          signal: attempt.controller.signal,
        });

        if (!statusRes.ok) {
          const errText = await statusRes.text().catch(() => '');
          throw classifyUpstreamError(
            { status: statusRes.status, message: errText || statusRes.statusText },
            { providerName: 'AI Horde' },
          );
        }

        const pollData = (await statusRes.json()) as {
          done?: boolean;
          faulted?: boolean;
          is_possible?: boolean;
          generations?: Array<{ text?: string; model?: string }>;
        };

        if (pollData.faulted || pollData.is_possible === false) {
          throw new GatewayError(
            'AI Horde volunteer workers could not complete this request.',
            503,
            'UPSTREAM_UNAVAILABLE',
            true,
          );
        }

        if (pollData.done) {
          const text = this.sanitizeOutput(pollData.generations?.[0]?.text || '');
          if (text.length > 0) {
            emittedAnyDelta = true;
            options.onEvent({ type: 'delta', text });
          }
          options.onEvent({ type: 'done', usage: { source: 'unknown' }, finishReason: 'stop' });
          return { emittedAnyDelta };
        }

        // Wait before next poll, abort-aware
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            attempt.controller.signal.removeEventListener('abort', onAbort);
            resolve();
          }, this.pollIntervalMs);
          const onAbort = () => {
            clearTimeout(timer);
            reject(new Error('Aborted'));
          };
          attempt.controller.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
    } catch (err) {
      if (jobId && (options.signal.aborted || attempt.isTimedOut())) {
        await cancelRemoteJob();
      }
      throw classifyUpstreamError(err, {
        providerName: 'AI Horde',
        userAborted: options.signal.aborted,
        timedOut: attempt.isTimedOut() && !options.signal.aborted,
        emittedAnyDelta,
      });
    } finally {
      attempt.cleanup();
    }
  }

  async testConnection(signal: AbortSignal): Promise<ProviderHealthCheckResult> {
    if (!this.isConfigured()) {
      return {
        ok: false,
        latencyMs: 0,
        message: 'AI_HORDE_API_KEY is not configured.',
        verifiedLive: false,
      };
    }

    const started = Date.now();
    const attempt = createAttemptSignal(signal, 8_000);
    try {
      const url = assertTrustedCloudUrl('https://aihorde.net/api/v2/status/heartbeat').toString();
      const res = await this.fetchImpl(url, {
        method: 'GET',
        headers: this.getHeaders(),
        signal: attempt.controller.signal,
      });
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          message: `AI Horde heartbeat returned HTTP ${res.status}.`,
          verifiedLive: false,
        };
      }
      const models = await this.discoverModels(attempt.controller.signal);
      return {
        ok: true,
        latencyMs: Date.now() - started,
        message:
          models.length > 0
            ? `Connected to AI Horde (${models.length} online text models discovered; non-sensitive opt-in only).`
            : 'Connected to AI Horde community network (non-sensitive opt-in only).',
        discoveredModels: models,
        verifiedLive: true,
      };
    } catch (err) {
      const gwErr = classifyUpstreamError(err, {
        providerName: 'AI Horde',
        userAborted: signal.aborted,
        timedOut: attempt.isTimedOut(),
      });
      return {
        ok: false,
        latencyMs: Date.now() - started,
        message: gwErr.message,
        verifiedLive: false,
      };
    } finally {
      attempt.cleanup();
    }
  }
}

/* ==========================================================================
   Factory for All 9 Default Provider Adapters
   ========================================================================== */

export function createDefaultProviderAdapters(options?: {
  fetchImpl?: FetchLike;
  geminiStreamFactory?: GeminiStreamFactory;
}): Map<AIProviderId, AIProviderAdapter> {
  const fetchImpl = options?.fetchImpl;

  return new Map<AIProviderId, AIProviderAdapter>([
    ['gemini', new GeminiProviderAdapter({ streamFactory: options?.geminiStreamFactory })],
    [
      'groq',
      new OpenAICompatibleAdapter({
        id: 'groq',
        getBaseUrl: () => 'https://api.groq.com/openai/v1',
        getApiKey: () => (process.env.GROQ_API_KEY || '').trim(),
        fetchImpl,
      }),
    ],
    [
      'openrouter',
      new OpenAICompatibleAdapter({
        id: 'openrouter',
        getBaseUrl: () => 'https://openrouter.ai/api/v1',
        getApiKey: () => (process.env.OPENROUTER_API_KEY || '').trim(),
        extraHeaders: () => ({
          'HTTP-Referer': (process.env.APP_URL || 'https://bloom.local').trim(),
          'X-Title': 'Bloom Personal AI',
        }),
        fetchImpl,
      }),
    ],
    [
      'cloudflare_ai',
      new OpenAICompatibleAdapter({
        id: 'cloudflare_ai',
        getBaseUrl: () => {
          const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
          if (!isValidCloudflareAccountId(accountId)) {
            throw new GatewayError(
              'Invalid CLOUDFLARE_ACCOUNT_ID format.',
              400,
              'PROVIDER_NOT_CONFIGURED',
              false,
            );
          }
          return `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/v1`;
        },
        getApiKey: () => (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
        supportsStreamUsageOption: false,
        fetchImpl,
      }),
    ],
    ['ollama', new OllamaProviderAdapter({ fetchImpl })],
    [
      'nvidia_nim',
      new OpenAICompatibleAdapter({
        id: 'nvidia_nim',
        getBaseUrl: () => 'https://integrate.api.nvidia.com/v1',
        getApiKey: () => (process.env.NVIDIA_NIM_API_KEY || '').trim(),
        fetchImpl,
      }),
    ],
    [
      'huggingface',
      new OpenAICompatibleAdapter({
        id: 'huggingface',
        getBaseUrl: () => 'https://router.huggingface.co/v1',
        getApiKey: () => (process.env.HF_TOKEN || '').trim(),
        fetchImpl,
      }),
    ],
    ['ai_horde', new AIHordeProviderAdapter({ fetchImpl })],
    [
      'pollinations',
      new OpenAICompatibleAdapter({
        id: 'pollinations',
        getBaseUrl: () => 'https://gen.pollinations.ai/v1',
        getApiKey: () => (process.env.POLLINATIONS_API_KEY || '').trim(),
        supportsStreamUsageOption: false,
        fetchImpl,
      }),
    ],
  ]);
}

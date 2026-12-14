import type {
  AIProviderId,
  AuthorizedModelInfo,
  PricingTier,
  PrivacyTier,
} from '../src/types/bloom.js';

/**
 * Central Provider & Verified Free-Model Registry (M06 Universal AI Brain)
 *
 * Strictly enforces:
 * - Zero-cost policy (₹0 mandatory API expenditure; paid/unknown pricing blocked)
 * - Trusted endpoint allowlists (SSRF prevention; no arbitrary user URLs)
 * - Explicit distinction between recurring free, local free, temporary credits, and community inference
 * - Secret redaction across diagnostics and routing activity logs
 */

export interface ProviderRegistryDefinition {
  id: AIProviderId;
  name: string;
  shortLabel: string;
  adapterKind: 'gemini_native' | 'openai_compatible' | 'ollama_local' | 'ai_horde_async';
  trustedBaseUrl: string | null;
  pricingTier: PricingTier;
  pricingNote: string;
  privacyTier: PrivacyTier;
  privacyNote: string;
  requiresCommunityOptIn: boolean;
  defaultEnabledIfConfigured: boolean;
  defaultFallbackAuthorized: boolean;
  requiredEnvVars: string[];
  optionalEnvVars?: string[];
  setupInstructions: string;
  quotaNote: string;
  defaultModel: string;
  models: readonly AuthorizedModelInfo[];
  recommendedLocalModels?: readonly string[];
}

export const ALL_PROVIDER_IDS: readonly AIProviderId[] = [
  'gemini',
  'groq',
  'openrouter',
  'cloudflare_ai',
  'ollama',
  'nvidia_nim',
  'huggingface',
  'ai_horde',
  'pollinations',
] as const;

export const TRUSTED_PROVIDER_HOSTS = new Set<string>([
  'generativelanguage.googleapis.com',
  'api.groq.com',
  'openrouter.ai',
  'api.cloudflare.com',
  'integrate.api.nvidia.com',
  'router.huggingface.co',
  'aihorde.net',
  'gen.pollinations.ai',
]);

/**
 * Recommended lightweight quantized Ollama models for target hardware:
 * Lenovo LOQ · Intel i7-13650HX · NVIDIA RTX 4050 (6GB VRAM) · 24GB RAM.
 * Subject to actual local benchmarks when authorized local runtime is connected.
 */
export const OLLAMA_RTX4050_RECOMMENDED_MODELS: readonly string[] = [
  'qwen2.5:7b-instruct-q4_K_M',
  'qwen2.5-coder:7b-instruct-q4_K_M',
  'gemma3:4b',
  'llama3.2:3b-instruct-q4_K_M',
  'phi4-mini',
] as const;

export const PROVIDER_REGISTRY: Record<AIProviderId, ProviderRegistryDefinition> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    shortLabel: 'Gemini',
    adapterKind: 'gemini_native',
    trustedBaseUrl: 'https://generativelanguage.googleapis.com',
    pricingTier: 'recurring_free',
    pricingNote: 'Recurring free tier via Google AI Studio (paid/flagship models strictly blocked).',
    privacyTier: 'cloud_standard',
    privacyNote: 'Standard cloud API; review Google AI Studio free-tier data terms before sending sensitive info.',
    requiresCommunityOptIn: false,
    defaultEnabledIfConfigured: true,
    defaultFallbackAuthorized: true,
    requiredEnvVars: ['GEMINI_API_KEY'],
    optionalEnvVars: ['BLOOM_AI_MODEL'],
    setupInstructions: 'Set GEMINI_API_KEY in server secrets (Google AI Studio free tier).',
    quotaNote: 'Free-tier RPM/RPD enforced by Google; exact remaining quota is not exposed by API.',
    defaultModel: 'gemini-3.5-flash-lite',
    models: [
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash Lite',
        provider: 'gemini',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'fast', 'long_context', 'coding', 'math'],
        description: 'Fast, lightweight free tier (verified live)',
        inputTokenLimit: 1_048_576,
        outputTokenLimit: 65_536,
        isDefault: true,
        verifiedLive: true,
      },
      {
        id: 'gemini-3.6-flash',
        label: 'Gemini 3.6 Flash',
        provider: 'gemini',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'reasoning', 'coding', 'math', 'long_context'],
        description: 'Balanced free-tier reasoning (verified live)',
        inputTokenLimit: 1_048_576,
        outputTokenLimit: 65_536,
        isDefault: false,
        verifiedLive: true,
      },
      {
        id: 'gemini-3.8-flash',
        label: 'Gemini 3.8 Flash',
        provider: 'gemini',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'reasoning', 'coding', 'math', 'long_context'],
        description: 'Newer Flash free tier (intermittent 503 demand spikes)',
        inputTokenLimit: 1_048_576,
        outputTokenLimit: 65_536,
        isDefault: false,
        verifiedLive: false,
      },
      {
        id: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen',
        provider: 'gemini',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'reasoning', 'coding', 'math', 'long_context'],
        description: 'Next-gen free tier (intermittent 503 demand spikes)',
        inputTokenLimit: 1_048_576,
        outputTokenLimit: 65_536,
        isDefault: false,
        verifiedLive: false,
      },
    ],
  },

  groq: {
    id: 'groq',
    name: 'Groq Cloud',
    shortLabel: 'Groq',
    adapterKind: 'openai_compatible',
    trustedBaseUrl: 'https://api.groq.com/openai/v1',
    pricingTier: 'recurring_free',
    pricingNote: 'Recurring free tier (no credit card; strict RPM/RPD/8k TPM caps per model).',
    privacyTier: 'cloud_standard',
    privacyNote: 'Standard cloud LPU inference; requires explicit authorization for fallback transfers.',
    requiresCommunityOptIn: false,
    defaultEnabledIfConfigured: true,
    defaultFallbackAuthorized: true,
    requiredEnvVars: ['GROQ_API_KEY'],
    setupInstructions: 'Create a free key at console.groq.com and set GROQ_API_KEY in server secrets.',
    quotaNote: 'Per-model RPM/RPD/TPM caps enforced by Groq; actual usage tracked per reply.',
    defaultModel: 'openai/gpt-oss-120b',
    models: [
      {
        id: 'openai/gpt-oss-120b',
        label: 'GPT-OSS 120B (Groq)',
        provider: 'groq',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'reasoning', 'coding', 'math', 'fast'],
        description: 'High-capacity open model on Groq free LPU tier (verified live)',
        inputTokenLimit: 8_192,
        outputTokenLimit: 4_096,
        isDefault: true,
        verifiedLive: true,
      },
      {
        id: 'openai/gpt-oss-20b',
        label: 'GPT-OSS 20B (Groq)',
        provider: 'groq',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'fast', 'coding'],
        description: 'Ultra-fast free LPU inference (~8k TPM free cap)',
        inputTokenLimit: 8_192,
        outputTokenLimit: 4_096,
        isDefault: false,
        verifiedLive: false,
      },
      {
        id: 'qwen/qwen3.8-27b',
        label: 'Qwen 3.8 27B (Groq)',
        provider: 'groq',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'reasoning', 'coding', 'math'],
        description: 'Strong multilingual & coding free tier on Groq',
        inputTokenLimit: 8_192,
        outputTokenLimit: 4_096,
        isDefault: false,
        verifiedLive: false,
      },
    ],
  },

  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter (:free only)',
    shortLabel: 'OpenRouter',
    adapterKind: 'openai_compatible',
    trustedBaseUrl: 'https://openrouter.ai/api/v1',
    pricingTier: 'recurring_free',
    pricingNote: 'Strictly $0 :free models & openrouter/free only (20 RPM, 50 RPD unfunded). Paid models blocked.',
    privacyTier: 'cloud_standard',
    privacyNote: 'Routes through third-party free endpoints; check OpenRouter data policy before authorizing.',
    requiresCommunityOptIn: false,
    defaultEnabledIfConfigured: true,
    defaultFallbackAuthorized: true,
    requiredEnvVars: ['OPENROUTER_API_KEY'],
    setupInstructions: 'Create a free OpenRouter API key (no card needed) and set OPENROUTER_API_KEY in server secrets.',
    quotaNote: 'Unfunded free tier: 20 RPM / 50 RPD (failed attempts count toward cap).',
    defaultModel: 'openrouter/free',
    models: [
      {
        id: 'openrouter/free',
        label: 'OpenRouter Free Router',
        provider: 'openrouter',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'reasoning', 'coding'],
        description: 'Official $0 free-models-only router (verified live; no paid fallback)',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: true,
        verifiedLive: true,
      },
      {
        id: 'meta-llama/llama-3.2-3b-instruct:free',
        label: 'Llama 3.2 3B (:free)',
        provider: 'openrouter',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'fast'],
        description: 'Lightweight $0 OpenRouter :free variant',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: false,
        verifiedLive: false,
      },
    ],
  },

  cloudflare_ai: {
    id: 'cloudflare_ai',
    name: 'Cloudflare Workers AI',
    shortLabel: 'Cloudflare AI',
    adapterKind: 'openai_compatible',
    trustedBaseUrl: 'https://api.cloudflare.com/client/v4/accounts',
    pricingTier: 'recurring_free',
    pricingNote: 'Recurring free tier: 10,000 Neurons/day on Workers Free plan (no automatic paid overage).',
    privacyTier: 'cloud_standard',
    privacyNote: 'Cloudflare edge inference; requires explicit authorization for fallback transfers.',
    requiresCommunityOptIn: false,
    defaultEnabledIfConfigured: false,
    defaultFallbackAuthorized: false,
    requiredEnvVars: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
    setupInstructions: 'Set CLOUDFLARE_ACCOUNT_ID (hex ID) and CLOUDFLARE_API_TOKEN (Workers AI Read/Run) in server secrets.',
    quotaNote: '10,000 Neurons/day shared across models (resets 00:00 UTC); remaining neurons not returned in chat SSE.',
    defaultModel: '@cf/meta/llama-3.1-8b-instruct',
    models: [
      {
        id: '@cf/meta/llama-3.1-8b-instruct',
        label: 'Llama 3.1 8B (Cloudflare)',
        provider: 'cloudflare_ai',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'fast'],
        description: 'Neuron-efficient general free-plan model',
        inputTokenLimit: 24_000,
        outputTokenLimit: 4_096,
        isDefault: true,
        verifiedLive: false,
      },
      {
        id: '@cf/google/gemma-3-12b-it',
        label: 'Gemma 3 12B (Cloudflare)',
        provider: 'cloudflare_ai',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'reasoning', 'math'],
        description: 'Balanced free-plan reasoning within 10k neurons/day',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: false,
        verifiedLive: false,
      },
      {
        id: '@cf/qwen/qwen2.5-coder-32b-instruct',
        label: 'Qwen 2.5 Coder 32B (CF)',
        provider: 'cloudflare_ai',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'coding', 'math'],
        description: 'Coding specialist on Workers AI free tier',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: false,
        verifiedLive: false,
      },
      {
        id: '@cf/openai/gpt-oss-120b',
        label: 'GPT-OSS 120B (Cloudflare)',
        provider: 'cloudflare_ai',
        tier: 'free',
        pricingTier: 'recurring_free',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'reasoning', 'coding', 'math'],
        description: 'Open reasoning model (higher neuron cost per turn)',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: false,
        verifiedLive: false,
      },
    ],
  },

  ollama: {
    id: 'ollama',
    name: 'Ollama (Local AI)',
    shortLabel: 'Ollama',
    adapterKind: 'ollama_local',
    trustedBaseUrl: 'http://127.0.0.1:11434',
    pricingTier: 'local_free',
    pricingNote: '₹0 local inference on owner hardware (Lenovo LOQ · i7-13650HX · RTX 4050 6GB · 24GB RAM).',
    privacyTier: 'local_private',
    privacyNote: 'Highest privacy: data stays strictly on localhost. Cloud preview cannot reach your local machine.',
    requiresCommunityOptIn: false,
    defaultEnabledIfConfigured: true,
    defaultFallbackAuthorized: true,
    requiredEnvVars: ['OLLAMA_BASE_URL'],
    setupInstructions: 'On local desktop runtime only, set OLLAMA_BASE_URL=http://127.0.0.1:11434 (strictly loopback-only; never expose publicly).',
    quotaNote: 'Local hardware limited only by RTX 4050 6GB VRAM / 24GB RAM (no API quota).',
    defaultModel: 'qwen2.5:7b-instruct-q4_K_M',
    recommendedLocalModels: OLLAMA_RTX4050_RECOMMENDED_MODELS,
    models: [
      {
        id: 'qwen2.5:7b-instruct-q4_K_M',
        label: 'Qwen 2.5 7B Q4_K_M (Local)',
        provider: 'ollama',
        tier: 'free',
        pricingTier: 'local_free',
        privacyTier: 'local_private',
        capabilities: ['chat', 'reasoning', 'math', 'coding'],
        description: 'Recommended general 4-bit (~4.7GB VRAM; benchmark locally)',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: true,
        localRecommended: true,
      },
      {
        id: 'qwen2.5-coder:7b-instruct-q4_K_M',
        label: 'Qwen 2.5 Coder 7B Q4 (Local)',
        provider: 'ollama',
        tier: 'free',
        pricingTier: 'local_free',
        privacyTier: 'local_private',
        capabilities: ['chat', 'coding', 'math'],
        description: 'Recommended coding 4-bit (~4.7GB VRAM; benchmark locally)',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: false,
        localRecommended: true,
      },
      {
        id: 'gemma3:4b',
        label: 'Gemma 3 4B (Local)',
        provider: 'ollama',
        tier: 'free',
        pricingTier: 'local_free',
        privacyTier: 'local_private',
        capabilities: ['chat', 'fast', 'reasoning'],
        description: 'Low-VRAM fast local model (~3.3GB VRAM; plenty of headroom)',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: false,
        localRecommended: true,
      },
      {
        id: 'llama3.2:3b-instruct-q4_K_M',
        label: 'Llama 3.2 3B Q4 (Local)',
        provider: 'ollama',
        tier: 'free',
        pricingTier: 'local_free',
        privacyTier: 'local_private',
        capabilities: ['chat', 'fast'],
        description: 'Ultra-lightweight local assistant (~2.0GB VRAM)',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: false,
        localRecommended: true,
      },
      {
        id: 'phi4-mini',
        label: 'Phi-4 Mini (Local)',
        provider: 'ollama',
        tier: 'free',
        pricingTier: 'local_free',
        privacyTier: 'local_private',
        capabilities: ['chat', 'fast', 'math', 'reasoning'],
        description: 'Compact local reasoning & math model (~2.5GB VRAM)',
        inputTokenLimit: 16_384,
        outputTokenLimit: 4_096,
        isDefault: false,
        localRecommended: true,
      },
    ],
  },

  nvidia_nim: {
    id: 'nvidia_nim',
    name: 'NVIDIA NIM',
    shortLabel: 'NVIDIA NIM',
    adapterKind: 'openai_compatible',
    trustedBaseUrl: 'https://integrate.api.nvidia.com/v1',
    pricingTier: 'limited_dev_access',
    pricingNote: 'Limited development access (rate/credit-limited NVIDIA Developer prototyping; recurring free eligibility unverified).',
    privacyTier: 'cloud_standard',
    privacyNote: 'NVIDIA cloud developer endpoints; prototyping terms apply. Requires explicit fallback authorization.',
    requiresCommunityOptIn: false,
    defaultEnabledIfConfigured: false,
    defaultFallbackAuthorized: false,
    requiredEnvVars: ['NVIDIA_NIM_API_KEY'],
    setupInstructions: 'Sign up at build.nvidia.com (no card required for prototyping) and set NVIDIA_NIM_API_KEY (nvapi-...) in server secrets.',
    quotaNote: 'Limited developer prototyping access; exact remaining rate/credit limits are not exposed.',
    defaultModel: 'nvidia/nemotron-3.5-lightning',
    models: [
      {
        id: 'nvidia/nemotron-3.5-lightning',
        label: 'Nemotron 3.5 Lightning (NIM)',
        provider: 'nvidia_nim',
        tier: 'free',
        pricingTier: 'limited_dev_access',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'fast', 'coding'],
        description: 'Fast NVIDIA developer prototyping MoE model (limited dev access)',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: true,
        verifiedLive: false,
      },
      {
        id: 'nvidia/nemotron-3-ultra-550b-a55b',
        label: 'Nemotron 3 Ultra 550B (NIM)',
        provider: 'nvidia_nim',
        tier: 'free',
        pricingTier: 'limited_dev_access',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'reasoning', 'coding', 'math'],
        description: 'High-capacity NVIDIA prototyping reasoning model (limited dev access)',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: false,
        verifiedLive: false,
      },
    ],
  },

  huggingface: {
    id: 'huggingface',
    name: 'Hugging Face Router',
    shortLabel: 'Hugging Face',
    adapterKind: 'openai_compatible',
    trustedBaseUrl: 'https://router.huggingface.co/v1',
    pricingTier: 'temporary_credits',
    pricingNote: 'Limited credit-based router: free accounts have $0 included monthly credits (HTTP 402 on billable routes). Keep disabled unless free balance is verified.',
    privacyTier: 'cloud_standard',
    privacyNote: 'Routes through Hugging Face inference partners; disabled by default.',
    requiresCommunityOptIn: false,
    defaultEnabledIfConfigured: false,
    defaultFallbackAuthorized: false,
    requiredEnvVars: ['HF_TOKEN', 'HF_FREE_ELIGIBILITY_CONFIRMED'],
    optionalEnvVars: ['HF_CREDITS_EXPIRES_AT'],
    setupInstructions: 'Set HF_TOKEN and HF_FREE_ELIGIBILITY_CONFIRMED=true (and optional HF_CREDITS_EXPIRES_AT ISO date) only when non-billable free access is confirmed.',
    quotaNote: 'Strict HTTP 402 fail-closed protection; never enables paid billing.',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    models: [
      {
        id: 'Qwen/Qwen2.5-7B-Instruct',
        label: 'Qwen 2.5 7B (HF Router)',
        provider: 'huggingface',
        tier: 'free',
        pricingTier: 'temporary_credits',
        privacyTier: 'cloud_standard',
        capabilities: ['chat', 'coding', 'math'],
        description: 'Credit-gated HF router model (blocks automatically on HTTP 402)',
        inputTokenLimit: 32_768,
        outputTokenLimit: 4_096,
        isDefault: true,
        verifiedLive: false,
      },
    ],
  },

  ai_horde: {
    id: 'ai_horde',
    name: 'AI Horde (Community)',
    shortLabel: 'AI Horde',
    adapterKind: 'ai_horde_async',
    trustedBaseUrl: 'https://aihorde.net/api/v2',
    pricingTier: 'community_free',
    pricingNote: '100% free crowdsourced volunteer GPU network (async queue & poll; no billing).',
    privacyTier: 'community_public',
    privacyNote: 'PUBLIC VOLUNTEER HARDWARE: Strictly opt-in for explicitly non-sensitive tasks only. Never receives private chats.',
    requiresCommunityOptIn: true,
    defaultEnabledIfConfigured: false,
    defaultFallbackAuthorized: false,
    requiredEnvVars: ['AI_HORDE_API_KEY'],
    optionalEnvVars: ['AI_HORDE_CLIENT_AGENT'],
    setupInstructions: 'Register a free AI Horde key (aihorde.net) and set AI_HORDE_API_KEY in server secrets, then explicitly opt in for non-sensitive tasks.',
    quotaNote: 'Volunteer queue priority depends on community kudos; queue wait times vary.',
    defaultModel: 'koboldcpp/Llama-3.2-3B-Instruct',
    models: [
      {
        id: 'koboldcpp/Llama-3.2-3B-Instruct',
        label: 'Llama 3.2 3B (AI Horde)',
        provider: 'ai_horde',
        tier: 'free',
        pricingTier: 'community_free',
        privacyTier: 'community_public',
        capabilities: ['chat'],
        description: 'Volunteer KoboldCpp node (verified live; opt-in non-sensitive tasks only)',
        inputTokenLimit: 4_096,
        outputTokenLimit: 256,
        isDefault: true,
        verifiedLive: true,
      },
      {
        id: 'koboldcpp/Fimbulvetr-11B-v2',
        label: 'Fimbulvetr 11B (AI Horde)',
        provider: 'ai_horde',
        tier: 'free',
        pricingTier: 'community_free',
        privacyTier: 'community_public',
        capabilities: ['chat'],
        description: 'Volunteer KoboldCpp node (opt-in non-sensitive tasks only)',
        inputTokenLimit: 8_192,
        outputTokenLimit: 256,
        isDefault: false,
        verifiedLive: false,
      },
    ],
  },

  pollinations: {
    id: 'pollinations',
    name: 'Pollinations AI',
    shortLabel: 'Pollinations',
    adapterKind: 'openai_compatible',
    trustedBaseUrl: 'https://gen.pollinations.ai/v1',
    pricingTier: 'temporary_credits',
    pricingNote: 'Earned Quest balance only ($0.25 budget, 30-day expiry, text generation; blocks HTTP 402 automatically).',
    privacyTier: 'community_public',
    privacyNote: 'Community/public generation platform: strictly opt-in for non-sensitive tasks only. Disabled by default.',
    requiresCommunityOptIn: true,
    defaultEnabledIfConfigured: false,
    defaultFallbackAuthorized: false,
    requiredEnvVars: ['POLLINATIONS_API_KEY', 'POLLINATIONS_ZERO_COST_CONFIRMED'],
    optionalEnvVars: ['POLLINATIONS_CREDITS_EXPIRES_AT'],
    setupInstructions: 'Set POLLINATIONS_API_KEY and POLLINATIONS_ZERO_COST_CONFIRMED=true (and POLLINATIONS_CREDITS_EXPIRES_AT) for earned Quest balance text only (no card).',
    quotaNote: 'Restricted to earned Quest balance ($0.25, 30-day expiry); fails closed on expiry or HTTP 402.',
    defaultModel: 'openai',
    models: [
      {
        id: 'openai',
        label: 'Pollinations Free Text',
        provider: 'pollinations',
        tier: 'free',
        pricingTier: 'temporary_credits',
        privacyTier: 'community_public',
        capabilities: ['chat', 'multimedia_text'],
        description: 'Opt-in non-sensitive Quest-balance text endpoint (verified live)',
        inputTokenLimit: 16_384,
        outputTokenLimit: 2_048,
        isDefault: true,
        verifiedLive: true,
      },
    ],
  },
};

/**
 * Strict SSRF guard for Ollama base URL:
 * ONLY permits http://127.0.0.1:<port>, http://localhost:<port>, or http://[::1]:<port>.
 * Rejects cloud metadata IPs, private LAN IPs, remote domains, userinfo, and query/hash tricks.
 */
export function validateOllamaBaseUrl(rawUrl: string | undefined): { valid: boolean; normalizedUrl?: string; reason?: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'OLLAMA_BASE_URL is not configured.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid OLLAMA_BASE_URL format.' };
  }

  if (parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Ollama local URL must use http:// on loopback only.' };
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { valid: false, reason: 'Ollama URL must not include credentials, query params, or fragments.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  if (!isLoopback) {
    return {
      valid: false,
      reason: 'SSRF protection: OLLAMA_BASE_URL is strictly restricted to localhost / 127.0.0.1 loopback.',
    };
  }

  const port = parsed.port ? Number(parsed.port) : 11434;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return { valid: false, reason: 'Ollama port must be between 1024 and 65535.' };
  }

  const normalizedHost = host === '::1' ? '[::1]' : host;
  return { valid: true, normalizedUrl: `http://${normalizedHost}:${port}` };
}

/**
 * Strict SSRF guard for cloud endpoints: ensures outbound fetch URLs only ever target
 * allowlisted official provider HTTPS hosts (never arbitrary user-supplied URLs or metadata IPs).
 */
export function assertTrustedCloudUrl(urlString: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new Error('SSRF_BLOCKED: Invalid provider URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('SSRF_BLOCKED: Cloud provider endpoints must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('SSRF_BLOCKED: Provider URL must not contain embedded credentials.');
  }
  if (!TRUSTED_PROVIDER_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`SSRF_BLOCKED: Host "${parsed.hostname}" is not in Bloom's trusted provider allowlist.`);
  }
  return parsed;
}

/**
 * Validate Cloudflare Account ID to prevent URL path injection / traversal.
 */
export function isValidCloudflareAccountId(accountId: string | undefined): boolean {
  return typeof accountId === 'string' && /^[a-fA-F0-9]{16,64}$/.test(accountId.trim());
}

/**
 * Check whether temporary credits have expired based on an ISO timestamp env var.
 */
export function isCreditExpiryBlocked(envVarName?: string): { blocked: boolean; reason?: string } {
  if (!envVarName) return { blocked: false };
  const raw = (process.env[envVarName] || '').trim();
  if (!raw) return { blocked: false };
  const ms = Date.parse(raw);
  if (Number.isNaN(ms)) {
    return { blocked: true, reason: `${envVarName} is malformed; failing closed to protect ₹0 spend.` };
  }
  if (Date.now() >= ms) {
    return { blocked: true, reason: `Temporary free credits expired on ${new Date(ms).toISOString().slice(0, 10)}.` };
  }
  return { blocked: false };
}

function isNonPlaceholderEnv(name: string): boolean {
  const val = (process.env[name] || '').trim();
  if (!val) return false;
  if (val.startsWith('MY_') || val === 'changeme' || val === 'placeholder') return false;
  return true;
}

/**
 * Evaluate whether a provider has valid server-side configuration (without exposing values).
 */
export function evaluateProviderConfig(providerId: AIProviderId): {
  configured: boolean;
  blockedReason?: string;
} {
  switch (providerId) {
    case 'gemini':
      return isNonPlaceholderEnv('GEMINI_API_KEY')
        ? { configured: true }
        : { configured: false, blockedReason: 'GEMINI_API_KEY is not configured.' };

    case 'groq':
      return isNonPlaceholderEnv('GROQ_API_KEY')
        ? { configured: true }
        : { configured: false, blockedReason: 'GROQ_API_KEY is not configured.' };

    case 'openrouter':
      return isNonPlaceholderEnv('OPENROUTER_API_KEY')
        ? { configured: true }
        : { configured: false, blockedReason: 'OPENROUTER_API_KEY is not configured.' };

    case 'cloudflare_ai': {
      const hasToken = isNonPlaceholderEnv('CLOUDFLARE_API_TOKEN');
      const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
      if (!hasToken || !accountId) {
        return { configured: false, blockedReason: 'CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN required.' };
      }
      if (!isValidCloudflareAccountId(accountId)) {
        return { configured: false, blockedReason: 'CLOUDFLARE_ACCOUNT_ID must be a valid 16-64 char hex ID.' };
      }
      return { configured: true };
    }

    case 'ollama': {
      const check = validateOllamaBaseUrl(process.env.OLLAMA_BASE_URL);
      return check.valid
        ? { configured: true }
        : { configured: false, blockedReason: check.reason || 'OLLAMA_BASE_URL not configured.' };
    }

    case 'nvidia_nim':
      return isNonPlaceholderEnv('NVIDIA_NIM_API_KEY')
        ? { configured: true }
        : { configured: false, blockedReason: 'NVIDIA_NIM_API_KEY is not configured.' };

    case 'huggingface': {
      if (!isNonPlaceholderEnv('HF_TOKEN')) {
        return { configured: false, blockedReason: 'HF_TOKEN is not configured.' };
      }
      if ((process.env.HF_FREE_ELIGIBILITY_CONFIRMED || '').trim().toLowerCase() !== 'true') {
        return {
          configured: false,
          blockedReason: 'Blocked for ₹0 safety: set HF_FREE_ELIGIBILITY_CONFIRMED=true only after confirming non-billable access.',
        };
      }
      const expiry = isCreditExpiryBlocked('HF_CREDITS_EXPIRES_AT');
      if (expiry.blocked) {
        return { configured: false, blockedReason: expiry.reason };
      }
      return { configured: true };
    }

    case 'ai_horde':
      return isNonPlaceholderEnv('AI_HORDE_API_KEY')
        ? { configured: true }
        : { configured: false, blockedReason: 'AI_HORDE_API_KEY is not configured.' };

    case 'pollinations': {
      if (!isNonPlaceholderEnv('POLLINATIONS_API_KEY')) {
        return { configured: false, blockedReason: 'POLLINATIONS_API_KEY is not configured.' };
      }
      if ((process.env.POLLINATIONS_ZERO_COST_CONFIRMED || '').trim().toLowerCase() !== 'true') {
        return {
          configured: false,
          blockedReason: 'Blocked for ₹0 safety: set POLLINATIONS_ZERO_COST_CONFIRMED=true only for $0/Quest-credit models.',
        };
      }
      const expiry = isCreditExpiryBlocked('POLLINATIONS_CREDITS_EXPIRES_AT');
      if (expiry.blocked) {
        return { configured: false, blockedReason: expiry.reason };
      }
      return { configured: true };
    }
  }
}

/**
 * Redact API keys, Bearer tokens, and known server secret values from diagnostics & logs.
 */
export function redactSecrets(input: string): string {
  let out = input || '';

  // Pattern-based redaction for common provider key formats
  out = out.replace(/Bearer\s+[A-Za-z0-9._\-~+/=]+/gi, 'Bearer [REDACTED]');
  out = out.replace(/\bAIza[0-9A-Za-z_\-]{20,}\b/g, '[REDACTED_KEY]');
  out = out.replace(/\bgsk_[0-9A-Za-z_\-]{16,}\b/g, '[REDACTED_KEY]');
  out = out.replace(/\bsk-or-v1-[0-9A-Za-z_\-]{16,}\b/g, '[REDACTED_KEY]');
  out = out.replace(/\bsk_[0-9A-Za-z_\-]{16,}\b/g, '[REDACTED_KEY]');
  out = out.replace(/\bsk-[0-9A-Za-z_\-]{16,}\b/g, '[REDACTED_KEY]');
  out = out.replace(/\bnvapi-[0-9A-Za-z_\-]{16,}\b/g, '[REDACTED_KEY]');
  out = out.replace(/\bhf_[0-9A-Za-z_\-]{16,}\b/g, '[REDACTED_KEY]');

  // Exact-value redaction for any configured server secrets
  const secretEnvVars = [
    'GEMINI_API_KEY',
    'GROQ_API_KEY',
    'OPENROUTER_API_KEY',
    'CLOUDFLARE_API_TOKEN',
    'NVIDIA_NIM_API_KEY',
    'HF_TOKEN',
    'AI_HORDE_API_KEY',
    'POLLINATIONS_API_KEY',
    'BLOOM_PREVIEW_PASSCODE',
  ];
  for (const envName of secretEnvVars) {
    const val = (process.env[envName] || '').trim();
    if (val.length >= 8 && out.includes(val)) {
      out = out.split(val).join('[REDACTED_SECRET]');
    }
  }

  return out;
}

/**
 * Strictly verify that a model is in the provider's verified ₹0 allowlist (or discovered local Ollama model).
 */
export function isModelAuthorizedFree(
  providerId: AIProviderId,
  modelId: string,
  discoveredLocalModels: readonly string[] = [],
): { allowed: boolean; reason?: string } {
  const cleaned = modelId.trim();
  if (!cleaned) {
    return { allowed: false, reason: 'Model ID cannot be empty.' };
  }

  // OpenRouter double-enforcement: NEVER allow non-:free models (except official openrouter/free router)
  if (providerId === 'openrouter') {
    if (cleaned !== 'openrouter/free' && !cleaned.endsWith(':free')) {
      return {
        allowed: false,
        reason: `OpenRouter model "${cleaned}" blocked: only verified $0 ":free" models or "openrouter/free" are permitted.`,
      };
    }
  }

  // Ollama local models: strictly local hardware (₹0) — allow allowlisted or locally discovered tags
  if (providerId === 'ollama') {
    const reg = PROVIDER_REGISTRY.ollama;
    const isKnown =
      reg.models.some((m) => m.id === cleaned) ||
      discoveredLocalModels.includes(cleaned);
    if (!isKnown) {
      return {
        allowed: false,
        reason: `Local Ollama model "${cleaned}" is not in the recommended or discovered local model list.`,
      };
    }
    return { allowed: true };
  }

  // AI Horde community volunteer text models: 100% free crowdsourced network (strictly gated by community opt-in)
  if (providerId === 'ai_horde') {
    const reg = PROVIDER_REGISTRY.ai_horde;
    const isKnown =
      reg.models.some((m) => m.id === cleaned) ||
      discoveredLocalModels.includes(cleaned);
    if (!isKnown) {
      return {
        allowed: false,
        reason: `AI Horde model "${cleaned}" is not in the verified or currently discovered online text models.`,
      };
    }
    return { allowed: true };
  }

  const reg = PROVIDER_REGISTRY[providerId];
  const entry = reg.models.find((m) => m.id === cleaned);
  if (!entry) {
    return {
      allowed: false,
      reason: `Model "${cleaned}" is paid, unverified, or not in the ₹0 allowlist for ${reg.name}.`,
    };
  }
  if (entry.pricingTier === 'paid_or_unknown') {
    return {
      allowed: false,
      reason: `Model "${cleaned}" has paid or unknown pricing and is blocked by zero-cost protection.`,
    };
  }

  return { allowed: true };
}

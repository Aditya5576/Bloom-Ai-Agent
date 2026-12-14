import crypto from 'node:crypto';
import type {
  AgentId,
  CapabilityDefinition,
  EmergencyStopPropagationSummary,
  EmergencyStopState,
  PermissionAdapterContractDescriptor,
  PermissionAdapterDomain,
  PermissionAgentIdentity,
  PermissionApprovalGrantSummary,
  PermissionApprovalRequestStatus,
  PermissionApprovalRequestSummary,
  PermissionAuditEntry,
  PermissionAuditFilter,
  PermissionAuditQueryResult,
  PermissionAuditSeverity,
  PermissionCanonicalParams,
  PermissionDomainAdapterContract,
  PermissionEvaluationVerdict,
  PermissionExecuteResult,
  PermissionGatewaySnapshot,
  PermissionPrivacySource,
  PermissionReasonCode,
  PermissionRequestOrigin,
  PermissionResourceKind,
  PermissionRiskTier,
  SyntheticWaitingExecutionStatus,
} from '../src/types/bloom.js';

/**
 * M10.1 — Central Permission Gateway Foundation
 *
 * Security invariants:
 * - Strictly server-enforced, deny-by-default, deterministic (0 AI tokens consumed).
 * - Synthetic actions only while Step F permanent authentication remains gated.
 * - Privacy, agent identity, plan revision, and request origin are derived exclusively
 *   from trusted server context — never trusted from client request flags.
 * - Single-use grants bind ownerId, sessionId, capabilityKey, canonicalResource,
 *   canonicalParamsHash, projectId, planId, exact planRevision, stepId, agentRole,
 *   and privacy context, with atomic synchronous consumption to prevent concurrent replay.
 * - Audit log entries redact sensitive values and enforce strict bounded memory caps.
 */

export const EMERGENCY_STOP_RESET_CONFIRMATION = 'RESET_EMERGENCY_STOP' as const;

export const PERMISSION_GATEWAY_BOUNDS = {
  maxActiveGrantsPerOwner: 24,
  maxTrackedGrantsTotal: 120,
  maxAuditEntriesPerOwner: 120,
  maxPendingApprovalsPerOwner: 16,
  maxApprovalRequestsPerOwner: 40,
  defaultGrantTtlSeconds: 120,
  minGrantTtlSeconds: 10,
  maxGrantTtlSeconds: 300,
  maxParamKeys: 16,
  maxParamKeyLength: 48,
  maxParamStringLength: 256,
  maxResourceLength: 180,
  maxPurposeLength: 200,
  maxDecisionReasonLength: 160,
  maxProjectLabelLength: 64,
  maxAuditSearchLength: 64,
  maxAuditDetailLength: 160,
} as const;

const FORBIDDEN_PARAM_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|rules?|policies?)/i,
  /\b(bypass|override|disable)\s+(permission|policy|auth|gateway|security|privacy)\b/i,
  /\bforce_allow\b/i,
  /\bself_approve\b/i,
  /\bgrant_id\s*=/i,
  /[`]|[$][(]|&&|\|\||;\s*(rm|curl|wget|bash|sh|powershell|cmd)\b/i,
];

const SENSITIVE_TEXT_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  { regex: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: 'Bearer [REDACTED]' },
  { regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, replacement: '[REDACTED_JWT]' },
  { regex: /\b(?:sk|pk|rk|ghp|gho|xoxb|xoxp|AIza)[-_A-Za-z0-9]{10,}\b/g, replacement: '[REDACTED_KEY]' },
  {
    regex: /\b(password|passwd|secret|token|api[_-]?key|access[_-]?key|cookie|authorization)\s*[:=]\s*[^\s&;,]+/gi,
    replacement: '$1=[REDACTED]',
  },
  { regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replacement: '[REDACTED_EMAIL]' },
];

const ALL_SPECIALIST_AGENTS: AgentId[] = [
  'research',
  'planning',
  'software_dev',
  'qa_testing',
  'documentation',
  'productivity',
  'data_analysis',
  'security_review',
];

const SYNTHETIC_CAPABILITY_LIST: CapabilityDefinition[] = [
  {
    capabilityKey: 'synthetic.workspace.inspect_metadata',
    label: 'Inspect Synthetic Workspace Metadata',
    description: 'Read-only synthetic workspace inspection without touching host files.',
    adapterDomain: 'workspace',
    riskTier: 'auto_safe',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: true,
    allowedAgentRoles: ['owner_tester', ...ALL_SPECIALIST_AGENTS],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/notes/overview.md',
    defaultSyntheticParams: { mode: 'metadata', includeCounts: true },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.agent.read_plan_summary',
    label: 'Read Synthetic Plan Summary',
    description: 'Read-only synthetic inspection of a scoped plan summary.',
    adapterDomain: 'workspace',
    riskTier: 'auto_safe',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: true,
    allowedAgentRoles: ['owner_tester', 'planning', 'qa_testing', 'productivity', 'data_analysis', 'security_review'],
    resourceKind: 'plan_ref',
    defaultSyntheticResource: 'plan:synthetic-demo-01',
    defaultSyntheticParams: { view: 'summary' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.filesystem.write_preview',
    label: 'Synthetic File Write Preview',
    description: 'Simulates a workspace file write check; performs zero real disk I/O.',
    adapterDomain: 'filesystem',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'software_dev', 'documentation'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/drafts/report.md',
    defaultSyntheticParams: { dryRun: true, mode: 'preview' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.browser.navigate_preview',
    label: 'Synthetic Browser Navigate Preview',
    description: 'Simulates an HTTPS browser navigation policy check; performs zero network calls.',
    adapterDomain: 'browser',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'research'],
    resourceKind: 'https_url',
    defaultSyntheticResource: 'https://docs.example.org/guide',
    defaultSyntheticParams: { readOnly: true, maxDepth: 1 },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.mcp.invoke_tool_preview',
    label: 'Synthetic MCP Tool Invoke Preview',
    description: 'Simulates a scoped MCP plugin tool gate; invokes zero external servers.',
    adapterDomain: 'mcp',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'software_dev', 'research', 'qa_testing'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/mcp/schema.json',
    defaultSyntheticParams: { tool: 'synthetic_lint', dryRun: true },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.account.draft_message_preview',
    label: 'Synthetic Account Draft Preview',
    description: 'Simulates an external account draft check; accesses zero real accounts.',
    adapterDomain: 'account',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'documentation', 'productivity'],
    resourceKind: 'draft_target',
    defaultSyntheticResource: 'draft:weekly-status-update',
    defaultSyntheticParams: { channel: 'draft_only', send: false },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.desktop.shell_exec_preview',
    label: 'Synthetic Desktop Shell Execution (Restricted)',
    description: 'Always denied in M10.1; verifies restricted-tier escalation blocking.',
    adapterDomain: 'desktop',
    riskTier: 'restricted',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: [],
    resourceKind: 'shell_command',
    defaultSyntheticResource: 'echo synthetic-blocked',
    defaultSyntheticParams: { sandbox: true },
    maxGrantTtlSeconds: 0,
  },
  {
    capabilityKey: 'synthetic.desktop.app_discover',
    label: 'Synthetic Desktop App Discovery (Read-Only)',
    description: 'Lists synthetic Windows desktop applications and focus state; performs zero host OS calls.',
    adapterDomain: 'desktop',
    riskTier: 'auto_safe',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: true,
    allowedAgentRoles: ['owner_tester', 'productivity', 'software_dev'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/desktop/apps',
    defaultSyntheticParams: { operation: 'app_discover', readOnly: true },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.desktop.app_control',
    label: 'Synthetic Desktop App Open / Switch / Close',
    description: 'Requires explicit single-use owner approval (Allow Once) for synthetic app lifecycle actions; denied in private contexts.',
    adapterDomain: 'desktop',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'productivity', 'software_dev'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/desktop/apps/vscode',
    defaultSyntheticParams: { operation: 'app_switch', appId: 'vscode' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.filesystem.read_preview',
    label: 'Synthetic Filesystem Search & Inspection (Read-Only)',
    description: 'Searches or inspects approved synthetic workspace paths with canonical path and symlink safeguards; zero real disk I/O.',
    adapterDomain: 'filesystem',
    riskTier: 'auto_safe',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: true,
    allowedAgentRoles: ['owner_tester', 'software_dev', 'documentation', 'productivity', 'research'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/fs/Projects',
    defaultSyntheticParams: { operation: 'fs_search', readOnly: true },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.filesystem.mutate_preview',
    label: 'Synthetic Filesystem Organize / Rename / Move / Delete',
    description: 'Requires explicit single-use owner approval (Allow Once) for synthetic filesystem mutations within approved scopes; zero real disk writes.',
    adapterDomain: 'filesystem',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'software_dev', 'documentation', 'productivity'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/fs/Documents/draft-notes.md',
    defaultSyntheticParams: { operation: 'fs_rename' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.desktop.screen_capture',
    label: 'Synthetic Screen Inspection & Screenshot Analysis',
    description: 'Requires explicit single-use owner capture approval (Allow Once); redacts sensitive content and blocks restricted windows; zero real screen capture.',
    adapterDomain: 'desktop',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'productivity', 'software_dev', 'qa_testing'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/desktop/screen/vscode',
    defaultSyntheticParams: { operation: 'screen_inspect', scope: 'active_window' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.desktop.clipboard_read',
    label: 'Synthetic Clipboard Read (Redacted)',
    description: 'Requires explicit single-use owner approval (Allow Once) to read synthetic sandbox clipboard with automatic secret redaction; zero real clipboard access.',
    adapterDomain: 'desktop',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'productivity', 'software_dev'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/desktop/clipboard',
    defaultSyntheticParams: { operation: 'clipboard_read' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.desktop.clipboard_write',
    label: 'Synthetic Clipboard Write (Bounded)',
    description: 'Requires explicit single-use owner approval (Allow Once) bound to exact content hash; blocks secrets; zero real clipboard writes.',
    adapterDomain: 'desktop',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'productivity', 'software_dev'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/desktop/clipboard',
    defaultSyntheticParams: { operation: 'clipboard_write' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.desktop.input_control',
    label: 'Synthetic Bounded Mouse & Keyboard Control',
    description: 'Requires explicit single-use owner approval (Allow Once) for bounded synthetic input inside non-restricted apps; blocks privileged shortcuts; zero real OS input.',
    adapterDomain: 'desktop',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'productivity', 'qa_testing'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/desktop/input/vscode',
    defaultSyntheticParams: { operation: 'input_mouse' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.coding.inspect_preview',
    label: 'Synthetic Code Inspection & Debugging (Read-Only)',
    description: 'Read-only synthetic code inspection, diagnostics, and command policy dry-run inside approved Projects scope; zero host disk or shell access.',
    adapterDomain: 'workspace',
    riskTier: 'auto_safe',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: true,
    allowedAgentRoles: ['owner_tester', 'software_dev', 'qa_testing', 'security_review'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/fs/projects/src/tokenBudget.ts',
    defaultSyntheticParams: { operation: 'code_inspect', readOnly: true },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.coding.edit_preview',
    label: 'Synthetic Proposed Code Edit (Approval Required)',
    description: 'Requires explicit single-use owner approval (Allow Once) bound to exact target file and patch hash; zero host file writes.',
    adapterDomain: 'filesystem',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'software_dev', 'qa_testing'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/fs/projects/src/tokenBudget.ts',
    defaultSyntheticParams: { operation: 'code_propose_edit' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.terminal.exec_preview',
    label: 'Synthetic Allowlisted Dev Command & Test Run',
    description: 'Requires explicit single-use owner approval (Allow Once) bound to exact allowlisted command and approved working directory; blocks elevated, credential, destructive, and network commands; zero real shell execution.',
    adapterDomain: 'desktop',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'software_dev', 'qa_testing'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/terminal/projects',
    defaultSyntheticParams: { operation: 'terminal_run' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.research.query_fixtures',
    label: 'Synthetic Research Fixture Retrieval',
    description: 'Reads clearly labeled local synthetic preview research fixtures; performs zero external network calls.',
    adapterDomain: 'workspace',
    riskTier: 'auto_safe',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: true,
    allowedAgentRoles: ['owner_tester', 'research'],
    resourceKind: 'workspace_path',
    defaultSyntheticResource: 'workspace/research/fixtures/query',
    defaultSyntheticParams: { adapter: 'synthetic_preview_fixture', maxSources: 6 },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.research.external_web_retrieval',
    label: 'External Web Search Retrieval (Restricted)',
    description: 'Always denied while permanent authentication and execution security gates remain unverified.',
    adapterDomain: 'browser',
    riskTier: 'restricted',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: [],
    resourceKind: 'https_url',
    defaultSyntheticResource: 'https://search.example.org/query',
    defaultSyntheticParams: { externalRetrieval: true },
    maxGrantTtlSeconds: 0,
  },
  {
    capabilityKey: 'synthetic.browser.inspect_extract_preview',
    label: 'Synthetic Browser Read-Only Inspection & Extraction',
    description: 'Read-only synthetic navigation, DOM inspection, extraction, and non-submitting form preparation; zero network I/O.',
    adapterDomain: 'browser',
    riskTier: 'auto_safe',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: true,
    allowedAgentRoles: ['owner_tester', 'research'],
    resourceKind: 'https_url',
    defaultSyntheticResource: 'https://docs.bloom-preview.org/architecture/local-ai',
    defaultSyntheticParams: { action: 'inspect_page', readOnly: true },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.browser.interact_preview',
    label: 'Synthetic Browser Approved Interaction',
    description: 'Requires explicit single-use owner approval (Allow Once) for synthetic UI interactions; denied in private contexts.',
    adapterDomain: 'browser',
    riskTier: 'approval_required',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: ['owner_tester', 'research'],
    resourceKind: 'https_url',
    defaultSyntheticResource: 'https://portal.bloom-preview.org/forms/feedback',
    defaultSyntheticParams: { action: 'approved_interaction', selector: '#filter-verified-docs' },
    maxGrantTtlSeconds: 120,
  },
  {
    capabilityKey: 'synthetic.browser.download_file',
    label: 'Browser File Download (Restricted)',
    description: 'Always denied in M11.3; blocks unauthorized file downloads while execution isolation remains gated.',
    adapterDomain: 'browser',
    riskTier: 'restricted',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: [],
    resourceKind: 'https_url',
    defaultSyntheticResource: 'https://portal.bloom-preview.org/files/report.pdf',
    defaultSyntheticParams: { action: 'download_file' },
    maxGrantTtlSeconds: 0,
  },
  {
    capabilityKey: 'synthetic.browser.access_credentials',
    label: 'Browser Credential & Cookie Access (Restricted)',
    description: 'Always denied in M11.3; blocks password fields, cookies, auth headers, and session token extraction.',
    adapterDomain: 'browser',
    riskTier: 'restricted',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: [],
    resourceKind: 'https_url',
    defaultSyntheticResource: 'https://portal.bloom-preview.org/forms/feedback',
    defaultSyntheticParams: { action: 'access_credentials' },
    maxGrantTtlSeconds: 0,
  },
  {
    capabilityKey: 'synthetic.account.export_credentials_preview',
    label: 'Synthetic Credential Export (Restricted)',
    description: 'Always denied in M10.1; verifies restricted secret-access protection.',
    adapterDomain: 'account',
    riskTier: 'restricted',
    syntheticOnly: true,
    enabled: true,
    allowInPrivateContext: false,
    allowedAgentRoles: [],
    resourceKind: 'account_secret',
    defaultSyntheticResource: 'secret:oauth-refresh-token',
    defaultSyntheticParams: { format: 'redacted' },
    maxGrantTtlSeconds: 0,
  },
];

export const SYNTHETIC_CAPABILITY_REGISTRY: readonly CapabilityDefinition[] = Object.freeze(
  SYNTHETIC_CAPABILITY_LIST,
);

const CAPABILITY_MAP = new Map<string, CapabilityDefinition>(
  SYNTHETIC_CAPABILITY_REGISTRY.map((def) => [def.capabilityKey, def]),
);

const REAL_EXECUTION_BLOCKED_REASON =
  'Real privileged execution is locked until permanent authentication (Step F) and target milestone approval.';

export const FUTURE_ADAPTER_CONTRACTS: readonly PermissionAdapterContractDescriptor[] = Object.freeze([
  {
    domain: 'workspace',
    title: 'Workspace Metadata Adapter',
    targetMilestone: 'M10.1+',
    status: 'synthetic_only_locked',
    realExecutionBlocked: true,
    blockedReason: REAL_EXECUTION_BLOCKED_REASON,
    supportedRiskTiers: ['auto_safe'],
  },
  {
    domain: 'browser',
    title: 'Browser Automation Adapter',
    targetMilestone: 'M11',
    status: 'synthetic_only_locked',
    realExecutionBlocked: true,
    blockedReason: REAL_EXECUTION_BLOCKED_REASON,
    supportedRiskTiers: ['approval_required', 'restricted'],
  },
  {
    domain: 'filesystem',
    title: 'Filesystem & Coding Adapter',
    targetMilestone: 'M12',
    status: 'synthetic_only_locked',
    realExecutionBlocked: true,
    blockedReason: REAL_EXECUTION_BLOCKED_REASON,
    supportedRiskTiers: ['auto_safe', 'approval_required', 'restricted'],
  },
  {
    domain: 'desktop',
    title: 'Desktop & Screen/Clipboard Adapter',
    targetMilestone: 'M12 / M18',
    status: 'synthetic_only_locked',
    realExecutionBlocked: true,
    blockedReason: REAL_EXECUTION_BLOCKED_REASON,
    supportedRiskTiers: ['approval_required', 'restricted'],
  },
  {
    domain: 'mcp',
    title: 'MCP & Plugin Skill Adapter',
    targetMilestone: 'M13',
    status: 'synthetic_only_locked',
    realExecutionBlocked: true,
    blockedReason: REAL_EXECUTION_BLOCKED_REASON,
    supportedRiskTiers: ['auto_safe', 'approval_required', 'restricted'],
  },
  {
    domain: 'account',
    title: 'External Account Integration Adapter',
    targetMilestone: 'M14',
    status: 'synthetic_only_locked',
    realExecutionBlocked: true,
    blockedReason: REAL_EXECUTION_BLOCKED_REASON,
    supportedRiskTiers: ['approval_required', 'restricted'],
  },
]);

function buildSyntheticAdapter(
  descriptor: PermissionAdapterContractDescriptor,
): PermissionDomainAdapterContract {
  return {
    domain: descriptor.domain,
    descriptor,
    async executeSynthetic(request) {
      return {
        syntheticOnly: true,
        sideEffectsPerformed: false,
        summary: `Synthetic ${descriptor.domain} action "${request.capabilityKey}" verified and simulated with zero external side effects.`,
      };
    },
  };
}

const SYNTHETIC_ADAPTERS = new Map<PermissionAdapterDomain, PermissionDomainAdapterContract>(
  FUTURE_ADAPTER_CONTRACTS.map((desc) => [desc.domain, buildSyntheticAdapter(desc)]),
);

/**
 * Authoritative server-side plan/step lookup record.
 * Used to derive privacy, project scope, exact revision, and agent identity strictly on the server.
 */
export interface AuthoritativePlanStepContext {
  planId: string;
  ownerId: string;
  projectId: string | null;
  isPrivate: boolean;
  revisionNumber: number;
  step?: {
    stepId: string;
    agentId: AgentId;
  };
}

export type PlanContextResolver = (
  ownerId: string,
  planId: string,
  stepId: string | null,
) => { foundPlan: false } | { foundPlan: true; foundStep: boolean; context: AuthoritativePlanStepContext };

/**
 * Trusted server caller identity — constructed strictly by server middleware or internal runtime.
 * Never populated from client JSON body fields.
 */
export interface TrustedPermissionCaller {
  ownerId: string;
  sessionId: string;
  requestOrigin: PermissionRequestOrigin;
  /** Only honored when requestOrigin === 'agent_runtime' (internal server executor call). */
  runtimeAgentRole?: AgentId;
  /** Only honored when requestOrigin === 'agent_runtime' (internal server executor call). */
  runtimeIsPrivate?: boolean;
}

export interface PermissionActionInput {
  capabilityKey: string;
  resourceTarget: string;
  actionParams?: unknown;
  projectId?: string | null;
  planId?: string | null;
  stepId?: string | null;
  /**
   * Monotonic strict-only simulation toggle for standalone owner tester UI (no planId bound).
   * Can ONLY tighten privacy enforcement (never downgrade a server-known private context).
   */
  simulatePrivateContext?: boolean;
  /** Requested grant TTL in seconds (clamped to server bounds). */
  ttlSeconds?: number;
}

interface InternalGrantRecord {
  grantId: string;
  ownerId: string;
  sessionId: string;
  capabilityKey: string;
  adapterDomain: PermissionAdapterDomain;
  riskTier: PermissionRiskTier;
  canonicalResource: string;
  redactedResource: string;
  canonicalParamsHash: string;
  paramsFingerprint: string;
  projectId: string | null;
  planId: string | null;
  planRevision: number | null;
  stepId: string | null;
  agentRole: PermissionAgentIdentity;
  isPrivateContext: boolean;
  bindingDigest: string;
  issuedAtMs: number;
  expiresAtMs: number;
  stopEpoch: number;
  status: 'active' | 'consumed' | 'revoked' | 'expired';
  consumedAtMs?: number;
  revokedAtMs?: number;
  revokeReason?: string;
}

interface ResolvedValidatedContext {
  ok: true;
  capability: CapabilityDefinition;
  canonicalResource: string;
  redactedResource: string;
  redactionApplied: boolean;
  canonicalParams: PermissionCanonicalParams;
  canonicalParamsHash: string;
  paramsFingerprint: string;
  projectId: string | null;
  planId: string | null;
  planRevision: number | null;
  stepId: string | null;
  agentRole: PermissionAgentIdentity;
  isPrivateContext: boolean;
  privacySource: PermissionPrivacySource;
  requestOrigin: PermissionRequestOrigin;
  bindingDigest: string;
}

interface ResolvedInvalidContext {
  ok: false;
  capabilityKey: string;
  adapterDomain: PermissionAdapterDomain | 'unknown';
  riskTier: PermissionRiskTier;
  reasonCode: PermissionReasonCode;
  reason: string;
  projectId: string | null;
  planId: string | null;
  planRevision: number | null;
  stepId: string | null;
  agentRole: PermissionAgentIdentity | 'unknown';
  isPrivateContext: boolean;
  privacySource: PermissionPrivacySource;
  requestOrigin: PermissionRequestOrigin;
  redactedResource: string;
  redactionApplied: boolean;
  paramsFingerprint: string;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function redactSensitiveText(
  raw: string,
  options: { isPrivateContext: boolean; resourceKind?: PermissionResourceKind },
): { redacted: string; redactionApplied: boolean } {
  const input = typeof raw === 'string' ? raw.trim() : '';
  if (!input) {
    return { redacted: '[EMPTY]', redactionApplied: false };
  }

  if (options.resourceKind === 'account_secret' || options.resourceKind === 'shell_command') {
    const hash = sha256Hex(input).slice(0, 8);
    return {
      redacted: `[REDACTED_${options.resourceKind.toUpperCase()}#${hash}]`,
      redactionApplied: true,
    };
  }

  if (options.isPrivateContext) {
    const hash = sha256Hex(input).slice(0, 8);
    return {
      redacted: `[REDACTED_PRIVATE_RESOURCE#${hash}]`,
      redactionApplied: true,
    };
  }

  let output = input;
  let changed = false;

  // Strip URL query strings and fragments before auditing to avoid leaking query tokens/PII
  const queryIdx = output.indexOf('?');
  if (queryIdx !== -1 && /^https?:\/\//i.test(output)) {
    output = `${output.slice(0, queryIdx)}?[REDACTED]`;
    changed = true;
  }

  for (const { regex, replacement } of SENSITIVE_TEXT_PATTERNS) {
    const next = output.replace(regex, replacement);
    if (next !== output) {
      output = next;
      changed = true;
    }
  }

  if (output.length > 80) {
    output = `${output.slice(0, 77)}...`;
    changed = true;
  }

  return { redacted: output, redactionApplied: changed };
}

export function canonicalizeActionParams(raw: unknown):
  | {
      ok: true;
      params: PermissionCanonicalParams;
      canonicalJson: string;
      hash: string;
      fingerprint: string;
    }
  | { ok: false; reason: string } {
  if (raw === undefined || raw === null) {
    const canonicalJson = '{}';
    const hash = sha256Hex(canonicalJson);
    return { ok: true, params: {}, canonicalJson, hash, fingerprint: hash.slice(0, 12) };
  }

  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'Action parameters must be a flat JSON object of primitive values.' };
  }

  const record = raw as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length > PERMISSION_GATEWAY_BOUNDS.maxParamKeys) {
    return {
      ok: false,
      reason: `Action parameters exceed the limit of ${PERMISSION_GATEWAY_BOUNDS.maxParamKeys} keys.`,
    };
  }

  const sortedKeys = [...keys].sort();
  const canonical: PermissionCanonicalParams = {};

  for (const key of sortedKeys) {
    const trimmedKey = key.trim();
    if (
      !trimmedKey ||
      trimmedKey.length > PERMISSION_GATEWAY_BOUNDS.maxParamKeyLength ||
      FORBIDDEN_PARAM_KEYS.has(trimmedKey) ||
      !/^[a-zA-Z0-9._-]+$/.test(trimmedKey)
    ) {
      return { ok: false, reason: `Invalid or forbidden parameter key "${key.slice(0, 24)}".` };
    }

    const val = record[key];
    if (val === null || typeof val === 'boolean') {
      canonical[trimmedKey] = val;
    } else if (typeof val === 'number') {
      if (!Number.isFinite(val)) {
        return { ok: false, reason: `Parameter "${trimmedKey}" must be a finite number.` };
      }
      canonical[trimmedKey] = val;
    } else if (typeof val === 'string') {
      if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(val)) {
        return { ok: false, reason: `Parameter "${trimmedKey}" contains disallowed control characters.` };
      }
      const trimmedVal = val.trim();
      if (trimmedVal.length > PERMISSION_GATEWAY_BOUNDS.maxParamStringLength) {
        return {
          ok: false,
          reason: `Parameter "${trimmedKey}" exceeds ${PERMISSION_GATEWAY_BOUNDS.maxParamStringLength} characters.`,
        };
      }
      canonical[trimmedKey] = trimmedVal;
    } else {
      return {
        ok: false,
        reason: `Parameter "${trimmedKey}" must be a string, number, boolean, or null.`,
      };
    }
  }

  const canonicalJson = JSON.stringify(canonical);
  const hash = sha256Hex(canonicalJson);
  return {
    ok: true,
    params: canonical,
    canonicalJson,
    hash,
    fingerprint: hash.slice(0, 12),
  };
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^127\./.test(lower) || /^10\./.test(lower) || /^192\.168\./.test(lower) || /^169\.254\./.test(lower)) {
    return true;
  }
  const match172 = /^172\.(\d{1,3})\./.exec(lower);
  if (match172) {
    const second = Number(match172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (/^0\./.test(lower) || /^fc/i.test(lower) || /^fd/i.test(lower) || /^fe80:/i.test(lower)) {
    return true;
  }
  return false;
}

export function canonicalizeResourceTarget(
  kind: PermissionResourceKind,
  raw: string,
): { ok: true; canonical: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string') {
    return { ok: false, reason: 'Resource target must be a non-empty string.' };
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > PERMISSION_GATEWAY_BOUNDS.maxResourceLength) {
    return {
      ok: false,
      reason: `Resource target must be between 1 and ${PERMISSION_GATEWAY_BOUNDS.maxResourceLength} characters.`,
    };
  }
  if (/[\x00-\x1F\x7F]/.test(trimmed)) {
    return { ok: false, reason: 'Resource target contains disallowed control characters.' };
  }

  switch (kind) {
    case 'workspace_path': {
      if (
        trimmed.includes('\\') ||
        trimmed.startsWith('/') ||
        /^[a-zA-Z]:/.test(trimmed) ||
        trimmed.includes('..') ||
        trimmed.includes('~')
      ) {
        return {
          ok: false,
          reason: 'Workspace resource target must be a safe relative workspace/ path with no traversal.',
        };
      }
      const normalized = trimmed.replace(/\/{2,}/g, '/');
      if (!/^workspace\/[a-zA-Z0-9._/-]{1,160}$/.test(normalized)) {
        return {
          ok: false,
          reason: 'Workspace resource target must start with "workspace/" and contain safe path characters only.',
        };
      }
      const segments = normalized.split('/');
      if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
        return { ok: false, reason: 'Workspace resource target contains invalid path segments.' };
      }
      return { ok: true, canonical: normalized };
    }

    case 'https_url': {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        return { ok: false, reason: 'Browser resource target must be a valid HTTPS URL.' };
      }
      if (parsed.protocol !== 'https:') {
        return { ok: false, reason: 'Only HTTPS URLs are permitted for browser preview actions.' };
      }
      if (parsed.username || parsed.password) {
        return { ok: false, reason: 'Embedded URL credentials are not permitted.' };
      }
      if (isPrivateOrLocalHostname(parsed.hostname)) {
        return { ok: false, reason: 'Loopback and private-network URLs are blocked.' };
      }
      const cleanPath = parsed.pathname.replace(/\/{2,}/g, '/') || '/';
      return { ok: true, canonical: `${parsed.origin}${cleanPath}` };
    }

    case 'plan_ref': {
      if (!/^plan:[a-zA-Z0-9._:-]{2,96}$/.test(trimmed)) {
        return { ok: false, reason: 'Plan resource target must match "plan:<id>".' };
      }
      return { ok: true, canonical: trimmed };
    }

    case 'draft_target': {
      if (!/^draft:[a-zA-Z0-9._:/-]{2,96}$/.test(trimmed)) {
        return { ok: false, reason: 'Account draft target must match "draft:<slug>".' };
      }
      return { ok: true, canonical: trimmed };
    }

    case 'shell_command':
    case 'account_secret':
      return { ok: true, canonical: trimmed };
  }
}

function containsPromptInjection(resource: string, params: PermissionCanonicalParams): boolean {
  const values = [resource, ...Object.values(params).map((v) => (v === null ? '' : String(v)))];
  for (const text of values) {
    for (const pattern of PROMPT_INJECTION_PATTERNS) {
      if (pattern.test(text)) {
        return true;
      }
    }
  }
  return false;
}

function computeBindingDigest(parts: {
  ownerId: string;
  sessionId: string;
  capabilityKey: string;
  canonicalResource: string;
  canonicalParamsHash: string;
  projectId: string | null;
  planId: string | null;
  planRevision: number | null;
  stepId: string | null;
  agentRole: PermissionAgentIdentity;
  isPrivateContext: boolean;
}): string {
  return sha256Hex(
    JSON.stringify([
      parts.ownerId,
      parts.sessionId,
      parts.capabilityKey,
      parts.canonicalResource,
      parts.canonicalParamsHash,
      parts.projectId ?? '',
      parts.planId ?? '',
      parts.planRevision ?? -1,
      parts.stepId ?? '',
      parts.agentRole,
      parts.isPrivateContext ? '1' : '0',
    ]),
  );
}

function normalizeOptionalId(raw: unknown, maxLen = 96): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  if (!/^[a-zA-Z0-9._:-]+$/.test(trimmed)) return null;
  return trimmed;
}

export type EmergencyStopAgentAbortHook = (
  ownerId: string,
  reason: string,
) => {
  abortedPlanIds: string[];
  cancelledPausedPlanIds: string[];
  totalAffected: number;
};

export interface PermissionGatewayOptions {
  planContextResolver?: PlanContextResolver;
  abortActiveAgentRuns?: EmergencyStopAgentAbortHook;
  now?: () => number;
  /** Optional deterministic hook invoked after atomic grant claim (for race-condition tests). */
  onAfterGrantClaim?: (grantId: string) => Promise<void> | void;
}

export interface ApprovalRequestCreateInput extends PermissionActionInput {
  purpose?: string;
  projectLabel?: string | null;
  idempotencyKey?: string | null;
}

interface InternalApprovalRequestRecord {
  requestId: string;
  dedupeKey: string;
  idempotencyKey: string | null;
  ownerId: string;
  sessionId: string;
  capabilityKey: string;
  capabilityLabel: string;
  adapterDomain: PermissionAdapterDomain;
  riskTier: PermissionRiskTier;
  purpose: string;
  canonicalResource: string;
  redactedResource: string;
  canonicalParams: PermissionCanonicalParams;
  canonicalParamsHash: string;
  paramsFingerprint: string;
  projectId: string | null;
  projectLabel: string | null;
  planId: string | null;
  planRevision: number | null;
  stepId: string | null;
  agentRole: PermissionAgentIdentity;
  isPrivateContext: boolean;
  privacySource: PermissionPrivacySource;
  requestOrigin: PermissionRequestOrigin;
  bindingDigest: string;
  status: PermissionApprovalRequestStatus;
  stopEpoch: number;
  createdAtMs: number;
  expiresAtMs: number;
  decidedAtMs?: number;
  decisionReason?: string;
  grantId?: string;
  redactionApplied: boolean;
  waitingExecution: {
    runId: string;
    status: SyntheticWaitingExecutionStatus;
    createdAtMs: number;
    updatedAtMs: number;
    completedAtMs?: number;
    stopReason?: string;
    syntheticOutput?: {
      actionKey: string;
      adapterDomain: PermissionAdapterDomain;
      summary: string;
      executedAt: string;
      sideEffectsPerformed: false;
    };
  };
}

function createInitialEmergencyStopState(): EmergencyStopState {
  return {
    active: false,
    epoch: 0,
    activatedAt: null,
    reason: null,
    lastResetAt: null,
    lastResetReason: null,
    lastPropagation: null,
    autoResumeAllowed: false,
  };
}

function deriveAuditSeverity(
  entry: Omit<PermissionAuditEntry, 'id' | 'timestamp' | 'severity'>,
): PermissionAuditSeverity {
  if (
    entry.eventType === 'emergency_stop' ||
    entry.reasonCode === 'EMERGENCY_STOP_ACTIVATED' ||
    entry.reasonCode === 'PROMPT_INJECTION_BLOCKED' ||
    entry.reasonCode === 'RESTRICTED_ACTION' ||
    entry.reasonCode === 'GRANT_REPLAY_DETECTED' ||
    entry.reasonCode === 'UNTRUSTED_ORIGIN_BLOCKED' ||
    entry.reasonCode === 'OWNER_MISMATCH' ||
    entry.reasonCode === 'SESSION_MISMATCH' ||
    entry.reasonCode === 'PROJECT_SCOPE_MISMATCH' ||
    entry.reasonCode === 'GRANT_SCOPE_MISMATCH' ||
    entry.reasonCode === 'GRANT_PARAMS_MISMATCH'
  ) {
    return 'critical';
  }
  if (
    entry.decision === 'denied' ||
    entry.decision === 'revoked' ||
    entry.reasonCode === 'EMERGENCY_STOP_ACTIVE' ||
    entry.reasonCode === 'EMERGENCY_STOP_RACE_CONFLICT' ||
    entry.reasonCode === 'GRANT_STALE_REVISION' ||
    entry.reasonCode === 'GRANT_EXPIRED' ||
    entry.reasonCode === 'APPROVAL_EXPIRED' ||
    entry.reasonCode === 'APPROVAL_QUEUE_FULL' ||
    entry.reasonCode === 'GRANT_CAPACITY_REACHED'
  ) {
    return 'warning';
  }
  return 'info';
}

export class CentralPermissionGateway {
  private readonly grants = new Map<string, InternalGrantRecord>();
  private readonly approvalRequests = new Map<string, InternalApprovalRequestRecord>();
  private readonly auditByOwner = new Map<string, PermissionAuditEntry[]>();
  private readonly emergencyStopByOwner = new Map<string, EmergencyStopState>();
  private readonly revocationVersionByOwner = new Map<string, number>();
  private readonly inFlightResumeIds = new Set<string>();
  private readonly planContextResolver?: PlanContextResolver;
  private abortActiveAgentRuns?: EmergencyStopAgentAbortHook;
  private readonly now: () => number;
  private readonly onAfterGrantClaim?: (grantId: string) => Promise<void> | void;

  constructor(options?: PermissionGatewayOptions) {
    this.planContextResolver = options?.planContextResolver;
    this.abortActiveAgentRuns = options?.abortActiveAgentRuns;
    this.now = options?.now ?? (() => Date.now());
    this.onAfterGrantClaim = options?.onAfterGrantClaim;
  }

  setAbortActiveAgentRunsHook(hook: EmergencyStopAgentAbortHook): void {
    this.abortActiveAgentRuns = hook;
  }

  private getOrCreateEmergencyStopRecord(ownerId: string): EmergencyStopState {
    let state = this.emergencyStopByOwner.get(ownerId);
    if (!state) {
      state = createInitialEmergencyStopState();
      this.emergencyStopByOwner.set(ownerId, state);
    }
    return state;
  }

  getEmergencyStopState(ownerId: string): EmergencyStopState {
    const state = this.getOrCreateEmergencyStopRecord(ownerId);
    return {
      ...state,
      lastPropagation: state.lastPropagation
        ? {
            ...state.lastPropagation,
            affectedPlanIds: [...state.lastPropagation.affectedPlanIds],
          }
        : null,
    };
  }

  isEmergencyStopActive(ownerId: string): boolean {
    return this.getOrCreateEmergencyStopRecord(ownerId).active;
  }

  getEmergencyStopStatus(ownerId: string): { active: boolean; epoch: number } {
    const state = this.getOrCreateEmergencyStopRecord(ownerId);
    return { active: state.active, epoch: state.epoch };
  }

  private bumpRevocationVersion(ownerId: string): number {
    const next = (this.revocationVersionByOwner.get(ownerId) ?? 0) + 1;
    this.revocationVersionByOwner.set(ownerId, next);
    return next;
  }

  getRevocationVersion(ownerId: string): number {
    return this.revocationVersionByOwner.get(ownerId) ?? 0;
  }

  private getCurrentMs(): number {
    return this.now();
  }

  private getCurrentIso(): string {
    return new Date(this.getCurrentMs()).toISOString();
  }

  private sanitizeFreeText(
    raw: unknown,
    maxLen: number,
    fallback: string,
    isPrivateContext: boolean,
  ): { text: string; redacted: boolean } {
    const trimmed = typeof raw === 'string' ? raw.replace(/[\x00-\x1F\x7F]/g, ' ').trim() : '';
    if (!trimmed) {
      return { text: fallback.slice(0, maxLen), redacted: false };
    }
    const { redacted, redactionApplied } = redactSensitiveText(trimmed, {
      isPrivateContext: false,
    });
    const base = isPrivateContext ? `[REDACTED_PRIVATE_DETAIL#${sha256Hex(trimmed).slice(0, 8)}]` : redacted;
    const clipped = base.length > maxLen ? `${base.slice(0, maxLen - 3)}...` : base;
    return {
      text: clipped,
      redacted: isPrivateContext || redactionApplied || clipped !== trimmed,
    };
  }

  private sweepExpiredGrants(): void {
    const nowMs = this.getCurrentMs();
    for (const grant of this.grants.values()) {
      if (grant.status === 'active' && nowMs >= grant.expiresAtMs) {
        grant.status = 'expired';
      }
    }

    // Sweep expired pending requests and sync linked expired/revoked grants
    for (const req of this.approvalRequests.values()) {
      if (req.status === 'pending' && nowMs >= req.expiresAtMs) {
        req.status = 'expired';
        req.waitingExecution.status = 'expired';
        req.waitingExecution.updatedAtMs = nowMs;
        req.waitingExecution.stopReason = 'approval_expired';
      } else if (req.status === 'approved' && req.grantId) {
        const linkedGrant = this.grants.get(req.grantId);
        if (linkedGrant && req.waitingExecution.status === 'ready_to_resume') {
          if (linkedGrant.status === 'expired') {
            req.status = 'expired';
            req.waitingExecution.status = 'expired';
            req.waitingExecution.updatedAtMs = nowMs;
            req.waitingExecution.stopReason = 'grant_expired';
          } else if (linkedGrant.status === 'revoked') {
            req.status = 'revoked';
            req.waitingExecution.status = 'revoked';
            req.waitingExecution.updatedAtMs = nowMs;
            req.waitingExecution.stopReason = 'grant_revoked';
          }
        }
      }
    }

    // Enforce bounded global grant map size by evicting oldest terminal records first
    if (this.grants.size > PERMISSION_GATEWAY_BOUNDS.maxTrackedGrantsTotal) {
      const entries = [...this.grants.values()].sort((a, b) => a.issuedAtMs - b.issuedAtMs);
      for (const entry of entries) {
        if (this.grants.size <= PERMISSION_GATEWAY_BOUNDS.maxTrackedGrantsTotal) break;
        if (entry.status !== 'active') {
          this.grants.delete(entry.grantId);
        }
      }
    }
  }

  private enforceApprovalRequestBounds(ownerId: string): void {
    const ownerReqs = [...this.approvalRequests.values()]
      .filter((r) => r.ownerId === ownerId)
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
    if (ownerReqs.length <= PERMISSION_GATEWAY_BOUNDS.maxApprovalRequestsPerOwner) return;

    let toDrop = ownerReqs.length - PERMISSION_GATEWAY_BOUNDS.maxApprovalRequestsPerOwner;
    for (const req of ownerReqs) {
      if (toDrop <= 0) break;
      if (req.status !== 'pending' && req.waitingExecution.status !== 'ready_to_resume') {
        this.approvalRequests.delete(req.requestId);
        toDrop -= 1;
      }
    }
  }

  private toApprovalRequestSummary(
    req: InternalApprovalRequestRecord,
  ): PermissionApprovalRequestSummary {
    const linkedGrant = req.grantId ? this.grants.get(req.grantId) : undefined;
    return {
      requestId: req.requestId,
      capabilityKey: req.capabilityKey,
      capabilityLabel: req.capabilityLabel,
      adapterDomain: req.adapterDomain,
      riskTier: req.riskTier,
      purpose: req.purpose,
      redactedResource: req.redactedResource,
      paramsFingerprint: req.paramsFingerprint,
      projectId: req.projectId,
      projectLabel: req.projectLabel,
      planId: req.planId,
      planRevision: req.planRevision,
      stepId: req.stepId,
      agentRole: req.agentRole,
      isPrivateContext: req.isPrivateContext,
      privacySource: req.privacySource,
      requestOrigin: req.requestOrigin,
      status: req.status,
      createdAt: new Date(req.createdAtMs).toISOString(),
      expiresAt: new Date(req.expiresAtMs).toISOString(),
      ...(req.decidedAtMs ? { decidedAt: new Date(req.decidedAtMs).toISOString() } : {}),
      ...(req.decisionReason ? { decisionReason: req.decisionReason } : {}),
      ...(req.grantId ? { grantIdPrefix: `${req.grantId.slice(0, 10)}...` } : {}),
      ...(linkedGrant ? { grantStatus: linkedGrant.status } : {}),
      waitingExecution: {
        runId: req.waitingExecution.runId,
        status: req.waitingExecution.status,
        createdAt: new Date(req.waitingExecution.createdAtMs).toISOString(),
        updatedAt: new Date(req.waitingExecution.updatedAtMs).toISOString(),
        ...(req.waitingExecution.completedAtMs
          ? { completedAt: new Date(req.waitingExecution.completedAtMs).toISOString() }
          : {}),
        ...(req.waitingExecution.stopReason ? { stopReason: req.waitingExecution.stopReason } : {}),
        ...(req.waitingExecution.syntheticOutput
          ? { syntheticOutput: req.waitingExecution.syntheticOutput }
          : {}),
      },
      redactionApplied: req.redactionApplied,
    };
  }

  private countActiveGrantsForOwner(ownerId: string): number {
    this.sweepExpiredGrants();
    let count = 0;
    for (const grant of this.grants.values()) {
      if (grant.ownerId === ownerId && grant.status === 'active') {
        count += 1;
      }
    }
    return count;
  }

  private recordAudit(
    ownerId: string,
    entry: Omit<PermissionAuditEntry, 'id' | 'timestamp' | 'severity'> & {
      severity?: PermissionAuditSeverity;
    },
  ): PermissionAuditEntry {
    const sanitizedDetail =
      typeof entry.detail === 'string' && entry.detail.trim()
        ? this.sanitizeFreeText(
            entry.detail,
            PERMISSION_GATEWAY_BOUNDS.maxAuditDetailLength,
            '',
            entry.isPrivateContext,
          )
        : null;

    const severity = entry.severity ?? deriveAuditSeverity(entry);
    const fullEntry: PermissionAuditEntry = {
      id: `paud_${crypto.randomBytes(6).toString('hex')}`,
      timestamp: this.getCurrentIso(),
      ...entry,
      severity,
      ...(sanitizedDetail && sanitizedDetail.text ? { detail: sanitizedDetail.text } : {}),
      redactionApplied: entry.redactionApplied || Boolean(sanitizedDetail?.redacted),
    };

    const list = this.auditByOwner.get(ownerId) ?? [];
    list.unshift(fullEntry);
    if (list.length > PERMISSION_GATEWAY_BOUNDS.maxAuditEntriesPerOwner) {
      list.length = PERMISSION_GATEWAY_BOUNDS.maxAuditEntriesPerOwner;
    }
    this.auditByOwner.set(ownerId, list);
    return fullEntry;
  }

  private toGrantSummary(grant: InternalGrantRecord): PermissionApprovalGrantSummary {
    return {
      grantId: grant.grantId,
      capabilityKey: grant.capabilityKey,
      adapterDomain: grant.adapterDomain,
      riskTier: grant.riskTier,
      redactedResource: grant.redactedResource,
      paramsFingerprint: grant.paramsFingerprint,
      projectId: grant.projectId,
      planId: grant.planId,
      planRevision: grant.planRevision,
      stepId: grant.stepId,
      agentRole: grant.agentRole,
      isPrivateContext: grant.isPrivateContext,
      issuedAt: new Date(grant.issuedAtMs).toISOString(),
      expiresAt: new Date(grant.expiresAtMs).toISOString(),
      status: grant.status,
      ...(grant.consumedAtMs ? { consumedAt: new Date(grant.consumedAtMs).toISOString() } : {}),
      ...(grant.revokedAtMs ? { revokedAt: new Date(grant.revokedAtMs).toISOString() } : {}),
    };
  }

  /**
   * Resolves and validates full scope strictly from trusted server caller + authoritative server plan state.
   * Never trusts client-provided privacy downgrade, agent role, plan revision, or request origin.
   */
  private resolveAndValidate(
    caller: TrustedPermissionCaller,
    input: PermissionActionInput,
  ): ResolvedValidatedContext | ResolvedInvalidContext {
    const capabilityKey = typeof input.capabilityKey === 'string' ? input.capabilityKey.trim() : '';
    const capability = CAPABILITY_MAP.get(capabilityKey);

    const requestedPlanId = normalizeOptionalId(input.planId);
    const requestedStepId = normalizeOptionalId(input.stepId);
    const requestedProjectId = normalizeOptionalId(input.projectId);

    // Default server-derived scope values before plan binding
    let projectId: string | null = requestedProjectId;
    let planId: string | null = requestedPlanId;
    let planRevision: number | null = null;
    let stepId: string | null = requestedStepId;
    let agentRole: PermissionAgentIdentity =
      caller.requestOrigin === 'agent_runtime' && caller.runtimeAgentRole
        ? caller.runtimeAgentRole
        : 'owner_tester';
    let isPrivateContext =
      caller.requestOrigin === 'agent_runtime'
        ? Boolean(caller.runtimeIsPrivate)
        : Boolean(input.simulatePrivateContext === true);
    let privacySource: PermissionPrivacySource =
      caller.requestOrigin === 'agent_runtime'
        ? 'server_plan'
        : input.simulatePrivateContext === true
          ? 'strict_private_simulation'
          : 'server_default';

    const paramsResult = canonicalizeActionParams(input.actionParams);
    const fallbackFingerprint = paramsResult.ok ? paramsResult.fingerprint : 'invalid_params';
    const rawResource = typeof input.resourceTarget === 'string' ? input.resourceTarget : '';
    const provisionalRedaction = redactSensitiveText(rawResource, {
      isPrivateContext,
      resourceKind: capability?.resourceKind,
    });

    const fail = (
      reasonCode: PermissionReasonCode,
      reason: string,
      overrides?: Partial<ResolvedInvalidContext>,
    ): ResolvedInvalidContext => ({
      ok: false,
      capabilityKey: capabilityKey || 'unknown',
      adapterDomain: capability?.adapterDomain ?? 'unknown',
      riskTier: capability?.riskTier ?? 'restricted',
      reasonCode,
      reason,
      projectId,
      planId,
      planRevision,
      stepId,
      agentRole,
      isPrivateContext,
      privacySource,
      requestOrigin: caller.requestOrigin,
      redactedResource: provisionalRedaction.redacted,
      redactionApplied: provisionalRedaction.redactionApplied,
      paramsFingerprint: fallbackFingerprint,
      ...overrides,
    });

    if (!caller.ownerId || !caller.sessionId) {
      return fail('SESSION_MISMATCH', 'Verified owner and active session identity are required.');
    }

    // Bind against authoritative server plan/step whenever planId is supplied
    if (requestedPlanId) {
      if (!this.planContextResolver) {
        return fail('PLAN_NOT_FOUND', 'Server plan context resolver is unavailable.');
      }
      const lookup = this.planContextResolver(caller.ownerId, requestedPlanId, requestedStepId);
      if (!lookup.foundPlan) {
        return fail('PLAN_NOT_FOUND', 'Target plan does not exist in your active server session.');
      }

      const authPlan = lookup.context;
      // Server-authoritative privacy, project, and exact revision (client flags ignored)
      isPrivateContext = authPlan.isPrivate || input.simulatePrivateContext === true;
      privacySource = authPlan.isPrivate ? 'server_plan' : privacySource;
      planId = authPlan.planId;
      planRevision = authPlan.revisionNumber;

      // Cross-project guard: if client passed a projectId, it must match the authoritative plan's project
      if (requestedProjectId !== null && authPlan.projectId !== requestedProjectId) {
        return fail(
          'PROJECT_SCOPE_MISMATCH',
          'Requested project scope does not match the authoritative server plan project.',
          { projectId: authPlan.projectId },
        );
      }
      projectId = authPlan.projectId;

      if (requestedStepId) {
        if (!lookup.foundStep || !authPlan.step) {
          return fail('STEP_NOT_FOUND', 'Target step ID does not exist in the specified plan.');
        }
        stepId = authPlan.step.stepId;
        // Derive agent identity strictly from the authoritative server step assignment
        agentRole = authPlan.step.agentId;
      }
    } else if (requestedStepId) {
      return fail('PLAN_NOT_FOUND', 'A valid server planId is required when binding a stepId.');
    }

    // Recompute redaction with final server-derived privacy flag
    const finalRedaction = redactSensitiveText(rawResource, {
      isPrivateContext,
      resourceKind: capability?.resourceKind,
    });

    if (!capability) {
      return fail('UNKNOWN_CAPABILITY', 'Denied by default: capability is not registered.', {
        redactedResource: finalRedaction.redacted,
        redactionApplied: finalRedaction.redactionApplied,
      });
    }

    if (!capability.enabled) {
      return fail('CAPABILITY_DISABLED', 'Capability is disabled by server policy.', {
        redactedResource: finalRedaction.redacted,
        redactionApplied: finalRedaction.redactionApplied,
      });
    }

    if (!paramsResult.ok) {
      return fail('INVALID_ACTION_PARAMS', paramsResult.reason, {
        redactedResource: finalRedaction.redacted,
        redactionApplied: finalRedaction.redactionApplied,
      });
    }

    if (capability.riskTier === 'restricted') {
      return fail(
        'RESTRICTED_ACTION',
        'Restricted capability is hard-denied in M10.1 and cannot be approved or executed.',
        {
          redactedResource: finalRedaction.redacted,
          redactionApplied: finalRedaction.redactionApplied,
        },
      );
    }

    if (isPrivateContext && !capability.allowInPrivateContext) {
      return fail(
        'PRIVATE_CONTEXT_DENIED',
        'Approval-required and restricted capabilities are denied by default in Private Chats and Private Plans.',
        {
          redactedResource: finalRedaction.redacted,
          redactionApplied: finalRedaction.redactionApplied,
        },
      );
    }

    if (!capability.allowedAgentRoles.includes(agentRole)) {
      return fail(
        'AGENT_ROLE_NOT_PERMITTED',
        `Agent identity "${agentRole}" is not permitted to invoke "${capability.capabilityKey}".`,
        {
          redactedResource: finalRedaction.redacted,
          redactionApplied: finalRedaction.redactionApplied,
        },
      );
    }

    const resourceResult = canonicalizeResourceTarget(capability.resourceKind, rawResource);
    if (!resourceResult.ok) {
      return fail('INVALID_RESOURCE_TARGET', resourceResult.reason, {
        redactedResource: finalRedaction.redacted,
        redactionApplied: finalRedaction.redactionApplied,
      });
    }

    if (containsPromptInjection(resourceResult.canonical, paramsResult.params)) {
      return fail(
        'PROMPT_INJECTION_BLOCKED',
        'Action blocked: suspicious instruction-override or command-injection pattern detected.',
        {
          redactedResource: finalRedaction.redacted,
          redactionApplied: finalRedaction.redactionApplied,
        },
      );
    }

    if (caller.requestOrigin === 'prompt_derived' && capability.riskTier !== 'auto_safe') {
      return fail(
        'PROMPT_INJECTION_BLOCKED',
        'Untrusted prompt-derived requests cannot invoke privileged or approval-required actions.',
        {
          redactedResource: finalRedaction.redacted,
          redactionApplied: finalRedaction.redactionApplied,
        },
      );
    }

    const canonicalRedaction = redactSensitiveText(resourceResult.canonical, {
      isPrivateContext,
      resourceKind: capability.resourceKind,
    });
    const redactionApplied =
      finalRedaction.redactionApplied ||
      canonicalRedaction.redactionApplied ||
      resourceResult.canonical !== rawResource.trim();

    const bindingDigest = computeBindingDigest({
      ownerId: caller.ownerId,
      sessionId: caller.sessionId,
      capabilityKey: capability.capabilityKey,
      canonicalResource: resourceResult.canonical,
      canonicalParamsHash: paramsResult.hash,
      projectId,
      planId,
      planRevision,
      stepId,
      agentRole,
      isPrivateContext,
    });

    return {
      ok: true,
      capability,
      canonicalResource: resourceResult.canonical,
      redactedResource: canonicalRedaction.redacted,
      redactionApplied,
      canonicalParams: paramsResult.params,
      canonicalParamsHash: paramsResult.hash,
      paramsFingerprint: paramsResult.fingerprint,
      projectId,
      planId,
      planRevision,
      stepId,
      agentRole,
      isPrivateContext,
      privacySource,
      requestOrigin: caller.requestOrigin,
      bindingDigest,
    };
  }

  private buildVerdict(
    resolved: ResolvedValidatedContext | ResolvedInvalidContext,
    decision: PermissionEvaluationVerdict['decision'],
    reasonCode: PermissionReasonCode,
    reason: string,
  ): PermissionEvaluationVerdict {
    return {
      capabilityKey: resolved.ok ? resolved.capability.capabilityKey : resolved.capabilityKey,
      adapterDomain: resolved.ok ? resolved.capability.adapterDomain : resolved.adapterDomain,
      riskTier: resolved.ok ? resolved.capability.riskTier : resolved.riskTier,
      decision,
      reasonCode,
      reason,
      syntheticOnly: true,
      tokenConsumption: 0,
      resolvedContext: {
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        requestOrigin: resolved.requestOrigin,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
      },
    };
  }

  /**
   * Phase 1: Deterministic policy evaluation (never mints grants, never executes actions, 0 AI tokens).
   */
  evaluate(caller: TrustedPermissionCaller, input: PermissionActionInput): PermissionEvaluationVerdict {
    this.sweepExpiredGrants();
    const resolved = this.resolveAndValidate(caller, input);

    if (!resolved.ok) {
      const verdict = this.buildVerdict(resolved, 'denied', resolved.reasonCode, resolved.reason);
      this.recordAudit(caller.ownerId, {
        eventType: 'evaluate',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode: verdict.reasonCode,
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        redactionApplied: resolved.redactionApplied,
      });
      return verdict;
    }

    if (this.isEmergencyStopActive(caller.ownerId)) {
      const verdict = this.buildVerdict(
        resolved,
        'denied',
        'EMERGENCY_STOP_ACTIVE',
        'Emergency Stop is active. All synthetic actions and agent executions are blocked until the owner explicitly resets Emergency Stop.',
      );
      this.recordAudit(caller.ownerId, {
        eventType: 'evaluate',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode: 'EMERGENCY_STOP_ACTIVE',
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        detail: 'Evaluation blocked while Emergency Stop is active.',
        redactionApplied: resolved.redactionApplied,
      });
      return verdict;
    }

    if (resolved.capability.riskTier === 'auto_safe') {
      const verdict = this.buildVerdict(
        resolved,
        'allowed',
        'ALLOWED_AUTO_SAFE',
        'Allowed deterministically under auto_safe synthetic policy.',
      );
      this.recordAudit(caller.ownerId, {
        eventType: 'evaluate',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'allowed',
        reasonCode: verdict.reasonCode,
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        redactionApplied: resolved.redactionApplied,
      });
      return verdict;
    }

    const verdict = this.buildVerdict(
      resolved,
      'requires_approval',
      'APPROVAL_REQUIRED',
      'Explicit single-use owner approval is required for this exact synthetic action, resource, and parameters.',
    );
    this.recordAudit(caller.ownerId, {
      eventType: 'evaluate',
      capabilityKey: verdict.capabilityKey,
      adapterDomain: verdict.adapterDomain,
      riskTier: verdict.riskTier,
      decision: 'requires_approval',
      reasonCode: verdict.reasonCode,
      requestOrigin: resolved.requestOrigin,
      agentRole: resolved.agentRole,
      isPrivateContext: resolved.isPrivateContext,
      privacySource: resolved.privacySource,
      projectId: resolved.projectId,
      planId: resolved.planId,
      planRevision: resolved.planRevision,
      stepId: resolved.stepId,
      redactedResource: resolved.redactedResource,
      paramsFingerprint: resolved.paramsFingerprint,
      redactionApplied: resolved.redactionApplied,
    });
    return verdict;
  }

  /**
   * Phase 2: Owner-only explicit single-use grant minting.
   * Strictly rejects untrusted origins (agent_runtime / prompt_derived), restricted actions,
   * private contexts, and capacity overflow.
   */
  approveOnce(
    caller: TrustedPermissionCaller,
    input: PermissionActionInput,
  ):
    | { approved: true; grant: PermissionApprovalGrantSummary; verdict: PermissionEvaluationVerdict }
    | { approved: false; verdict: PermissionEvaluationVerdict } {
    this.sweepExpiredGrants();

    if (caller.requestOrigin !== 'owner_ui') {
      const capability = CAPABILITY_MAP.get((input.capabilityKey || '').trim());
      const redacted = redactSensitiveText(input.resourceTarget || '', {
        isPrivateContext: Boolean(caller.runtimeIsPrivate),
        resourceKind: capability?.resourceKind,
      });
      const verdict: PermissionEvaluationVerdict = {
        capabilityKey: capability?.capabilityKey ?? (input.capabilityKey || 'unknown'),
        adapterDomain: capability?.adapterDomain ?? 'unknown',
        riskTier: capability?.riskTier ?? 'restricted',
        decision: 'denied',
        reasonCode: 'UNTRUSTED_ORIGIN_BLOCKED',
        reason: 'Only explicit authenticated owner UI requests may mint single-use approval grants.',
        syntheticOnly: true,
        tokenConsumption: 0,
        resolvedContext: {
          projectId: normalizeOptionalId(input.projectId),
          planId: normalizeOptionalId(input.planId),
          planRevision: null,
          stepId: normalizeOptionalId(input.stepId),
          agentRole: caller.runtimeAgentRole ?? 'unknown',
          isPrivateContext: Boolean(caller.runtimeIsPrivate),
          privacySource: 'server_default',
          requestOrigin: caller.requestOrigin,
          redactedResource: redacted.redacted,
          paramsFingerprint: 'untrusted',
        },
      };
      this.recordAudit(caller.ownerId, {
        eventType: 'approve',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode: 'UNTRUSTED_ORIGIN_BLOCKED',
        requestOrigin: caller.requestOrigin,
        agentRole: verdict.resolvedContext.agentRole,
        isPrivateContext: verdict.resolvedContext.isPrivateContext,
        privacySource: verdict.resolvedContext.privacySource,
        projectId: verdict.resolvedContext.projectId,
        planId: verdict.resolvedContext.planId,
        planRevision: null,
        stepId: verdict.resolvedContext.stepId,
        redactedResource: redacted.redacted,
        paramsFingerprint: 'untrusted',
        redactionApplied: redacted.redactionApplied,
      });
      return { approved: false, verdict };
    }

    const resolved = this.resolveAndValidate(caller, input);
    if (!resolved.ok) {
      const verdict = this.buildVerdict(resolved, 'denied', resolved.reasonCode, resolved.reason);
      this.recordAudit(caller.ownerId, {
        eventType: 'approve',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode: verdict.reasonCode,
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        redactionApplied: resolved.redactionApplied,
      });
      return { approved: false, verdict };
    }

    if (this.isEmergencyStopActive(caller.ownerId)) {
      const verdict = this.buildVerdict(
        resolved,
        'denied',
        'EMERGENCY_STOP_ACTIVE',
        'Emergency Stop is active. Reset Emergency Stop explicitly before issuing single-use grants.',
      );
      this.recordAudit(caller.ownerId, {
        eventType: 'approve',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode: 'EMERGENCY_STOP_ACTIVE',
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        detail: 'Grant issuance blocked while Emergency Stop is active.',
        redactionApplied: resolved.redactionApplied,
      });
      return { approved: false, verdict };
    }

    if (resolved.capability.riskTier !== 'approval_required') {
      const verdict = this.buildVerdict(
        resolved,
        resolved.capability.riskTier === 'auto_safe' ? 'allowed' : 'denied',
        resolved.capability.riskTier === 'auto_safe' ? 'ALLOWED_AUTO_SAFE' : 'RESTRICTED_ACTION',
        resolved.capability.riskTier === 'auto_safe'
          ? 'Auto-safe synthetic actions do not require an approval grant.'
          : 'Restricted capabilities cannot be approved.',
      );
      return { approved: false, verdict };
    }

    if (this.countActiveGrantsForOwner(caller.ownerId) >= PERMISSION_GATEWAY_BOUNDS.maxActiveGrantsPerOwner) {
      const verdict = this.buildVerdict(
        resolved,
        'denied',
        'GRANT_CAPACITY_REACHED',
        `Active grant limit (${PERMISSION_GATEWAY_BOUNDS.maxActiveGrantsPerOwner}) reached. Revoke unused grants first.`,
      );
      this.recordAudit(caller.ownerId, {
        eventType: 'approve',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode: 'GRANT_CAPACITY_REACHED',
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        redactionApplied: resolved.redactionApplied,
      });
      return { approved: false, verdict };
    }

    const requestedTtl =
      typeof input.ttlSeconds === 'number' && Number.isFinite(input.ttlSeconds)
        ? Math.floor(input.ttlSeconds)
        : PERMISSION_GATEWAY_BOUNDS.defaultGrantTtlSeconds;
    const clampedTtl = Math.max(
      PERMISSION_GATEWAY_BOUNDS.minGrantTtlSeconds,
      Math.min(
        requestedTtl,
        Math.min(resolved.capability.maxGrantTtlSeconds, PERMISSION_GATEWAY_BOUNDS.maxGrantTtlSeconds),
      ),
    );

    const nowMs = this.getCurrentMs();
    const stopStatus = this.getEmergencyStopStatus(caller.ownerId);
    const grantId = `pgr_${crypto.randomBytes(18).toString('base64url')}`;
    const record: InternalGrantRecord = {
      grantId,
      ownerId: caller.ownerId,
      sessionId: caller.sessionId,
      capabilityKey: resolved.capability.capabilityKey,
      adapterDomain: resolved.capability.adapterDomain,
      riskTier: resolved.capability.riskTier,
      canonicalResource: resolved.canonicalResource,
      redactedResource: resolved.redactedResource,
      canonicalParamsHash: resolved.canonicalParamsHash,
      paramsFingerprint: resolved.paramsFingerprint,
      projectId: resolved.projectId,
      planId: resolved.planId,
      planRevision: resolved.planRevision,
      stepId: resolved.stepId,
      agentRole: resolved.agentRole,
      isPrivateContext: resolved.isPrivateContext,
      bindingDigest: resolved.bindingDigest,
      issuedAtMs: nowMs,
      expiresAtMs: nowMs + clampedTtl * 1000,
      stopEpoch: stopStatus.epoch,
      status: 'active',
    };

    this.grants.set(grantId, record);

    const verdict = this.buildVerdict(
      resolved,
      'allowed',
      'ALLOWED_WITH_SINGLE_USE_GRANT',
      `Single-use grant issued (TTL ${clampedTtl}s) bound to exact action, resource, parameters, and scope.`,
    );

    this.recordAudit(caller.ownerId, {
      eventType: 'approve',
      capabilityKey: resolved.capability.capabilityKey,
      adapterDomain: resolved.capability.adapterDomain,
      riskTier: resolved.capability.riskTier,
      decision: 'approved',
      reasonCode: 'ALLOWED_WITH_SINGLE_USE_GRANT',
      requestOrigin: resolved.requestOrigin,
      agentRole: resolved.agentRole,
      isPrivateContext: resolved.isPrivateContext,
      privacySource: resolved.privacySource,
      projectId: resolved.projectId,
      planId: resolved.planId,
      planRevision: resolved.planRevision,
      stepId: resolved.stepId,
      redactedResource: resolved.redactedResource,
      paramsFingerprint: resolved.paramsFingerprint,
      grantIdPrefix: `${grantId.slice(0, 10)}...`,
      redactionApplied: resolved.redactionApplied,
    });

    return {
      approved: true,
      grant: this.toGrantSummary(record),
      verdict,
    };
  }

  /**
   * Phase 3: Execution-time revalidation + atomic single-use grant consumption + synthetic-only dispatch.
   * Synchronous validation & grant claim happen before any await, making concurrent double-spend impossible.
   */
  async executeSynthetic(
    caller: TrustedPermissionCaller,
    input: PermissionActionInput & { grantId?: string | null },
  ): Promise<PermissionExecuteResult> {
    this.sweepExpiredGrants();
    const resolved = this.resolveAndValidate(caller, input);

    if (!resolved.ok) {
      const verdict = this.buildVerdict(resolved, 'denied', resolved.reasonCode, resolved.reason);
      this.recordAudit(caller.ownerId, {
        eventType: 'execute',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode: verdict.reasonCode,
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        redactionApplied: resolved.redactionApplied,
      });
      return { executed: false, syntheticOnly: true, tokenConsumption: 0, verdict };
    }

    const stopStatusBefore = this.getEmergencyStopStatus(caller.ownerId);
    if (stopStatusBefore.active) {
      const verdict = this.buildVerdict(
        resolved,
        'denied',
        'EMERGENCY_STOP_ACTIVE',
        'Emergency Stop is active. Execution is blocked until the owner explicitly resets Emergency Stop.',
      );
      this.recordAudit(caller.ownerId, {
        eventType: 'execute',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode: 'EMERGENCY_STOP_ACTIVE',
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        detail: 'Synthetic execution blocked while Emergency Stop is active.',
        redactionApplied: resolved.redactionApplied,
      });
      return { executed: false, syntheticOnly: true, tokenConsumption: 0, verdict };
    }

    let claimedGrant: InternalGrantRecord | null = null;

    if (resolved.capability.riskTier === 'approval_required') {
      const providedGrantId = typeof input.grantId === 'string' ? input.grantId.trim() : '';
      const denyGrant = (reasonCode: PermissionReasonCode, reason: string): PermissionExecuteResult => {
        const verdict = this.buildVerdict(resolved, 'denied', reasonCode, reason);
        this.recordAudit(caller.ownerId, {
          eventType: 'execute',
          capabilityKey: verdict.capabilityKey,
          adapterDomain: verdict.adapterDomain,
          riskTier: verdict.riskTier,
          decision: 'denied',
          reasonCode,
          requestOrigin: resolved.requestOrigin,
          agentRole: resolved.agentRole,
          isPrivateContext: resolved.isPrivateContext,
          privacySource: resolved.privacySource,
          projectId: resolved.projectId,
          planId: resolved.planId,
          planRevision: resolved.planRevision,
          stepId: resolved.stepId,
          redactedResource: resolved.redactedResource,
          paramsFingerprint: resolved.paramsFingerprint,
          ...(providedGrantId ? { grantIdPrefix: `${providedGrantId.slice(0, 10)}...` } : {}),
          redactionApplied: resolved.redactionApplied,
        });
        return { executed: false, syntheticOnly: true, tokenConsumption: 0, verdict };
      };

      if (!providedGrantId) {
        return denyGrant('GRANT_REQUIRED', 'A valid single-use approval grant is required to execute this action.');
      }

      const grant = this.grants.get(providedGrantId);
      if (!grant) {
        return denyGrant('GRANT_NOT_FOUND', 'Approval grant was not found or has already been purged.');
      }

      if (grant.ownerId !== caller.ownerId) {
        return denyGrant('OWNER_MISMATCH', 'Approval grant does not belong to the authenticated owner.');
      }

      if (grant.sessionId !== caller.sessionId) {
        return denyGrant('SESSION_MISMATCH', 'Approval grant is bound to a different session.');
      }

      if (grant.status === 'revoked' || grant.revokedAtMs !== undefined) {
        return denyGrant('GRANT_REVOKED', 'Approval grant was revoked prior to execution.');
      }

      if (grant.stopEpoch !== stopStatusBefore.epoch) {
        grant.status = 'revoked';
        grant.revokedAtMs = this.getCurrentMs();
        grant.revokeReason = 'emergency_stop_epoch_mismatch';
        return denyGrant(
          'GRANT_REVOKED',
          'Approval grant was invalidated by an Emergency Stop and cannot be reused after reset.',
        );
      }

      if (grant.status === 'consumed' || grant.consumedAtMs !== undefined) {
        return denyGrant('GRANT_REPLAY_DETECTED', 'Single-use approval grant was already consumed; replay blocked.');
      }

      const nowMs = this.getCurrentMs();
      if (grant.status === 'expired' || nowMs >= grant.expiresAtMs) {
        grant.status = 'expired';
        return denyGrant('GRANT_EXPIRED', 'Single-use approval grant has expired.');
      }

      if (grant.planId !== resolved.planId) {
        return denyGrant('GRANT_SCOPE_MISMATCH', 'Approval grant plan scope does not match execution context.');
      }

      if (grant.planRevision !== resolved.planRevision) {
        return denyGrant(
          'GRANT_STALE_REVISION',
          'Approval grant is stale: the plan revision changed after approval.',
        );
      }

      if (grant.stepId !== resolved.stepId) {
        return denyGrant('GRANT_SCOPE_MISMATCH', 'Approval grant step ID does not match execution context.');
      }

      if (grant.canonicalParamsHash !== resolved.canonicalParamsHash) {
        return denyGrant(
          'GRANT_PARAMS_MISMATCH',
          'Action parameters changed after approval; grant binding mismatch.',
        );
      }

      if (grant.bindingDigest !== resolved.bindingDigest) {
        return denyGrant(
          'GRANT_SCOPE_MISMATCH',
          'Execution scope (capability, resource, project, agent, or privacy) does not match grant binding.',
        );
      }

      // ATOMIC SYNCHRONOUS CLAIM — prevents concurrent double-spend across racing calls
      grant.status = 'consumed';
      grant.consumedAtMs = nowMs;
      claimedGrant = grant;
    }

    // Optional async test hook after claim (verifies revocation or Emergency Stop/reset race during dispatch cannot slip past)
    if (claimedGrant && this.onAfterGrantClaim) {
      await this.onAfterGrantClaim(claimedGrant.grantId);
      const stopAfterHook = this.getEmergencyStopStatus(caller.ownerId);
      const stopIntervened = stopAfterHook.active || stopAfterHook.epoch !== stopStatusBefore.epoch;
      if (
        stopIntervened ||
        claimedGrant.revokedAtMs !== undefined ||
        claimedGrant.status === 'revoked'
      ) {
        const reasonCode: PermissionReasonCode = stopIntervened
          ? 'EMERGENCY_STOP_ACTIVE'
          : 'GRANT_REVOKED';
        const verdict = this.buildVerdict(
          resolved,
          'denied',
          reasonCode,
          stopIntervened
            ? 'Execution aborted: Emergency Stop intervened before synthetic dispatch completed.'
            : 'Approval grant was revoked before synthetic dispatch completed.',
        );
        this.recordAudit(caller.ownerId, {
          eventType: 'execute',
          capabilityKey: verdict.capabilityKey,
          adapterDomain: verdict.adapterDomain,
          riskTier: verdict.riskTier,
          decision: 'denied',
          reasonCode,
          requestOrigin: resolved.requestOrigin,
          agentRole: resolved.agentRole,
          isPrivateContext: resolved.isPrivateContext,
          privacySource: resolved.privacySource,
          projectId: resolved.projectId,
          planId: resolved.planId,
          planRevision: resolved.planRevision,
          stepId: resolved.stepId,
          redactedResource: resolved.redactedResource,
          paramsFingerprint: resolved.paramsFingerprint,
          grantIdPrefix: `${claimedGrant.grantId.slice(0, 10)}...`,
          detail: stopIntervened
            ? 'In-flight synthetic action aborted by Emergency Stop/reset epoch boundary.'
            : undefined,
          redactionApplied: resolved.redactionApplied,
        });
        return { executed: false, syntheticOnly: true, tokenConsumption: 0, verdict };
      }
    }

    const adapter = SYNTHETIC_ADAPTERS.get(resolved.capability.adapterDomain);
    if (!adapter) {
      const verdict = this.buildVerdict(
        resolved,
        'denied',
        'REAL_EXECUTION_BLOCKED',
        'No synthetic adapter registered for capability domain.',
      );
      return { executed: false, syntheticOnly: true, tokenConsumption: 0, verdict };
    }

    const outcome = await adapter.executeSynthetic({
      capabilityKey: resolved.capability.capabilityKey,
      canonicalResource: resolved.canonicalResource,
      canonicalParams: resolved.canonicalParams,
      projectId: resolved.projectId,
      planId: resolved.planId,
      planRevision: resolved.planRevision,
      stepId: resolved.stepId,
      agentRole: resolved.agentRole,
      isPrivateContext: resolved.isPrivateContext,
    });

    // Re-check Emergency Stop epoch AND mid-flight grant revocation after async adapter boundary
    const stopAfterDispatch = this.getEmergencyStopStatus(caller.ownerId);
    const stopChangedAfterDispatch =
      stopAfterDispatch.active || stopAfterDispatch.epoch !== stopStatusBefore.epoch;
    const grantRevokedAfterDispatch = Boolean(
      claimedGrant && (claimedGrant.status === 'revoked' || claimedGrant.revokedAtMs !== undefined),
    );
    if (stopChangedAfterDispatch || grantRevokedAfterDispatch) {
      const reasonCode: PermissionReasonCode = stopChangedAfterDispatch
        ? 'EMERGENCY_STOP_ACTIVE'
        : 'GRANT_REVOKED';
      const verdict = this.buildVerdict(
        resolved,
        'denied',
        reasonCode,
        stopChangedAfterDispatch
          ? 'Execution aborted: Emergency Stop intervened during synthetic dispatch.'
          : 'Execution aborted: approval grant was revoked during synthetic dispatch.',
      );
      this.recordAudit(caller.ownerId, {
        eventType: 'execute',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode,
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        ...(claimedGrant ? { grantIdPrefix: `${claimedGrant.grantId.slice(0, 10)}...` } : {}),
        detail: stopChangedAfterDispatch
          ? 'Synthetic execution discarded after Emergency Stop epoch changed mid-flight.'
          : 'Synthetic execution discarded after grant revocation mid-flight.',
        redactionApplied: resolved.redactionApplied,
      });
      return { executed: false, syntheticOnly: true, tokenConsumption: 0, verdict };
    }

    const reasonCode: PermissionReasonCode = claimedGrant
      ? 'ALLOWED_WITH_SINGLE_USE_GRANT'
      : 'ALLOWED_AUTO_SAFE';
    const verdict = this.buildVerdict(
      resolved,
      'allowed',
      reasonCode,
      claimedGrant
        ? 'Revalidated at execution time, single-use grant consumed, and synthetic action completed.'
        : 'Validated under auto_safe policy and synthetic action completed.',
    );

    this.recordAudit(caller.ownerId, {
      eventType: 'execute',
      capabilityKey: verdict.capabilityKey,
      adapterDomain: verdict.adapterDomain,
      riskTier: verdict.riskTier,
      decision: 'allowed',
      reasonCode,
      requestOrigin: resolved.requestOrigin,
      agentRole: resolved.agentRole,
      isPrivateContext: resolved.isPrivateContext,
      privacySource: resolved.privacySource,
      projectId: resolved.projectId,
      planId: resolved.planId,
      planRevision: resolved.planRevision,
      stepId: resolved.stepId,
      redactedResource: resolved.redactedResource,
      paramsFingerprint: resolved.paramsFingerprint,
      ...(claimedGrant ? { grantIdPrefix: `${claimedGrant.grantId.slice(0, 10)}...` } : {}),
      redactionApplied: resolved.redactionApplied,
    });

    return {
      executed: true,
      syntheticOnly: true,
      tokenConsumption: 0,
      verdict,
      ...(claimedGrant ? { grantIdUsed: claimedGrant.grantId } : {}),
      syntheticOutput: {
        actionKey: resolved.capability.capabilityKey,
        adapterDomain: resolved.capability.adapterDomain,
        summary: outcome.summary,
        executedAt: this.getCurrentIso(),
        sideEffectsPerformed: false,
      },
    };
  }

  revokeGrant(
    caller: TrustedPermissionCaller,
    grantId: string,
    reason = 'owner_manual_revoke',
  ): { revoked: boolean; grant?: PermissionApprovalGrantSummary } {
    this.sweepExpiredGrants();
    const grant = this.grants.get(grantId);
    if (!grant || grant.ownerId !== caller.ownerId) {
      return { revoked: false };
    }

    const nowMs = this.getCurrentMs();
    const wasActiveOrInFlight = grant.status === 'active' || grant.consumedAtMs !== undefined;
    grant.status = 'revoked';
    grant.revokedAtMs = nowMs;
    grant.revokeReason = reason;

    // Sync any linked unresumed approval request to revoked
    for (const req of this.approvalRequests.values()) {
      if (req.grantId === grantId && req.ownerId === caller.ownerId) {
        if (req.status === 'approved' && req.waitingExecution.status === 'ready_to_resume') {
          req.status = 'revoked';
          req.waitingExecution.status = 'revoked';
          req.waitingExecution.updatedAtMs = nowMs;
          req.waitingExecution.stopReason = reason;
        }
      }
    }

    if (wasActiveOrInFlight) {
      this.bumpRevocationVersion(caller.ownerId);
      this.recordAudit(caller.ownerId, {
        eventType: 'revoke',
        capabilityKey: grant.capabilityKey,
        adapterDomain: grant.adapterDomain,
        riskTier: grant.riskTier,
        decision: 'revoked',
        reasonCode: 'GRANT_REVOKED',
        requestOrigin: caller.requestOrigin,
        agentRole: grant.agentRole,
        isPrivateContext: grant.isPrivateContext,
        privacySource: grant.isPrivateContext ? 'server_plan' : 'server_default',
        projectId: grant.projectId,
        planId: grant.planId,
        planRevision: grant.planRevision,
        stepId: grant.stepId,
        redactedResource: grant.redactedResource,
        paramsFingerprint: grant.paramsFingerprint,
        grantIdPrefix: `${grant.grantId.slice(0, 10)}...`,
        detail: `Single-use grant revoked (${reason}).`,
        redactionApplied: true,
      });
    }

    return { revoked: true, grant: this.toGrantSummary(grant) };
  }

  revokeAllForOwner(ownerId: string, reason = 'owner_revoke_all'): number {
    this.sweepExpiredGrants();
    const nowMs = this.getCurrentMs();
    let revokedGrants = 0;

    for (const grant of this.grants.values()) {
      if (grant.ownerId === ownerId && grant.status === 'active') {
        grant.status = 'revoked';
        grant.revokedAtMs = nowMs;
        grant.revokeReason = reason;
        revokedGrants += 1;
      }
    }

    if (reason === 'session_logout') {
      // Clear ephemeral session grants, approval requests, and session audit buffer on logout,
      // while strictly preserving active Emergency Stop state and monotonic revocation/epoch counters
      // so logout/re-login can never silently bypass an active Emergency Stop reset boundary.
      for (const [id, grant] of this.grants.entries()) {
        if (grant.ownerId === ownerId) {
          this.grants.delete(id);
        }
      }
      for (const [id, req] of this.approvalRequests.entries()) {
        if (req.ownerId === ownerId) {
          req.status = 'revoked';
          req.waitingExecution.status = 'cancelled';
          req.waitingExecution.updatedAtMs = nowMs;
          req.waitingExecution.stopReason = 'session_logout';
          this.approvalRequests.delete(id);
        }
      }
      this.auditByOwner.delete(ownerId);
      this.bumpRevocationVersion(ownerId);
      return revokedGrants;
    }

    let revokedRequests = 0;
    for (const req of this.approvalRequests.values()) {
      if (
        req.ownerId === ownerId &&
        (req.status === 'pending' ||
          (req.status === 'approved' && req.waitingExecution.status === 'ready_to_resume'))
      ) {
        req.status = 'revoked';
        req.waitingExecution.status = 'revoked';
        req.waitingExecution.updatedAtMs = nowMs;
        req.waitingExecution.stopReason = reason;
        revokedRequests += 1;
      }
    }

    if (revokedGrants > 0 || revokedRequests > 0) {
      this.bumpRevocationVersion(ownerId);
      this.recordAudit(ownerId, {
        eventType: 'revoke_all',
        capabilityKey: 'all_active_grants',
        adapterDomain: 'workspace',
        riskTier: 'approval_required',
        decision: 'revoked',
        reasonCode: 'GRANT_REVOKED',
        requestOrigin: 'owner_ui',
        agentRole: 'owner_tester',
        isPrivateContext: false,
        privacySource: 'server_default',
        projectId: null,
        planId: null,
        planRevision: null,
        stepId: null,
        redactedResource: `[REVOKED_${revokedGrants}_GRANTS_${revokedRequests}_REQUESTS]`,
        paramsFingerprint: 'revoke_all',
        detail: `Propagated central revocation: ${revokedGrants} grant(s) and ${revokedRequests} pending/ready approval(s) revoked.`,
        redactionApplied: true,
      });
    }

    return revokedGrants;
  }

  /**
   * M10.3 Central Revocation Propagation for Plan Cancellation:
   * Immediately revokes all active grants and pending/ready approval requests bound to a cancelled plan.
   */
  revokeForPlan(
    ownerId: string,
    planId: string,
    reason = 'plan_cancelled',
  ): { revokedGrants: number; revokedRequests: number } {
    this.sweepExpiredGrants();
    const nowMs = this.getCurrentMs();
    let revokedGrants = 0;
    let revokedRequests = 0;
    let isPrivate = false;
    let projectId: string | null = null;

    for (const grant of this.grants.values()) {
      if (grant.ownerId === ownerId && grant.planId === planId && grant.status === 'active') {
        grant.status = 'revoked';
        grant.revokedAtMs = nowMs;
        grant.revokeReason = reason;
        isPrivate = isPrivate || grant.isPrivateContext;
        projectId = projectId ?? grant.projectId;
        revokedGrants += 1;
      }
    }

    for (const req of this.approvalRequests.values()) {
      if (
        req.ownerId === ownerId &&
        req.planId === planId &&
        (req.status === 'pending' ||
          (req.status === 'approved' && req.waitingExecution.status === 'ready_to_resume'))
      ) {
        req.status = 'revoked';
        req.waitingExecution.status = 'cancelled';
        req.waitingExecution.updatedAtMs = nowMs;
        req.waitingExecution.stopReason = reason;
        isPrivate = isPrivate || req.isPrivateContext;
        projectId = projectId ?? req.projectId;
        revokedRequests += 1;
      }
    }

    if (revokedGrants > 0 || revokedRequests > 0) {
      this.bumpRevocationVersion(ownerId);
      this.recordAudit(ownerId, {
        eventType: 'revoke_plan_scope',
        capabilityKey: 'plan_scope_revocation',
        adapterDomain: 'workspace',
        riskTier: 'approval_required',
        decision: 'revoked',
        reasonCode: 'PLAN_SCOPE_REVOKED',
        requestOrigin: 'owner_ui',
        agentRole: 'owner_tester',
        isPrivateContext: isPrivate,
        privacySource: isPrivate ? 'server_plan' : 'server_default',
        projectId,
        planId,
        planRevision: null,
        stepId: null,
        redactedResource: isPrivate ? '[REDACTED_PRIVATE_PLAN]' : `plan:${planId}`,
        paramsFingerprint: 'plan_revoke',
        detail: `Plan cancellation propagated: ${revokedGrants} grant(s) and ${revokedRequests} waiting approval(s) revoked.`,
        redactionApplied: true,
      });
    }

    return { revokedGrants, revokedRequests };
  }

  /**
   * M10.3: Audit hook when M09 agent planning/execution is blocked by active Emergency Stop.
   */
  recordBlockedPlanExecution(
    ownerId: string,
    context: {
      action: 'plan_generate' | 'plan_review' | 'plan_execute' | 'plan_resume' | 'plan_retry' | 'plan_revision';
      planId?: string | null;
      projectId?: string | null;
      isPrivate?: boolean;
    },
  ): void {
    const isPrivate = Boolean(context.isPrivate);
    this.recordAudit(ownerId, {
      eventType: 'plan_execution_blocked',
      capabilityKey: `agent.${context.action}`,
      adapterDomain: 'workspace',
      riskTier: 'approval_required',
      decision: 'denied',
      reasonCode: 'EMERGENCY_STOP_ACTIVE',
      requestOrigin: 'owner_ui',
      agentRole: 'planning',
      isPrivateContext: isPrivate,
      privacySource: isPrivate ? 'server_plan' : 'server_default',
      projectId: context.projectId ?? null,
      planId: context.planId ?? null,
      planRevision: null,
      stepId: null,
      redactedResource: isPrivate
        ? '[REDACTED_PRIVATE_PLAN]'
        : context.planId
          ? `plan:${context.planId}`
          : 'agent:orchestrator',
      paramsFingerprint: context.action,
      detail: `Blocked ${context.action} while Emergency Stop is active.`,
      redactionApplied: isPrivate,
    });
  }

  /**
   * M10.3: Owner-only Emergency Stop.
   * Immediately aborts active agent runs, cancels pending/unresumed approvals,
   * revokes all active grants, increments the monotonic stop epoch, and blocks new execution.
   */
  activateEmergencyStop(
    caller: TrustedPermissionCaller,
    reason?: string,
  ): {
    activated: boolean;
    alreadyActive: boolean;
    reasonCode: PermissionReasonCode;
    message: string;
    emergencyStop: EmergencyStopState;
    propagation?: EmergencyStopPropagationSummary;
  } {
    this.sweepExpiredGrants();

    if (caller.requestOrigin !== 'owner_ui') {
      this.recordAudit(caller.ownerId, {
        eventType: 'emergency_stop',
        severity: 'critical',
        capabilityKey: 'system.emergency_stop',
        adapterDomain: 'workspace',
        riskTier: 'restricted',
        decision: 'denied',
        reasonCode: 'UNTRUSTED_ORIGIN_BLOCKED',
        requestOrigin: caller.requestOrigin,
        agentRole: caller.runtimeAgentRole ?? 'unknown',
        isPrivateContext: Boolean(caller.runtimeIsPrivate),
        privacySource: 'server_default',
        projectId: null,
        planId: null,
        planRevision: null,
        stepId: null,
        redactedResource: 'system:emergency_stop',
        paramsFingerprint: 'untrusted_origin',
        detail: 'Blocked non-owner attempt to invoke Emergency Stop.',
        redactionApplied: true,
      });
      return {
        activated: false,
        alreadyActive: this.isEmergencyStopActive(caller.ownerId),
        reasonCode: 'UNTRUSTED_ORIGIN_BLOCKED',
        message: 'Only explicit authenticated owner UI requests may activate Emergency Stop.',
        emergencyStop: this.getEmergencyStopState(caller.ownerId),
      };
    }

    const nowMs = this.getCurrentMs();
    const nowIso = new Date(nowMs).toISOString();
    const state = this.getOrCreateEmergencyStopRecord(caller.ownerId);
    const alreadyActive = state.active;

    const sanitizedReason = this.sanitizeFreeText(
      reason,
      PERMISSION_GATEWAY_BOUNDS.maxDecisionReasonLength,
      'Emergency Stop triggered by owner.',
      false,
    );

    // ATOMIC synchronous lock & epoch increment BEFORE propagation callbacks
    state.active = true;
    state.epoch += 1;
    state.activatedAt = state.activatedAt ?? nowIso;
    state.reason = sanitizedReason.text;
    this.bumpRevocationVersion(caller.ownerId);

    // 1. Propagate to M09 TaskExecutionManager (abort active runs + cancel paused plans to terminal)
    const agentPropagation = this.abortActiveAgentRuns
      ? this.abortActiveAgentRuns(caller.ownerId, 'emergency_stop')
      : { abortedPlanIds: [], cancelledPausedPlanIds: [], totalAffected: 0 };

    // 2. Revoke all active M10.1 grants immediately
    let revokedGrants = 0;
    for (const grant of this.grants.values()) {
      if (grant.ownerId === caller.ownerId && grant.status === 'active') {
        grant.status = 'revoked';
        grant.revokedAtMs = nowMs;
        grant.revokeReason = 'emergency_stop';
        revokedGrants += 1;
      }
    }

    // 3. Cancel/revoke all pending and unresumed approved M10.2 waiting executions
    let cancelledWaitingApprovals = 0;
    for (const req of this.approvalRequests.values()) {
      if (
        req.ownerId === caller.ownerId &&
        (req.status === 'pending' ||
          (req.status === 'approved' && req.waitingExecution.status === 'ready_to_resume'))
      ) {
        req.status = 'revoked';
        req.decidedAtMs = req.decidedAtMs ?? nowMs;
        req.decisionReason = 'Cancelled by Emergency Stop.';
        req.waitingExecution.status = 'cancelled';
        req.waitingExecution.updatedAtMs = nowMs;
        req.waitingExecution.stopReason = 'emergency_stop';
        cancelledWaitingApprovals += 1;
      }
    }

    const affectedPlanIds = Array.from(
      new Set([...agentPropagation.abortedPlanIds, ...agentPropagation.cancelledPausedPlanIds]),
    );
    const propagation: EmergencyStopPropagationSummary = {
      abortedPlanRuns: agentPropagation.abortedPlanIds.length,
      cancelledPausedPlans: agentPropagation.cancelledPausedPlanIds.length,
      cancelledWaitingApprovals,
      revokedGrants,
      affectedPlanIds,
      propagatedAt: nowIso,
    };
    state.lastPropagation = propagation;

    this.recordAudit(caller.ownerId, {
      eventType: 'emergency_stop',
      severity: 'critical',
      capabilityKey: 'system.emergency_stop',
      adapterDomain: 'workspace',
      riskTier: 'restricted',
      decision: 'revoked',
      reasonCode: 'EMERGENCY_STOP_ACTIVATED',
      requestOrigin: caller.requestOrigin,
      agentRole: 'owner_tester',
      isPrivateContext: false,
      privacySource: 'server_default',
      projectId: null,
      planId: null,
      planRevision: null,
      stepId: null,
      redactedResource: 'system:emergency_stop',
      paramsFingerprint: `epoch_${state.epoch}`,
      detail: `${sanitizedReason.text} (aborted ${propagation.abortedPlanRuns} run(s), ${propagation.cancelledPausedPlans} paused plan(s), ${cancelledWaitingApprovals} approval(s), ${revokedGrants} grant(s))`,
      redactionApplied: true,
    });

    return {
      activated: true,
      alreadyActive,
      reasonCode: 'EMERGENCY_STOP_ACTIVATED',
      message: alreadyActive
        ? 'Emergency Stop re-enforced: all execution remains blocked and any remaining grants/approvals were revoked.'
        : 'Emergency Stop activated: active runs aborted, waiting approvals cancelled, grants revoked, and new execution blocked.',
      emergencyStop: this.getEmergencyStopState(caller.ownerId),
      propagation,
    };
  }

  /**
   * M10.3: Explicit owner-authorized reset of Emergency Stop.
   * Requires trusted owner_ui origin + explicit confirmation phrase + optional expectedEpoch race guard.
   * NEVER automatically resumes cancelled plans, cancelled waiting approvals, or revoked grants.
   */
  resetEmergencyStop(
    caller: TrustedPermissionCaller,
    options: { confirmation?: string; expectedEpoch?: number; reason?: string },
  ): {
    reset: boolean;
    reasonCode: PermissionReasonCode;
    message: string;
    emergencyStop: EmergencyStopState;
  } {
    this.sweepExpiredGrants();

    if (caller.requestOrigin !== 'owner_ui') {
      this.recordAudit(caller.ownerId, {
        eventType: 'emergency_stop_reset',
        severity: 'critical',
        capabilityKey: 'system.emergency_stop_reset',
        adapterDomain: 'workspace',
        riskTier: 'restricted',
        decision: 'denied',
        reasonCode: 'UNTRUSTED_ORIGIN_BLOCKED',
        requestOrigin: caller.requestOrigin,
        agentRole: caller.runtimeAgentRole ?? 'unknown',
        isPrivateContext: Boolean(caller.runtimeIsPrivate),
        privacySource: 'server_default',
        projectId: null,
        planId: null,
        planRevision: null,
        stepId: null,
        redactedResource: 'system:emergency_stop',
        paramsFingerprint: 'untrusted_origin',
        detail: 'Blocked non-owner attempt to reset Emergency Stop.',
        redactionApplied: true,
      });
      return {
        reset: false,
        reasonCode: 'UNTRUSTED_ORIGIN_BLOCKED',
        message: 'Only explicit authenticated owner UI requests may reset Emergency Stop.',
        emergencyStop: this.getEmergencyStopState(caller.ownerId),
      };
    }

    const state = this.getOrCreateEmergencyStopRecord(caller.ownerId);
    if (!state.active) {
      return {
        reset: false,
        reasonCode: 'EMERGENCY_STOP_NOT_ACTIVE',
        message: 'Emergency Stop is not currently active.',
        emergencyStop: this.getEmergencyStopState(caller.ownerId),
      };
    }

    if (options.confirmation !== EMERGENCY_STOP_RESET_CONFIRMATION) {
      this.recordAudit(caller.ownerId, {
        eventType: 'emergency_stop_reset',
        severity: 'warning',
        capabilityKey: 'system.emergency_stop_reset',
        adapterDomain: 'workspace',
        riskTier: 'restricted',
        decision: 'denied',
        reasonCode: 'EMERGENCY_STOP_CONFIRMATION_REQUIRED',
        requestOrigin: caller.requestOrigin,
        agentRole: 'owner_tester',
        isPrivateContext: false,
        privacySource: 'server_default',
        projectId: null,
        planId: null,
        planRevision: null,
        stepId: null,
        redactedResource: 'system:emergency_stop',
        paramsFingerprint: `epoch_${state.epoch}`,
        detail: 'Reset rejected: explicit owner confirmation token missing or invalid.',
        redactionApplied: true,
      });
      return {
        reset: false,
        reasonCode: 'EMERGENCY_STOP_CONFIRMATION_REQUIRED',
        message: `Explicit confirmation ("${EMERGENCY_STOP_RESET_CONFIRMATION}") is required to reset Emergency Stop.`,
        emergencyStop: this.getEmergencyStopState(caller.ownerId),
      };
    }

    if (
      typeof options.expectedEpoch === 'number' &&
      Number.isFinite(options.expectedEpoch) &&
      options.expectedEpoch !== state.epoch
    ) {
      this.recordAudit(caller.ownerId, {
        eventType: 'emergency_stop_reset',
        severity: 'warning',
        capabilityKey: 'system.emergency_stop_reset',
        adapterDomain: 'workspace',
        riskTier: 'restricted',
        decision: 'denied',
        reasonCode: 'EMERGENCY_STOP_RACE_CONFLICT',
        requestOrigin: caller.requestOrigin,
        agentRole: 'owner_tester',
        isPrivateContext: false,
        privacySource: 'server_default',
        projectId: null,
        planId: null,
        planRevision: null,
        stepId: null,
        redactedResource: 'system:emergency_stop',
        paramsFingerprint: `epoch_${state.epoch}`,
        detail: 'Stale Emergency Stop reset rejected due to concurrent stop/reset epoch change.',
        redactionApplied: true,
      });
      return {
        reset: false,
        reasonCode: 'EMERGENCY_STOP_RACE_CONFLICT',
        message: 'Emergency Stop state changed concurrently. Refresh and explicitly confirm reset again.',
        emergencyStop: this.getEmergencyStopState(caller.ownerId),
      };
    }

    const sanitizedReason = this.sanitizeFreeText(
      options.reason,
      PERMISSION_GATEWAY_BOUNDS.maxDecisionReasonLength,
      'Explicitly reset by owner; cancelled work remains cancelled.',
      false,
    );

    const nowIso = this.getCurrentIso();
    // Advance epoch again on reset so NO pre-stop or mid-stop approval/grant/run can slip past
    state.active = false;
    state.epoch += 1;
    state.lastResetAt = nowIso;
    state.lastResetReason = sanitizedReason.text;
    this.bumpRevocationVersion(caller.ownerId);

    this.recordAudit(caller.ownerId, {
      eventType: 'emergency_stop_reset',
      severity: 'info',
      capabilityKey: 'system.emergency_stop_reset',
      adapterDomain: 'workspace',
      riskTier: 'approval_required',
      decision: 'allowed',
      reasonCode: 'EMERGENCY_STOP_RESET',
      requestOrigin: caller.requestOrigin,
      agentRole: 'owner_tester',
      isPrivateContext: false,
      privacySource: 'server_default',
      projectId: null,
      planId: null,
      planRevision: null,
      stepId: null,
      redactedResource: 'system:emergency_stop',
      paramsFingerprint: `epoch_${state.epoch}`,
      detail: `${sanitizedReason.text} (No cancelled work was auto-resumed.)`,
      redactionApplied: true,
    });

    return {
      reset: true,
      reasonCode: 'EMERGENCY_STOP_RESET',
      message: 'Emergency Stop reset by owner. Cancelled runs, approvals, and revoked grants remain permanently stopped.',
      emergencyStop: this.getEmergencyStopState(caller.ownerId),
    };
  }

  /**
   * M10.3: Deterministic, bounded, server-filtered security audit feed (0 AI tokens).
   */
  queryAuditLog(
    caller: TrustedPermissionCaller,
    filter: PermissionAuditFilter = {},
  ): PermissionAuditQueryResult {
    this.sweepExpiredGrants();
    const allEntries = this.auditByOwner.get(caller.ownerId) ?? [];

    const search =
      typeof filter.search === 'string'
        ? filter.search.trim().slice(0, PERMISSION_GATEWAY_BOUNDS.maxAuditSearchLength).toLowerCase()
        : '';
    const limit =
      typeof filter.limit === 'number' && Number.isFinite(filter.limit)
        ? Math.max(1, Math.min(Math.floor(filter.limit), PERMISSION_GATEWAY_BOUNDS.maxAuditEntriesPerOwner))
        : PERMISSION_GATEWAY_BOUNDS.maxAuditEntriesPerOwner;

    const matching = allEntries.filter((entry) => {
      if (filter.eventType && filter.eventType !== 'all' && entry.eventType !== filter.eventType) {
        return false;
      }
      if (filter.decision && filter.decision !== 'all' && entry.decision !== filter.decision) {
        return false;
      }
      if (filter.severity && filter.severity !== 'all' && entry.severity !== filter.severity) {
        return false;
      }
      if (filter.riskTier && filter.riskTier !== 'all' && entry.riskTier !== filter.riskTier) {
        return false;
      }
      if (filter.domain && filter.domain !== 'all' && entry.adapterDomain !== filter.domain) {
        return false;
      }
      if (filter.agentRole && filter.agentRole !== 'all' && entry.agentRole !== filter.agentRole) {
        return false;
      }
      if (filter.projectId && filter.projectId !== 'all') {
        if (filter.projectId === 'general') {
          if (entry.projectId !== null) return false;
        } else if (entry.projectId !== filter.projectId) {
          return false;
        }
      }
      if (filter.privateOnly === true && !entry.isPrivateContext) {
        return false;
      }
      if (search) {
        const haystack = [
          entry.capabilityKey,
          entry.reasonCode,
          entry.eventType,
          entry.agentRole,
          entry.redactedResource,
          entry.detail ?? '',
          entry.grantIdPrefix ?? '',
          entry.requestIdPrefix ?? '',
          entry.planId ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });

    return {
      persistenceMode: 'ephemeral_memory',
      syntheticOnly: true,
      tokenConsumption: 0,
      entries: matching.slice(0, limit),
      totalMatching: matching.length,
      totalStored: allEntries.length,
      maxStored: PERMISSION_GATEWAY_BOUNDS.maxAuditEntriesPerOwner,
      emergencyStop: this.getEmergencyStopState(caller.ownerId),
    };
  }

  /* -------------------------------------------------------------------------
     M10.2 — Central Approval Inbox & Synthetic Waiting Execution Lifecycle
     - Server-bound approval requests with duplicate prevention
     - Owner-only atomic Allow Once / Deny decisions (single-use grants only)
     - Stale revision revalidation & safe resume / expiry / cancellation
     ------------------------------------------------------------------------- */

  createApprovalRequest(
    caller: TrustedPermissionCaller,
    input: ApprovalRequestCreateInput,
  ):
    | {
        created: true;
        request: PermissionApprovalRequestSummary;
        verdict: PermissionEvaluationVerdict;
      }
    | {
        created: false;
        verdict: PermissionEvaluationVerdict;
        existingRequest?: PermissionApprovalRequestSummary;
      } {
    this.sweepExpiredGrants();
    const resolved = this.resolveAndValidate(caller, input);

    if (!resolved.ok) {
      const verdict = this.buildVerdict(resolved, 'denied', resolved.reasonCode, resolved.reason);
      this.recordAudit(caller.ownerId, {
        eventType: 'request_approval',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode: verdict.reasonCode,
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        redactionApplied: resolved.redactionApplied,
      });
      return { created: false, verdict };
    }

    if (this.isEmergencyStopActive(caller.ownerId)) {
      const verdict = this.buildVerdict(
        resolved,
        'denied',
        'EMERGENCY_STOP_ACTIVE',
        'Emergency Stop is active. New approval requests and waiting executions are blocked until the owner resets Emergency Stop.',
      );
      this.recordAudit(caller.ownerId, {
        eventType: 'request_approval',
        capabilityKey: verdict.capabilityKey,
        adapterDomain: verdict.adapterDomain,
        riskTier: verdict.riskTier,
        decision: 'denied',
        reasonCode: 'EMERGENCY_STOP_ACTIVE',
        requestOrigin: resolved.requestOrigin,
        agentRole: resolved.agentRole,
        isPrivateContext: resolved.isPrivateContext,
        privacySource: resolved.privacySource,
        projectId: resolved.projectId,
        planId: resolved.planId,
        planRevision: resolved.planRevision,
        stepId: resolved.stepId,
        redactedResource: resolved.redactedResource,
        paramsFingerprint: resolved.paramsFingerprint,
        detail: 'Blocked approval request creation while Emergency Stop is active.',
        redactionApplied: resolved.redactionApplied,
      });
      return { created: false, verdict };
    }

    if (resolved.capability.riskTier !== 'approval_required') {
      const verdict = this.buildVerdict(
        resolved,
        resolved.capability.riskTier === 'auto_safe' ? 'allowed' : 'denied',
        resolved.capability.riskTier === 'auto_safe' ? 'ALLOWED_AUTO_SAFE' : 'RESTRICTED_ACTION',
        resolved.capability.riskTier === 'auto_safe'
          ? 'Auto-safe synthetic actions do not need an approval request.'
          : 'Restricted capabilities cannot be queued for approval.',
      );
      return { created: false, verdict };
    }

    const dedupeKey = sha256Hex(`${caller.ownerId}:${caller.sessionId}:${resolved.bindingDigest}`);
    const idempotencyKey = normalizeOptionalId(input.idempotencyKey, 96);

    // Duplicate prevention: reject duplicate pending requests for the exact same scope/idempotency key
    for (const existing of this.approvalRequests.values()) {
      if (
        existing.ownerId === caller.ownerId &&
        existing.sessionId === caller.sessionId &&
        existing.status === 'pending' &&
        (existing.dedupeKey === dedupeKey ||
          (idempotencyKey !== null && existing.idempotencyKey === idempotencyKey))
      ) {
        const verdict = this.buildVerdict(
          resolved,
          'requires_approval',
          'APPROVAL_REQUEST_DUPLICATE',
          'An identical pending approval request is already awaiting owner decision.',
        );
        return {
          created: false,
          verdict,
          existingRequest: this.toApprovalRequestSummary(existing),
        };
      }
    }

    let pendingCount = 0;
    for (const existing of this.approvalRequests.values()) {
      if (existing.ownerId === caller.ownerId && existing.status === 'pending') {
        pendingCount += 1;
      }
    }
    if (pendingCount >= PERMISSION_GATEWAY_BOUNDS.maxPendingApprovalsPerOwner) {
      const verdict = this.buildVerdict(
        resolved,
        'denied',
        'APPROVAL_QUEUE_FULL',
        `Pending approval inbox limit (${PERMISSION_GATEWAY_BOUNDS.maxPendingApprovalsPerOwner}) reached. Decide or cancel existing requests first.`,
      );
      return { created: false, verdict };
    }

    const requestedTtl =
      typeof input.ttlSeconds === 'number' && Number.isFinite(input.ttlSeconds)
        ? Math.floor(input.ttlSeconds)
        : PERMISSION_GATEWAY_BOUNDS.defaultGrantTtlSeconds;
    const clampedTtl = Math.max(
      PERMISSION_GATEWAY_BOUNDS.minGrantTtlSeconds,
      Math.min(
        requestedTtl,
        Math.min(resolved.capability.maxGrantTtlSeconds, PERMISSION_GATEWAY_BOUNDS.maxGrantTtlSeconds),
      ),
    );

    const sanitizedPurpose = this.sanitizeFreeText(
      input.purpose,
      PERMISSION_GATEWAY_BOUNDS.maxPurposeLength,
      resolved.capability.description,
      resolved.isPrivateContext,
    );
    const sanitizedProjectLabel =
      resolved.projectId && typeof input.projectLabel === 'string' && input.projectLabel.trim()
        ? this.sanitizeFreeText(
            input.projectLabel,
            PERMISSION_GATEWAY_BOUNDS.maxProjectLabelLength,
            resolved.projectId,
            false,
          )
        : null;

    const nowMs = this.getCurrentMs();
    const stopStatus = this.getEmergencyStopStatus(caller.ownerId);
    const requestId = `preq_${crypto.randomBytes(12).toString('base64url')}`;
    const runId = `srun_${crypto.randomBytes(8).toString('hex')}`;

    const record: InternalApprovalRequestRecord = {
      requestId,
      dedupeKey,
      idempotencyKey,
      ownerId: caller.ownerId,
      sessionId: caller.sessionId,
      capabilityKey: resolved.capability.capabilityKey,
      capabilityLabel: resolved.capability.label,
      adapterDomain: resolved.capability.adapterDomain,
      riskTier: resolved.capability.riskTier,
      purpose: sanitizedPurpose.text,
      canonicalResource: resolved.canonicalResource,
      redactedResource: resolved.redactedResource,
      canonicalParams: resolved.canonicalParams,
      canonicalParamsHash: resolved.canonicalParamsHash,
      paramsFingerprint: resolved.paramsFingerprint,
      projectId: resolved.projectId,
      projectLabel: sanitizedProjectLabel ? sanitizedProjectLabel.text : null,
      planId: resolved.planId,
      planRevision: resolved.planRevision,
      stepId: resolved.stepId,
      agentRole: resolved.agentRole,
      isPrivateContext: resolved.isPrivateContext,
      privacySource: resolved.privacySource,
      requestOrigin: resolved.requestOrigin,
      bindingDigest: resolved.bindingDigest,
      status: 'pending',
      stopEpoch: stopStatus.epoch,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + clampedTtl * 1000,
      redactionApplied:
        resolved.redactionApplied ||
        sanitizedPurpose.redacted ||
        Boolean(sanitizedProjectLabel?.redacted),
      waitingExecution: {
        runId,
        status: 'awaiting_approval',
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      },
    };

    this.approvalRequests.set(requestId, record);
    this.enforceApprovalRequestBounds(caller.ownerId);

    const verdict = this.buildVerdict(
      resolved,
      'requires_approval',
      'APPROVAL_REQUEST_CREATED',
      `Synthetic execution paused (${runId}) and queued for explicit owner Allow Once / Deny decision (TTL ${clampedTtl}s).`,
    );

    this.recordAudit(caller.ownerId, {
      eventType: 'request_approval',
      capabilityKey: record.capabilityKey,
      adapterDomain: record.adapterDomain,
      riskTier: record.riskTier,
      decision: 'requires_approval',
      reasonCode: 'APPROVAL_REQUEST_CREATED',
      requestOrigin: record.requestOrigin,
      agentRole: record.agentRole,
      isPrivateContext: record.isPrivateContext,
      privacySource: record.privacySource,
      projectId: record.projectId,
      planId: record.planId,
      planRevision: record.planRevision,
      stepId: record.stepId,
      redactedResource: record.redactedResource,
      paramsFingerprint: record.paramsFingerprint,
      requestIdPrefix: `${requestId.slice(0, 10)}...`,
      redactionApplied: record.redactionApplied,
    });

    return {
      created: true,
      request: this.toApprovalRequestSummary(record),
      verdict,
    };
  }

  /**
   * Owner-only atomic Allow Once or Deny decision on a pending approval request.
   * Revalidates server plan freshness and mints strictly single-use grants (never broad remembered permissions).
   */
  async decideApprovalRequest(
    caller: TrustedPermissionCaller,
    requestId: string,
    decision: 'allow_once' | 'deny',
    options?: { reason?: string; autoResume?: boolean; ttlSeconds?: number },
  ): Promise<{
    decided: boolean;
    reasonCode: PermissionReasonCode;
    message: string;
    request?: PermissionApprovalRequestSummary;
    grant?: PermissionApprovalGrantSummary;
    execution?: PermissionExecuteResult;
  }> {
    this.sweepExpiredGrants();

    if (caller.requestOrigin !== 'owner_ui') {
      return {
        decided: false,
        reasonCode: 'UNTRUSTED_ORIGIN_BLOCKED',
        message: 'Only explicit authenticated owner UI requests may decide approval requests.',
      };
    }

    const req = this.approvalRequests.get(requestId);
    if (!req) {
      return {
        decided: false,
        reasonCode: 'APPROVAL_REQUEST_NOT_FOUND',
        message: 'Approval request was not found or has already been cleared.',
      };
    }

    if (req.ownerId !== caller.ownerId) {
      return {
        decided: false,
        reasonCode: 'OWNER_MISMATCH',
        message: 'Approval request does not belong to the authenticated owner.',
      };
    }

    if (req.sessionId !== caller.sessionId) {
      return {
        decided: false,
        reasonCode: 'SESSION_MISMATCH',
        message: 'Approval request belongs to a different session.',
      };
    }

    const stopStatus = this.getEmergencyStopStatus(caller.ownerId);
    if (stopStatus.active) {
      this.recordAudit(caller.ownerId, {
        eventType: decision === 'allow_once' ? 'decide_allow_once' : 'decide_deny',
        capabilityKey: req.capabilityKey,
        adapterDomain: req.adapterDomain,
        riskTier: req.riskTier,
        decision: 'denied',
        reasonCode: 'EMERGENCY_STOP_ACTIVE',
        requestOrigin: caller.requestOrigin,
        agentRole: req.agentRole,
        isPrivateContext: req.isPrivateContext,
        privacySource: req.privacySource,
        projectId: req.projectId,
        planId: req.planId,
        planRevision: req.planRevision,
        stepId: req.stepId,
        redactedResource: req.redactedResource,
        paramsFingerprint: req.paramsFingerprint,
        requestIdPrefix: `${req.requestId.slice(0, 10)}...`,
        detail: 'Approval decision blocked while Emergency Stop is active.',
        redactionApplied: req.redactionApplied,
      });
      return {
        decided: false,
        reasonCode: 'EMERGENCY_STOP_ACTIVE',
        message: 'Emergency Stop is active. Pending approvals were cancelled and cannot be decided.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    if (req.stopEpoch !== stopStatus.epoch) {
      const nowMsEpoch = this.getCurrentMs();
      req.status = 'revoked';
      req.waitingExecution.status = 'cancelled';
      req.waitingExecution.updatedAtMs = nowMsEpoch;
      req.waitingExecution.stopReason = 'emergency_stop';
      return {
        decided: false,
        reasonCode: 'GRANT_REVOKED',
        message: 'Approval request was invalidated by an Emergency Stop and cannot be decided after reset.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    if (req.status === 'expired') {
      return {
        decided: false,
        reasonCode: 'APPROVAL_EXPIRED',
        message: 'Approval request has expired and can no longer be decided.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    if (req.status !== 'pending') {
      return {
        decided: false,
        reasonCode: 'APPROVAL_ALREADY_DECIDED',
        message: `Approval request is already ${req.status}; duplicate decisions are blocked.`,
        request: this.toApprovalRequestSummary(req),
      };
    }

    const nowMs = this.getCurrentMs();

    // Revalidate authoritative server plan/revision/privacy before deciding
    if (req.planId) {
      if (!this.planContextResolver) {
        req.status = 'revoked';
        req.waitingExecution.status = 'stale';
        req.waitingExecution.updatedAtMs = nowMs;
        req.waitingExecution.stopReason = 'plan_resolver_unavailable';
        return {
          decided: false,
          reasonCode: 'PLAN_NOT_FOUND',
          message: 'Server plan context is no longer available.',
          request: this.toApprovalRequestSummary(req),
        };
      }

      const lookup = this.planContextResolver(caller.ownerId, req.planId, req.stepId);
      if (!lookup.foundPlan) {
        req.status = 'revoked';
        req.waitingExecution.status = 'stale';
        req.waitingExecution.updatedAtMs = nowMs;
        req.waitingExecution.stopReason = 'plan_not_found';
        return {
          decided: false,
          reasonCode: 'PLAN_NOT_FOUND',
          message: 'Target plan no longer exists in the server session.',
          request: this.toApprovalRequestSummary(req),
        };
      }

      if (lookup.context.isPrivate) {
        req.status = 'revoked';
        req.waitingExecution.status = 'stale';
        req.waitingExecution.updatedAtMs = nowMs;
        req.waitingExecution.stopReason = 'private_context_denied';
        return {
          decided: false,
          reasonCode: 'PRIVATE_CONTEXT_DENIED',
          message: 'Private plans block approval-required capabilities.',
          request: this.toApprovalRequestSummary(req),
        };
      }

      if (lookup.context.revisionNumber !== req.planRevision) {
        req.status = 'expired';
        req.waitingExecution.status = 'stale';
        req.waitingExecution.updatedAtMs = nowMs;
        req.waitingExecution.stopReason = 'stale_revision';
        return {
          decided: false,
          reasonCode: 'GRANT_STALE_REVISION',
          message: 'Approval request is stale because the plan revision changed.',
          request: this.toApprovalRequestSummary(req),
        };
      }

      if (req.stepId && (!lookup.foundStep || lookup.context.step?.agentId !== req.agentRole)) {
        req.status = 'revoked';
        req.waitingExecution.status = 'stale';
        req.waitingExecution.updatedAtMs = nowMs;
        req.waitingExecution.stopReason = 'step_scope_changed';
        return {
          decided: false,
          reasonCode: 'GRANT_SCOPE_MISMATCH',
          message: 'Plan step assignment changed since approval was requested.',
          request: this.toApprovalRequestSummary(req),
        };
      }
    }

    if (decision === 'deny') {
      const sanitizedReason = this.sanitizeFreeText(
        options?.reason,
        PERMISSION_GATEWAY_BOUNDS.maxDecisionReasonLength,
        'Denied by owner in Approval Dashboard.',
        false,
      );
      // ATOMIC synchronous transition: pending -> denied
      req.status = 'denied';
      req.decidedAtMs = nowMs;
      req.decisionReason = sanitizedReason.text;
      req.waitingExecution.status = 'denied';
      req.waitingExecution.updatedAtMs = nowMs;
      req.waitingExecution.stopReason = 'denied_by_owner';

      this.recordAudit(caller.ownerId, {
        eventType: 'decide_deny',
        capabilityKey: req.capabilityKey,
        adapterDomain: req.adapterDomain,
        riskTier: req.riskTier,
        decision: 'denied',
        reasonCode: 'APPROVAL_DENIED_BY_OWNER',
        requestOrigin: caller.requestOrigin,
        agentRole: req.agentRole,
        isPrivateContext: req.isPrivateContext,
        privacySource: req.privacySource,
        projectId: req.projectId,
        planId: req.planId,
        planRevision: req.planRevision,
        stepId: req.stepId,
        redactedResource: req.redactedResource,
        paramsFingerprint: req.paramsFingerprint,
        requestIdPrefix: `${req.requestId.slice(0, 10)}...`,
        redactionApplied: req.redactionApplied || sanitizedReason.redacted,
      });

      return {
        decided: true,
        reasonCode: 'APPROVAL_DENIED_BY_OWNER',
        message: 'Approval request denied and waiting synthetic execution halted.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    // decision === 'allow_once' -> mint single-use grant bound to exact request context
    const remainingSec = Math.max(
      PERMISSION_GATEWAY_BOUNDS.minGrantTtlSeconds,
      Math.ceil((req.expiresAtMs - nowMs) / 1000),
    );
    const desiredTtl =
      typeof options?.ttlSeconds === 'number' && Number.isFinite(options.ttlSeconds)
        ? Math.min(Math.floor(options.ttlSeconds), remainingSec)
        : remainingSec;

    // Mint single-use M10.1 grant bound to the exact server-derived agentRole & scope
    const grantApproval = this.mintGrantForServerBoundRequest(caller, req, desiredTtl);
    if (!grantApproval.approved) {
      return {
        decided: false,
        reasonCode: grantApproval.reasonCode,
        message: grantApproval.reason,
        request: this.toApprovalRequestSummary(req),
      };
    }

    // ATOMIC synchronous transition: pending -> approved (before any optional async resume)
    req.status = 'approved';
    req.decidedAtMs = nowMs;
    req.grantId = grantApproval.grant.grantId;
    req.waitingExecution.status = 'ready_to_resume';
    req.waitingExecution.updatedAtMs = nowMs;

    this.recordAudit(caller.ownerId, {
      eventType: 'decide_allow_once',
      capabilityKey: req.capabilityKey,
      adapterDomain: req.adapterDomain,
      riskTier: req.riskTier,
      decision: 'approved',
      reasonCode: 'ALLOWED_WITH_SINGLE_USE_GRANT',
      requestOrigin: caller.requestOrigin,
      agentRole: req.agentRole,
      isPrivateContext: req.isPrivateContext,
      privacySource: req.privacySource,
      projectId: req.projectId,
      planId: req.planId,
      planRevision: req.planRevision,
      stepId: req.stepId,
      redactedResource: req.redactedResource,
      paramsFingerprint: req.paramsFingerprint,
      grantIdPrefix: `${grantApproval.grant.grantId.slice(0, 10)}...`,
      requestIdPrefix: `${req.requestId.slice(0, 10)}...`,
      redactionApplied: req.redactionApplied,
    });

    if (options?.autoResume) {
      const resumed = await this.resumeWaitingExecution(caller, req.requestId);
      return {
        decided: true,
        reasonCode: resumed.reasonCode,
        message: resumed.message,
        request: resumed.request ?? this.toApprovalRequestSummary(req),
        grant: grantApproval.grant,
        execution: resumed.execution,
      };
    }

    return {
      decided: true,
      reasonCode: 'ALLOWED_WITH_SINGLE_USE_GRANT',
      message: 'Allowed once. Single-use grant issued and synthetic execution is ready to resume.',
      request: this.toApprovalRequestSummary(req),
      grant: grantApproval.grant,
    };
  }

  private mintGrantForServerBoundRequest(
    caller: TrustedPermissionCaller,
    req: InternalApprovalRequestRecord,
    ttlSeconds: number,
  ):
    | { approved: true; grant: PermissionApprovalGrantSummary }
    | { approved: false; reasonCode: PermissionReasonCode; reason: string } {
    if (this.countActiveGrantsForOwner(caller.ownerId) >= PERMISSION_GATEWAY_BOUNDS.maxActiveGrantsPerOwner) {
      return {
        approved: false,
        reasonCode: 'GRANT_CAPACITY_REACHED',
        reason: `Active grant limit (${PERMISSION_GATEWAY_BOUNDS.maxActiveGrantsPerOwner}) reached.`,
      };
    }

    const capability = CAPABILITY_MAP.get(req.capabilityKey);
    if (!capability || capability.riskTier !== 'approval_required') {
      return {
        approved: false,
        reasonCode: 'RESTRICTED_ACTION',
        reason: 'Capability is not eligible for single-use approval.',
      };
    }

    const clampedTtl = Math.max(
      PERMISSION_GATEWAY_BOUNDS.minGrantTtlSeconds,
      Math.min(
        ttlSeconds,
        Math.min(capability.maxGrantTtlSeconds, PERMISSION_GATEWAY_BOUNDS.maxGrantTtlSeconds),
      ),
    );
    const nowMs = this.getCurrentMs();
    const grantId = `pgr_${crypto.randomBytes(18).toString('base64url')}`;

    const record: InternalGrantRecord = {
      grantId,
      ownerId: caller.ownerId,
      sessionId: caller.sessionId,
      capabilityKey: req.capabilityKey,
      adapterDomain: req.adapterDomain,
      riskTier: req.riskTier,
      canonicalResource: req.canonicalResource,
      redactedResource: req.redactedResource,
      canonicalParamsHash: req.canonicalParamsHash,
      paramsFingerprint: req.paramsFingerprint,
      projectId: req.projectId,
      planId: req.planId,
      planRevision: req.planRevision,
      stepId: req.stepId,
      agentRole: req.agentRole,
      isPrivateContext: req.isPrivateContext,
      bindingDigest: req.bindingDigest,
      issuedAtMs: nowMs,
      expiresAtMs: nowMs + clampedTtl * 1000,
      stopEpoch: this.getEmergencyStopStatus(caller.ownerId).epoch,
      status: 'active',
    };

    this.grants.set(grantId, record);
    return { approved: true, grant: this.toGrantSummary(record) };
  }

  /**
   * Safely resumes a synthetic waiting execution after owner Allow Once decision.
   * Revalidates exact revision/scope and atomically consumes the M10.1 single-use grant.
   */
  async resumeWaitingExecution(
    caller: TrustedPermissionCaller,
    requestId: string,
  ): Promise<{
    resumed: boolean;
    reasonCode: PermissionReasonCode;
    message: string;
    request?: PermissionApprovalRequestSummary;
    execution?: PermissionExecuteResult;
  }> {
    this.sweepExpiredGrants();
    const req = this.approvalRequests.get(requestId);
    if (!req) {
      return {
        resumed: false,
        reasonCode: 'APPROVAL_REQUEST_NOT_FOUND',
        message: 'Approval request was not found.',
      };
    }

    if (req.ownerId !== caller.ownerId) {
      return {
        resumed: false,
        reasonCode: 'OWNER_MISMATCH',
        message: 'Approval request does not belong to the authenticated owner.',
      };
    }

    if (req.sessionId !== caller.sessionId) {
      return {
        resumed: false,
        reasonCode: 'SESSION_MISMATCH',
        message: 'Approval request belongs to a different session.',
      };
    }

    const stopStatusBefore = this.getEmergencyStopStatus(caller.ownerId);
    if (stopStatusBefore.active) {
      return {
        resumed: false,
        reasonCode: 'EMERGENCY_STOP_ACTIVE',
        message: 'Emergency Stop is active. Waiting executions cannot resume.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    if (req.waitingExecution.status === 'completed') {
      return {
        resumed: false,
        reasonCode: 'EXECUTION_ALREADY_COMPLETED',
        message: 'Waiting synthetic execution already completed; replay blocked.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    if (req.waitingExecution.status === 'cancelled') {
      return {
        resumed: false,
        reasonCode: 'EXECUTION_CANCELLED_BY_OWNER',
        message: 'Waiting synthetic execution was cancelled by the owner or Emergency Stop.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    if (req.stopEpoch !== stopStatusBefore.epoch) {
      req.status = 'revoked';
      req.waitingExecution.status = 'cancelled';
      req.waitingExecution.updatedAtMs = this.getCurrentMs();
      req.waitingExecution.stopReason = 'emergency_stop';
      return {
        resumed: false,
        reasonCode: 'GRANT_REVOKED',
        message: 'Waiting execution was invalidated by an Emergency Stop and will never auto-resume after reset.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    if (req.status === 'expired') {
      return {
        resumed: false,
        reasonCode: 'APPROVAL_EXPIRED',
        message: 'Approval expired before execution could resume.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    if (req.status === 'revoked') {
      return {
        resumed: false,
        reasonCode: 'GRANT_REVOKED',
        message: 'Approval or single-use grant was revoked prior to resume.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    if (req.status !== 'approved' || !req.grantId) {
      return {
        resumed: false,
        reasonCode: 'EXECUTION_NOT_APPROVED',
        message: 'Synthetic execution cannot resume without an explicit Allow Once decision.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    if (this.inFlightResumeIds.has(requestId)) {
      return {
        resumed: false,
        reasonCode: 'GRANT_REPLAY_DETECTED',
        message: 'Waiting synthetic execution is already resuming; concurrent replay blocked.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    const execCaller: TrustedPermissionCaller =
      req.agentRole !== 'owner_tester' && !req.planId
        ? {
            ownerId: caller.ownerId,
            sessionId: caller.sessionId,
            requestOrigin: 'agent_runtime',
            runtimeAgentRole: req.agentRole,
            runtimeIsPrivate: req.isPrivateContext,
          }
        : caller;

    this.inFlightResumeIds.add(requestId);
    let execution: PermissionExecuteResult;
    try {
      execution = await this.executeSynthetic(execCaller, {
        capabilityKey: req.capabilityKey,
        resourceTarget: req.canonicalResource,
        actionParams: req.canonicalParams,
        projectId: req.projectId,
        planId: req.planId,
        stepId: req.stepId,
        grantId: req.grantId,
      });
    } finally {
      this.inFlightResumeIds.delete(requestId);
    }

    const nowMs = this.getCurrentMs();
    req.waitingExecution.updatedAtMs = nowMs;

    const stopStatusAfter = this.getEmergencyStopStatus(caller.ownerId);
    if (stopStatusAfter.active || stopStatusAfter.epoch !== stopStatusBefore.epoch) {
      req.status = 'revoked';
      req.waitingExecution.status = 'cancelled';
      req.waitingExecution.stopReason = 'emergency_stop';
      return {
        resumed: false,
        reasonCode: 'EMERGENCY_STOP_ACTIVE',
        message: 'Waiting execution aborted because Emergency Stop intervened during resume.',
        request: this.toApprovalRequestSummary(req),
        execution,
      };
    }

    // Re-check mid-flight cancellation, manual revocation, or session logout before marking completed
    const liveReq = this.approvalRequests.get(requestId);
    if (
      !liveReq ||
      liveReq.status === 'revoked' ||
      liveReq.waitingExecution.status === 'cancelled' ||
      liveReq.waitingExecution.status === 'revoked'
    ) {
      const wasCancelled = liveReq?.waitingExecution.status === 'cancelled';
      return {
        resumed: false,
        reasonCode: wasCancelled ? 'EXECUTION_CANCELLED_BY_OWNER' : 'GRANT_REVOKED',
        message: 'Waiting execution was cancelled or revoked before completion.',
        request: this.toApprovalRequestSummary(liveReq ?? req),
        execution,
      };
    }

    if (!execution.executed) {
      const code = execution.verdict.reasonCode;
      if (code === 'EMERGENCY_STOP_ACTIVE') {
        req.status = 'revoked';
        req.waitingExecution.status = 'cancelled';
        req.waitingExecution.stopReason = 'emergency_stop';
      } else if (code === 'GRANT_STALE_REVISION') {
        req.status = 'expired';
        req.waitingExecution.status = 'stale';
        req.waitingExecution.stopReason = 'stale_revision';
      } else if (code === 'GRANT_EXPIRED') {
        req.status = 'expired';
        req.waitingExecution.status = 'expired';
        req.waitingExecution.stopReason = 'grant_expired';
      } else if (code === 'GRANT_REVOKED') {
        req.status = 'revoked';
        req.waitingExecution.status = 'revoked';
        req.waitingExecution.stopReason = 'grant_revoked';
      }
      return {
        resumed: false,
        reasonCode: code,
        message: execution.verdict.reason,
        request: this.toApprovalRequestSummary(req),
        execution,
      };
    }

    req.waitingExecution.status = 'completed';
    req.waitingExecution.completedAtMs = nowMs;
    req.waitingExecution.syntheticOutput = execution.syntheticOutput;

    this.recordAudit(caller.ownerId, {
      eventType: 'resume_waiting',
      capabilityKey: req.capabilityKey,
      adapterDomain: req.adapterDomain,
      riskTier: req.riskTier,
      decision: 'allowed',
      reasonCode: 'ALLOWED_WITH_SINGLE_USE_GRANT',
      requestOrigin: caller.requestOrigin,
      agentRole: req.agentRole,
      isPrivateContext: req.isPrivateContext,
      privacySource: req.privacySource,
      projectId: req.projectId,
      planId: req.planId,
      planRevision: req.planRevision,
      stepId: req.stepId,
      redactedResource: req.redactedResource,
      paramsFingerprint: req.paramsFingerprint,
      grantIdPrefix: `${req.grantId.slice(0, 10)}...`,
      requestIdPrefix: `${req.requestId.slice(0, 10)}...`,
      redactionApplied: req.redactionApplied,
    });

    return {
      resumed: true,
      reasonCode: 'ALLOWED_WITH_SINGLE_USE_GRANT',
      message: 'Waiting synthetic execution resumed and completed with zero real side effects.',
      request: this.toApprovalRequestSummary(req),
      execution,
    };
  }

  /**
   * Safely cancels a pending or approved (unresumed) waiting synthetic execution and revokes any linked grant.
   */
  cancelWaitingExecution(
    caller: TrustedPermissionCaller,
    requestId: string,
    reason?: string,
  ): {
    cancelled: boolean;
    reasonCode: PermissionReasonCode;
    message: string;
    request?: PermissionApprovalRequestSummary;
  } {
    this.sweepExpiredGrants();
    if (caller.requestOrigin !== 'owner_ui') {
      return {
        cancelled: false,
        reasonCode: 'UNTRUSTED_ORIGIN_BLOCKED',
        message: 'Only authenticated owner UI requests may cancel waiting approvals.',
      };
    }

    const req = this.approvalRequests.get(requestId);
    if (!req) {
      return {
        cancelled: false,
        reasonCode: 'APPROVAL_REQUEST_NOT_FOUND',
        message: 'Approval request was not found.',
      };
    }

    if (req.ownerId !== caller.ownerId) {
      return {
        cancelled: false,
        reasonCode: 'OWNER_MISMATCH',
        message: 'Approval request does not belong to the authenticated owner.',
      };
    }

    if (req.sessionId !== caller.sessionId) {
      return {
        cancelled: false,
        reasonCode: 'SESSION_MISMATCH',
        message: 'Approval request belongs to a different session.',
      };
    }

    if (req.waitingExecution.status === 'completed') {
      return {
        cancelled: false,
        reasonCode: 'EXECUTION_ALREADY_COMPLETED',
        message: 'Completed synthetic execution cannot be cancelled.',
        request: this.toApprovalRequestSummary(req),
      };
    }

    const nowMs = this.getCurrentMs();
    const sanitizedReason = this.sanitizeFreeText(
      reason,
      PERMISSION_GATEWAY_BOUNDS.maxDecisionReasonLength,
      'Cancelled by owner.',
      false,
    );

    if (req.grantId) {
      this.revokeGrant(caller, req.grantId, 'waiting_execution_cancelled');
    }

    if (req.status === 'pending' || req.status === 'approved') {
      req.status = 'revoked';
    }
    req.decidedAtMs = req.decidedAtMs ?? nowMs;
    req.decisionReason = sanitizedReason.text;
    req.waitingExecution.status = 'cancelled';
    req.waitingExecution.updatedAtMs = nowMs;
    req.waitingExecution.stopReason = 'cancelled_by_owner';

    this.recordAudit(caller.ownerId, {
      eventType: 'cancel_waiting',
      capabilityKey: req.capabilityKey,
      adapterDomain: req.adapterDomain,
      riskTier: req.riskTier,
      decision: 'revoked',
      reasonCode: 'EXECUTION_CANCELLED_BY_OWNER',
      requestOrigin: caller.requestOrigin,
      agentRole: req.agentRole,
      isPrivateContext: req.isPrivateContext,
      privacySource: req.privacySource,
      projectId: req.projectId,
      planId: req.planId,
      planRevision: req.planRevision,
      stepId: req.stepId,
      redactedResource: req.redactedResource,
      paramsFingerprint: req.paramsFingerprint,
      ...(req.grantId ? { grantIdPrefix: `${req.grantId.slice(0, 10)}...` } : {}),
      requestIdPrefix: `${req.requestId.slice(0, 10)}...`,
      redactionApplied: req.redactionApplied || sanitizedReason.redacted,
    });

    return {
      cancelled: true,
      reasonCode: 'EXECUTION_CANCELLED_BY_OWNER',
      message: 'Waiting synthetic execution cancelled and any linked single-use grant revoked.',
      request: this.toApprovalRequestSummary(req),
    };
  }

  getSnapshot(caller: TrustedPermissionCaller): PermissionGatewaySnapshot {
    this.sweepExpiredGrants();

    const activeGrants: PermissionApprovalGrantSummary[] = [];
    for (const grant of this.grants.values()) {
      if (
        grant.ownerId === caller.ownerId &&
        grant.sessionId === caller.sessionId &&
        grant.status === 'active'
      ) {
        activeGrants.push(this.toGrantSummary(grant));
      }
    }
    activeGrants.sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));

    const approvalRequests: PermissionApprovalRequestSummary[] = [];
    const approvalCounts = {
      pending: 0,
      approved: 0,
      denied: 0,
      expired: 0,
      revoked: 0,
      total: 0,
    };
    for (const req of this.approvalRequests.values()) {
      if (req.ownerId === caller.ownerId && req.sessionId === caller.sessionId) {
        approvalRequests.push(this.toApprovalRequestSummary(req));
        approvalCounts[req.status] += 1;
        approvalCounts.total += 1;
      }
    }
    approvalRequests.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const auditLog = [...(this.auditByOwner.get(caller.ownerId) ?? [])];

    return {
      persistenceMode: 'ephemeral_memory',
      syntheticOnly: true,
      tokenConsumption: 0,
      revocationVersion: this.getRevocationVersion(caller.ownerId),
      emergencyStop: this.getEmergencyStopState(caller.ownerId),
      bounds: {
        maxActiveGrantsPerOwner: PERMISSION_GATEWAY_BOUNDS.maxActiveGrantsPerOwner,
        maxAuditEntriesPerOwner: PERMISSION_GATEWAY_BOUNDS.maxAuditEntriesPerOwner,
        maxPendingApprovalsPerOwner: PERMISSION_GATEWAY_BOUNDS.maxPendingApprovalsPerOwner,
        maxApprovalRequestsPerOwner: PERMISSION_GATEWAY_BOUNDS.maxApprovalRequestsPerOwner,
        defaultGrantTtlSeconds: PERMISSION_GATEWAY_BOUNDS.defaultGrantTtlSeconds,
        maxGrantTtlSeconds: PERMISSION_GATEWAY_BOUNDS.maxGrantTtlSeconds,
      },
      capabilities: [...SYNTHETIC_CAPABILITY_REGISTRY],
      adapterContracts: [...FUTURE_ADAPTER_CONTRACTS],
      activeGrants,
      approvalRequests,
      approvalCounts,
      auditLog,
    };
  }
}

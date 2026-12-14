import type { AgentDefinition, AgentId } from '../src/types/bloom.js';

/**
 * M09.1–M09.3 — Bloom Specialist Agent Registry
 *
 * Modular, extensible specialist definitions bound strictly to Bloom's existing
 * Universal AI Gateway, zero-cost free providers, and privacy controls.
 *
 * M09.3 Scope Boundary:
 * - Bounded sequential text/analysis delegation ONLY (executionMode: 'bounded_delegated').
 * - Requires explicit owner review before execution.
 * - Zero shell execution, filesystem writes, browser automation, external account actions,
 *   or privileged tools until M10 Permission Gateway.
 */

export const ALL_AGENT_IDS: readonly AgentId[] = [
  'research',
  'planning',
  'software_dev',
  'qa_testing',
  'documentation',
  'productivity',
  'data_analysis',
  'security_review',
] as const;

const COMMON_M09_RESTRICTIONS: readonly string[] = [
  'Bounded text & analysis delegation only (M09.3) after explicit plan review.',
  'No shell commands, filesystem writes, browser automation, or external account actions until M10.',
  'Uses only verified zero-cost providers through Bloom AI Gateway with always-active token optimization.',
];

export const AGENT_REGISTRY: Record<AgentId, AgentDefinition> = {
  research: {
    id: 'research',
    name: 'Research Specialist',
    shortLabel: 'Research',
    role: 'Synthesizes requirements, compares technical options, identifies knowledge gaps, and outlines structured investigation steps.',
    capabilities: [
      'Requirements discovery & trade-off matrices',
      'Source evaluation criteria & verification plans',
      'Literature/documentation gap analysis',
    ],
    restrictions: [
      ...COMMON_M09_RESTRICTIONS,
      'Cannot browse live web or fabricate citations/sources.',
    ],
    status: 'ready',
    executionMode: 'bounded_delegated',
    compatibleCapabilities: ['reasoning', 'long_context', 'chat'],
    minContextTokens: 32_000,
    requiresStandardPrivacy: false,
  },
  planning: {
    id: 'planning',
    name: 'Planning & Strategy Specialist',
    shortLabel: 'Planning',
    role: 'Breaks complex goals into sequenced milestones, critical-path dependencies, risk checks, and acceptance criteria.',
    capabilities: [
      'Goal decomposition & dependency ordering',
      'Milestone scoping & risk identification',
      'Deliverable definition & review checkpoints',
    ],
    restrictions: [...COMMON_M09_RESTRICTIONS],
    status: 'ready',
    executionMode: 'bounded_delegated',
    compatibleCapabilities: ['reasoning', 'chat'],
    minContextTokens: 16_000,
    requiresStandardPrivacy: false,
  },
  software_dev: {
    id: 'software_dev',
    name: 'Software Development Specialist',
    shortLabel: 'Software Dev',
    role: 'Designs modular code architecture, API contracts, data models, and safe incremental implementation steps.',
    capabilities: [
      'Component & module architecture design',
      'API contract & schema planning',
      'Incremental refactoring & migration sequencing',
    ],
    restrictions: [
      ...COMMON_M09_RESTRICTIONS,
      'Cannot edit repository files, push git branches, or execute build commands.',
    ],
    status: 'ready',
    executionMode: 'bounded_delegated',
    compatibleCapabilities: ['coding', 'reasoning'],
    minContextTokens: 32_000,
    requiresStandardPrivacy: true,
  },
  qa_testing: {
    id: 'qa_testing',
    name: 'QA & Testing Specialist',
    shortLabel: 'QA & Testing',
    role: 'Defines verification matrices, edge-case test plans, regression checklists, and measurable release gates.',
    capabilities: [
      'Unit, integration & regression test plans',
      'Edge-case & failure-mode matrices',
      'Acceptance criteria & manual QA checklists',
    ],
    restrictions: [
      ...COMMON_M09_RESTRICTIONS,
      'Cannot execute test runners or report fabricated test results.',
    ],
    status: 'ready',
    executionMode: 'bounded_delegated',
    compatibleCapabilities: ['coding', 'reasoning'],
    minContextTokens: 16_000,
    requiresStandardPrivacy: false,
  },
  documentation: {
    id: 'documentation',
    name: 'Documentation Specialist',
    shortLabel: 'Documentation',
    role: 'Structures clear technical specs, onboarding guides, decision records, changelogs, and user-facing documentation.',
    capabilities: [
      'Architecture & API documentation outlines',
      'Runbooks, handovers & release notes',
      'Clarity editing & audience tailoring',
    ],
    restrictions: [...COMMON_M09_RESTRICTIONS],
    status: 'ready',
    executionMode: 'bounded_delegated',
    compatibleCapabilities: ['chat', 'long_context'],
    minContextTokens: 16_000,
    requiresStandardPrivacy: false,
  },
  productivity: {
    id: 'productivity',
    name: 'Productivity Specialist',
    shortLabel: 'Productivity',
    role: 'Organizes personal workflows, realistic schedules, prioritized checklists, and habit or study routines.',
    capabilities: [
      'Actionable task prioritization & time-blocking',
      'Meeting/study prep & concise summaries',
      'Workflow simplification & follow-up plans',
    ],
    restrictions: [
      ...COMMON_M09_RESTRICTIONS,
      'Cannot send emails, create calendar events, or schedule background jobs.',
    ],
    status: 'ready',
    executionMode: 'bounded_delegated',
    compatibleCapabilities: ['chat', 'fast'],
    minContextTokens: 8_000,
    requiresStandardPrivacy: false,
  },
  data_analysis: {
    id: 'data_analysis',
    name: 'Data Analysis Specialist',
    shortLabel: 'Data Analysis',
    role: 'Structures quantitative analyses, KPI definitions, data validation checks, and reproducible calculation plans.',
    capabilities: [
      'Metric & KPI framework design',
      'Data cleaning & anomaly check plans',
      'Statistical & mathematical reasoning steps',
    ],
    restrictions: [
      ...COMMON_M09_RESTRICTIONS,
      'Cannot query live databases or fabricate numerical findings.',
    ],
    status: 'ready',
    executionMode: 'bounded_delegated',
    compatibleCapabilities: ['math', 'reasoning', 'coding'],
    minContextTokens: 32_000,
    requiresStandardPrivacy: true,
  },
  security_review: {
    id: 'security_review',
    name: 'Security Review Specialist',
    shortLabel: 'Security Review',
    role: 'Identifies threat boundaries, authentication/privacy risks, input validation gaps, and fail-closed hardening steps.',
    capabilities: [
      'Threat modeling & trust-boundary checklists',
      'Auth, privacy & secret-handling review plans',
      'Abuse-case & fail-closed verification steps',
    ],
    restrictions: [
      ...COMMON_M09_RESTRICTIONS,
      'Always enforces standard/private privacy posture (blocks community providers on sensitive context).',
    ],
    status: 'ready',
    executionMode: 'bounded_delegated',
    compatibleCapabilities: ['reasoning', 'coding'],
    minContextTokens: 32_000,
    requiresStandardPrivacy: true,
  },
};

export function listAgentDefinitions(): AgentDefinition[] {
  return ALL_AGENT_IDS.map((id) => AGENT_REGISTRY[id]);
}

export function isValidAgentId(value: unknown): value is AgentId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(AGENT_REGISTRY, value);
}

export function getAgentDefinition(id: AgentId): AgentDefinition {
  return AGENT_REGISTRY[id];
}

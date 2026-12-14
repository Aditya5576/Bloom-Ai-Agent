import assert from 'node:assert/strict';
import {
  CentralPermissionGateway,
  PERMISSION_GATEWAY_BOUNDS,
  type AuthoritativePlanStepContext,
  type TrustedPermissionCaller,
} from './permissionGateway.js';
import { tokenEngine } from './tokenEngine.js';
import type { AgentId } from '../src/types/bloom.js';

async function runTests(): Promise<void> {
  const ownerCaller: TrustedPermissionCaller = {
    ownerId: 'owner-m102',
    sessionId: 'sess-m102',
    requestOrigin: 'owner_ui',
  };

  const telemetryBefore = tokenEngine.getTelemetrySnapshot(ownerCaller.ownerId);
  let passed = 0;

  const serverPlans = new Map<string, AuthoritativePlanStepContext & { steps: Record<string, AgentId> }>();
  serverPlans.set('plan-std', {
    planId: 'plan-std',
    ownerId: 'owner-m102',
    projectId: 'proj-1',
    isPrivate: false,
    revisionNumber: 1,
    steps: {
      'step-dev': 'software_dev',
      'step-res': 'research',
    },
  });
  serverPlans.set('plan-priv', {
    planId: 'plan-priv',
    ownerId: 'owner-m102',
    projectId: 'proj-1',
    isPrivate: true,
    revisionNumber: 1,
    steps: {
      'step-priv-dev': 'software_dev',
    },
  });

  const planResolver = (ownerId: string, planId: string, stepId: string | null) => {
    const plan = serverPlans.get(planId);
    if (!plan || plan.ownerId !== ownerId) return { foundPlan: false as const };
    const agentId = stepId ? plan.steps[stepId] : undefined;
    return {
      foundPlan: true as const,
      foundStep: !stepId || Boolean(agentId),
      context: {
        planId: plan.planId,
        ownerId: plan.ownerId,
        projectId: plan.projectId,
        isPrivate: plan.isPrivate,
        revisionNumber: plan.revisionNumber,
        ...(stepId && agentId ? { step: { stepId, agentId } } : {}),
      },
    };
  };

  let fakeNow = Date.parse('2026-12-14T01:00:00.000Z');
  const gateway = new CentralPermissionGateway({
    planContextResolver: planResolver,
    now: () => fakeNow,
  });

  // -------------------------------------------------------------------------
  // Suite 1: Server-Bound Request Creation, Private Blocking & Duplicate Prevention
  // -------------------------------------------------------------------------
  {
    const privBlocked = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/private/journal.md',
      planId: 'plan-priv',
      stepId: 'step-priv-dev',
      purpose: 'Attempt private write preview',
    });
    assert.equal(privBlocked.created, false);
    assert.equal(privBlocked.verdict.reasonCode, 'PRIVATE_CONTEXT_DENIED');

    const restrictedBlocked = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.desktop.shell_exec_preview',
      resourceTarget: 'echo hi',
    });
    assert.equal(restrictedBlocked.created, false);
    assert.equal(restrictedBlocked.verdict.reasonCode, 'RESTRICTED_ACTION');

    const created = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/m102.md',
      actionParams: { dryRun: true, mode: 'preview' },
      planId: 'plan-std',
      stepId: 'step-dev',
      purpose: 'Write synthetic draft summary',
      projectLabel: 'Alpha Workspace',
      idempotencyKey: 'idem-m102-1',
    });
    assert.equal(created.created, true);
    if (!created.created) throw new Error('Expected approval request');
    assert.equal(created.request.status, 'pending');
    assert.equal(created.request.waitingExecution.status, 'awaiting_approval');
    assert.equal(created.request.agentRole, 'software_dev');
    assert.equal(created.request.planRevision, 1);
    assert.equal(created.request.projectId, 'proj-1');

    // Duplicate exact scope blocked
    const dupScope = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/m102.md',
      actionParams: { mode: 'preview', dryRun: true },
      planId: 'plan-std',
      stepId: 'step-dev',
    });
    assert.equal(dupScope.created, false);
    assert.equal(dupScope.verdict.reasonCode, 'APPROVAL_REQUEST_DUPLICATE');
    assert.equal(dupScope.existingRequest?.requestId, created.request.requestId);

    // Duplicate idempotencyKey blocked even with different resource
    const dupIdem = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/other.md',
      idempotencyKey: 'idem-m102-1',
    });
    assert.equal(dupIdem.created, false);
    assert.equal(dupIdem.verdict.reasonCode, 'APPROVAL_REQUEST_DUPLICATE');
    passed += 1;
  }

  // -------------------------------------------------------------------------
  // Suite 2: Owner-Only Atomic Decisions & Concurrent Decision Race
  // -------------------------------------------------------------------------
  {
    const req = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.browser.navigate_preview',
      resourceTarget: 'https://docs.example.org/m102',
      actionParams: { readOnly: true },
      purpose: 'Check synthetic documentation preview',
    });
    assert.equal(req.created, true);
    if (!req.created) throw new Error('Expected request');

    // Non-owner origin cannot decide
    const agentDecision = await gateway.decideApprovalRequest(
      {
        ownerId: ownerCaller.ownerId,
        sessionId: ownerCaller.sessionId,
        requestOrigin: 'agent_runtime',
        runtimeAgentRole: 'research',
      },
      req.request.requestId,
      'allow_once',
    );
    assert.equal(agentDecision.decided, false);
    assert.equal(agentDecision.reasonCode, 'UNTRUSTED_ORIGIN_BLOCKED');

    // Cross-session cannot decide
    const otherSession = await gateway.decideApprovalRequest(
      { ...ownerCaller, sessionId: 'sess-other' },
      req.request.requestId,
      'deny',
    );
    assert.equal(otherSession.decided, false);
    assert.equal(otherSession.reasonCode, 'SESSION_MISMATCH');

    // Concurrent Allow Once vs Deny race -> strictly 1 succeeds, 2 blocked as APPROVAL_ALREADY_DECIDED
    const race = await Promise.all([
      gateway.decideApprovalRequest(ownerCaller, req.request.requestId, 'deny', { reason: 'Not needed' }),
      gateway.decideApprovalRequest(ownerCaller, req.request.requestId, 'allow_once'),
      gateway.decideApprovalRequest(ownerCaller, req.request.requestId, 'allow_once'),
    ]);
    assert.equal(race.filter((r) => r.decided).length, 1);
    assert.equal(race.filter((r) => !r.decided && r.reasonCode === 'APPROVAL_ALREADY_DECIDED').length, 2);

    // Denied execution cannot resume
    const resumeDenied = await gateway.resumeWaitingExecution(ownerCaller, req.request.requestId);
    assert.equal(resumeDenied.resumed, false);
    assert.equal(resumeDenied.reasonCode, 'EXECUTION_NOT_APPROVED');
    passed += 1;
  }

  // -------------------------------------------------------------------------
  // Suite 3: Safe Resume, Concurrent Resume Protection & Auto-Resume Single-Use
  // -------------------------------------------------------------------------
  {
    const req = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.mcp.invoke_tool_preview',
      resourceTarget: 'workspace/mcp/check.json',
      actionParams: { tool: 'synthetic_lint', dryRun: true },
      purpose: 'Synthetic lint check awaiting approval',
    });
    assert.equal(req.created, true);
    if (!req.created) throw new Error('Expected request');

    const allowed = await gateway.decideApprovalRequest(
      ownerCaller,
      req.request.requestId,
      'allow_once',
    );
    assert.equal(allowed.decided, true);
    assert.equal(allowed.request?.status, 'approved');
    assert.equal(allowed.request?.waitingExecution.status, 'ready_to_resume');

    // 5 concurrent resume calls -> strictly 1 succeeds, 4 blocked (single-use grant!)
    const resumeRace = await Promise.all(
      Array.from({ length: 5 }, () =>
        gateway.resumeWaitingExecution(ownerCaller, req.request.requestId),
      ),
    );
    assert.equal(resumeRace.filter((r) => r.resumed).length, 1);
    assert.equal(
      resumeRace.filter(
        (r) =>
          !r.resumed &&
          (r.reasonCode === 'GRANT_REPLAY_DETECTED' || r.reasonCode === 'EXECUTION_ALREADY_COMPLETED'),
      ).length,
      4,
    );

    // Subsequent resume blocked
    const replayResume = await gateway.resumeWaitingExecution(ownerCaller, req.request.requestId);
    assert.equal(replayResume.resumed, false);
    assert.equal(replayResume.reasonCode, 'EXECUTION_ALREADY_COMPLETED');

    // Allow Once & Auto-Resume completes and leaves zero active remembered grants
    const autoReq = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.account.draft_message_preview',
      resourceTarget: 'draft:m102-summary',
      actionParams: { channel: 'draft_only', send: false },
      purpose: 'Draft status summary',
    });
    assert.equal(autoReq.created, true);
    if (!autoReq.created) throw new Error('Expected autoReq');
    const autoDecide = await gateway.decideApprovalRequest(
      ownerCaller,
      autoReq.request.requestId,
      'allow_once',
      { autoResume: true },
    );
    assert.equal(autoDecide.decided, true);
    assert.equal(autoDecide.execution?.executed, true);
    assert.equal(autoDecide.execution?.syntheticOutput?.sideEffectsPerformed, false);
    assert.equal(autoDecide.request?.waitingExecution.status, 'completed');
    assert.equal(gateway.getSnapshot(ownerCaller).activeGrants.length, 0);
    passed += 1;
  }

  // -------------------------------------------------------------------------
  // Suite 4: Stale Revision Rejection, Expiry & Safe Cancellation / Revocation Sync
  // -------------------------------------------------------------------------
  {
    // Stale revision rejected at decision time
    const staleDecideReq = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/stale-decide.md',
      planId: 'plan-std',
      stepId: 'step-dev',
    });
    assert.equal(staleDecideReq.created, true);
    if (!staleDecideReq.created) throw new Error('Expected staleDecideReq');

    serverPlans.get('plan-std')!.revisionNumber = 2;
    const staleDecision = await gateway.decideApprovalRequest(
      ownerCaller,
      staleDecideReq.request.requestId,
      'allow_once',
    );
    assert.equal(staleDecision.decided, false);
    assert.equal(staleDecision.reasonCode, 'GRANT_STALE_REVISION');
    assert.equal(staleDecision.request?.waitingExecution.status, 'stale');

    // Stale revision rejected at resume time
    const staleResumeReq = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/stale-resume.md',
      planId: 'plan-std',
      stepId: 'step-dev',
    });
    assert.equal(staleResumeReq.created, true);
    if (!staleResumeReq.created) throw new Error('Expected staleResumeReq');
    const approvedRev2 = await gateway.decideApprovalRequest(
      ownerCaller,
      staleResumeReq.request.requestId,
      'allow_once',
    );
    assert.equal(approvedRev2.decided, true);

    serverPlans.get('plan-std')!.revisionNumber = 3;
    const staleResume = await gateway.resumeWaitingExecution(
      ownerCaller,
      staleResumeReq.request.requestId,
    );
    assert.equal(staleResume.resumed, false);
    assert.equal(staleResume.reasonCode, 'GRANT_STALE_REVISION');
    assert.equal(staleResume.request?.waitingExecution.status, 'stale');

    // Expiry sweep transitions pending request to expired
    const expReq = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.browser.navigate_preview',
      resourceTarget: 'https://docs.example.org/expiring',
      ttlSeconds: 15,
    });
    assert.equal(expReq.created, true);
    if (!expReq.created) throw new Error('Expected expReq');
    fakeNow += 20_000;
    const expDecision = await gateway.decideApprovalRequest(
      ownerCaller,
      expReq.request.requestId,
      'allow_once',
    );
    assert.equal(expDecision.decided, false);
    assert.equal(expDecision.reasonCode, 'APPROVAL_EXPIRED');
    assert.equal(expDecision.request?.status, 'expired');
    assert.equal(expDecision.request?.waitingExecution.status, 'expired');

    // Safe cancellation of approved unresumed request revokes linked grant
    const cancelReq = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/cancel-me.md',
    });
    assert.equal(cancelReq.created, true);
    if (!cancelReq.created) throw new Error('Expected cancelReq');
    const approvedForCancel = await gateway.decideApprovalRequest(
      ownerCaller,
      cancelReq.request.requestId,
      'allow_once',
    );
    assert.equal(approvedForCancel.decided, true);
    const cancelled = gateway.cancelWaitingExecution(
      ownerCaller,
      cancelReq.request.requestId,
      'Owner cancelled run',
    );
    assert.equal(cancelled.cancelled, true);
    assert.equal(cancelled.request?.status, 'revoked');
    assert.equal(cancelled.request?.waitingExecution.status, 'cancelled');
    assert.equal(cancelled.request?.grantStatus, 'revoked');
    const resumeCancelled = await gateway.resumeWaitingExecution(
      ownerCaller,
      cancelReq.request.requestId,
    );
    assert.equal(resumeCancelled.resumed, false);
    assert.equal(resumeCancelled.reasonCode, 'EXECUTION_CANCELLED_BY_OWNER');

    // Direct M10.1 revokeGrant syncs linked approval request to revoked
    const syncReq = gateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/revoke-sync.md',
    });
    assert.equal(syncReq.created, true);
    if (!syncReq.created) throw new Error('Expected syncReq');
    const approvedForSync = await gateway.decideApprovalRequest(
      ownerCaller,
      syncReq.request.requestId,
      'allow_once',
    );
    assert.equal(approvedForSync.decided, true);
    assert.ok(approvedForSync.grant?.grantId);
    gateway.revokeGrant(ownerCaller, approvedForSync.grant!.grantId);
    const afterGrantRevoke = gateway
      .getSnapshot(ownerCaller)
      .approvalRequests.find((r) => r.requestId === syncReq.request.requestId);
    assert.equal(afterGrantRevoke?.status, 'revoked');
    assert.equal(afterGrantRevoke?.waitingExecution.status, 'revoked');
    passed += 1;
  }

  // -------------------------------------------------------------------------
  // Suite 5: Redaction, Bounded Inbox Queue, Logout Clear & Zero AI Tokens
  // -------------------------------------------------------------------------
  {
    const boundedGateway = new CentralPermissionGateway({ now: () => fakeNow });

    const redReq = boundedGateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.browser.navigate_preview',
      resourceTarget: 'https://docs.example.org/view?token=secret_abc_999',
      purpose: 'Read doc using Bearer secret_tok_987654321 for alice@example.com',
    });
    assert.equal(redReq.created, true);
    if (!redReq.created) throw new Error('Expected redReq');
    const serialized = JSON.stringify(boundedGateway.getSnapshot(ownerCaller));
    assert.equal(serialized.includes('secret_abc_999'), false);
    assert.equal(serialized.includes('secret_tok_987654321'), false);
    assert.equal(serialized.includes('alice@example.com'), false);
    assert.equal(redReq.request.redactionApplied, true);

    // Fill pending queue up to hard bound
    for (let i = 1; i < PERMISSION_GATEWAY_BOUNDS.maxPendingApprovalsPerOwner; i += 1) {
      const r = boundedGateway.createApprovalRequest(ownerCaller, {
        capabilityKey: 'synthetic.filesystem.write_preview',
        resourceTarget: `workspace/drafts/queue-${i}.md`,
      });
      assert.equal(r.created, true);
    }
    const overflow = boundedGateway.createApprovalRequest(ownerCaller, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/queue-overflow.md',
    });
    assert.equal(overflow.created, false);
    assert.equal(overflow.verdict.reasonCode, 'APPROVAL_QUEUE_FULL');

    // Logout purges all session approval requests and grants
    boundedGateway.revokeAllForOwner(ownerCaller.ownerId, 'session_logout');
    const afterLogout = boundedGateway.getSnapshot(ownerCaller);
    assert.equal(afterLogout.approvalRequests.length, 0);
    assert.equal(afterLogout.activeGrants.length, 0);
    assert.equal(afterLogout.auditLog.length, 0);

    // Verify 0 Token Engine requests/tokens consumed
    const telemetryAfter = tokenEngine.getTelemetrySnapshot(ownerCaller.ownerId);
    assert.equal(telemetryAfter.totals.requests, telemetryBefore.totals.requests);
    assert.equal(telemetryAfter.totals.actualTotalTokens, telemetryBefore.totals.actualTotalTokens);
    passed += 1;
  }

  console.log(`M10.2 Approval Dashboard security QA passed: ${passed}/5 suites (0 live AI calls, 0 tokens).`);
}

runTests().catch((err) => {
  console.error('M10.2 security test failure:', err);
  process.exit(1);
});

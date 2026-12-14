import assert from 'node:assert/strict';
import {
  CentralPermissionGateway,
  EMERGENCY_STOP_RESET_CONFIRMATION,
  type TrustedPermissionCaller,
} from './permissionGateway.ts';
import { TaskExecutionManager } from './taskExecutor.ts';
import { tokenEngine } from './tokenEngine.ts';
import {
  unlockIsolatedOwner,
  revokeSessionJti,
  verifyBearerToken,
} from './auth.ts';

function buildSafePlanResolver(taskManager: TaskExecutionManager) {
  return (ownerId: string, planId: string, stepId?: string | null) => {
    let record = null;
    try {
      record = taskManager.getPlanRecord(ownerId, planId);
    } catch {
      return { foundPlan: false as const };
    }
    if (!record) return { foundPlan: false as const };
    const matchedStep = stepId ? record.steps.find((s) => s.id === stepId) : undefined;
    return {
      foundPlan: true as const,
      foundStep: !stepId || Boolean(matchedStep),
      context: {
        planId: record.planId,
        ownerId: record.ownerId,
        projectId: record.projectId,
        isPrivate: record.isPrivate,
        revisionNumber: record.revisionNumber ?? 1,
        ...(matchedStep ? { step: { stepId: matchedStep.id, agentId: matchedStep.agentId } } : {}),
      },
    };
  };
}

async function runTests() {
  let passed = 0;

  const ownerA_S1: TrustedPermissionCaller = {
    ownerId: 'owner_m104_a',
    sessionId: 'sess_m104_a1',
    requestOrigin: 'owner_ui',
  };
  const ownerA_S2: TrustedPermissionCaller = {
    ownerId: 'owner_m104_a',
    sessionId: 'sess_m104_a2',
    requestOrigin: 'owner_ui',
  };
  const ownerB_S1: TrustedPermissionCaller = {
    ownerId: 'owner_m104_b',
    sessionId: 'sess_m104_b1',
    requestOrigin: 'owner_ui',
  };

  const telemetryBefore = tokenEngine.getTelemetrySnapshot(ownerA_S1.ownerId);

  // -------------------------------------------------------------------------
  // Suite 1: Emergency Stop Reset Boundary Persists Across Logout & Re-Login
  // -------------------------------------------------------------------------
  {
    const taskManager = new TaskExecutionManager();
    const gateway = new CentralPermissionGateway({
      planContextResolver: buildSafePlanResolver(taskManager),
      abortActiveAgentRuns: (ownerId, reason) =>
        taskManager.emergencyStopActiveRunsForOwner(ownerId, reason),
    });
    taskManager.setEmergencyStopChecker((ownerId) => gateway.getEmergencyStopStatus(ownerId));

    const preGrant = gateway.approveOnce(ownerA_S1, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/notes/reset-boundary.md',
    });
    assert.equal(preGrant.approved, true);
    if (!preGrant.approved) throw new Error('Expected pre-stop grant');

    // Activate Emergency Stop in session 1
    const stopRes = gateway.activateEmergencyStop(ownerA_S1, 'Suspected unexpected action');
    assert.equal(stopRes.activated, true);
    assert.equal(stopRes.emergencyStop.active, true);
    const stopEpoch = stopRes.emergencyStop.epoch;
    assert.ok(stopEpoch >= 1);

    // Owner logs out of session 1 — must purge grants/approvals but NEVER clear Emergency Stop
    gateway.revokeAllForOwner(ownerA_S1.ownerId, 'session_logout');

    // Owner re-authenticates in session 2 — Emergency Stop MUST remain active with same epoch
    const snapS2 = gateway.getSnapshot(ownerA_S2);
    assert.equal(snapS2.emergencyStop.active, true);
    assert.equal(snapS2.emergencyStop.epoch, stopEpoch);
    assert.equal(snapS2.activeGrants.length, 0);
    assert.equal(snapS2.approvalRequests.length, 0);

    // Execution and new grants remain blocked after logout/re-login
    const blockedEval = gateway.evaluate(ownerA_S2, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/notes/reset-boundary.md',
    });
    assert.equal(blockedEval.decision, 'denied');
    assert.equal(blockedEval.reasonCode, 'EMERGENCY_STOP_ACTIVE');

    // Plan review also remains blocked via Emergency Stop checker
    assert.throws(
      () =>
        taskManager.reviewPlan(ownerA_S2.ownerId, 'plan_after_logout_stop', {
          objective: 'Attempt plan review after logout while emergency stop active',
          steps: [
            {
              id: 's1',
              order: 1,
              title: 'Step 1',
              agentId: 'research',
              description: 'Check boundary',
              dependsOn: [],
              expectedOutput: 'Boundary verification summary',
              complexity: 'low',
              status: 'pending',
            },
          ],
        }),
      (err: unknown) => (err as { code?: string })?.code === 'EMERGENCY_STOP_ACTIVE',
    );

    // Reset requires explicit confirmation & matching epoch
    const badReset = gateway.resetEmergencyStop(ownerA_S2, {
      confirmation: EMERGENCY_STOP_RESET_CONFIRMATION,
      expectedEpoch: stopEpoch + 99,
    });
    assert.equal(badReset.reset, false);
    assert.equal(badReset.reasonCode, 'EMERGENCY_STOP_RACE_CONFLICT');

    const goodReset = gateway.resetEmergencyStop(ownerA_S2, {
      confirmation: EMERGENCY_STOP_RESET_CONFIRMATION,
      expectedEpoch: stopEpoch,
      reason: 'Verified owner reset after re-login',
    });
    assert.equal(goodReset.reset, true);
    assert.equal(goodReset.emergencyStop.active, false);
    assert.equal(goodReset.emergencyStop.epoch, stopEpoch + 1);

    // Pre-stop grant from session 1 cannot replay even after reset
    const replayAfterReset = await gateway.executeSynthetic(ownerA_S2, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/notes/reset-boundary.md',
      grantId: preGrant.grant.grantId,
    });
    assert.equal(replayAfterReset.executed, false);
    assert.equal(replayAfterReset.verdict.reasonCode, 'GRANT_NOT_FOUND');
    passed += 1;
  }

  // -------------------------------------------------------------------------
  // Suite 2: Cross-Owner Plan Fail-Closed & Private Plan Immutability
  // -------------------------------------------------------------------------
  {
    const taskManager = new TaskExecutionManager();
    const gateway = new CentralPermissionGateway({
      planContextResolver: buildSafePlanResolver(taskManager),
    });

    const nowIso = new Date().toISOString();
    const privatePlan = taskManager.registerGeneratedPlan(ownerA_S1.ownerId, {
      id: 'plan_m104_private',
      objective: 'Private confidential audit workflow',
      summary: 'Private plan summary',
      projectId: 'proj_secret_a',
      isPrivate: true,
      selectedAgentIds: ['research'],
      status: 'ready_for_review',
      executionNotice: 'bounded_delegated_m09_3',
      createdAt: nowIso,
      updatedAt: nowIso,
      steps: [
        {
          id: 'step_1',
          order: 1,
          title: 'Private step',
          agentId: 'research',
          description: 'Analyze private spec',
          dependsOn: [],
          expectedOutput: 'Private analysis output',
          complexity: 'low',
          status: 'pending',
        },
      ],
    });

    // Cross-owner reference fails closed with PLAN_NOT_FOUND (no unhandled FORBIDDEN_PLAN throw)
    const crossOwnerVerdict = gateway.evaluate(ownerB_S1, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/notes/probe.md',
      planId: privatePlan.planId,
      stepId: 'step_1',
    });
    assert.equal(crossOwnerVerdict.decision, 'denied');
    assert.equal(crossOwnerVerdict.reasonCode, 'PLAN_NOT_FOUND');

    // Attempt to downgrade private plan to non-private via reviewPlan must preserve isPrivate=true
    const reviewed = taskManager.reviewPlan(ownerA_S1.ownerId, privatePlan.planId, {
      objective: 'Private confidential audit workflow',
      projectId: 'proj_other_attempt',
      isPrivate: false,
      steps: [
        {
          id: 'step_1',
          order: 1,
          title: 'Private step',
          agentId: 'research',
          description: 'Analyze private spec',
          dependsOn: [],
          expectedOutput: 'Private analysis output',
          complexity: 'low',
          status: 'pending',
        },
      ],
    });
    assert.equal(reviewed.isPrivate, true);
    assert.equal(reviewed.projectId, 'proj_secret_a');

    // Approval-required action on that private plan remains hard-blocked
    const privateApprovalAttempt = gateway.createApprovalRequest(ownerA_S1, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/notes/private-leak.md',
      planId: privatePlan.planId,
      stepId: 'step_1',
      projectId: 'proj_secret_a',
      simulatePrivateContext: false,
    });
    assert.equal(privateApprovalAttempt.created, false);
    assert.equal(privateApprovalAttempt.verdict.reasonCode, 'PRIVATE_CONTEXT_DENIED');
    passed += 1;
  }

  // -------------------------------------------------------------------------
  // Suite 3: Concurrent Resume Overlap & Mid-Flight Cancellation Race
  // -------------------------------------------------------------------------
  {
    let releaseHook: (() => void) | null = null;
    let hookEnteredResolve: (() => void) | null = null;
    const hookEntered = new Promise<void>((resolve) => {
      hookEnteredResolve = resolve;
    });

    const raceGateway = new CentralPermissionGateway({
      onAfterGrantClaim: async () => {
        hookEnteredResolve?.();
        await new Promise<void>((resolve) => {
          releaseHook = resolve;
        });
      },
    });

    const created = raceGateway.createApprovalRequest(ownerA_S1, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/race-cancel.md',
      purpose: 'Verify concurrent resume and mid-flight cancel safety',
    });
    assert.equal(created.created, true);
    if (!created.created) throw new Error('Expected approval request');

    const decided = await raceGateway.decideApprovalRequest(
      ownerA_S1,
      created.request.requestId,
      'allow_once',
      { autoResume: false },
    );
    assert.equal(decided.decided, true);

    // Start first resume (pauses in onAfterGrantClaim)
    const firstResumePromise = raceGateway.resumeWaitingExecution(
      ownerA_S1,
      created.request.requestId,
    );
    await hookEntered;

    // Concurrent second resume attempt must be rejected immediately by in-flight lock
    const overlappingResume = await raceGateway.resumeWaitingExecution(
      ownerA_S1,
      created.request.requestId,
    );
    assert.equal(overlappingResume.resumed, false);
    assert.equal(overlappingResume.reasonCode, 'GRANT_REPLAY_DETECTED');

    // Mid-flight owner cancellation while first resume is still awaiting dispatch
    const midCancel = raceGateway.cancelWaitingExecution(
      ownerA_S1,
      created.request.requestId,
      'Cancelled mid-flight by owner',
    );
    assert.equal(midCancel.cancelled, true);

    // Release paused first resume — MUST abort and MUST NOT overwrite cancelled status to completed
    const triggerRelease = releaseHook as (() => void) | null;
    triggerRelease?.();
    const firstResumeResult = await firstResumePromise;
    assert.equal(firstResumeResult.resumed, false);
    assert.ok(
      firstResumeResult.reasonCode === 'EXECUTION_CANCELLED_BY_OWNER' ||
        firstResumeResult.reasonCode === 'GRANT_REVOKED',
    );
    const finalSnap = raceGateway.getSnapshot(ownerA_S1);
    const reqFinal = finalSnap.approvalRequests.find(
      (r) => r.requestId === created.request.requestId,
    );
    assert.ok(reqFinal);
    assert.equal(reqFinal.status, 'revoked');
    assert.equal(reqFinal.waitingExecution.status, 'cancelled');
    passed += 1;
  }

  // -------------------------------------------------------------------------
  // Suite 4: Stale/Revoked Session Token Rejection & Cross-Session Isolation
  // -------------------------------------------------------------------------
  {
    const prevAuthMode = process.env.BLOOM_AUTH_MODE;
    const prevPasscode = process.env.BLOOM_PREVIEW_PASSCODE;
    const fixturePasscode = `qa-fixture-${Date.now()}`;
    process.env.BLOOM_AUTH_MODE = 'preview';
    process.env.BLOOM_PREVIEW_PASSCODE = fixturePasscode;
    try {
      const uaGood = 'Mozilla/5.0 Bloom-QA-Agent';
      const uaOther = 'Mozilla/5.0 Different-Client';
      const issued = await unlockIsolatedOwner(fixturePasscode, '127.0.0.1', uaGood);

      // Valid token + matching UA passes
      const valid = await verifyBearerToken(issued.accessToken, uaGood);
      assert.ok(valid);
      assert.ok(valid.ownerId.length > 0);
      assert.ok(valid.jti);

      // UA mismatch fails closed
      const wrongUa = await verifyBearerToken(issued.accessToken, uaOther);
      assert.equal(wrongUa, null);

      // Revoking JTI invalidates token immediately (stale session rejected)
      revokeSessionJti(valid.jti);
      const afterRevoke = await verifyBearerToken(issued.accessToken, uaGood);
      assert.equal(afterRevoke, null);
    } finally {
      if (prevAuthMode === undefined) delete process.env.BLOOM_AUTH_MODE;
      else process.env.BLOOM_AUTH_MODE = prevAuthMode;
      if (prevPasscode === undefined) delete process.env.BLOOM_PREVIEW_PASSCODE;
      else process.env.BLOOM_PREVIEW_PASSCODE = prevPasscode;
    }

    // Cross-session grant & approval isolation (session_1 -> session_2 blocked with SESSION_MISMATCH)
    const sessionGateway = new CentralPermissionGateway();
    const s1Req = sessionGateway.createApprovalRequest(ownerA_S1, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/session-bound.md',
    });
    assert.equal(s1Req.created, true);
    if (!s1Req.created) throw new Error('Expected session-bound request');

    const crossSessionDecide = await sessionGateway.decideApprovalRequest(
      ownerA_S2,
      s1Req.request.requestId,
      'allow_once',
    );
    assert.equal(crossSessionDecide.decided, false);
    assert.equal(crossSessionDecide.reasonCode, 'SESSION_MISMATCH');

    const s1Grant = sessionGateway.approveOnce(ownerA_S1, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/session-grant.md',
    });
    assert.equal(s1Grant.approved, true);
    if (!s1Grant.approved) throw new Error('Expected session-bound grant');

    const crossSessionExec = await sessionGateway.executeSynthetic(ownerA_S2, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/session-grant.md',
      grantId: s1Grant.grant.grantId,
    });
    assert.equal(crossSessionExec.executed, false);
    assert.equal(crossSessionExec.verdict.reasonCode, 'SESSION_MISMATCH');

    // Verify 0 Token Engine calls or tokens consumed across all 4 suites
    const telemetryAfter = tokenEngine.getTelemetrySnapshot(ownerA_S1.ownerId);
    assert.equal(telemetryAfter.totals.requests, telemetryBefore.totals.requests);
    assert.equal(telemetryAfter.totals.actualTotalTokens, telemetryBefore.totals.actualTotalTokens);
    passed += 1;
  }

  console.log(
    `M10.4 Security Integration QA passed: ${passed}/4 suites (0 live AI calls, 0 tokens).`,
  );
}

runTests().catch((err) => {
  console.error('M10.4 security integration QA failure:', err);
  process.exit(1);
});

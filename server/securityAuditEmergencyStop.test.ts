import assert from 'node:assert/strict';
import {
  CentralPermissionGateway,
  EMERGENCY_STOP_RESET_CONFIRMATION,
  PERMISSION_GATEWAY_BOUNDS,
  type TrustedPermissionCaller,
} from './permissionGateway.js';
import { TaskExecutionManager } from './taskExecutor.js';
import { BloomTokenEngine } from './tokenEngine.js';
import type { AIGateway } from './aiGateway.js';
import type {
  AIStreamEvent,
  TaskExecutionStreamEvent,
  TaskPlan,
} from '../src/types/bloom.js';

function makePlan(id: string, projectId: string | null = 'proj-sec', isPrivate = false): TaskPlan {
  const now = new Date().toISOString();
  return {
    id,
    objective: `Synthetic test plan ${id}`,
    summary: 'Deterministic mocked plan for M10.3 security tests.',
    projectId,
    isPrivate,
    status: 'ready_for_review',
    selectedAgentIds: ['planning', 'software_dev'],
    steps: [
      {
        id: 'step-1',
        order: 1,
        title: 'First deterministic step',
        description: 'Run step one under mock gateway.',
        agentId: 'planning',
        dependsOn: [],
        expectedOutput: 'Step 1 deliverable',
        complexity: 'low',
        status: 'planned',
      },
      {
        id: 'step-2',
        order: 2,
        title: 'Second deterministic step',
        description: 'Run step two depending on step one.',
        agentId: 'software_dev',
        dependsOn: ['step-1'],
        expectedOutput: 'Step 2 deliverable',
        complexity: 'low',
        status: 'planned',
      },
    ],
    createdAt: now,
    updatedAt: now,
    executionNotice: 'bounded_delegated_m09_3',
  };
}

function createMockGateway(
  tokenEngine: BloomTokenEngine,
  onStreamCall: (args: {
    signal?: AbortSignal;
    onEvent: (event: AIStreamEvent) => void;
    callIndex: number;
  }) => Promise<void>,
): AIGateway {
  let callIndex = 0;
  const mock = {
    tokenEngine,
    getConfig: () => ({ routingMode: 'auto' as const }),
    getEffectiveModelConfigFingerprint: () => 'mock-free-v1',
    streamChat: async (args: {
      signal?: AbortSignal;
      onEvent: (event: AIStreamEvent) => void;
    }) => {
      callIndex += 1;
      await onStreamCall({ ...args, callIndex });
    },
  };
  return mock as unknown as AIGateway;
}

async function runTests(): Promise<void> {
  let passed = 0;

  const ownerA: TrustedPermissionCaller = {
    ownerId: 'owner-m103-a',
    sessionId: 'sess-m103-a',
    requestOrigin: 'owner_ui',
  };
  const ownerB: TrustedPermissionCaller = {
    ownerId: 'owner-m103-b',
    sessionId: 'sess-m103-b',
    requestOrigin: 'owner_ui',
  };
  const agentCallerA: TrustedPermissionCaller = {
    ownerId: 'owner-m103-a',
    sessionId: 'sess-m103-a',
    requestOrigin: 'agent_runtime',
  };
  const promptCallerA: TrustedPermissionCaller = {
    ownerId: 'owner-m103-a',
    sessionId: 'sess-m103-a',
    requestOrigin: 'prompt_derived',
  };

  const isolatedTokenEngine = new BloomTokenEngine();
  const telemetryBeforeA = isolatedTokenEngine.getTelemetrySnapshot(ownerA.ownerId);

  const taskManager = new TaskExecutionManager();
  let fakeNow = Date.parse('2026-12-14T04:00:00.000Z');

  const gateway = new CentralPermissionGateway({
    now: () => fakeNow,
    planContextResolver: (ownerId, planId, stepId) => {
      try {
        const rec = taskManager.getPlanRecord(ownerId, planId);
        if (!rec) return { foundPlan: false };
        const matchedStep = stepId ? rec.steps.find((s) => s.id === stepId) : undefined;
        return {
          foundPlan: true,
          foundStep: !stepId || Boolean(matchedStep),
          context: {
            planId: rec.planId,
            ownerId: rec.ownerId,
            projectId: rec.projectId,
            isPrivate: rec.isPrivate,
            revisionNumber: rec.revisionNumber ?? 1,
            ...(matchedStep ? { step: { stepId: matchedStep.id, agentId: matchedStep.agentId } } : {}),
          },
        };
      } catch {
        return { foundPlan: false };
      }
    },
    abortActiveAgentRuns: (ownerId, reason) =>
      taskManager.emergencyStopActiveRunsForOwner(ownerId, reason),
  });
  taskManager.setEmergencyStopChecker((ownerId) => gateway.getEmergencyStopStatus(ownerId));

  // -------------------------------------------------------------------------
  // Suite 1: Owner-Only Emergency Stop & Reset Enforcement
  // -------------------------------------------------------------------------
  {
    const agentStop = gateway.activateEmergencyStop(agentCallerA, 'Attempt from agent runtime');
    assert.equal(agentStop.activated, false);
    assert.equal(agentStop.reasonCode, 'UNTRUSTED_ORIGIN_BLOCKED');

    const promptStop = gateway.activateEmergencyStop(promptCallerA, 'Attempt from prompt');
    assert.equal(promptStop.activated, false);
    assert.equal(promptStop.reasonCode, 'UNTRUSTED_ORIGIN_BLOCKED');
    assert.equal(gateway.isEmergencyStopActive(ownerA.ownerId), false);

    // Reset while inactive fails cleanly
    const resetInactive = gateway.resetEmergencyStop(ownerA, {
      confirmation: EMERGENCY_STOP_RESET_CONFIRMATION,
    });
    assert.equal(resetInactive.reset, false);
    assert.equal(resetInactive.reasonCode, 'EMERGENCY_STOP_NOT_ACTIVE');

    // Activate as owner
    const activated = gateway.activateEmergencyStop(ownerA, 'Routine drill');
    assert.equal(activated.activated, true);
    assert.equal(activated.reasonCode, 'EMERGENCY_STOP_ACTIVATED');
    assert.equal(activated.emergencyStop.active, true);
    assert.equal(activated.emergencyStop.autoResumeAllowed, false);
    assert.equal(activated.emergencyStop.epoch, 1);

    // Non-owner origins cannot reset
    const agentReset = gateway.resetEmergencyStop(agentCallerA, {
      confirmation: EMERGENCY_STOP_RESET_CONFIRMATION,
    });
    assert.equal(agentReset.reset, false);
    assert.equal(agentReset.reasonCode, 'UNTRUSTED_ORIGIN_BLOCKED');

    // Missing or wrong confirmation phrase rejected
    const badConfirm = gateway.resetEmergencyStop(ownerA, {
      confirmation: 'yes reset',
    });
    assert.equal(badConfirm.reset, false);
    assert.equal(badConfirm.reasonCode, 'EMERGENCY_STOP_CONFIRMATION_REQUIRED');
    assert.equal(gateway.isEmergencyStopActive(ownerA.ownerId), true);

    // Stale expectedEpoch rejected (stop/reset race conflict)
    const staleEpoch = gateway.resetEmergencyStop(ownerA, {
      confirmation: EMERGENCY_STOP_RESET_CONFIRMATION,
      expectedEpoch: 99,
    });
    assert.equal(staleEpoch.reset, false);
    assert.equal(staleEpoch.reasonCode, 'EMERGENCY_STOP_RACE_CONFLICT');
    assert.equal(gateway.isEmergencyStopActive(ownerA.ownerId), true);

    // Owner B is completely unaffected by Owner A's Emergency Stop
    assert.equal(gateway.isEmergencyStopActive(ownerB.ownerId), false);
    const ownerBEval = gateway.evaluate(ownerB, {
      capabilityKey: 'synthetic.workspace.inspect_metadata',
      resourceTarget: 'workspace/status.json',
    });
    assert.equal(ownerBEval.decision, 'allowed');

    // Explicit owner reset succeeds and advances monotonic epoch
    const resetOk = gateway.resetEmergencyStop(ownerA, {
      confirmation: EMERGENCY_STOP_RESET_CONFIRMATION,
      expectedEpoch: 1,
      reason: 'Drill verified',
    });
    assert.equal(resetOk.reset, true);
    assert.equal(resetOk.reasonCode, 'EMERGENCY_STOP_RESET');
    assert.equal(resetOk.emergencyStop.active, false);
    assert.equal(resetOk.emergencyStop.epoch, 2);
    passed += 1;
  }

  // -------------------------------------------------------------------------
  // Suite 2: Full Central Propagation (Active Run + Paused Plan + Approvals + Grants)
  //          & Permanent No-Auto-Resume Guarantee
  // -------------------------------------------------------------------------
  {
    // 1. Register & review active running plan + paused plan for owner A
    const runningPlan = makePlan('plan-running', 'proj-sec');
    taskManager.registerGeneratedPlan(ownerA.ownerId, runningPlan);
    taskManager.reviewPlan(ownerA.ownerId, runningPlan.id, {
      objective: runningPlan.objective,
      summary: runningPlan.summary,
      projectId: runningPlan.projectId,
      isPrivate: false,
      steps: runningPlan.steps,
    });

    const pausedPlan = makePlan('plan-paused', 'proj-sec');
    taskManager.registerGeneratedPlan(ownerA.ownerId, pausedPlan);
    taskManager.reviewPlan(ownerA.ownerId, pausedPlan.id, {
      objective: pausedPlan.objective,
      summary: pausedPlan.summary,
      projectId: pausedPlan.projectId,
      isPrivate: false,
      steps: pausedPlan.steps,
    });

    // Pause `plan-paused` cleanly after step-1 using deterministic mock gateway
    const pauseMock = createMockGateway(isolatedTokenEngine, async ({ onEvent, callIndex }) => {
      if (callIndex === 1) {
        taskManager.requestPause(ownerA.ownerId, pausedPlan.id);
      }
      onEvent({
        type: 'meta',
        provider: 'openrouter',
        model: 'mock/free',
        requestId: `mock-req-${callIndex}`,
        routingMode: 'auto',
      });
      onEvent({ type: 'delta', text: 'Step 1 ok' });
      onEvent({
        type: 'done',
        latencyMs: 5,
      });
    });
    await taskManager.executePlan(pauseMock, ownerA.ownerId, pausedPlan.id, { idempotencyKey: 'idem-pause-1' }, {
      onEvent: () => {},
    });
    assert.equal(taskManager.getPlanRecord(ownerA.ownerId, pausedPlan.id)?.status, 'paused');

    // 2. Create one pending approval, one approved ready_to_resume approval, and one direct single-use grant
    const pendingReq = gateway.createApprovalRequest(ownerA, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/pending.md',
      planId: runningPlan.id,
      stepId: 'step-2',
      purpose: 'Pending synthetic write',
    });
    assert.equal(pendingReq.created, true);
    if (!pendingReq.created) throw new Error('Expected pendingReq');

    const readyReq = gateway.createApprovalRequest(ownerA, {
      capabilityKey: 'synthetic.browser.navigate_preview',
      resourceTarget: 'https://docs.example.org/spec',
      purpose: 'Approved waiting synthetic run',
    });
    assert.equal(readyReq.created, true);
    if (!readyReq.created) throw new Error('Expected readyReq');
    const decidedReady = await gateway.decideApprovalRequest(
      ownerA,
      readyReq.request.requestId,
      'allow_once',
    );
    assert.equal(decidedReady.decided, true);

    const directGrant = gateway.approveOnce(ownerA, {
      capabilityKey: 'synthetic.account.draft_message_preview',
      resourceTarget: 'draft:weekly-status-update',
    });
    assert.equal(directGrant.approved, true);
    if (!directGrant.approved || !directGrant.grant) throw new Error('Expected directGrant');

    // 3. Start `plan-running` and hold inside step-1 until Emergency Stop triggers
    let releaseStep1Started!: () => void;
    const step1StartedPromise = new Promise<void>((resolve) => {
      releaseStep1Started = resolve;
    });
    let step1Aborted = false;

    const runningMock = createMockGateway(isolatedTokenEngine, async ({ signal }) => {
      releaseStep1Started();
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          step1Aborted = true;
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }
        signal?.addEventListener(
          'abort',
          () => {
            step1Aborted = true;
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });
    });

    const events: TaskExecutionStreamEvent[] = [];
    const runPromise = taskManager.executePlan(
      runningMock,
      ownerA.ownerId,
      runningPlan.id,
      { idempotencyKey: 'idem-running-1' },
      { onEvent: (e) => events.push(e) },
    );

    await step1StartedPromise;

    // 4. Trigger Owner Emergency Stop!
    const stopRes = gateway.activateEmergencyStop(ownerA, 'Suspected runaway tool request');
    assert.equal(stopRes.activated, true);
    assert.ok(stopRes.propagation);
    assert.equal(stopRes.propagation.abortedPlanRuns, 1);
    assert.equal(stopRes.propagation.cancelledPausedPlans, 1);
    assert.equal(stopRes.propagation.cancelledWaitingApprovals, 2); // pendingReq + readyReq
    assert.equal(stopRes.propagation.revokedGrants, 2); // readyReq grant + directGrant
    assert.equal(stopRes.propagation.affectedPlanIds.includes(runningPlan.id), true);
    assert.equal(stopRes.propagation.affectedPlanIds.includes(pausedPlan.id), true);

    const runSummary = await runPromise;
    assert.equal(step1Aborted, true);
    assert.equal(runSummary.stopReason, 'emergency_stop');
    assert.equal(taskManager.getPlanRecord(ownerA.ownerId, runningPlan.id)?.status, 'cancelled');
    assert.equal(taskManager.getPlanRecord(ownerA.ownerId, runningPlan.id)?.stopReason, 'emergency_stop');
    assert.equal(taskManager.getPlanRecord(ownerA.ownerId, pausedPlan.id)?.status, 'cancelled');
    assert.equal(taskManager.getPlanRecord(ownerA.ownerId, pausedPlan.id)?.stopReason, 'emergency_stop');
    assert.equal(
      events.some((e) => e.type === 'execution_finished' && e.stopReason === 'emergency_stop'),
      true,
    );

    // 5. While Emergency Stop is active, all new operations are strictly blocked
    assert.equal(
      gateway.evaluate(ownerA, {
        capabilityKey: 'synthetic.workspace.inspect_metadata',
        resourceTarget: 'workspace/status.json',
      }).reasonCode,
      'EMERGENCY_STOP_ACTIVE',
    );
    assert.equal(
      gateway.createApprovalRequest(ownerA, {
        capabilityKey: 'synthetic.filesystem.write_preview',
        resourceTarget: 'workspace/drafts/blocked.md',
      }).verdict.reasonCode,
      'EMERGENCY_STOP_ACTIVE',
    );
    const freshPlan = makePlan('plan-blocked', 'proj-sec');
    taskManager.registerGeneratedPlan(ownerA.ownerId, freshPlan);
    assert.throws(
      () =>
        taskManager.reviewPlan(ownerA.ownerId, freshPlan.id, {
          objective: freshPlan.objective,
          summary: freshPlan.summary,
          projectId: freshPlan.projectId,
          isPrivate: false,
          steps: freshPlan.steps,
        }),
      (err: unknown) =>
        err instanceof Error &&
        'code' in err &&
        (err as { code?: string }).code === 'EMERGENCY_STOP_ACTIVE',
    );

    // 6. Owner explicitly resets Emergency Stop -> cancelled work MUST NEVER auto-resume or be resumable
    const currentEpoch = gateway.getEmergencyStopState(ownerA.ownerId).epoch;
    const reset = gateway.resetEmergencyStop(ownerA, {
      confirmation: EMERGENCY_STOP_RESET_CONFIRMATION,
      expectedEpoch: currentEpoch,
    });
    assert.equal(reset.reset, true);
    assert.equal(reset.emergencyStop.active, false);

    // Cancelled plans stay terminal
    await assert.rejects(
      () =>
        taskManager.resumePlan(pauseMock, ownerA.ownerId, pausedPlan.id, { idempotencyKey: 'idem-try-resume' }, {
          onEvent: () => {},
        }),
      (err: unknown) =>
        err instanceof Error &&
        'code' in err &&
        (err as { code?: string }).code === 'PLAN_CANCELLED_TERMINAL',
    );
    // Cancelled approvals stay terminal
    const resumeCancelledApproval = await gateway.resumeWaitingExecution(
      ownerA,
      readyReq.request.requestId,
    );
    assert.equal(resumeCancelledApproval.resumed, false);
    assert.equal(resumeCancelledApproval.reasonCode, 'EXECUTION_CANCELLED_BY_OWNER');

    // Pre-stop direct grant cannot be replayed after reset
    const execRevokedGrant = await gateway.executeSynthetic(ownerA, {
      capabilityKey: 'synthetic.account.draft_message_preview',
      resourceTarget: 'draft:weekly-status-update',
      grantId: directGrant.grant.grantId,
    });
    assert.equal(execRevokedGrant.executed, false);
    assert.equal(execRevokedGrant.verdict.reasonCode, 'GRANT_REVOKED');
    passed += 1;
  }

  // -------------------------------------------------------------------------
  // Suite 3: Stop/Reset Race During In-Flight Synthetic Execution & Plan-Scope Revocation
  // -------------------------------------------------------------------------
  {
    // Mid-flight executeSynthetic suspended after claiming grant while owner triggers Emergency Stop AND immediately resets!
    let raceGatewayRef!: CentralPermissionGateway;
    const raceGateway = new CentralPermissionGateway({
      now: () => fakeNow,
      onAfterGrantClaim: async () => {
        const stopped = raceGatewayRef.activateEmergencyStop(ownerA, 'Mid-flight race stop');
        assert.equal(stopped.activated, true);
        const reset = raceGatewayRef.resetEmergencyStop(ownerA, {
          confirmation: EMERGENCY_STOP_RESET_CONFIRMATION,
          expectedEpoch: stopped.emergencyStop.epoch,
        });
        assert.equal(reset.reset, true);
      },
    });
    raceGatewayRef = raceGateway;

    const grant = raceGateway.approveOnce(ownerA, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/race.md',
    });
    assert.equal(grant.approved, true);
    if (!grant.approved || !grant.grant) throw new Error('Expected race grant');

    const raceResult = await raceGateway.executeSynthetic(ownerA, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/drafts/race.md',
      grantId: grant.grant.grantId,
    });
    // Even though owner already reset Emergency Stop before the hook resolved,
    // monotonic stopEpoch changed mid-flight -> MUST abort and NEVER execute!
    assert.equal(raceResult.executed, false);
    assert.equal(raceResult.verdict.reasonCode, 'EMERGENCY_STOP_ACTIVE');

    // Plan-scope revocation cancels only the cancelled plan's grants/approvals
    const planKeep = makePlan('plan-keep', 'proj-sec');
    const planCancel = makePlan('plan-cancel', 'proj-sec');
    taskManager.registerGeneratedPlan(ownerA.ownerId, planKeep);
    taskManager.registerGeneratedPlan(ownerA.ownerId, planCancel);

    const reqKeep = gateway.createApprovalRequest(ownerA, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/keep.md',
      planId: planKeep.id,
      stepId: 'step-2',
    });
    const reqCancel = gateway.createApprovalRequest(ownerA, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: 'workspace/cancel.md',
      planId: planCancel.id,
      stepId: 'step-2',
    });
    assert.equal(reqKeep.created && reqCancel.created, true);
    if (!reqKeep.created || !reqCancel.created) throw new Error('Expected plan requests');

    const planRevoke = gateway.revokeForPlan(ownerA.ownerId, planCancel.id, 'plan_cancelled');
    assert.equal(planRevoke.revokedRequests, 1);

    const snap = gateway.getSnapshot(ownerA);
    const keepAfter = snap.approvalRequests.find((r) => r.requestId === reqKeep.request.requestId);
    const cancelAfter = snap.approvalRequests.find((r) => r.requestId === reqCancel.request.requestId);
    assert.equal(keepAfter?.status, 'pending');
    assert.equal(cancelAfter?.status, 'revoked');
    assert.equal(cancelAfter?.waitingExecution.status, 'cancelled');
    passed += 1;
  }

  // -------------------------------------------------------------------------
  // Suite 4: Centralized Bounded Redacted Audit Log, Filters, Owner Isolation & 0 AI Tokens
  // -------------------------------------------------------------------------
  {
    // Inject sensitive secret strings in stop reason & private resource target -> verify redaction
    const rawSecret = 'sk-proj-SUPERSECRET1234567890ABCDEF';
    const rawEmail = 'owner.secret@example.org';
    const privPlan = makePlan('plan-priv-audit', 'proj-sec', true);
    taskManager.registerGeneratedPlan(ownerA.ownerId, privPlan);

    gateway.evaluate(ownerA, {
      capabilityKey: 'synthetic.filesystem.write_preview',
      resourceTarget: `workspace/private/${rawEmail}?token=${rawSecret}`,
      planId: privPlan.id,
      stepId: 'step-2',
    });

    const stopWithSecret = gateway.activateEmergencyStop(
      ownerA,
      `Detected leaked Bearer ${rawSecret} from ${rawEmail}`,
    );
    assert.equal(stopWithSecret.activated, true);
    gateway.resetEmergencyStop(ownerA, {
      confirmation: EMERGENCY_STOP_RESET_CONFIRMATION,
      expectedEpoch: stopWithSecret.emergencyStop.epoch,
    });

    // Query critical events & check strict redaction
    const criticalFeed = gateway.queryAuditLog(ownerA, {
      severity: 'critical',
      eventType: 'emergency_stop',
    });
    assert.ok(criticalFeed.entries.length >= 1);
    const latestStop = criticalFeed.entries[0];
    assert.equal(latestStop.redactionApplied, true);
    assert.equal(JSON.stringify(criticalFeed.entries).includes(rawSecret), false);
    assert.equal(JSON.stringify(criticalFeed.entries).includes(rawEmail), false);

    // Private-only filter
    const privateFeed = gateway.queryAuditLog(ownerA, { privateOnly: true });
    assert.ok(privateFeed.entries.length >= 1);
    assert.equal(privateFeed.entries.every((e) => e.isPrivateContext), true);
    assert.equal(JSON.stringify(privateFeed.entries).includes(rawSecret), false);
    assert.equal(JSON.stringify(privateFeed.entries).includes(rawEmail), false);

    // Project filter & search filter
    const projFeed = gateway.queryAuditLog(ownerA, {
      projectId: 'proj-sec',
      search: 'PRIVATE_CONTEXT_DENIED',
    });
    assert.ok(projFeed.entries.length >= 1);
    assert.equal(projFeed.entries.every((e) => e.projectId === 'proj-sec'), true);

    // Owner isolation: Owner B sees zero of Owner A's critical stop events
    const ownerBCritical = gateway.queryAuditLog(ownerB, { severity: 'critical' });
    assert.equal(ownerBCritical.entries.length, 0);

    // Bounded audit storage cap (<= maxAuditEntriesPerOwner even after 150 events)
    for (let i = 0; i < 150; i += 1) {
      fakeNow += 100;
      gateway.evaluate(ownerA, {
        capabilityKey: 'synthetic.workspace.inspect_metadata',
        resourceTarget: `workspace/items/${i}.json`,
      });
    }
    const capped = gateway.queryAuditLog(ownerA, { limit: 120 });
    assert.equal(capped.totalStored, PERMISSION_GATEWAY_BOUNDS.maxAuditEntriesPerOwner);
    assert.equal(capped.entries.length, PERMISSION_GATEWAY_BOUNDS.maxAuditEntriesPerOwner);

    // Verify 0 AI tokens consumed across all M10.3 authorization, audit, and stop/reset operations
    const telemetryAfterA = isolatedTokenEngine.getTelemetrySnapshot(ownerA.ownerId);
    assert.equal(
      telemetryAfterA.totals.actualTotalTokens,
      telemetryBeforeA.totals.actualTotalTokens,
    );
    passed += 1;
  }

  console.log(
    `[M10.3 Security Audit & Emergency Stop Tests] ${passed}/4 suites passed (0 live AI calls, 0 AI tokens).`,
  );
}

runTests().catch((err) => {
  console.error('[M10.3 Security Audit & Emergency Stop Tests] FAILED:', err);
  process.exit(1);
});

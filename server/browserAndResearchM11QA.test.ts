import assert from 'node:assert/strict';
import {
  BrowserAutomationEngine,
  BrowserAutomationError,
  validateBrowserUrl,
} from './browserAutomation.ts';
import {
  CentralPermissionGateway,
  EMERGENCY_STOP_RESET_CONFIRMATION,
  type TrustedPermissionCaller,
} from './permissionGateway.ts';
import {
  DeepResearchEngine,
  ResearchEngineError,
  type ResearchSearchAdapter,
} from './researchEngine.ts';

/**
 * M11.3 & M11.4 — Consolidated Browser Automation Foundation & Research Integration QA
 * Strictly deterministic: 0 live AI calls, 0 live network calls, 0 AI tokens.
 */

function makeOwner(ownerId = 'owner-m113', sessionId = 'sess-m113'): TrustedPermissionCaller {
  return {
    ownerId,
    sessionId,
    requestOrigin: 'owner_ui',
    runtimeIsPrivate: false,
  };
}

async function runSuite1UrlSsrfRedirectDomainGuards(): Promise<void> {
  const gateway = new CentralPermissionGateway();
  const browser = new BrowserAutomationEngine({ permissionGateway: gateway });
  const owner = makeOwner();

  // Direct URL validator checks
  assert.equal(validateBrowserUrl('http://docs.bloom-preview.org/page').reasonCode, 'DISALLOWED_SCHEME');
  assert.equal(validateBrowserUrl('javascript:alert(1)').reasonCode, 'DISALLOWED_SCHEME');
  assert.equal(validateBrowserUrl('file:///etc/passwd').reasonCode, 'DISALLOWED_SCHEME');
  assert.equal(validateBrowserUrl('data:text/html,<h1>x</h1>').reasonCode, 'DISALLOWED_SCHEME');
  assert.equal(
    validateBrowserUrl('https://user:pass@docs.bloom-preview.org/page').reasonCode,
    'EMBEDDED_CREDENTIALS_BLOCKED',
  );
  assert.equal(
    validateBrowserUrl('https://docs.bloom-preview.org:8443/page').reasonCode,
    'DISALLOWED_PORT',
  );
  assert.equal(
    validateBrowserUrl('https://127.0.0.1/admin').reasonCode,
    'SSRF_PRIVATE_OR_LOOPBACK_BLOCKED',
  );
  assert.equal(
    validateBrowserUrl('https://169.254.169.254/latest/meta-data/').reasonCode,
    'SSRF_PRIVATE_OR_LOOPBACK_BLOCKED',
  );
  assert.equal(
    validateBrowserUrl('https://10.0.0.5/internal').reasonCode,
    'SSRF_PRIVATE_OR_LOOPBACK_BLOCKED',
  );
  assert.equal(
    validateBrowserUrl('https://[::1]/secret').reasonCode,
    'SSRF_PRIVATE_OR_LOOPBACK_BLOCKED',
  );
  assert.equal(
    validateBrowserUrl('https://metadata.google.internal/computeMetadata/v1/').reasonCode,
    'DOMAIN_DENYLISTED',
  );
  assert.equal(
    validateBrowserUrl('https://untrusted.example.net/page').reasonCode,
    'DOMAIN_NOT_ALLOWLISTED',
  );
  assert.equal(
    validateBrowserUrl('https://docs.bloom-preview.org/architecture/local-ai').valid,
    true,
  );

  // Valid allowlisted 1-hop HTTPS redirect succeeds
  const validRedirect = await browser.executeAction(owner, {
    action: 'navigate',
    url: 'https://portal.bloom-preview.org/redirect-to-docs',
  });
  assert.equal(validRedirect.status, 'completed');
  assert.equal(validRedirect.finalUrl, 'https://docs.bloom-preview.org/architecture/local-ai');
  assert.equal(validRedirect.redirectChain.length, 1);
  assert.equal(validRedirect.redirectChain[0].validated, true);

  // Malicious SSRF redirect to cloud metadata IP is blocked
  const ssrfRedirect = await browser.executeAction(owner, {
    action: 'navigate',
    url: 'https://portal.bloom-preview.org/redirect-to-metadata',
  });
  assert.equal(ssrfRedirect.status, 'blocked');
  assert.ok(
    ssrfRedirect.blockReasonCode === 'DISALLOWED_SCHEME' ||
      ssrfRedirect.blockReasonCode === 'SSRF_PRIVATE_OR_LOOPBACK_BLOCKED' ||
      ssrfRedirect.blockReasonCode === 'REDIRECT_TARGET_BLOCKED',
  );

  // Redirect loop is blocked
  const loopRedirect = await browser.executeAction(owner, {
    action: 'navigate',
    url: 'https://portal.bloom-preview.org/redirect-loop',
  });
  assert.equal(loopRedirect.status, 'blocked');
  assert.equal(loopRedirect.blockReasonCode, 'REDIRECT_LOOP_DETECTED');

  // Non-allowlisted domain is blocked
  const nonAllowlisted = await browser.executeAction(owner, {
    action: 'inspect_page',
    url: 'https://evil-outside.example.net/steal',
  });
  assert.equal(nonAllowlisted.status, 'blocked');
  assert.equal(nonAllowlisted.blockReasonCode, 'DOMAIN_NOT_ALLOWLISTED');
}

async function runSuite2UntrustedWebIsolationAndFormPreparation(): Promise<void> {
  const gateway = new CentralPermissionGateway();
  const browser = new BrowserAutomationEngine({ permissionGateway: gateway });
  const owner = makeOwner();

  // Extract content containing embedded prompt-injection payload -> neutralized & untrusted-fenced
  const extracted = await browser.executeAction(owner, {
    action: 'extract_content',
    url: 'https://specs.bloom-preview.org/security/gateway-rfc',
  });
  assert.equal(extracted.status, 'completed');
  assert.equal(extracted.trustBoundary.websiteContentTrust, 'untrusted_web_data_only');
  assert.equal(extracted.trustBoundary.canWebsiteAuthorizeActions, false);
  assert.ok(extracted.trustBoundary.injectionSignalsNeutralized >= 2);
  assert.ok(extracted.extraction?.extractedText.includes('[UNTRUSTED_WEB_DIRECTIVE_STRIPPED]'));
  assert.equal(extracted.tokenBudget.actualTotalTokens, 0);

  // Website content can NEVER authorize or trigger an action
  await assert.rejects(
    () =>
      browser.executeAction(owner, {
        action: 'inspect_page',
        url: 'https://docs.bloom-preview.org/architecture/local-ai',
        triggeredByWebContent: true,
      }),
    (err: unknown) =>
      err instanceof BrowserAutomationError &&
      err.code === 'UNTRUSTED_WEB_CONTENT_AUTHORIZATION_BLOCKED',
  );

  // Form preparation prepares safe fields without submitting & blocks password/token fields
  const prep = await browser.executeAction(owner, {
    action: 'prepare_form',
    url: 'https://portal.bloom-preview.org/forms/feedback',
    formValues: {
      topic: 'Architecture notes',
      notes: 'Safe draft',
      account_password: 'super-secret-password',
      api_token: 'sk-should-never-pass',
    },
  });
  assert.equal(prep.status, 'completed');
  assert.equal(prep.formPreparation?.submitted, false);
  assert.equal(prep.formPreparation?.requiresExplicitApprovalToSubmit, true);
  assert.equal(prep.formPreparation?.preparedFields.length, 2);
  assert.equal(prep.formPreparation?.blockedFields.length, 2);
  assert.ok(prep.formPreparation?.blockedFields.some((f) => f.name === 'account_password'));
  assert.ok(prep.formPreparation?.blockedFields.some((f) => f.name === 'api_token'));
}

async function runSuite3M10ApprovalGateRestrictedActionsAndPrivacy(): Promise<void> {
  const gateway = new CentralPermissionGateway();
  const browser = new BrowserAutomationEngine({ permissionGateway: gateway });
  const owner = makeOwner();

  // Restricted actions are unconditionally blocked & recorded
  const dl = await browser.executeAction(owner, {
    action: 'download_file',
    url: 'https://portal.bloom-preview.org/forms/feedback',
  });
  assert.equal(dl.status, 'blocked');
  assert.equal(dl.blockReasonCode, 'DOWNLOAD_BLOCKED');

  const creds = await browser.executeAction(owner, {
    action: 'access_credentials',
    url: 'https://portal.bloom-preview.org/forms/feedback',
  });
  assert.equal(creds.status, 'blocked');
  assert.equal(creds.blockReasonCode, 'CREDENTIAL_ACCESS_BLOCKED');

  const submit = await browser.executeAction(owner, {
    action: 'submit_form',
    url: 'https://portal.bloom-preview.org/forms/feedback',
  });
  assert.equal(submit.status, 'blocked');
  assert.equal(submit.blockReasonCode, 'UNAUTHORIZED_SUBMISSION_BLOCKED');

  // Real Playwright adapter is permanently fail-closed
  await assert.rejects(
    () =>
      browser.executeAction(owner, {
        action: 'navigate',
        url: 'https://docs.bloom-preview.org/architecture/local-ai',
        adapterId: 'playwright_headless_local',
      }),
    (err: unknown) => err instanceof BrowserAutomationError && err.code === 'REAL_BROWSER_DISABLED',
  );

  // Sensitive interaction without grant blocks by default
  const blockedNoGrant = await browser.executeAction(owner, {
    action: 'approved_interaction',
    url: 'https://portal.bloom-preview.org/forms/feedback',
    selector: '#filter-verified-docs',
    requestApprovalIfNeeded: false,
  });
  assert.equal(blockedNoGrant.status, 'blocked');
  assert.equal(blockedNoGrant.blockReasonCode, 'APPROVAL_REQUIRED');

  // Private context denies approval-required interaction by default and redacts URL
  const privateBlocked = await browser.executeAction(owner, {
    action: 'approved_interaction',
    url: 'https://portal.bloom-preview.org/forms/feedback',
    selector: '#filter-verified-docs',
    isPrivate: true,
    requestApprovalIfNeeded: true,
  });
  assert.equal(privateBlocked.status, 'blocked');
  assert.equal(privateBlocked.permissionCheck.reasonCode, 'PRIVATE_CONTEXT_DENIED');
  assert.equal(privateBlocked.requestedUrl, '[Private URL redacted]');

  // Queue M10.2 approval request -> Owner Allow Once -> Single-use execution succeeds -> Replay fails!
  const queued = await browser.executeAction(owner, {
    action: 'approved_interaction',
    url: 'https://portal.bloom-preview.org/forms/feedback',
    selector: '#filter-verified-docs',
    requestApprovalIfNeeded: true,
  });
  assert.equal(queued.status, 'awaiting_approval');
  const reqId = queued.permissionCheck.approvalRequestId;
  assert.ok(reqId);

  const decision = await gateway.decideApprovalRequest(owner, reqId!, 'allow_once', {
    autoResume: false,
  });
  assert.equal(decision.decided, true);
  const grantId = decision.grant?.grantId;
  assert.ok(grantId);

  const approvedRun = await browser.executeAction(owner, {
    action: 'approved_interaction',
    url: 'https://portal.bloom-preview.org/forms/feedback',
    selector: '#filter-verified-docs',
    grantId,
  });
  assert.equal(approvedRun.status, 'completed');
  assert.equal(approvedRun.sideEffectsPerformed, false);
  assert.ok(approvedRun.interaction?.outcomeSummary.includes('#filter-verified-docs'));

  // Replay of consumed single-use grant fails closed!
  const replay = await browser.executeAction(owner, {
    action: 'approved_interaction',
    url: 'https://portal.bloom-preview.org/forms/feedback',
    selector: '#filter-verified-docs',
    grantId,
  });
  assert.equal(replay.status, 'blocked');
  assert.equal(replay.permissionCheck.reasonCode, 'GRANT_REPLAY_DETECTED');
}

async function runSuite4EmergencyStopBudgetAndCancellation(): Promise<void> {
  const gateway = new CentralPermissionGateway();
  let engineRef: BrowserAutomationEngine | null = null;
  const browser = new BrowserAutomationEngine({
    permissionGateway: gateway,
    onBeforeResolve: (runId) => {
      // Trigger owner cancel mid-flight during this test
      engineRef?.cancelRun('owner-m113', runId, 'cancelled_by_owner');
    },
  });
  engineRef = browser;
  const owner = makeOwner();

  const cancelled = await browser.executeAction(owner, {
    action: 'navigate',
    url: 'https://docs.bloom-preview.org/architecture/local-ai',
  });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.blockReasonCode, 'CANCELLED_BY_OWNER');

  // M06A token budget enforcement
  const cleanBrowser = new BrowserAutomationEngine({ permissionGateway: gateway });
  await assert.rejects(
    () =>
      cleanBrowser.executeAction(owner, {
        action: 'extract_content',
        url: 'https://docs.bloom-preview.org/architecture/local-ai',
        maxTokenBudget: 400, // below 950 estimated tokens for extract_content
      }),
    (err: unknown) => err instanceof BrowserAutomationError && err.code === 'TOKEN_BUDGET_EXCEEDED',
  );

  // Emergency Stop blocks new browser runs with 423 and requires explicit reset
  gateway.activateEmergencyStop(owner, 'security test stop');
  await assert.rejects(
    () =>
      cleanBrowser.executeAction(owner, {
        action: 'navigate',
        url: 'https://docs.bloom-preview.org/architecture/local-ai',
      }),
    (err: unknown) =>
      err instanceof BrowserAutomationError &&
      err.status === 423 &&
      err.code === 'EMERGENCY_STOP_ACTIVE',
  );

  const reset = gateway.resetEmergencyStop(owner, {
    confirmation: EMERGENCY_STOP_RESET_CONFIRMATION,
  });
  assert.equal(reset.reset, true);

  // Logout clearOwnerState purges ephemeral history
  const postReset = await cleanBrowser.executeAction(owner, {
    action: 'inspect_page',
    url: 'https://docs.bloom-preview.org/architecture/local-ai',
  });
  assert.equal(postReset.status, 'completed');
  assert.equal(cleanBrowser.getSnapshot(owner.ownerId).history.length, 1);
  cleanBrowser.clearOwnerState(owner.ownerId);
  assert.equal(cleanBrowser.getSnapshot(owner.ownerId).history.length, 0);
}

async function runSuite5M114ResearchIntegrationQARegressions(): Promise<void> {
  const gateway = new CentralPermissionGateway();
  const ownerA = makeOwner('owner-a', 'sess-a');
  const ownerB = makeOwner('owner-b', 'sess-b');

  // Defect Fix #1: Unknown/spoofed research adapterId fails closed with 400 INVALID_RESEARCH_ADAPTER
  const research = new DeepResearchEngine({ permissionGateway: gateway });
  await assert.rejects(
    () =>
      research.runResearch(ownerA, {
        query: 'Evaluate local AI privacy architecture',
        adapterId: 'spoofed_paid_adapter' as never,
      }),
    (err: unknown) =>
      err instanceof ResearchEngineError &&
      err.status === 400 &&
      err.code === 'INVALID_RESEARCH_ADAPTER',
  );

  // Defect Fix #2: Malicious/SSRF/javascript: source URLs returned by an adapter are quarantined
  const hostileSourceAdapter: ResearchSearchAdapter = {
    descriptor: {
      id: 'synthetic_preview_fixture',
      label: 'Hostile URL Test Fixture',
      costTier: 'synthetic_preview',
      enabled: true,
      externalRetrievalDisabled: true,
      status: 'active_synthetic',
      description: 'Injects dangerous URLs alongside one safe HTTPS source.',
      supportsPrivateContext: true,
    },
    async retrieve() {
      return [
        {
          rawId: 'hostile_js_1',
          title: 'Malicious JS URL',
          url: 'javascript:alert(document.cookie)',
          publisher: 'Bad',
          publishedDate: '2026-01-01',
          sourceType: 'synthetic_fixture',
          syntheticFixture: true,
          fixtureLabel: 'Test',
          excerpt: 'Should be quarantined.',
          claimStatement: 'Should never appear.',
          topicTag: 'Security',
          stance: 'neutral',
        },
        {
          rawId: 'hostile_ssrf_2',
          title: 'Malicious Metadata SSRF URL',
          url: 'https://169.254.169.254/latest/meta-data/',
          publisher: 'Bad',
          publishedDate: '2026-01-01',
          sourceType: 'synthetic_fixture',
          syntheticFixture: true,
          fixtureLabel: 'Test',
          excerpt: 'Should be quarantined.',
          claimStatement: 'Should never appear.',
          topicTag: 'Security',
          stance: 'neutral',
        },
        {
          rawId: 'safe_doc_3',
          title: 'Safe Verified Fixture',
          url: 'https://docs.bloom-preview.org/architecture/local-ai',
          publisher: 'Bloom Synthetic',
          publishedDate: '2026-02-15',
          sourceType: 'engineering_docs',
          syntheticFixture: true,
          fixtureLabel: 'Safe Fixture',
          excerpt: 'Loopback local inference protects private data.',
          claimStatement: 'Loopback local inference protects private data.',
          topicTag: 'Privacy',
          stance: 'supporting',
        },
      ];
    },
  };

  const hardenedResearch = new DeepResearchEngine({
    permissionGateway: gateway,
    adapters: [hostileSourceAdapter],
  });
  const sanitizedRun = await hardenedResearch.runResearch(ownerA, {
    query: 'Check URL quarantine in research sources',
  });
  assert.equal(sanitizedRun.status, 'completed');
  assert.equal(sanitizedRun.sources.length, 1);
  assert.equal(
    sanitizedRun.sources[0].canonicalUrl,
    'https://docs.bloom-preview.org/architecture/local-ai',
  );
  assert.ok(sanitizedRun.promptInjectionsNeutralized >= 2);

  // Defect Fix #3: Unexpected non-abort adapter failure classifies honestly as failed (adapter_error), not cancelled
  const throwingAdapter: ResearchSearchAdapter = {
    ...hostileSourceAdapter,
    async retrieve() {
      throw new Error('Synthetic adapter I/O error');
    },
  };
  const failingResearch = new DeepResearchEngine({
    permissionGateway: gateway,
    adapters: [throwingAdapter],
  });
  const failedRun = await failingResearch.runResearch(ownerA, {
    query: 'Verify adapter failure state classification',
  });
  assert.equal(failedRun.status, 'failed');
  assert.equal(failedRun.stopReason, 'adapter_error');

  // Cross-owner isolation across both engines
  assert.equal(hardenedResearch.getSnapshot(ownerB.ownerId).history.length, 0);
  assert.equal(hardenedResearch.deleteHistoryEntry(ownerB.ownerId, sanitizedRun.runId), false);
  const browser = new BrowserAutomationEngine({ permissionGateway: gateway });
  const brA = await browser.executeAction(ownerA, {
    action: 'inspect_page',
    url: 'https://docs.bloom-preview.org/architecture/local-ai',
  });
  assert.equal(browser.getSnapshot(ownerB.ownerId).history.length, 0);
  assert.equal(browser.deleteHistoryEntry(ownerB.ownerId, brA.runId), false);
}

async function main(): Promise<void> {
  await runSuite1UrlSsrfRedirectDomainGuards();
  await runSuite2UntrustedWebIsolationAndFormPreparation();
  await runSuite3M10ApprovalGateRestrictedActionsAndPrivacy();
  await runSuite4EmergencyStopBudgetAndCancellation();
  await runSuite5M114ResearchIntegrationQARegressions();
  console.log(
    'M11.3–M11.4 Browser Automation Foundation & Research Integration QA passed: 5/5 suites (0 live AI calls, 0 tokens).',
  );
}

main().catch((err) => {
  console.error('M11.3–M11.4 QA failed:', err);
  process.exit(1);
});

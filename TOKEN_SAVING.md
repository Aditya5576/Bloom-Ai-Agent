# TOKEN_SAVING.md — Brutal Token-Saving V3

1. Keep engineering instructions compact and direct.
2. Reuse verified evidence instead of repeating investigations.
3. Read only files directly relevant to the active change.
4. Avoid unnecessary dependency installs or version upgrades.
5. Identify root causes before editing code.
6. Stop speculative debugging after two failed attempts; report the exact blocker.
7. Run focused build, typecheck, security, and functional checks.
8. Report actual measured usage metadata when returned by the API; never fabricate token savings.
9. Keep handover summaries concise and factual.
10. **Override Rule**: Security and correctness always override token optimization.

## Controlled Batch Execution V2
1. **Combine Compatible Work**: Group compatible tasks, fixes, and closely related milestones into a single controlled batch instead of fragmenting turns.
2. **Consolidate Testing & Governance**: Run focused deterministic checks once per batch for changed boundaries only, and update milestone tracker, decisions, known issues, and handover in one consolidated documentation pass.
3. **Avoid Repeated Investigation**: Reuse verified architecture, prior test evidence, and known facts rather than re-auditing unchanged modules.
4. **Separate High-Risk Changes**: Isolate high-risk security, authentication, database migration, or breaking architecture changes into dedicated reviewable steps whenever combining them increases blast radius.

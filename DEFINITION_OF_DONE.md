# DEFINITION_OF_DONE.md — Bloom Milestone Release Gate

A milestone or stabilization increment is **Done** only when ALL applicable gates pass with honest, verifiable evidence:

1. **Functional & Scope Compliance**
   - All requested requirements implemented within approved milestone boundaries (no unapproved scope creep, no fake/mock features).
2. **Security & Privacy Gate**
   - Server-side fail-closed owner authentication intact; no secrets or auth tokens in client storage/bundles.
   - Private chat isolation, project isolation, zero-cost provider enforcement, and privacy-safe PWA caching preserved.
3. **Desktop & Mobile Responsive UI Gate (Mandatory)**
   - Verified across `320, 375, 390, 430, 768, 1024, 1280, 1920px` in light and dark themes.
   - Zero unintended overlap, clipping, or horizontal overflow (fixed at root cause—never concealed via `overflow-x-hidden`).
   - Mobile text inputs, textareas, and selects use `>=16px` font size; touch targets meet mobile accessibility standards (`>=40–44px`); safe-area insets and `--bloom-vvh` keyboard handling respected.
   - `<=200ms` interaction responsiveness treated as an explicit target (reported as verified only when measured).
4. **Build, Lint & Regression Gate**
   - `tsc --noEmit` / TypeScript check, ESLint, Vite production build, and focused regression tests pass cleanly.
5. **Documentation & Honest Reporting**
   - Relevant governance docs (`AGENTS.md`, `DECISIONS.md`, `ENGINEERING_STANDARDS.md`, `DEFINITION_OF_DONE.md`, `MILESTONE_TRACKER.md`, `KNOWN_ISSUES.md`, `CURRENT.md`) updated.
   - Report distinguishes automated checks vs. live rendered/device visual QA and explicitly states any unverified gaps (e.g., real iOS Safari keyboard behavior).

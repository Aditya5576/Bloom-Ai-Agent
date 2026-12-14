# ENGINEERING_STANDARDS.md — Bloom Quality & Responsive UI Standards

## 1. Responsive UI Standards (Permanent Release Gate)
Every workspace, dialog, and component in Bloom must meet these desktop and mobile standards before any milestone is marked complete:

1. **Mandatory Viewport Matrix**:
   - Mobile: `320px`, `375px`, `390px`, `430px`
   - Tablet: `768px`, `1024px`
   - Desktop: `1280px`, `1920px`
   - Tested across **Crisp Alabaster (light)** and **Obsidian (dark)** themes, and both **locked** and **unlocked** states.
2. **Zero Overlap, Clipping, or Horizontal Page Overflow**:
   - No overlapping headers, titles obscured by buttons, clipped labels, or unintended horizontal page scroll (`scrollWidth <= clientWidth`).
   - **Root-Cause Rule**: Fix actual overflow causes (`min-w-0`, responsive stacking/wrapping, scoped table/code scroll containers). **Never** apply `overflow-x-hidden` to mask clipped content or broken layouts.
3. **Mobile Input Ergonomics (iOS Safari Safe)**:
   - All mobile (`<640px`) text `<input>`, `<textarea>`, and `<select>` controls MUST render at **minimum `16px` font size** to prevent iOS Safari auto-zoom.
   - Textareas for planning, memory, instructions, and prompts must provide comfortable height (`>=88px–112px`) and vertical readability.
4. **Touch Targets & Spacing**:
   - Interactive mobile controls must provide accessible touch targets (`>=44px` primary buttons/rows, `>=40px` compact inline controls) with consistent padding and spacing.
   - Avoid unnecessary nested scrolling containers; dialogs on `<640px` use full-screen `--bloom-vvh` sheets with a single scroll region.
5. **Safe-Area Insets & Virtual Keyboard Handling**:
   - Respect `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)` across headers, sheets, drawers, and composers.
   - Bind full-height app shells and mobile sheets to `var(--bloom-vvh, 100dvh)` synced with `window.visualViewport`.
6. **Interaction Responsiveness Target**:
   - Target `<=200ms` visual response for UI interactions (navigation, drawer toggles, menus, tab switches). Treat `<=200ms` as a **performance target**, never reporting it as verified unless actually measured.
7. **Honest Verification Discipline**:
   - Always separate **automated checks** (contract tests, DOM/layout assertions, TypeScript, lint, production build) from **real rendered visual verification** (headless screenshots or real-device manual QA). Never claim visual PASS without actual rendered evidence.

## 2. Core Engineering & Security Invariants
- Follow `AGENTS.md` (fail-closed server auth, zero client secrets/tokens, `StorageRepository` boundary, zero-cost provider guardrails, privacy-safe PWA caching, Brutal Token-Saving V3).
- Preserve Bloom branding, mascot, typography (`Outfit`, `Plus Jakarta Sans`, `JetBrains Mono`), and permanent stack.

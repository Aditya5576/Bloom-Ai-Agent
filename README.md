# Bloom — Personal AI Operating System

Bloom is a private, cross-platform personal AI operating system with an expressive lavender robot companion, Crisp Alabaster light and Obsidian dark themes (plus OS System theme and customizable accents), installable PWA support, fail-closed single-owner authentication, and a portable multi-provider AI gateway.

## Architecture Highlights
- **Responsive UI (`src/`)**: React 19, TypeScript, Vite, Tailwind CSS v4, mobile-first safe-area & keyboard-aware layout, desktop collapsible sidebar + mobile drawer, and 5-state animated SVG `BloomMascot`.
- **Portable Storage (`src/services/storage/index.ts`)**: `StorageRepository` interface separating UI logic from persistence. Runs on `IsolatedBrowserPreviewStorage` in this sandbox; `SupabaseStorageAdapter` and `supabase/migrations/0001_bloom_initial_schema.sql` are prepared for Step F review.
- **Fail-Closed Auth (`server/auth.ts`)**: Supports Supabase Auth JWT verification (`signature`, `iss`, `aud`, `exp`, immutable `BLOOM_OWNER_USER_ID`) and a fail-closed isolated owner gate when Supabase env vars are absent.
- **Provider-Independent AI Gateway (`server/aiGateway.ts`)**: Active free-tier Gemini adapter with streaming, cancellation, timeouts, and bounded retries; typed adapters prepared for Ollama, Groq, OpenRouter free, and Cloudflare AI.
- **Temporary AI Studio Adapter (`server.ts`)**: Implements portable `/api/v1/*` contracts (`API_CONTRACTS.md`) so Python FastAPI replaces Express cleanly without frontend changes.

## Local Development
```bash
npm install
npm run dev       # Express + Vite middleware on http://localhost:3000
npm run lint      # TypeScript check
npm run build     # Production Vite + PWA bundle
```

## Security Notes
- Never commit secrets. Configure server-only variables per `.env.example`.
- Do not enable billing or deploy publicly without owner approval.

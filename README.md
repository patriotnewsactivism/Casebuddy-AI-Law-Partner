# CaseBuddy

**Legal work, unified.**

CaseBuddy is an all-in-one agentic legal-work platform for self-represented
litigants, solo practitioners, and multi-attorney law firms. It brings case
management, evidence and discovery, legal research, drafting, deadlines, client
intake, trial preparation, and firm operations into one matter-centered system.

Production: `https://casebuddy.live`

## Stack

| Layer | Technology |
|---|---|
| Web | React 19, TypeScript, Vite 6, React Router 7, Tailwind CSS 3 |
| Data | Supabase PostgreSQL, Auth, Row Level Security, Storage, Realtime |
| Server API | Vercel serverless routes (`api/`), Netlify Functions (`netlify/functions/`), long-running Node adapter (`server/index.ts`) |
| Background | Supabase Edge Functions (`supabase/functions/`) and authenticated pipeline workers |
| AI / voice | Server-side provider proxies; Gemini Live and Deepgram for realtime voice |

Requires **Node.js 22+** (see `package.json` `engines`).

## Quick start

```bash
npm install
cp .env.example .env.local   # optional: fill in the values you have
npm run dev                  # http://localhost:5000
```

Without Supabase configuration the app runs in local-only mode: cases persist
in the browser and cloud auth/sync are inactive. Without provider credentials,
AI and voice calls are unavailable.

### Environment

`.env.example` documents every variable. Two rules apply:

- `VITE_*` values are browser-readable **public configuration only** (Supabase
  URL/anon key, firm id, Azure Vision endpoint, Stripe publishable key).
- Permanent provider credentials are **server-only**: Gemini, Groq, OpenAI,
  Deepgram, ElevenLabs, Azure Vision key, CourtListener, service-role, worker
  and cron secrets, and email/SMS/payment credentials.

The Vite config intentionally disables automatic exposure of arbitrary `VITE_*`
variables; only the allow-listed public values reach the browser.

### Scripts

| Command | Description |
|---|---|
| `npm run dev` | Vite dev server on port 5000 |
| `npm test` | Vitest suite (`test/`) |
| `npm run typecheck` | Full repository TypeScript check |
| `npm run typecheck:security` | Security-critical changed surface |
| `npm run typecheck:server` | Node server adapter typecheck |
| `npm run build` | Security + server typecheck, Vite build, emitted-bundle secret scan, server bundle |
| `npm run verify:security` | Alias for `npm run build` |
| `npm run preview` | Preview the production build locally |
| `npm start` | Run the built Node server (`dist-server/server.js`) |

`npm run build` is the release gate. It fails if a configured secret appears in
the emitted browser bundle.

## Product surfaces

**Public:** landing, login/auth, pricing and enrollment, public intake
(`/intake`, `/intake/:token`), client portal, privacy policy, terms of service.

**Firm workspace (`/app/*`):** dashboard, case files, intake hub and inbox,
evidence vault, evidence timeline and mapper, discovery, bulk document upload,
document center, OCR/transcriber, media studio, drafting, document compare,
court rules, strategy room, witness lab and witness prep, deposition prep,
argument practice, jury analysis and simulator, verdict predictor, statement
builder, knowledge base, deadlines, calendar, case pipeline, war room, FOIA,
mail room, firm phone directory, AI team hub, client portal and updates,
billing and payments, growth/analytics, connected apps, export/import, settings,
firm admin, and the user guide.

## Architecture

### Web

- React 19 + TypeScript
- Vite with manual chunking
- Tailwind CSS (dark slate + gold visual language)
- Lazy-loaded route pages from `App.tsx`
- `AuthGate` permits local-only/demo operation when Supabase is not configured

### Backend

- Supabase PostgreSQL for matter state
- Supabase Auth for identity
- Row Level Security for firm/user/matter boundaries
- Supabase Storage for private matter files
- Supabase Realtime where collaboration benefits
- Server routes under `api/` keep provider credentials off the client

### AI and voice

Permanent third-party credentials stay server-side. Browser code calls CaseBuddy
server endpoints (`/api/ai/*`, `/api/intake/*`) or receives a short-lived scoped
token where a provider protocol requires browser access.

Realtime voice uses a dual-engine Gemini Live setup with a production fallback
model; browser voice sessions authenticate Deepgram with short-lived bearer
tokens from `/api/ai/voice-keys` or `/api/ai/voice-keys-public`.

The model/provider layer is intentionally replaceable. Domain logic should not
depend on one model vendor.

### Background processing

Supabase Edge Functions (`deepgram-token`, `ocr-document`,
`pipeline-orchestrator`, `pipeline-worker`, `tts-generate`) and authenticated
workers handle asynchronous work. Long-running discovery/media/OCR/export
workloads may move to dedicated worker infrastructure when request-lifetime
limits require it.

## Security principles

CaseBuddy handles information that can be confidential, privileged, or highly
sensitive.

- No permanent AI/provider secrets in browser bundles.
- Tenant, firm, user, and matter boundaries are enforced at the data layer.
- Sensitive object storage is private; temporary access uses authenticated or
  signed URLs.
- Service-role and internal worker credentials are server-only.
- Consequential external actions stay reviewable and require explicit
  authorization.
- Agent/research output must distinguish record facts, allegations, inference,
  legal analysis, and items requiring verification.

The normal production build includes a client-secret sentinel:

```bash
npm run build
```

## Deployment

| Target | Configuration |
|---|---|
| Vercel (primary) | `vercel.json` — SPA rewrites, cache/security headers, five cron jobs against `/api/cron/index` |
| Netlify (secondary) | `netlify.toml` — functions in `netlify/functions/` mirror the Vercel routes |
| Railway / long-running Node | `npm run build && npm start` serves `dist/` plus every `api/` handler from `server/index.ts` and runs the same cron schedule in-process |

See [`DEPLOYMENT.md`](./DEPLOYMENT.md) for required environment variables and
cron schedules.

## Documentation

**Guidelines**

- [`AGENTS.md`](./AGENTS.md), [`CLAUDE.md`](./CLAUDE.md), [`QWEN.md`](./QWEN.md)
  — development and security rules for AI assistants (kept in sync)
- [`CONTRIBUTING.md`](./CONTRIBUTING.md)
- [`DEPLOYMENT.md`](./DEPLOYMENT.md)
- [`API_PROXY_SETUP.md`](./API_PROXY_SETUP.md) — credential boundary and proxy
  patterns
- [`LAUNCH_CHECKLIST.md`](./LAUNCH_CHECKLIST.md)

**Platform and security**

- [`docs/PLATFORM_ARCHITECTURE.md`](./docs/PLATFORM_ARCHITECTURE.md)
- [`docs/CONSOLIDATION_PLAN.md`](./docs/CONSOLIDATION_PLAN.md)
- [`docs/MODULE_MIGRATION_MATRIX.md`](./docs/MODULE_MIGRATION_MATRIX.md)
- [`docs/SECURITY_FOUNDATION.md`](./docs/SECURITY_FOUNDATION.md)
- [`docs/SECURITY_REMEDIATION.md`](./docs/SECURITY_REMEDIATION.md)
- [`docs/FEATURE_AUDIT.md`](./docs/FEATURE_AUDIT.md)
- [`docs/MAYA_INTAKE_RECORDING_PRIVACY.md`](./docs/MAYA_INTAKE_RECORDING_PRIVACY.md)
- [`IMPLEMENTATION_STATUS.md`](./IMPLEMENTATION_STATUS.md)
- [`INTEROP.md`](./INTEROP.md)

**Feature notes**

- [`VOICE_FEATURES.md`](./VOICE_FEATURES.md)
- [`AUDIO_TESTING.md`](./AUDIO_TESTING.md)
- [`MOBILE_OPTIMIZATIONS.md`](./MOBILE_OPTIMIZATIONS.md)

**Historical planning records** (kept for context; not current status)

- [`WHATS_NEW.md`](./WHATS_NEW.md)
- [`ROADMAP.md`](./ROADMAP.md)
- [`CODE_ANALYSIS.md`](./CODE_ANALYSIS.md)
- [`IMPROVEMENTS_SUMMARY.md`](./IMPROVEMENTS_SUMMARY.md)
- [`ai-agent-automation-enhancement.md`](./ai-agent-automation-enhancement.md)

See [`docs/README.md`](./docs/README.md) for a one-page documentation index.

## Consolidation policy

New shared CaseBuddy product work lands here by default. Legacy CaseBuddy
repositories (DiscoveryLens, case-companion, Discovery Scraper, and others) are
donor sources: useful capabilities, prompts, tests, migrations, and workflow
logic are ported into the canonical platform. Redundant frontends and services
are archived only after parity, data migration, redirects, credentials, and
rollback boundaries are verified.

## Legal-use boundary

CaseBuddy assists with organization, research, analysis, drafting, preparation,
and legal workflows. It does not guarantee outcomes and must not represent
fictional AI personas as real licensed attorneys. Users should obtain licensed
legal counsel where appropriate.

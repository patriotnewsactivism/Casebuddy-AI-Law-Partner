# CaseBuddy — Deployment Guide

CaseBuddy ships from this repository to three supported targets:

| Target | How it runs |
|---|---|
| **Vercel** (primary) | Vite build in `dist/` plus serverless routes in `api/`; `vercel.json` provides SPA rewrites, headers, and cron entries |
| **Netlify** (secondary) | `npm run build`, functions in `netlify/functions/` mirror the Vercel API routes (`netlify.toml`) |
| **Railway / long-running Node** | `npm run build && npm start` serves `dist/` and mounts every `api/` handler through `server/index.ts`, running the cron schedule in-process |

Production domain: `https://casebuddy.live`

The build is the release gate:

```bash
npm run build   # typecheck:security + typecheck:server + Vite build + secret scan + server bundle
```

It fails if a configured secret appears in the emitted browser bundle. Do not
bypass a failed secret scan to make a deployment succeed.

Node.js **22+** is required (`package.json` `engines`, CI uses 22). `netlify.toml`
currently pins `NODE_VERSION = "20"`; align it to 22 before relying on Netlify
for a production build.

## Environment variables

`VITE_*` values are browser-readable public configuration. Every permanent
provider credential is server-side only.

### Required for the core app

| Variable | Notes |
|---|---|
| `SUPABASE_URL` | Supabase project URL (server) |
| `SUPABASE_ANON_KEY` | Supabase anon key (server; public by design) |
| `VITE_SUPABASE_URL` | Exposed to the client; `vite.config.ts` falls back to `SUPABASE_URL` |
| `VITE_SUPABASE_ANON_KEY` | Exposed to the client; falls back to `SUPABASE_ANON_KEY` |
| `VITE_FIRM_ID` | Firm UUID used to scope public intake; falls back to `'default'` if unset |
| `GEMINI_API_KEY` | Text/multimodal AI through the server proxies |
| `DEEPGRAM_API_KEY` | Realtime voice (browser receives only short-lived bearer tokens) |

Without Supabase variables the app still boots in local-only mode, but auth,
cloud case sync, and the intake pipeline are inactive.

### Server-only operations

| Variable | Used for |
|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Privileged server routes and cron jobs |
| `PIPELINE_WORKER_SECRET` | Pipeline worker authentication |
| `PIPELINE_ORCHESTRATOR_SECRET` | Optional separate orchestrator caller secret (falls back to the worker secret) |
| `CRON_SECRET` | Vercel/Node cron bearer auth; also authorizes the intake-recording retention purge |
| `ALLOWED_ORIGIN` | Exact allowed origin for credentialed/proxy endpoints (default `https://casebuddy.live`) |
| `CASEBUDDY_CANONICAL_FIRM_ID` | Optional fallback firm for the generic `/intake` route |

### Optional integrations

| Variables | Used for |
|---|---|
| `GROQ_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY` | Additional model providers where configured |
| `ELEVENLABS_API_KEY` | Text-to-speech |
| `GEMINI_LIVE_MODEL`, `GEMINI_LIVE_FALLBACK_MODEL`, `GEMINI_LIVE_VOICE` | Realtime voice engine overrides |
| `AZURE_VISION_ENDPOINT`, `AZURE_VISION_KEY` | OCR/vision |
| `COURTLISTENER_API_KEY` | Legal research (server-side; the legacy `VITE_COURTLISTENER_API_KEY` path is zeroed by the Vite credential boundary and cannot authenticate from the browser) |
| `RESEND_API_KEY` / `SENDGRID_API_KEY` | Transactional email |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` (or `TWILIO_PHONE_NUMBER`), `TWILIO_CALLER_ID` | SMS and voice |
| `FIRM_OWNER_EMAIL`, `FIRM_OWNER_PHONE` | Briefing/alert destinations |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `VITE_STRIPE_PUBLISHABLE_KEY` | Billing/checkout |
| `GITHUB_TOKEN` | Repository integrations |

Use `.env.example` as the source of variable names. Never commit real
credentials.

## Architecture at runtime

```text
React (Vite) → server routes (/api/*) → Gemini / Groq / OpenAI
                                     → Deepgram (short-lived tokens)
                                     → Azure Vision / CourtListener
                                     → Resend / SendGrid / Twilio
                                     → Supabase (Auth + Postgres + Storage)
                                     → Stripe
```

- Permanent provider credentials never reach the browser.
- `services/deepseek.ts` is a compatibility module; `deepseekChat()` may route
  to any configured provider. Do not infer the provider from the name.
- Supabase Edge Functions handle database-adjacent background work.

## Cron jobs

`vercel.json` schedules five recurring jobs (four daily, one weekly) against
`/api/cron/index`; the Railway server runs the same schedule in-process with
the same `CRON_SECRET` auth.

| Schedule (UTC) | Action |
|---|---|
| `0 12 * * *` | `send-pending-emails` |
| `0 14 * * *` | `daily-briefing` |
| `0 8 * * *` | `case-status-monitor` |
| `0 9 * * *` | `intake-processor` |
| `0 15 * * 5` | `weekly-client-updates` |

## Post-deploy smoke checks

1. Landing page loads with no console errors.
2. Sign up → email confirmation → login works.
3. Dashboard loads; create a case and confirm it persists after reload.
4. Public intake (`/intake`) opens without login and Maya connects.
5. `/api/ai/voice-keys` and `/api/ai/voice-keys-public` return short-lived
   voice credentials, never the permanent provider keys.
6. Transcriber upload and OCR complete.
7. Settings data export works.
8. Mobile layout has no horizontal overflow.

## Blank screen troubleshooting

1. Check the hosting platform's function/build logs for errors.
2. Verify `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (or the `SUPABASE_*`
   fallbacks) are set for the build.
3. The app falls back to local-only mode when Supabase is unconfigured.
4. Auth loading has a timeout so an unreachable Supabase project cannot spin
   forever.
5. Confirm the SPA rewrite is active: unknown routes should serve
   `index.html`, not a 404.

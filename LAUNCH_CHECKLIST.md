# CaseBuddy Launch Checklist

A concise pre-launch checklist. Check off each item before going to production.

---

## ✅ Build & Environment

- [ ] Node.js 22+ is used for the build (matches `package.json` `engines` and CI)
- [ ] `npm test` passes (Vitest suite in `test/`)
- [ ] `npm run build` completes: security + server typecheck, Vite build, client-secret scan, server bundle
- [ ] Bundle size is reasonable (check `dist/` — main JS chunk < 2MB)
- [ ] No API keys baked into the JS bundle (the build's secret scan passes)
- [ ] `.env.local` is NOT tracked in git (`git ls-files .env.local` returns nothing)
- [ ] Required env vars are set in the hosting dashboard:
  - [ ] `GEMINI_API_KEY`
  - [ ] `DEEPGRAM_API_KEY`
  - [ ] `VITE_SUPABASE_URL` (or `SUPABASE_URL`)
  - [ ] `VITE_SUPABASE_ANON_KEY` (or `SUPABASE_ANON_KEY`)
  - [ ] `SUPABASE_SERVICE_ROLE_KEY` (privileged server routes/cron)
  - [ ] `CRON_SECRET`
  - [ ] `VITE_FIRM_ID`

---

## ✅ Auth & Supabase

- [ ] Supabase project created and URL/anon key configured
- [ ] Email auth enabled in Supabase dashboard
- [ ] Migrations in `supabase/migrations/` applied in order
- [ ] Row Level Security (RLS) enabled on user/firm-scoped tables
- [ ] Auth redirect URL set to `https://casebuddy.live`
- [ ] Storage buckets for matter documents are private
- [ ] A signed-in user can create a case and see it after reload

---

## ✅ Domain & Deployment

- [ ] Custom domain `casebuddy.live` configured on the hosting provider
- [ ] HTTPS / SSL active
- [ ] SPA rewrite in place (`/((?!api/|assets/).*) → /index.html`)
- [ ] Cache-Control headers correct: HTML = no-cache, `/assets/*` = immutable
- [ ] Security headers active: HSTS, X-Frame-Options, X-Content-Type-Options
- [ ] Cron schedule active (`/api/cron/index` actions, or the Railway in-process scheduler)

---

## ✅ Voice / AI Features

- [ ] Maya public intake page accessible at `/intake` without login
- [ ] `/api/ai/voice-keys-public` returns short-lived Deepgram bearer tokens (never the permanent key)
- [ ] `/api/ai/voice-keys` returns short-lived tokens for authenticated users
- [ ] Post-call intake processing (extractIntake + scoreIntake) works end-to-end
- [ ] Intake results appear in Intake Inbox (`/app/intake-inbox`)
- [ ] Firm Phone (`/app/firm`) can call a directory member with the active case attached

---

## ✅ Legal & Compliance

- [ ] AI disclaimer present on all AI-powered pages
- [ ] Privacy Policy accessible at `/privacy-policy`
- [ ] Terms of Service accessible at `/terms-of-service` (and `/tos`)
- [ ] "Not legal advice" language in agent system instructions
- [ ] No fabricated testimonials on the landing page (remove or label as beta)

---

## ✅ Smoke Tests (Manual)

- [ ] Landing page loads with no console errors
- [ ] Sign up → email confirmation → login flow works
- [ ] Dashboard loads (empty state looks good)
- [ ] Create a case → appears in Case Files → persists after reload
- [ ] Talk to the Firm → Maya connects and responds
- [ ] Public intake (`/intake`) → Maya connects without login
- [ ] AI team hub (`/app/ai-team`) → specialist chat works
- [ ] Transcriber → file upload + transcription works
- [ ] Settings → data export works
- [ ] Mobile layout → sidebar toggle, no horizontal overflow

---

## ✅ Post-Launch

- [ ] Analytics enabled
- [ ] Error monitoring in place (consider Sentry)
- [ ] Stripe configured (or "billing coming soon" banner shown)
- [ ] Support contact method in place (email / form)

# Security review status

This document records the state of the Phase-1 security review findings and the
follow-on findings raised by the multi-stage diagnosis. It exists so that closure
is never claimed on the basis of intent: **a finding is only marked closed when a
passing, committed test demonstrates it.**

No CI job, secret-scan gate, typecheck scope, readiness check, or RLS policy has
been modified, repointed, or relaxed in the course of producing this record.

## Legend

| Status | Meaning |
|---|---|
| CLOSED | Backed by a committed, passing test. |
| PRIMITIVE LANDED | A tested, dependency-free helper exists; handler wiring is still pending. |
| OPEN | Not remediated. Requires evidence that has not been captured. |
| BLOCKED ON EVIDENCE | Cannot be actioned safely until a stated read-only step completes. |
| NOT APPLICABLE | Investigated and found not to apply. |

## Findings

### 1. Open `using (true)` policies on tenant-scoped tables

Status: **BLOCKED ON EVIDENCE**

The diagnosis cites open `using(true)` predicates on `intake_cases`
(read/update), `agent_deadlines`, `agent_research_flags`, and `agent_cron_logs`,
but only a subset of the migration history was inspected. Writing a remediation
migration against an un-enumerated policy set risks a migration that conflicts
with, duplicates, or silently no-ops against a later migration — the history
mixes `0003_`/`0004_`/`0011_` and `20260824_`/`20260904`/`20260908` prefixes.

Required next step (read-only, now tooling-assisted):

```bash
npm run check:rls            # report only
npm run check:rls -- --json  # machine-readable, for the evidence bundle
```

`scripts/check-rls-policies.mjs` enumerates every policy DDL across all migration
files, reports the resolved application order, and marks any open policy that a
later `alter policy` / `drop policy` already supersedes.

Closure conditions:

- Full policy inventory recorded, with no bare-true predicate on a tenant table
  that is not already superseded.
- A remediation migration applied to a disposable database with per-file exit
  status captured.
- A cross-firm test (firm A and firm B rows seeded) that is failing before and
  passing after that migration, executed against a real database — not a mock.
- A positive assertion that the deliberately-open anonymous intake INSERT path
  (`intake_cases`) remains reachable, so public prospect submission is preserved.

### 2. Unvalidated `successUrl` / `cancelUrl` on Stripe checkout

Status: **PRIMITIVE LANDED**

`api/billing/_shared/redirectAllowlist.ts` implements exact-origin allow-listing
derived from `ALLOWED_ORIGIN`, with protocol, credential, and length checks. It is
covered by `test/billing-redirect-allowlist.test.ts`, including the
suffix-spoofing (`casebuddy.live.evil.test`), userinfo (`casebuddy.live@evil.test`),
protocol-relative (`//evil.test`), and `javascript:` vectors.

Not closed because the checkout handler bodies were not part of the inspected
surface and were therefore not edited. Wiring is a single call to
`resolveRedirectUrl(...)` per handler, returning 400 on `ok: false`.

Closure condition: both handlers reject a non-allow-listed redirect with 400,
demonstrated by a committed test.

### 3. Wildcard `Access-Control-Allow-Origin` on the checkout endpoint

Status: **PRIMITIVE LANDED**

`corsDecision()` in the same module can only return an explicit allow-listed
origin, or no `Access-Control-Allow-Origin` header at all — never `*`. Covered by
the same test file.

Not closed because the emitting handler was not edited (see finding 2).

### 4. No signed Stripe webhook fulfillment path

Status: **BLOCKED ON EVIDENCE**

`STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are both documented in
`.env.example`, which suggests a receiver may already exist in
`netlify/functions/`, `supabase/functions/`, `api/`, or `server/`. The diagnosis
also leaves the pricing model unresolved: the two supplied handlers use
`mode: 'payment'` (one-time), while the finding assumes subscriptions.

Building a second receiver on top of an existing one, or on top of the wrong
pricing model, would be a worse outcome than waiting. Required next steps:

- Search all four function directories for existing signature verification and
  entitlement writes.
- Read the pricing/enrollment surface to settle one-time vs subscription.

Only then: verify signature before parsing the body, handle the confirmed event
set, write entitlement server-side, and cover it with a signed-mock test plus an
unsigned/tampered-signature rejection test.

### 5. Missing rate limiting on the checkout route

Status: **OPEN**

No rate limiter was added. Introducing one requires knowing the hosting platform's
per-instance semantics (Vercel vs Netlify vs the long-running adapter), which was
not inspected.

### 6. Audit logging on privileged matter/evidence reads

Status: **OPEN**

Deferred by plan. Audit writes on the read path introduce a new failure mode and
latency; the failure-isolation behaviour is unspecified and must be designed
before implementation.

### 7. Removal of `CASEBUDDY_CANONICAL_FIRM_ID`

Status: **NOT APPLICABLE**

The identifier is load-bearing. `.env.example` documents it as the server-only
fallback for the generic `/intake` route (server code falls back to it when the
per-firm link is absent, and generic anonymous intake is accepted only when
either it or `VITE_FIRM_ID` is present), and `vite.config.ts` copies it into
`process.env` for the local API middleware. Removing it would break single-firm
deployments. The requested deletion is therefore reported as not applicable
rather than forced.

### 8. Browser-level smoke of the critical journey

Status: **OPEN**

Deferred by plan. A smoke spec that asserts against a live deployed URL is only
evidence if that deployment matches the head SHA under test; otherwise it
produces false evidence. It must land as a non-blocking job first.

### 9. Client route inventory assertion

Status: **OPEN**

Deferred by plan as cosmetic hygiene. It must not drive changes to the `lazy()`
route graph.

## Explicitly not done, and why

- **No new migration.** The policy set and migration ordering were not enumerated;
  see finding 1.
- **No Stripe webhook receiver.** May already exist; may be the wrong pricing
  model. See finding 4.
- **No coverage threshold added to CI.** A threshold can flip the build red if
  current coverage is below it. That is a strengthening change, but it must be
  staged separately from a green verification baseline.
- **No LLM eval harness wired in as a blocking gate.** A non-deterministic score
  as a regression gate is a flakiness risk.
- **No removal of `.local/` or vendored scaffolding.** Cosmetic hygiene must not
  consume this iteration, and no import-graph check has been run.

## Definition-of-Done targets

The 95% completion / 90% readiness targets are reported as **unreachable under
the current evidence ceiling** (~75%), not as remaining code work. Closing the
remaining findings requires disposable-database evidence and handler-level
inspection that has not been captured.

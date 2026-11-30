# CaseBuddy Documentation Index

One-page map of the repository's documentation. Start with the root
[`README.md`](../README.md) for the product overview and quick start.

## Living documents

These are kept current and should be updated with the code.

| Document | What it covers |
|---|---|
| [`../README.md`](../README.md) | Product overview, stack, quick start, scripts, product surfaces, documentation index |
| [`../AGENTS.md`](../AGENTS.md) | Development and security rules for AI assistants (mirrored by `CLAUDE.md` and `QWEN.md`) |
| [`../CONTRIBUTING.md`](../CONTRIBUTING.md) | Setup, workflow, code style, testing, commit and PR process |
| [`../DEPLOYMENT.md`](../DEPLOYMENT.md) | Deployment targets, environment variables, cron schedules, smoke checks |
| [`../API_PROXY_SETUP.md`](../API_PROXY_SETUP.md) | Server-mediated credential model and proxy patterns |
| [`../LAUNCH_CHECKLIST.md`](../LAUNCH_CHECKLIST.md) | Pre-launch verification checklist |
| [`../IMPLEMENTATION_STATUS.md`](../IMPLEMENTATION_STATUS.md) | Current canonical platform status and consolidation direction |
| [`../TODO.md`](../TODO.md) | Live task list (external dashboard setup, in-progress work) |

## Platform, security, and consolidation

| Document | What it covers |
|---|---|
| [`PLATFORM_ARCHITECTURE.md`](./PLATFORM_ARCHITECTURE.md) | Canonical data spine, runtime, agent, discovery, research, and provider architecture |
| [`CONSOLIDATION_PLAN.md`](./CONSOLIDATION_PLAN.md) | Donor-repository disposition and migration sequencing |
| [`MODULE_MIGRATION_MATRIX.md`](./MODULE_MIGRATION_MATRIX.md) | Per-repository audit and migration matrix |
| [`SECURITY_FOUNDATION.md`](./SECURITY_FOUNDATION.md) | Credential, storage, worker, and AI security boundaries |
| [`SECURITY_REMEDIATION.md`](./SECURITY_REMEDIATION.md) | Release-blocking findings log (Phase 1, started 2026-09-04) |
| [`FEATURE_AUDIT.md`](./FEATURE_AUDIT.md) | Phase 0 feature inventory and verification status (Pass 1, 2026-09-04) |
| [`MAYA_INTAKE_RECORDING_PRIVACY.md`](./MAYA_INTAKE_RECORDING_PRIVACY.md) | Consent, routing, retention, and access contract for Maya intake recordings |
| [`../INTEROP.md`](../INTEROP.md) | Cross-app interoperability contract for the CaseBuddy suite |

## Feature notes

| Document | What it covers |
|---|---|
| [`../VOICE_FEATURES.md`](../VOICE_FEATURES.md) | Realtime voice architecture, trial phases, and coaching features |
| [`../AUDIO_TESTING.md`](../AUDIO_TESTING.md) | Manual audio/voice verification guide |
| [`../MOBILE_OPTIMIZATIONS.md`](../MOBILE_OPTIMIZATIONS.md) | Responsive layout work and breakpoint notes |

## Historical planning records

Kept for context. They describe earlier states or original plans and are not
statements of current status.

| Document | Notes |
|---|---|
| [`../WHATS_NEW.md`](../WHATS_NEW.md) | Changelog; newest entry at the top, older route/port references may be stale |
| [`../ROADMAP.md`](../ROADMAP.md) | Original tiered roadmap (2025); current status lives in `IMPLEMENTATION_STATUS.md` |
| [`../CODE_ANALYSIS.md`](../CODE_ANALYSIS.md) | Early code-quality analysis and line counts |
| [`../IMPROVEMENTS_SUMMARY.md`](../IMPROVEMENTS_SUMMARY.md) | Phase 1 improvements summary (November 2025) |
| [`../ai-agent-automation-enhancement.md`](../ai-agent-automation-enhancement.md) | Agent-automation enhancement plan |

## Documentation conventions

- `QWEN.md`, `AGENTS.md`, and `CLAUDE.md` must stay synchronized (same content,
  different tool headers).
- Update `README.md` for user-facing capability changes and `AGENTS.md` (plus
  the two mirrors) for architecture or security-rule changes.
- When a document becomes historical, mark it as such at the top and point to
  the current source of truth instead of silently leaving stale claims.

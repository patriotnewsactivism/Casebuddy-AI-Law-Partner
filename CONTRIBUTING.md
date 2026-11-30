# Contributing to CaseBuddy

Thank you for your interest in contributing to CaseBuddy! This document
explains how to run the project, the conventions we follow, and what a good
change looks like.

## Getting Started

1. Fork the repository
2. Clone your fork: `git clone <your-fork-url>`
3. Install dependencies: `npm install` (Node.js 22+ required)
4. Optionally create `.env.local` from `.env.example`
5. Start the dev server: `npm run dev` → `http://localhost:5000`

The app runs in local-only mode when Supabase is not configured: cases persist
in the browser and cloud auth/sync are inactive. AI and voice features need
provider credentials, which are server-side only (see below).

## Development Workflow

1. Create a feature branch: `git checkout -b feature/your-feature-name`
2. Make your changes
3. Run the relevant checks (`npm test`, `npm run typecheck`, `npm run build`)
4. Test the affected flows in the browser
5. Commit with clear messages: `git commit -m "feat: add new feature"`
6. Push to your fork: `git push origin feature/your-feature-name`
7. Open a Pull Request

## Commands

| Command | Description |
|---|---|
| `npm run dev` | Vite dev server on port 5000 |
| `npm test` | Vitest suite (`test/`) |
| `npm run test:watch` | Vitest in watch mode |
| `npm run typecheck` | Full repository TypeScript check |
| `npm run typecheck:security` | Security-critical changed surface |
| `npm run typecheck:server` | Node server adapter typecheck |
| `npm run build` | Release gate: typechecks, Vite build, client-secret scan, server bundle |
| `npm run verify:security` | Alias for `npm run build` |

## Code Style

- Use TypeScript for type safety
- Follow existing code patterns and naming conventions
- Use functional React components with hooks
- Keep components focused and single-responsibility
- Use Tailwind CSS for styling (maintain the dark slate + gold theme)
- Prefer comments that explain non-obvious constraints, especially security
  boundaries

## Project Structure

```text
App.tsx             app shell, routes, AppContext, auth gate
index.tsx           browser entry point
components/         pages and UI features
services/           AI, Supabase, intake, billing, agent, integration services
agents/             personas, firm directory, voice profiles, firm email
api/                Vercel server endpoints (Node and Fetch handler styles)
netlify/functions/  Netlify equivalents for secondary deployments
server/             long-running Node adapter for Railway (`server/index.ts`)
supabase/           migrations and Edge Functions
hooks/              React hooks
utils/              storage, errors, validation, PDF/audio helpers
config/             runtime configuration
test/               Vitest suites
scripts/            build and secret-scan tooling
docs/               architecture, security, consolidation, and audit documents
```

There is no `src/` directory; the application lives at the repository root.
`server/db.ts` is vestigial and excluded from the frontend TypeScript project.

## Areas for Contribution

### High Priority

- **Test Coverage** — extend Vitest coverage beyond the realtime voice intake
  suite, especially intake, case sync, and server route auth boundaries
- **Discovery consolidation** — see `docs/MODULE_MIGRATION_MATRIX.md`
- **Client portal hardening** — replace prototype session handling with
  Supabase Auth and matter memberships (see `docs/SECURITY_REMEDIATION.md`)
- **Accessibility and mobile polish** — see `MOBILE_OPTIMIZATIONS.md`
- **Error handling and user feedback** — extend shared error/retry utilities

### Features

- Document template library expansion
- Additional mock case and trial scenarios
- PDF export for generated work product
- Case and document search
- Usage analytics and cost tracking

### AI Improvements

- Context-window management for long matters
- Prompt and evaluation improvements per persona
- Provider-neutral model routing and failover
- Cost and latency visibility

## Working with AI Services

All permanent provider credentials are **server-only**. Browser code must call
CaseBuddy server endpoints (`/api/ai/*`, `/api/intake/*`) or use a short-lived
scoped token where a provider protocol requires browser access.

- Do not add provider API keys to `VITE_*` variables.
- Do not add direct Gemini/Groq/OpenAI/Deepgram browser fallbacks.
- `services/deepseek.ts` exports `deepseekChat()` for backward compatibility;
  the name does not guarantee the DeepSeek provider is used.
- Keep provider error bodies and credentials out of client responses and logs.

See `API_PROXY_SETUP.md` and `docs/SECURITY_FOUNDATION.md`.

## Testing Guidelines

Vitest is configured (`vitest.config.ts`, `test/**/*.test.ts`). Run `npm test`.

When adding tests:

- Mock provider/network responses so tests never spend real API credits
- Use `MOCK_CASE_TEMPLATES` for case fixtures (`MOCK_CASES` is intentionally
  empty)
- Cover empty states, provider errors, and invalid input
- For server routes, exercise missing/invalid credentials and tenant boundaries
- Add a regression test when fixing a bug

## Adding New Components

1. Create the component in `components/`
2. Follow existing component patterns and the shared design language
3. Add a lazy-loaded route in `App.tsx` if it is a page
4. Update `types.ts` for shared types
5. Export reusable constants from `constants.ts`

## Commit Message Format

Follow conventional commits:

- `feat:` — New feature
- `fix:` — Bug fix
- `docs:` — Documentation changes
- `style:` — Code style changes (formatting, etc.)
- `refactor:` — Code refactoring
- `test:` — Adding tests
- `chore:` — Maintenance tasks

## Pull Request Process

1. Update `README.md` if you add user-facing capabilities
2. Update `AGENTS.md`, `CLAUDE.md`, and `QWEN.md` together if you change the
   architecture (they must stay synchronized)
3. Ensure `npm run build` passes — it is the release and secret-scan gate
4. Test the affected flows in development and in a production build
5. Describe your changes clearly in the PR description

## Questions?

Open an issue for bug reports, feature requests, architecture questions, or
general discussion.

## Code of Conduct

- Be respectful and professional
- Welcome newcomers and help them learn
- Focus on constructive feedback
- Keep discussions on-topic

## License

By contributing, you agree that your contributions will be licensed under the
same license as the project.

---

Thank you for contributing to CaseBuddy!

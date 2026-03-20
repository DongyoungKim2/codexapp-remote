# Codex Remote

Private remote control panel for Codex-style coding runs on a Mac mini.

## Apps

- `apps/bridge`: Fastify bridge API, SQLite state, worktree management, runtime orchestration
- `apps/web`: Next.js control panel for projects, runs, approvals, and review
- `packages/shared`: shared domain contracts and schemas

## Quick start

1. Copy `.env.example` values into your shell or app service manager.
2. Install dependencies with `pnpm install`.
3. Start the bridge with `pnpm dev:bridge`.
4. Start the web app with `pnpm dev:web`.

## Notes

- The bridge uses a managed state directory and git worktrees under `./state` by default.
- Set `OPENAI_API_KEY` to use the `responses_local` runtime adapter.
- Caddy and `launchd` examples live in `config/`.


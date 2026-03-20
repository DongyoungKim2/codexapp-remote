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

## Docker

1. Set `OPENAI_API_KEY` and `HOST_PROJECTS_ROOT` in your environment or an `.env` file.
2. Start the stack with `docker compose up --build`.
3. Open [http://localhost:8080](http://localhost:8080).

The Docker stack runs:

- `bridge` on an internal network with SQLite state stored in a named volume
- `web` as the Next.js app
- `caddy` on port `8080`, proxying `/api/*` to the bridge and `/` to the web UI

Notes for Docker:

- `HOST_PROJECTS_ROOT` is bind-mounted into the bridge at `/workspace/projects` and should point at the repo root you want to allow.
- The bridge still uses managed worktrees under `/app/state/worktrees` inside the container.
- If you keep `CODEX_REMOTE_SESSION_TOKEN` set, Caddy injects that header for proxied `/api` requests so the browser can stay on same-origin routes.

## Notes

- The bridge uses a managed state directory and git worktrees under `./state` by default.
- Set `OPENAI_API_KEY` to use the `responses_local` runtime adapter.
- Caddy and `launchd` examples live in `config/`.

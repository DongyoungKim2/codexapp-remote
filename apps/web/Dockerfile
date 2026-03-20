# syntax=docker/dockerfile:1.7

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
WORKDIR /app
RUN corepack enable

FROM base AS deps
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN pnpm install --frozen-lockfile

FROM deps AS build
ARG NEXT_PUBLIC_BRIDGE_URL=""
ARG NEXT_PUBLIC_BRIDGE_TOKEN=""
ENV NEXT_PUBLIC_BRIDGE_URL="$NEXT_PUBLIC_BRIDGE_URL"
ENV NEXT_PUBLIC_BRIDGE_TOKEN="$NEXT_PUBLIC_BRIDGE_TOKEN"
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @codex-remote/shared build \
  && pnpm --filter @codex-remote/web build

FROM node:22-bookworm-slim AS runner
ENV NODE_ENV=production
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
WORKDIR /app
RUN corepack enable
ARG NEXT_PUBLIC_BRIDGE_URL=""
ARG NEXT_PUBLIC_BRIDGE_TOKEN=""
ENV NEXT_PUBLIC_BRIDGE_URL="$NEXT_PUBLIC_BRIDGE_URL"
ENV NEXT_PUBLIC_BRIDGE_TOKEN="$NEXT_PUBLIC_BRIDGE_TOKEN"
COPY --from=build /app /app
EXPOSE 3000
CMD ["pnpm", "--filter", "@codex-remote/web", "start"]

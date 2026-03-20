import type { RuntimeAdapter } from "@codex-remote/shared";

import Fastify from "fastify";
import cors from "@fastify/cors";

import { loadConfig, type AppConfig } from "./lib/config.js";
import { createDatabase } from "./db/client.js";
import { EventService } from "./services/event-service.js";
import { EventBus } from "./services/event-bus.js";
import { PolicyService } from "./services/policy.js";
import { ResponsesLocalRuntimeAdapter } from "./runtime/responses-local-runtime.js";
import { RunService } from "./services/run-service.js";
import { Store } from "./services/store.js";
import { WorktreeManager } from "./services/worktree-manager.js";
import { registerProjectRoutes } from "./routes/projects.js";
import { registerRunRoutes } from "./routes/runs.js";

type ServiceBundle = {
  config: AppConfig;
  store: Store;
  events: EventService;
  policy: PolicyService;
  worktrees: WorktreeManager;
};

type CreateAppOptions = {
  config?: AppConfig;
  adapterFactory?: (services: ServiceBundle) => Map<string, RuntimeAdapter>;
};

export async function createApp(options: CreateAppOptions = {}) {
  const config = options.config ?? loadConfig();
  const fastify = Fastify({
    logger: false
  });

  await fastify.register(cors, {
    origin: true,
    credentials: true
  });

  const { db } = createDatabase(config.databasePath);
  const store = new Store(db);
  const bus = new EventBus();
  const events = new EventService(store, bus);
  const policy = new PolicyService();
  const worktrees = new WorktreeManager(config.worktreeRoot, config.repoAllowlist);
  const adapterMap = options.adapterFactory?.({
    config,
    store,
    events,
    policy,
    worktrees
  }) ?? new Map<string, RuntimeAdapter>([
    [
      "responses_local",
      new ResponsesLocalRuntimeAdapter(config, store, events, policy, worktrees)
    ]
  ]);
  const runService = new RunService(store, events, worktrees, adapterMap);

  fastify.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/api/")) {
      return;
    }

    if (!config.sessionToken) {
      return;
    }

    const bearer = request.headers.authorization?.replace(/^Bearer\s+/i, "");
    const token = request.headers["x-codex-token"] ?? bearer ?? (request.query as { token?: string }).token;
    if (token !== config.sessionToken) {
      return reply.code(401).send({ error: "Unauthorized" });
    }
  });

  fastify.get("/healthz", async () => ({
    ok: true
  }));

  await registerProjectRoutes(fastify, runService);
  await registerRunRoutes(fastify, runService, events);

  return {
    app: fastify,
    services: {
      config,
      store,
      events,
      policy,
      worktrees,
      runService,
      adapters: adapterMap
    }
  };
}

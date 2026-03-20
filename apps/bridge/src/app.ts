import Fastify from "fastify";
import cors from "@fastify/cors";

import { loadConfig, type AppConfig } from "./lib/config.js";
import { createDatabase } from "./db/client.js";
import { EventService } from "./services/event-service.js";
import { EventBus } from "./services/event-bus.js";
import { AppServerClient, type AppServerBridge } from "./services/app-server-client.js";
import { ProjectAccessService } from "./services/project-access.js";
import { Store } from "./services/store.js";
import { ThreadService } from "./services/thread-service.js";
import { registerProjectRoutes } from "./routes/projects.js";
import { registerThreadRoutes } from "./routes/threads.js";

type CreateAppOptions = {
  config?: AppConfig;
  appServer?: AppServerBridge;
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
  const projectAccess = new ProjectAccessService(config.repoAllowlist);
  const appServer = options.appServer ?? new AppServerClient(config);
  const threadService = new ThreadService(store, events, projectAccess, appServer);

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
    ok: true,
    connection: appServer.getConnectionState()
  }));

  await registerProjectRoutes(fastify, threadService);
  await registerThreadRoutes(fastify, threadService, events);

  return {
    app: fastify,
    services: {
      config,
      store,
      events,
      projectAccess,
      appServer,
      threadService
    }
  };
}

import type { FastifyInstance } from "fastify";

import { createProjectInputSchema } from "@codex-remote/shared";

import { ThreadService } from "../services/thread-service.js";

export async function registerProjectRoutes(app: FastifyInstance, threadService: ThreadService) {
  app.get("/api/projects", async () => ({
    projects: await threadService.listProjects()
  }));

  app.post("/api/projects", async (request, reply) => {
    try {
      const input = createProjectInputSchema.parse(request.body);
      const project = await threadService.createProject(input);
      return reply.code(201).send({ project });
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Invalid request"
      });
    }
  });
}

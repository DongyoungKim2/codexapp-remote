import type { FastifyInstance } from "fastify";

import { createProjectInputSchema } from "@codex-remote/shared";

import { RunService } from "../services/run-service.js";

export async function registerProjectRoutes(app: FastifyInstance, runService: RunService) {
  app.get("/api/projects", async () => {
    return {
      projects: await runService.listProjects()
    };
  });

  app.post("/api/projects", async (request, reply) => {
    try {
      const input = createProjectInputSchema.parse(request.body);
      const project = await runService.createProject(input);
      return reply.code(201).send({ project });
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Invalid request"
      });
    }
  });
}


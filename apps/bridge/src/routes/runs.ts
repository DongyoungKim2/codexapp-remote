import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { artifactKindSchema, createRunInputSchema, runActionInputSchema } from "@codex-remote/shared";

import { EventService } from "../services/event-service.js";
import { RunService } from "../services/run-service.js";

type RunParams = {
  id: string;
};

type RunArtifactParams = {
  id: string;
  kind: string;
};

export async function registerRunRoutes(app: FastifyInstance, runService: RunService, events: EventService) {
  app.get("/api/runs", async (request) => {
    const query = request.query as { projectId?: string };
    return {
      runs: await runService.listRuns(query.projectId)
    };
  });

  app.post("/api/runs", async (request, reply) => {
    try {
      const input = createRunInputSchema.parse(request.body);
      const run = await runService.createRun(input);
      return reply.code(201).send({ run });
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Invalid request"
      });
    }
  });

  app.get<{ Params: RunParams }>("/api/runs/:id", async (request, reply) => {
    try {
      return await runService.getRunDetail(request.params.id);
    } catch (error) {
      return reply.code(404).send({
        error: error instanceof Error ? error.message : "Run not found"
      });
    }
  });

  app.get<{ Params: RunParams }>("/api/runs/:id/events", async (request, reply) => {
    await handleEventStream(request, reply, request.params.id, events);
  });

  app.post<{ Params: RunParams }>("/api/runs/:id/actions", async (request, reply) => {
    try {
      const input = runActionInputSchema.parse(request.body);
      return await runService.handleAction(request.params.id, input);
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Invalid request"
      });
    }
  });

  app.get<{ Params: RunArtifactParams }>("/api/runs/:id/artifacts/:kind", async (request, reply) => {
    try {
      const kind = artifactKindSchema.parse(request.params.kind);
      const artifact = await runService.getArtifact(request.params.id, kind);
      if (!artifact) {
        return reply.code(404).send({ error: `Artifact not found: ${kind}` });
      }
      return { artifact };
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Invalid request"
      });
    }
  });
}

async function handleEventStream(
  request: FastifyRequest,
  reply: FastifyReply,
  runId: string,
  events: EventService
) {
  const afterSequence = Number(request.headers["last-event-id"] ?? 0);
  reply.hijack();
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });

  const sendEvent = (event: Awaited<ReturnType<EventService["list"]>>[number]) => {
    reply.raw.write(`id: ${event.sequence}\n`);
    reply.raw.write(`event: ${event.type}\n`);
    reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  const history = await events.list(runId, Number.isFinite(afterSequence) ? afterSequence : 0);
  for (const event of history) {
    sendEvent(event);
  }

  const unsubscribe = events.subscribe(runId, sendEvent);
  const heartbeat = setInterval(() => {
    reply.raw.write(": ping\n\n");
  }, 15000);

  request.raw.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe?.();
    reply.raw.end();
  });
}

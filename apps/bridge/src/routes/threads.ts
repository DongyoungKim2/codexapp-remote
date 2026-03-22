import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import {
  approvalDecisionInputSchema,
  createThreadInputSchema,
  createThreadMessageInputSchema
} from "@codex-remote/shared";

import { EventService } from "../services/event-service.js";
import { ThreadService } from "../services/thread-service.js";

type ThreadParams = {
  id: string;
};

type ApprovalParams = {
  id: string;
  approvalId: string;
};

export async function registerThreadRoutes(
  app: FastifyInstance,
  threadService: ThreadService,
  events: EventService
) {
  app.get("/api/threads", async (request) => {
    const query = request.query as { projectId?: string };
    return threadService.listThreads(query.projectId);
  });

  app.get("/api/runtime-options", async () => {
    return threadService.getRuntimeOptions();
  });

  app.post("/api/threads", async (request, reply) => {
    try {
      const input = createThreadInputSchema.parse(request.body);
      const thread = await threadService.createThread(input);
      return reply.code(201).send({ thread });
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Invalid request"
      });
    }
  });

  app.get<{ Params: ThreadParams }>("/api/threads/:id", async (request, reply) => {
    try {
      return {
        thread: await threadService.getThreadDetail(request.params.id)
      };
    } catch (error) {
      return reply.code(404).send({
        error: error instanceof Error ? error.message : "Thread not found"
      });
    }
  });

  app.post<{ Params: ThreadParams }>("/api/threads/:id/messages", async (request, reply) => {
    try {
      const input = createThreadMessageInputSchema.parse(request.body);
      return {
        thread: await threadService.addMessage(request.params.id, input)
      };
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Invalid request"
      });
    }
  });

  app.post<{ Params: ThreadParams }>("/api/threads/:id/interrupt", async (request, reply) => {
    try {
      return {
        thread: await threadService.interruptThread(request.params.id)
      };
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Unable to interrupt thread"
      });
    }
  });

  app.post<{ Params: ApprovalParams }>("/api/threads/:id/approvals/:approvalId", async (request, reply) => {
    try {
      const input = approvalDecisionInputSchema.parse(request.body);
      return {
        thread: await threadService.resolveApproval(request.params.id, request.params.approvalId, input)
      };
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Unable to resolve approval"
      });
    }
  });

  app.post<{ Params: ThreadParams }>("/api/threads/:id/archive", async (request, reply) => {
    try {
      return {
        thread: await threadService.archiveThread(request.params.id)
      };
    } catch (error) {
      return reply.code(400).send({
        error: error instanceof Error ? error.message : "Unable to archive thread"
      });
    }
  });

  app.get<{ Params: ThreadParams }>("/api/threads/:id/events", async (request, reply) => {
    await handleEventStream(request, reply, request.params.id, events);
  });
}

async function handleEventStream(
  request: FastifyRequest,
  reply: FastifyReply,
  threadId: string,
  events: EventService
) {
  const afterSequence = Number(request.headers["last-event-id"] ?? 0);
  const origin = typeof request.headers.origin === "string" ? request.headers.origin : "";
  reply.hijack();
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    ...(origin ? {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": "true",
      Vary: "Origin"
    } : {})
  });

  const sendEvent = (event: Awaited<ReturnType<EventService["list"]>>[number]) => {
    reply.raw.write(`id: ${event.sequence}\n`);
    reply.raw.write(`event: ${event.type}\n`);
    reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  const history = await events.list(threadId, Number.isFinite(afterSequence) ? afterSequence : 0);
  for (const event of history) {
    sendEvent(event);
  }

  const unsubscribe = events.subscribe(threadId, sendEvent);
  const heartbeat = setInterval(() => {
    reply.raw.write(": ping\n\n");
  }, 15000);

  request.raw.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
    reply.raw.end();
  });
}

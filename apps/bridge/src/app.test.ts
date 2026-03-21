import os from "node:os";
import path from "node:path";
import { mkdtempSync, realpathSync } from "node:fs";

import { afterEach, describe, expect, it } from "vitest";

import type { AppServerConnectionState, ApprovalDecisionInput } from "@codex-remote/shared";

import { createApp } from "./app.js";
import type {
  AppServerNotification,
  AppServerThread,
  AppServerThreadResumeParams,
  AppServerThreadResumeResponse,
  AppServerThreadStartParams,
  AppServerThreadStartResponse,
  AppServerTurn,
  AppServerTurnSteerParams,
  AppServerTurnSteerResponse,
  AppServerTurnStartParams,
  AppServerTurnStartResponse
} from "./lib/app-server-protocol.js";
import type { AppConfig } from "./lib/config.js";
import type { AppServerBridge, AppServerEvent } from "./services/app-server-client.js";

class MockAppServer implements AppServerBridge {
  private readonly listeners = new Set<(event: AppServerEvent) => void>();
  private readonly threads = new Map<string, AppServerThread>();
  private readonly loadedThreadIds = new Set<string>();
  readonly approvalResolutions: Array<{
    request: { id: string; method: string; rawParams: Record<string, unknown> };
    input: ApprovalDecisionInput;
  }> = [];
  private threadCount = 0;
  private turnCount = 0;
  private connection: AppServerConnectionState = {
    status: "ready",
    startedAt: new Date().toISOString(),
    readyAt: new Date().toISOString(),
    lastError: null,
    transport: "spawn-stdio",
    endpoint: null,
    binaryPath: "/Applications/Codex.app/Contents/Resources/codex",
    pid: 4242
  };

  subscribe(listener: (event: AppServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getConnectionState(): AppServerConnectionState {
    return this.connection;
  }

  async startThread(params: AppServerThreadStartParams): Promise<AppServerThreadStartResponse> {
    const id = `thread-${++this.threadCount}`;
    const now = Math.floor(Date.now() / 1000);
    const thread: AppServerThread = {
      id,
      preview: "",
      ephemeral: false,
      modelProvider: "openai",
      createdAt: now,
      updatedAt: now,
      status: { type: "idle" },
      path: `/tmp/${id}.jsonl`,
      cwd: params.cwd ?? process.cwd(),
      cliVersion: "0.0.0-test",
      source: "appServer",
      agentNickname: null,
      agentRole: null,
      gitInfo: null,
      name: null,
      turns: []
    };
    this.threads.set(id, thread);
    this.loadedThreadIds.add(id);
    return {
      thread,
      model: "gpt-5.4",
      modelProvider: "openai",
      serviceTier: null,
      cwd: thread.cwd,
      approvalPolicy: params.approvalPolicy ?? "on-request",
      approvalsReviewer: "user",
      sandbox: {
        type: "workspaceWrite",
        writableRoots: [thread.cwd],
        readOnlyAccess: { type: "fullAccess" },
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false
      },
      reasoningEffort: "medium"
    };
  }

  async readThread(threadId: string): Promise<{ thread: AppServerThread }> {
    const thread = this.threads.get(threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${threadId}`);
    }
    return { thread };
  }

  async listThreads(): Promise<{ data: AppServerThread[]; nextCursor: string | null }> {
    return {
      data: [...this.threads.values()],
      nextCursor: null
    };
  }

  async resumeThread(params: AppServerThreadResumeParams): Promise<AppServerThreadResumeResponse> {
    const thread = this.threads.get(params.threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${params.threadId}`);
    }

    this.loadedThreadIds.add(params.threadId);
    return {
      thread,
      model: "gpt-5.4",
      modelProvider: "openai",
      serviceTier: null,
      cwd: thread.cwd,
      approvalPolicy: params.approvalPolicy ?? "on-request",
      approvalsReviewer: "user",
      sandbox: {
        type: "workspaceWrite",
        writableRoots: [thread.cwd],
        readOnlyAccess: { type: "fullAccess" },
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false
      },
      reasoningEffort: "medium"
    };
  }

  async startTurn(params: AppServerTurnStartParams): Promise<AppServerTurnStartResponse> {
    const thread = this.threads.get(params.threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${params.threadId}`);
    }
    if (!this.loadedThreadIds.has(params.threadId)) {
      throw new Error(`thread not found: ${params.threadId}`);
    }

    const turn: AppServerTurn = {
      id: `turn-${++this.turnCount}`,
      items: [],
      status: "inProgress",
      error: null
    };
    thread.turns = [...thread.turns, turn];
    thread.updatedAt = Math.floor(Date.now() / 1000);
    return { turn };
  }

  async steerTurn(params: AppServerTurnSteerParams): Promise<AppServerTurnSteerResponse> {
    const thread = this.threads.get(params.threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${params.threadId}`);
    }
    if (!this.loadedThreadIds.has(params.threadId)) {
      throw new Error(`thread not found: ${params.threadId}`);
    }

    const turn = thread.turns.find((entry) => entry.id === params.expectedTurnId);
    if (!turn) {
      throw new Error(`Turn not found: ${params.expectedTurnId}`);
    }

    turn.items = [
      ...turn.items,
      {
        type: "userMessage",
        id: `steer-${this.turnCount + 1}`,
        content: params.input
      }
    ];
    return { turnId: turn.id };
  }

  async interruptTurn(): Promise<void> {}

  async archiveThread(threadId: string): Promise<void> {
    const thread = this.threads.get(threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${threadId}`);
    }
    thread.status = { type: "idle" };
  }

  async resolveApproval(
    request: { id: string; method: string; rawParams: Record<string, unknown> },
    input: ApprovalDecisionInput
  ): Promise<void> {
    this.approvalResolutions.push({ request, input });
  }

  emitNotification(notification: AppServerNotification) {
    for (const listener of this.listeners) {
      listener({ type: "notification", notification });
    }
  }

  emitServerRequest(request: { id: number | string; method: string; params: Record<string, unknown> }) {
    for (const listener of this.listeners) {
      listener({ type: "server_request", request });
    }
  }

  seedThread(input: {
    id?: string;
    cwd: string;
    name?: string | null;
    preview?: string;
  }): string {
    const id = input.id ?? `thread-${++this.threadCount}`;
    const now = Math.floor(Date.now() / 1000);
    this.threads.set(id, {
      id,
      preview: input.preview ?? "Imported thread",
      ephemeral: false,
      modelProvider: "openai",
      createdAt: now,
      updatedAt: now,
      status: { type: "idle" },
      path: `/tmp/${id}.jsonl`,
      cwd: input.cwd,
      cliVersion: "0.0.0-test",
      source: "desktop",
      agentNickname: null,
      agentRole: null,
      gitInfo: null,
      name: input.name ?? null,
      turns: []
    });

    this.loadedThreadIds.delete(id);
    return id;
  }
}

const createdApps: Array<Awaited<ReturnType<typeof createApp>>> = [];

afterEach(async () => {
  await Promise.all(createdApps.splice(0).map(async ({ app }) => app.close()));
});

describe("bridge app", () => {
  it("creates a project and a web-owned thread", async () => {
    const mock = new MockAppServer();
    const harness = await bootApp(mock);
    const projectResponse = await harness.app.inject({
      method: "POST",
      url: "/api/projects",
      payload: {
        name: "codexapp-remote",
        cwd: process.cwd()
      }
    });
    expect(projectResponse.statusCode).toBe(201);
    const projectId = projectResponse.json().project.id as string;

    const threadResponse = await harness.app.inject({
      method: "POST",
      url: "/api/threads",
      payload: {
        projectId,
        input: "Say hello from the Mac mini.",
        approvalPolicy: "on-request",
        sandboxMode: "workspace-write"
      }
    });

    expect(threadResponse.statusCode).toBe(201);
    expect(threadResponse.json().thread.project.id).toBe(projectId);
    expect(threadResponse.json().thread.origin).toBe("web");
    expect(threadResponse.json().thread.project.kind).toBe("registered");

    const listResponse = await harness.app.inject({
      method: "GET",
      url: "/api/threads"
    });

    expect(listResponse.statusCode).toBe(200);
    expect(listResponse.json().threads).toHaveLength(1);
  });

  it("lists existing desktop threads and auto-creates discovered projects", async () => {
    const mock = new MockAppServer();
    const existingThreadId = mock.seedThread({
      cwd: os.tmpdir(),
      name: "Desktop session",
      preview: "Continue from desktop"
    });
    const harness = await bootApp(mock);

    const listResponse = await harness.app.inject({
      method: "GET",
      url: "/api/threads"
    });

    expect(listResponse.statusCode).toBe(200);
    expect(listResponse.json().threads).toHaveLength(1);
    expect(listResponse.json().threads[0]).toMatchObject({
      id: existingThreadId,
      origin: "existing"
    });

    const projectsResponse = await harness.app.inject({
      method: "GET",
      url: "/api/projects"
    });
    expect(projectsResponse.statusCode).toBe(200);
    expect(projectsResponse.json().projects[0]).toMatchObject({
      kind: "discovered",
      cwd: realpathSync(os.tmpdir())
    });
  });

  it("imports an existing thread on detail read and allows follow-up messages immediately", async () => {
    const mock = new MockAppServer();
    const existingThreadId = mock.seedThread({
      cwd: os.tmpdir(),
      name: "Imported",
      preview: "Existing conversation"
    });
    const harness = await bootApp(mock);

    const detailResponse = await harness.app.inject({
      method: "GET",
      url: `/api/threads/${existingThreadId}`
    });
    expect(detailResponse.statusCode).toBe(200);
    expect(detailResponse.json().thread).toMatchObject({
      id: existingThreadId,
      origin: "existing"
    });
    expect(detailResponse.json().thread.project.kind).toBe("discovered");

    const messageResponse = await harness.app.inject({
      method: "POST",
      url: `/api/threads/${existingThreadId}/messages`,
      payload: {
        input: "Continue from mobile"
      }
    });
    expect(messageResponse.statusCode).toBe(200);
    expect(messageResponse.json().thread.turns).toHaveLength(1);
    expect(messageResponse.json().thread.turns[0].status).toBe("in_progress");
  });

  it("reconstructs thread turns from streamed notifications", async () => {
    const mock = new MockAppServer();
    const harness = await bootApp(mock);
    const projectId = await createProject(harness.app);
    const threadId = await createThread(harness.app, projectId);

    mock.emitNotification({
      method: "turn/started",
      params: {
        threadId,
        turn: {
          id: "turn-stream",
          items: [],
          status: "inProgress",
          error: null
        }
      }
    });
    mock.emitNotification({
      method: "item/started",
      params: {
        threadId,
        turnId: "turn-stream",
        item: {
          type: "agentMessage",
          id: "msg-1",
          text: "",
          phase: "final_answer"
        }
      }
    });
    mock.emitNotification({
      method: "item/agentMessage/delta",
      params: {
        threadId,
        turnId: "turn-stream",
        itemId: "msg-1",
        delta: "Hello"
      }
    });
    mock.emitNotification({
      method: "item/completed",
      params: {
        threadId,
        turnId: "turn-stream",
        item: {
          type: "agentMessage",
          id: "msg-1",
          text: "Hello",
          phase: "final_answer"
        }
      }
    });
    mock.emitNotification({
      method: "turn/completed",
      params: {
        threadId,
        turn: {
          id: "turn-stream",
          items: [],
          status: "completed",
          error: null
        }
      }
    });

    const detailResponse = await harness.app.inject({
      method: "GET",
      url: `/api/threads/${threadId}`
    });

    expect(detailResponse.statusCode).toBe(200);
    const payload = detailResponse.json().thread as {
      turns: Array<{ items: Array<{ type: string; text?: string }>; status: string }>;
    };
    const completedTurn = payload.turns.find((turn) => turn.status === "completed");
    expect(completedTurn).toBeTruthy();
    expect(completedTurn?.items[0]).toMatchObject({
      type: "agent_message",
      text: "Hello"
    });
  });

  it("captures approval requests and resolves them through the API", async () => {
    const mock = new MockAppServer();
    const harness = await bootApp(mock);
    const projectId = await createProject(harness.app);
    const threadId = await createThread(harness.app, projectId);

    mock.emitServerRequest({
      id: 99,
      method: "item/commandExecution/requestApproval",
      params: {
        threadId,
        turnId: "turn-approval",
        itemId: "cmd-1",
        command: "git status",
        reason: "Needs shell access",
        availableDecisions: ["accept", "acceptForSession", "decline"]
      }
    });

    const before = await harness.app.inject({
      method: "GET",
      url: `/api/threads/${threadId}`
    });
    expect(before.json().thread.approvals[0].status).toBe("pending");

    const resolveResponse = await harness.app.inject({
      method: "POST",
      url: `/api/threads/${threadId}/approvals/99`,
      payload: {
        decision: "approve",
        scope: "session"
      }
    });

    expect(resolveResponse.statusCode).toBe(200);
    expect(mock.approvalResolutions[0]?.request.id).toBe("99");
    expect(mock.approvalResolutions[0]?.input).toMatchObject({
      decision: "approve",
      scope: "session"
    });
    expect(resolveResponse.json().thread.approvals[0].status).toBe("approved");
  });
});

async function bootApp(appServer: AppServerBridge) {
  const stateDir = mkdtempSync(path.join(os.tmpdir(), "codex-remote-test-"));
  const config: AppConfig = {
    host: "127.0.0.1",
    port: 0,
    stateDir,
    rootDir: process.cwd(),
    databasePath: path.join(stateDir, "bridge.db"),
    sessionToken: "",
    repoAllowlist: [],
    appServerTransport: "spawn-stdio",
    appServerUrl: null,
    codexBinaryPath: "codex",
    codexAppServerArgs: ["app-server"],
    appClientName: "codex-remote-web",
    appClientTitle: "Codex Remote Web",
    appClientVersion: "0.1.0"
  };

  const harness = await createApp({
    config,
    appServer
  });
  createdApps.push(harness);
  return harness;
}

async function createProject(app: Awaited<ReturnType<typeof createApp>>["app"]) {
  const response = await app.inject({
    method: "POST",
    url: "/api/projects",
    payload: {
      name: "workspace",
      cwd: process.cwd()
    }
  });

  return response.json().project.id as string;
}

async function createThread(app: Awaited<ReturnType<typeof createApp>>["app"], projectId: string) {
  const response = await app.inject({
    method: "POST",
    url: "/api/threads",
    payload: {
      projectId,
      input: "Start a new thread.",
      approvalPolicy: "on-request",
      sandboxMode: "workspace-write"
    }
  });

  return response.json().thread.id as string;
}

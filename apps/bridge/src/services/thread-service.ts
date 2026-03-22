import { existsSync, readFileSync } from "node:fs";

import type {
  ApprovalDecisionInput,
  ApprovalPrompt,
  ApprovalScope,
  CreateProjectInput,
  CreateThreadInput,
  CreateThreadMessageInput,
  MessagePhase,
  RuntimeOptions,
  ThreadDetail,
  ThreadEvent,
  ThreadItem,
  ThreadStatus,
  ThreadSummary,
  ThreadTurn,
  TurnStatus
} from "@codex-remote/shared";
import {
  threadItemSchema
} from "@codex-remote/shared";

import {
  buildSandboxPolicy,
  buildTextInput,
  normalizeRequestId,
  type AppServerCommandExecutionRequestApprovalParams,
  type AppServerFileChangeRequestApprovalParams,
  type AppServerNotification,
  type AppServerPermissionsRequestApprovalParams,
  type AppServerThread,
  type AppServerThreadItem,
  type AppServerTurn
} from "../lib/app-server-protocol.js";
import type { AppServerBridge, AppServerEvent } from "./app-server-client.js";
import { EventService } from "./event-service.js";
import { ProjectAccessService } from "./project-access.js";
import { Store } from "./store.js";

function buildThreadConfig(input: { model?: string; reasoningEffort?: string }): Record<string, string> | undefined {
  const config: Record<string, string> = {};

  if (input.model) {
    config.model = input.model;
  }

  if (input.reasoningEffort) {
    config.model_reasoning_effort = input.reasoningEffort;
  }

  return Object.keys(config).length ? config : undefined;
}

type ThreadSessionOptions = {
  model?: string;
  reasoningEffort?: string;
};

export class ThreadService {
  constructor(
    private readonly store: Store,
    private readonly events: EventService,
    private readonly projectAccess: ProjectAccessService,
    private readonly appServer: AppServerBridge
  ) {
    this.appServer.subscribe((event) => {
      void this.handleAppServerEvent(event);
    });
  }

  async listProjects() {
    return this.store.listProjects();
  }

  async getRuntimeOptions(): Promise<RuntimeOptions> {
    return readRuntimeOptions();
  }

  async createProject(input: CreateProjectInput, actor = "operator") {
    this.projectAccess.assertAllowedCwd(input.cwd);
    await this.projectAccess.assertGitRepo(input.cwd);
    const defaultBranch = await this.projectAccess.resolveDefaultBranch(input.cwd, input.defaultBranch ?? null);
    const project = await this.store.upsertProject({
      name: input.name,
      cwd: input.cwd,
      defaultBranch,
      kind: "registered"
    });

    await this.store.addAuditLog({
      threadId: null,
      actor,
      action: "project.create",
      detail: `Registered project ${project.name} (${project.cwd})`
    });

    return project;
  }

  async listThreads(projectId?: string): Promise<{
    threads: ThreadSummary[];
    connection: ReturnType<AppServerBridge["getConnectionState"]>;
  }> {
    try {
      const remoteThreads = await this.listRemoteThreads();
      const synced = await Promise.all(remoteThreads.map((thread) => this.syncRemoteThread(thread, {
        archived: false,
        origin: "existing"
      })));

      return {
        threads: synced.filter((thread) => !projectId || thread.projectId === projectId),
        connection: this.appServer.getConnectionState()
      };
    } catch {
      // Fall back to cached local state when the app-server is temporarily unavailable.
    }

    return {
      threads: await this.store.listThreads(projectId),
      connection: this.appServer.getConnectionState()
    };
  }

  async createThread(input: CreateThreadInput, actor = "operator"): Promise<ThreadDetail> {
    const project = await this.store.getProject(input.projectId);
    if (!project) {
      throw new Error(`Project not found: ${input.projectId}`);
    }
    if (project.kind !== "registered") {
      throw new Error("New threads can only start from registered projects.");
    }

    const cwd = input.cwd ?? project.cwd;
    this.projectAccess.assertAllowedCwd(cwd);

    const started = await this.appServer.startThread({
      cwd,
      approvalPolicy: input.approvalPolicy,
      sandbox: input.sandboxMode,
      serviceName: "codex-remote-web",
      experimentalRawEvents: false,
      persistExtendedHistory: true
    });

    const thread = await this.syncRemoteThread(started.thread, {
      projectId: project.id,
      origin: "web",
      archived: false,
      fallbackPreview: input.input
    });

    await this.store.touchProject(project.id);
    await this.events.publish(thread.id, "thread.created", {
      title: "Thread created",
      message: input.input,
      data: {
        projectId: project.id,
        cwd
      }
    });

    await this.store.addAuditLog({
      threadId: thread.id,
      actor,
      action: "thread.create",
      detail: `Created thread ${thread.id}`
    });

    await this.appServer.startTurn({
      threadId: thread.id,
      input: [buildTextInput(input.input)],
      approvalPolicy: input.approvalPolicy,
      sandboxPolicy: buildSandboxPolicy(cwd, input.sandboxMode)
    });

    return this.getThreadDetail(thread.id);
  }

  async addMessage(threadId: string, input: CreateThreadMessageInput, actor = "operator"): Promise<ThreadDetail> {
    const thread = await this.ensureThreadImported(threadId);
    const sendMessage = async () => {
      if (thread.activeTurnId) {
        await this.appServer.steerTurn({
          threadId,
          input: [buildTextInput(input.input)],
          expectedTurnId: thread.activeTurnId
        });
        return;
      }

      const sessionOptions = {
        ...(input.model ? { model: input.model } : {}),
        ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {})
      };
      if (Object.keys(sessionOptions).length) {
        await this.resumeThreadIntoSession(thread, sessionOptions);
      }

      await this.appServer.startTurn({
        threadId,
        input: [buildTextInput(input.input)],
        ...(input.approvalPolicy ? { approvalPolicy: input.approvalPolicy } : {}),
        sandboxPolicy: buildSandboxPolicy(thread.cwd, input.sandboxMode ?? "workspace-write")
      });
    };

    try {
      await sendMessage();
    } catch (error) {
      if (!shouldRetryWithResume(error)) {
        throw error;
      }

      await this.resumeThreadIntoSession(thread, {
        ...(input.model ? { model: input.model } : {}),
        ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {})
      });
      await sendMessage();
    }

    await this.store.addAuditLog({
      threadId,
      actor,
      action: "thread.message.create",
      detail: `Submitted follow-up message to ${threadId}`
    });

    return this.getThreadDetail(threadId);
  }

  async interruptThread(threadId: string, actor = "operator"): Promise<ThreadDetail> {
    const thread = await this.ensureThreadImported(threadId);

    if (!thread.activeTurnId) {
      throw new Error("Thread does not have an active turn.");
    }

    try {
      await this.appServer.interruptTurn({
        threadId,
        turnId: thread.activeTurnId
      });
    } catch (error) {
      if (!shouldRetryWithResume(error)) {
        throw error;
      }

      await this.resumeThreadIntoSession(thread);
      await this.appServer.interruptTurn({
        threadId,
        turnId: thread.activeTurnId
      });
    }

    await this.store.addAuditLog({
      threadId,
      actor,
      action: "thread.interrupt",
      detail: `Interrupted turn ${thread.activeTurnId}`
    });

    return this.getThreadDetail(threadId);
  }

  async resolveApproval(
    threadId: string,
    approvalId: string,
    input: ApprovalDecisionInput,
    actor = "operator"
  ): Promise<ThreadDetail> {
    const approval = await this.store.getApproval(approvalId);
    if (!approval || approval.threadId !== threadId) {
      throw new Error(`Approval prompt not found: ${approvalId}`);
    }

    await this.appServer.resolveApproval({
      id: approval.id,
      method: approval.requestMethod,
      rawParams: await this.getApprovalRawParams(approvalId)
    }, input);

    const status = input.decision === "approve" ? "approved" : "rejected";
    const resolved = await this.store.resolveApproval({
      id: approvalId,
      status,
      scope: input.scope ?? inferDefaultScope(approval)
    });

    await this.events.publish(threadId, "approval.resolved", {
      title: "Approval resolved",
      data: {
        approvalId,
        status: resolved.status,
        scope: resolved.scope
      }
    });

    await this.store.addAuditLog({
      threadId,
      actor,
      action: "thread.approval.resolve",
      detail: `Resolved approval ${approvalId} as ${status}`
    });

    return this.getThreadDetail(threadId);
  }

  async archiveThread(threadId: string, actor = "operator"): Promise<ThreadDetail> {
    await this.ensureThreadImported(threadId);

    await this.appServer.archiveThread(threadId);
    await this.store.updateThread(threadId, {
      archived: true,
      status: "archived"
    });
    await this.events.publish(threadId, "thread.archived", {
      title: "Thread archived"
    });

    await this.store.addAuditLog({
      threadId,
      actor,
      action: "thread.archive",
      detail: `Archived thread ${threadId}`
    });

    return this.getThreadDetail(threadId);
  }

  async getThreadDetail(threadId: string): Promise<ThreadDetail> {
    const cached = await this.store.getThread(threadId);
    const remote = await this.appServer.readThread(threadId, true).catch(() => null);
    if (!remote && !cached) {
      throw new Error(`Thread not found: ${threadId}`);
    }

    const refreshed = remote
      ? await this.syncRemoteThread(remote.thread, {
          archived: cached?.archived ?? false,
          fallbackPreview: cached?.preview ?? null
        })
      : cached;
    if (!refreshed) {
      throw new Error(`Thread not found after refresh: ${threadId}`);
    }

    const [project, approvals, events] = await Promise.all([
      this.store.getProject(refreshed.projectId),
      this.store.listApprovals(threadId),
      this.store.listEvents(threadId)
    ]);

    const baseTurns = remote ? remote.thread.turns.map(mapRemoteTurn) : [];
    const turns = applyEventsToTurns(baseTurns, events);

    return {
      ...refreshed,
      project,
      turns,
      approvals,
      events,
      connection: this.appServer.getConnectionState()
    };
  }

  private async listRemoteThreads(): Promise<AppServerThread[]> {
    const threads: AppServerThread[] = [];
    let cursor: string | null = null;
    let pageCount = 0;

    while (pageCount < 20) {
      const response = await this.appServer.listThreads({
        limit: 100,
        archived: false,
        cursor
      });
      threads.push(...response.data);
      pageCount += 1;

      if (!response.nextCursor || response.nextCursor === cursor) {
        break;
      }

      cursor = response.nextCursor;
    }

    return dedupeThreadsById(threads);
  }

  private async ensureThreadImported(threadId: string): Promise<ThreadSummary> {
    const current = await this.store.getThread(threadId);
    if (current) {
      return current;
    }

    const remote = await this.appServer.readThread(threadId, false).catch(() => null);
    if (!remote) {
      throw new Error(`Thread not found: ${threadId}`);
    }

    return this.syncRemoteThread(remote.thread, {
      origin: "existing",
      archived: false
    });
  }

  private async syncRemoteThread(
    remote: AppServerThread,
    options: {
      projectId?: string;
      origin?: "web" | "existing";
      archived?: boolean;
      fallbackPreview?: string | null;
    } = {}
  ): Promise<ThreadSummary> {
    const current = await this.store.getThread(remote.id);
    const project = options.projectId
      ? await this.store.getProject(options.projectId)
      : await this.resolveProjectForThread(remote);

    if (!project) {
      throw new Error(`Project not found while syncing thread ${remote.id}`);
    }

    const archived = options.archived ?? current?.archived ?? false;
    return this.store.upsertThread({
      id: remote.id,
      projectId: project.id,
      cwd: remote.cwd,
      name: remote.name,
      preview: remote.preview || options.fallbackPreview || current?.preview || remote.name || remote.cwd,
      status: toLocalThreadStatus(remote.status, archived),
      archived,
      origin: current?.origin === "web" ? "web" : (options.origin ?? current?.origin ?? "existing"),
      createdAt: isoFromUnixSeconds(remote.createdAt),
      updatedAt: isoFromUnixSeconds(remote.updatedAt),
      activeTurnId: current?.activeTurnId ?? null,
      lastTurnId: current?.lastTurnId ?? null,
      lastTurnStatus: current?.lastTurnStatus ?? null,
      lastMessageAt: current?.lastMessageAt ?? null
    });
  }

  private async resolveProjectForThread(remote: AppServerThread) {
    const matched = await this.store.getProjectByCwd(remote.cwd);
    if (matched) {
      return matched;
    }

    return this.store.upsertProject({
      name: deriveDiscoveredProjectName(remote),
      cwd: remote.cwd,
      defaultBranch: null,
      kind: "discovered"
    });
  }

  private async resumeThreadIntoSession(
    thread: ThreadSummary,
    input?: ThreadSessionOptions
  ): Promise<void> {
    const config = buildThreadConfig(input ?? {});
    const resumed = await this.appServer.resumeThread({
      threadId: thread.id,
      cwd: thread.cwd,
      ...(config ? { config } : {}),
      persistExtendedHistory: true
    });

    await this.syncRemoteThread(resumed.thread, {
      projectId: thread.projectId,
      origin: thread.origin,
      archived: thread.archived,
      fallbackPreview: thread.preview
    });
  }

  private async handleAppServerEvent(event: AppServerEvent) {
    switch (event.type) {
      case "notification":
        await this.handleNotification(event.notification);
        break;
      case "server_request":
        await this.handleServerRequest(event.request);
        break;
      case "connection":
        break;
      default:
        break;
    }
  }

  private async handleNotification(notification: AppServerNotification): Promise<void> {
    switch (notification.method) {
      case "thread/started": {
        await this.syncRemoteThread(notification.params.thread, {
          archived: false,
          origin: "existing"
        });
        return;
      }

      case "thread/status/changed": {
        const current = await this.ensureThreadImported(notification.params.threadId);

        const status = toLocalThreadStatus(notification.params.status, current.archived);
        await this.store.updateThread(notification.params.threadId, { status });
        await this.events.publish(notification.params.threadId, "thread.status.changed", {
          title: "Thread status changed",
          data: {
            status
          }
        });
        return;
      }

      case "thread/archived": {
        await this.ensureThreadImported(notification.params.threadId);

        await this.store.updateThread(notification.params.threadId, {
          archived: true,
          status: "archived"
        });
        await this.events.publish(notification.params.threadId, "thread.archived", {
          title: "Thread archived"
        });
        return;
      }

      case "thread/unarchived": {
        await this.ensureThreadImported(notification.params.threadId);

        await this.store.updateThread(notification.params.threadId, {
          archived: false,
          status: "idle"
        });
        await this.events.publish(notification.params.threadId, "thread.updated", {
          title: "Thread restored"
        });
        return;
      }

      case "thread/name/updated": {
        await this.ensureThreadImported(notification.params.threadId);

        await this.store.updateThread(notification.params.threadId, {
          name: notification.params.name
        });
        await this.events.publish(notification.params.threadId, "thread.updated", {
          title: "Thread title updated",
          data: {
            name: notification.params.name
          }
        });
        return;
      }

      case "turn/started": {
        await this.ensureThreadImported(notification.params.threadId);
        await this.store.updateThread(notification.params.threadId, {
          status: "active",
          activeTurnId: notification.params.turn.id,
          lastTurnId: notification.params.turn.id,
          lastTurnStatus: toLocalTurnStatus(notification.params.turn.status)
        });
        await this.events.publish(notification.params.threadId, "turn.started", {
          title: "Turn started",
          data: {
            turnId: notification.params.turn.id
          }
        });
        return;
      }

      case "turn/completed": {
        await this.ensureThreadImported(notification.params.threadId);
        const turnStatus = toLocalTurnStatus(notification.params.turn.status);
        await this.store.updateThread(notification.params.threadId, {
          activeTurnId: null,
          lastTurnId: notification.params.turn.id,
          lastTurnStatus: turnStatus,
          status: turnStatus === "failed" ? "error" : "idle"
        });

        await this.events.publish(
          notification.params.threadId,
          mapTurnTerminalEvent(turnStatus),
          {
            title: `Turn ${turnStatus.replace("_", " ")}`,
            data: {
              turnId: notification.params.turn.id
            }
          }
        );
        return;
      }

      case "item/started": {
        await this.ensureThreadImported(notification.params.threadId);
        await this.handleItemEvent(notification.params.threadId, notification.params.turnId, notification.params.item, "item.started");
        return;
      }

      case "item/completed": {
        await this.ensureThreadImported(notification.params.threadId);
        await this.handleItemCompleted(notification.params.threadId, notification.params.turnId, notification.params.item);
        return;
      }

      case "item/agentMessage/delta": {
        await this.ensureThreadImported(notification.params.threadId);
        await this.events.publish(notification.params.threadId, "message.delta", {
          data: {
            turnId: notification.params.turnId,
            itemId: notification.params.itemId,
            delta: notification.params.delta
          }
        });
        return;
      }

      case "item/plan/delta": {
        await this.ensureThreadImported(notification.params.threadId);
        await this.events.publish(notification.params.threadId, "plan.delta", {
          data: {
            turnId: notification.params.turnId,
            itemId: notification.params.itemId,
            delta: notification.params.delta
          }
        });
        return;
      }

      case "item/commandExecution/outputDelta": {
        await this.ensureThreadImported(notification.params.threadId);
        await this.events.publish(notification.params.threadId, "command.output.delta", {
          data: {
            turnId: notification.params.turnId,
            itemId: notification.params.itemId,
            delta: notification.params.delta
          }
        });
        return;
      }

      case "item/fileChange/outputDelta": {
        await this.ensureThreadImported(notification.params.threadId);
        await this.events.publish(notification.params.threadId, "file.output.delta", {
          data: {
            turnId: notification.params.turnId,
            itemId: notification.params.itemId,
            delta: notification.params.delta
          }
        });
        return;
      }

      case "serverRequest/resolved": {
        return;
      }

      case "error": {
        if (!notification.params.threadId) {
          return;
        }

        await this.ensureThreadImported(notification.params.threadId);
        await this.events.publish(notification.params.threadId, "thread.error", {
          title: "Thread error",
          message: notification.params.message ?? "Unknown app-server error"
        });
        return;
      }

      default:
        return;
    }
  }

  private async handleItemEvent(
    threadId: string,
    turnId: string,
    item: AppServerThreadItem,
    eventType: "item.started" | "item.completed"
  ): Promise<void> {
    const normalized = mapRemoteItem(turnId, item);
    await this.events.publish(threadId, eventType, {
      title: eventType === "item.started" ? "Item started" : "Item completed",
      data: {
        turnId,
        item: normalized
      }
    });
  }

  private async handleItemCompleted(
    threadId: string,
    turnId: string,
    item: AppServerThreadItem
  ): Promise<void> {
    const normalized = mapRemoteItem(turnId, item);
    await this.handleItemEvent(threadId, turnId, item, "item.completed");

    if (normalized.type === "user_message") {
      const current = await this.store.getThread(threadId);
      if (current && !current.preview) {
        await this.store.updateThread(threadId, {
          preview: normalized.text
        });
      }
    }

    if (normalized.type === "agent_message" && normalized.status === "completed") {
      await this.store.updateThread(threadId, {
        lastMessageAt: new Date().toISOString()
      });
    }
  }

  private async handleServerRequest(request: {
    id: string | number;
    method: string;
    params: Record<string, unknown>;
  }): Promise<void> {
    switch (request.method) {
      case "item/commandExecution/requestApproval": {
        const params = request.params as AppServerCommandExecutionRequestApprovalParams;
        await this.ensureThreadImported(params.threadId);
        const availableScopes = extractCommandScopes(params);
        const approval = await this.store.createApproval({
          id: normalizeRequestId(request.id),
          threadId: params.threadId,
          turnId: params.turnId,
          itemId: params.itemId,
          approvalId: params.approvalId ?? null,
          kind: "command_execution",
          requestMethod: request.method,
          reason: params.reason ?? null,
          command: params.command ?? null,
          availableScopes,
          rawParams: request.params
        });

        await this.events.publish(params.threadId, "approval.requested", {
          title: "Approval requested",
          message: params.command ?? params.reason ?? "Command approval required",
          data: {
            approval
          }
        });
        return;
      }

      case "item/fileChange/requestApproval": {
        const params = request.params as AppServerFileChangeRequestApprovalParams;
        await this.ensureThreadImported(params.threadId);
        const approval = await this.store.createApproval({
          id: normalizeRequestId(request.id),
          threadId: params.threadId,
          turnId: params.turnId,
          itemId: params.itemId,
          approvalId: null,
          kind: "file_change",
          requestMethod: request.method,
          reason: params.reason ?? null,
          command: params.grantRoot ?? null,
          availableScopes: ["once", "session"],
          rawParams: request.params
        });

        await this.events.publish(params.threadId, "approval.requested", {
          title: "Approval requested",
          message: params.reason ?? "File change approval required",
          data: {
            approval
          }
        });
        return;
      }

      case "item/permissions/requestApproval": {
        const params = request.params as AppServerPermissionsRequestApprovalParams;
        await this.ensureThreadImported(params.threadId);
        const approval = await this.store.createApproval({
          id: normalizeRequestId(request.id),
          threadId: params.threadId,
          turnId: params.turnId,
          itemId: params.itemId,
          approvalId: null,
          kind: "permissions",
          requestMethod: request.method,
          reason: params.reason ?? null,
          command: null,
          availableScopes: ["turn", "session"],
          rawParams: request.params
        });

        await this.events.publish(params.threadId, "approval.requested", {
          title: "Approval requested",
          message: params.reason ?? "Additional permissions required",
          data: {
            approval
          }
        });
        return;
      }

      default:
        return;
    }
  }

  private async getApprovalRawParams(approvalId: string): Promise<Record<string, unknown>> {
    return this.store.getApprovalRawParams(approvalId);
  }
}

function dedupeThreadsById(threads: AppServerThread[]): AppServerThread[] {
  const seen = new Set<string>();
  return threads.filter((thread) => {
    if (seen.has(thread.id)) {
      return false;
    }
    seen.add(thread.id);
    return true;
  });
}

function deriveDiscoveredProjectName(thread: AppServerThread): string {
  const name = thread.name?.trim();
  if (name) {
    return name;
  }

  const basename = thread.cwd.split("/").filter(Boolean).pop();
  return basename || thread.cwd;
}

function shouldRetryWithResume(error: unknown): boolean {
  return error instanceof Error && /thread not found/i.test(error.message);
}

function applyEventsToTurns(baseTurns: ThreadTurn[], events: ThreadEvent[]): ThreadTurn[] {
  const turns = new Map<string, ThreadTurn>();
  const order: string[] = [];

  for (const turn of baseTurns) {
    turns.set(turn.id, {
      ...turn,
      items: turn.items.map((item) => ({ ...item }))
    });
    order.push(turn.id);
  }

  const ensureTurn = (turnId: string): ThreadTurn => {
    const existing = turns.get(turnId);
    if (existing) {
      return existing;
    }

    const next: ThreadTurn = {
      id: turnId,
      status: "in_progress",
      error: null,
      items: []
    };
    turns.set(turnId, next);
    order.push(turnId);
    return next;
  };

  const upsertItem = (turnId: string, item: ThreadItem) => {
    const turn = ensureTurn(turnId);
    const index = turn.items.findIndex((entry) => entry.id === item.id);
    if (index === -1) {
      turn.items.push(item);
      return;
    }

    turn.items[index] = item;
  };

  for (const event of events) {
    switch (event.type) {
      case "turn.started": {
        const turnId = asString(event.data.turnId);
        if (!turnId) {
          break;
        }
        ensureTurn(turnId).status = "in_progress";
        break;
      }

      case "turn.completed":
      case "turn.interrupted":
      case "turn.failed": {
        const turnId = asString(event.data.turnId);
        if (!turnId) {
          break;
        }
        ensureTurn(turnId).status = event.type === "turn.completed"
          ? "completed"
          : event.type === "turn.interrupted"
            ? "interrupted"
            : "failed";
        break;
      }

      case "item.started":
      case "item.completed": {
        const item = threadItemSchema.safeParse(event.data.item);
        const turnId = asString(event.data.turnId);
        if (!item.success || !turnId) {
          break;
        }
        upsertItem(turnId, item.data);
        break;
      }

      case "message.delta": {
        const turnId = asString(event.data.turnId);
        const itemId = asString(event.data.itemId);
        const delta = asString(event.data.delta) ?? "";
        if (!turnId || !itemId) {
          break;
        }

        const turn = ensureTurn(turnId);
        const existing = turn.items.find((item) => item.id === itemId);
        if (existing && existing.type === "agent_message") {
          existing.text += delta;
          existing.status = "streaming";
          break;
        }

        turn.items.push({
          type: "agent_message",
          id: itemId,
          turnId,
          text: delta,
          phase: "commentary",
          status: "streaming"
        });
        break;
      }

      case "plan.delta": {
        const turnId = asString(event.data.turnId);
        const itemId = asString(event.data.itemId);
        const delta = asString(event.data.delta) ?? "";
        if (!turnId || !itemId) {
          break;
        }

        const turn = ensureTurn(turnId);
        const existing = turn.items.find((item) => item.id === itemId);
        if (existing && existing.type === "plan") {
          existing.text += delta;
          break;
        }

        turn.items.push({
          type: "plan",
          id: itemId,
          turnId,
          text: delta
        });
        break;
      }

      case "command.output.delta": {
        const turnId = asString(event.data.turnId);
        const itemId = asString(event.data.itemId);
        const delta = asString(event.data.delta) ?? "";
        if (!turnId || !itemId) {
          break;
        }

        const turn = ensureTurn(turnId);
        const existing = turn.items.find((item) => item.id === itemId);
        if (existing && existing.type === "command_execution") {
          existing.output = `${existing.output ?? ""}${delta}`;
          break;
        }

        turn.items.push({
          type: "command_execution",
          id: itemId,
          turnId,
          command: "",
          cwd: "",
          output: delta,
          status: "in_progress",
          exitCode: null,
          durationMs: null
        });
        break;
      }

      case "file.output.delta": {
        const turnId = asString(event.data.turnId);
        const itemId = asString(event.data.itemId);
        const delta = asString(event.data.delta) ?? "";
        if (!turnId || !itemId) {
          break;
        }

        const turn = ensureTurn(turnId);
        const existing = turn.items.find((item) => item.id === itemId);
        if (existing && existing.type === "file_change") {
          existing.summary += delta;
          break;
        }

        turn.items.push({
          type: "file_change",
          id: itemId,
          turnId,
          summary: delta,
          status: "streaming"
        });
        break;
      }

      default:
        break;
    }
  }

  return order
    .map((turnId) => turns.get(turnId))
    .filter((turn): turn is ThreadTurn => Boolean(turn));
}

function mapRemoteTurn(turn: AppServerTurn): ThreadTurn {
  return {
    id: turn.id,
    status: toLocalTurnStatus(turn.status),
    error: turn.error?.message ?? null,
    items: turn.items.map((item) => mapRemoteItem(turn.id, item))
  };
}

function mapRemoteItem(turnId: string, item: AppServerThreadItem): ThreadItem {
  switch (item.type) {
    case "userMessage": {
      const userItem = item as Extract<AppServerThreadItem, { type: "userMessage" }>;
      return {
        type: "user_message",
        id: userItem.id,
        turnId,
        text: userItem.content.map(extractInputText).filter(Boolean).join("\n")
      };
    }

    case "agentMessage": {
      const agentItem = item as Extract<AppServerThreadItem, { type: "agentMessage" }>;
      return {
        type: "agent_message",
        id: agentItem.id,
        turnId,
        text: agentItem.text,
        phase: normalizePhase(agentItem.phase),
        status: "completed"
      };
    }

    case "plan": {
      const planItem = item as Extract<AppServerThreadItem, { type: "plan" }>;
      return {
        type: "plan",
        id: planItem.id,
        turnId,
        text: planItem.text
      };
    }

    case "reasoning": {
      const reasoningItem = item as Extract<AppServerThreadItem, { type: "reasoning" }>;
      return {
        type: "reasoning",
        id: reasoningItem.id,
        turnId,
        text: [...reasoningItem.summary, ...reasoningItem.content].join("\n")
      };
    }

    case "commandExecution": {
      const commandItem = item as Extract<AppServerThreadItem, { type: "commandExecution" }>;
      return {
        type: "command_execution",
        id: commandItem.id,
        turnId,
        command: commandItem.command,
        cwd: commandItem.cwd,
        output: commandItem.aggregatedOutput,
        status: normalizeCommandStatus(commandItem.status),
        exitCode: commandItem.exitCode,
        durationMs: commandItem.durationMs
      };
    }

    case "fileChange": {
      const fileItem = item as Extract<AppServerThreadItem, { type: "fileChange" }>;
      return {
        type: "file_change",
        id: fileItem.id,
        turnId,
        summary: fileItem.changes
          .map((change) => [change.changeType, change.filePath].filter(Boolean).join(" "))
          .filter(Boolean)
          .join("\n"),
        status: fileItem.status
      };
    }

    default:
      return {
        type: "unknown",
        id: item.id,
        turnId,
        label: item.type,
        content: formatUnknownItem(item)
      };
  }
}

function toLocalThreadStatus(
  status: AppServerThread["status"],
  archived: boolean
): ThreadStatus {
  if (archived) {
    return "archived";
  }

  switch (status.type) {
    case "idle":
      return "idle";
    case "active":
      return "active";
    case "systemError":
      return "error";
    default:
      return "unknown";
  }
}

function toLocalTurnStatus(status: AppServerTurn["status"]): TurnStatus {
  switch (status) {
    case "inProgress":
      return "in_progress";
    case "completed":
      return "completed";
    case "interrupted":
      return "interrupted";
    case "failed":
      return "failed";
    default:
      return "unknown";
  }
}

function normalizePhase(value: string | null): MessagePhase {
  switch (value) {
    case "analysis":
      return "analysis";
    case "commentary":
      return "commentary";
    case "final_answer":
      return "final";
    default:
      return "unknown";
  }
}

function normalizeCommandStatus(value: string): "in_progress" | "completed" | "failed" | "interrupted" {
  switch (value) {
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "interrupted":
      return "interrupted";
    default:
      return "in_progress";
  }
}

function extractInputText(input: { type: string; text?: string; path?: string; url?: string }): string {
  switch (input.type) {
    case "text":
      return input.text ?? "";
    case "image":
      return `[image] ${input.url ?? ""}`.trim();
    case "localImage":
      return `[local image] ${input.path ?? ""}`.trim();
    case "skill":
      return `[skill] ${input.path ?? ""}`.trim();
    case "mention":
      return `[mention] ${input.path ?? ""}`.trim();
    default:
      return "";
  }
}

function isoFromUnixSeconds(value: number): string {
  return new Date(value * 1000).toISOString();
}

function mapTurnTerminalEvent(status: TurnStatus): "turn.completed" | "turn.interrupted" | "turn.failed" {
  switch (status) {
    case "interrupted":
      return "turn.interrupted";
    case "failed":
      return "turn.failed";
    default:
      return "turn.completed";
  }
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function extractCommandScopes(params: AppServerCommandExecutionRequestApprovalParams): ApprovalScope[] {
  const hasSession = Array.isArray(params.availableDecisions)
    && params.availableDecisions.some((decision) => decision === "acceptForSession");
  return hasSession ? ["once", "session"] : ["once"];
}

function inferDefaultScope(approval: ApprovalPrompt): ApprovalScope | null {
  return approval.availableScopes[0] ?? null;
}

function formatUnknownItem(item: AppServerThreadItem): string | null {
  try {
    return JSON.stringify(item, null, 2);
  } catch {
    return null;
  }
}

function readRuntimeOptions(): RuntimeOptions {
  const homeDir = process.env.HOME ?? process.env.USERPROFILE;
  const fallback: RuntimeOptions = {
    defaultModel: "gpt-5.4",
    defaultReasoningEffort: "medium",
    models: [{
      slug: "gpt-5.4",
      displayName: "gpt-5.4",
      defaultReasoningEffort: "medium",
      reasoningEfforts: ["low", "medium", "high", "xhigh"]
    }]
  };

  if (!homeDir) {
    return fallback;
  }

  const modelsPath = `${homeDir}/.codex/models_cache.json`;
  const configPath = `${homeDir}/.codex/config.toml`;

  let defaultModel = fallback.defaultModel;
  let defaultReasoningEffort = fallback.defaultReasoningEffort;

  if (existsSync(configPath)) {
    const configText = readFileSync(configPath, "utf8");
    const modelMatch = configText.match(/^model\s*=\s*"([^"]+)"/m);
    const reasoningMatch = configText.match(/^model_reasoning_effort\s*=\s*"([^"]+)"/m);
    defaultModel = modelMatch?.[1] ?? defaultModel;
    defaultReasoningEffort = reasoningMatch?.[1] ?? defaultReasoningEffort;
  }

  if (!existsSync(modelsPath)) {
    return {
      ...fallback,
      defaultModel,
      defaultReasoningEffort
    };
  }

  try {
    const raw = JSON.parse(readFileSync(modelsPath, "utf8")) as {
      models?: Array<{
        slug?: string;
        display_name?: string;
        visibility?: string;
        default_reasoning_level?: string;
        supported_reasoning_levels?: Array<{ effort?: string }>;
      }>;
    };

    const models = (raw.models ?? [])
      .filter((model) => model.visibility === "list" && model.slug)
      .map((model) => ({
        slug: model.slug!,
        displayName: model.display_name ?? model.slug!,
        defaultReasoningEffort: model.default_reasoning_level ?? "medium",
        reasoningEfforts: (model.supported_reasoning_levels ?? [])
          .map((level) => level.effort)
          .filter((effort): effort is string => Boolean(effort))
      }))
      .filter((model) => model.reasoningEfforts.length > 0);

    if (!models.length) {
      return {
        ...fallback,
        defaultModel,
        defaultReasoningEffort
      };
    }

    const selectedModel = models.find((model) => model.slug === defaultModel) ?? models[0]!;
    const selectedReasoning = selectedModel.reasoningEfforts.includes(defaultReasoningEffort)
      ? defaultReasoningEffort
      : selectedModel.defaultReasoningEffort;

    return {
      defaultModel: selectedModel.slug,
      defaultReasoningEffort: selectedReasoning,
      models
    };
  } catch {
    return {
      ...fallback,
      defaultModel,
      defaultReasoningEffort
    };
  }
}

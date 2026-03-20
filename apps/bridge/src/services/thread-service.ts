import type {
  ApprovalDecisionInput,
  ApprovalPrompt,
  ApprovalScope,
  CreateProjectInput,
  CreateThreadInput,
  CreateThreadMessageInput,
  MessagePhase,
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

  async createProject(input: CreateProjectInput, actor = "operator") {
    this.projectAccess.assertAllowedCwd(input.cwd);
    await this.projectAccess.assertGitRepo(input.cwd);
    const defaultBranch = await this.projectAccess.resolveDefaultBranch(input.cwd, input.defaultBranch ?? null);
    const project = await this.store.createProject({
      name: input.name,
      cwd: input.cwd,
      defaultBranch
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

    const thread = await this.store.createThread({
      id: started.thread.id,
      projectId: project.id,
      cwd: started.thread.cwd,
      name: started.thread.name,
      preview: started.thread.preview || input.input,
      status: toLocalThreadStatus(started.thread.status, false),
      createdAt: isoFromUnixSeconds(started.thread.createdAt),
      updatedAt: isoFromUnixSeconds(started.thread.updatedAt)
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
    const thread = await this.store.getThread(threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${threadId}`);
    }

    await this.appServer.startTurn({
      threadId,
      input: [buildTextInput(input.input)],
      ...(input.approvalPolicy ? { approvalPolicy: input.approvalPolicy } : {}),
      sandboxPolicy: buildSandboxPolicy(thread.cwd, input.sandboxMode ?? "workspace-write")
    });

    await this.store.addAuditLog({
      threadId,
      actor,
      action: "thread.message.create",
      detail: `Submitted follow-up message to ${threadId}`
    });

    return this.getThreadDetail(threadId);
  }

  async interruptThread(threadId: string, actor = "operator"): Promise<ThreadDetail> {
    const thread = await this.store.getThread(threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${threadId}`);
    }

    if (!thread.activeTurnId) {
      throw new Error("Thread does not have an active turn.");
    }

    await this.appServer.interruptTurn({
      threadId,
      turnId: thread.activeTurnId
    });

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
    const thread = await this.store.getThread(threadId);
    if (!thread) {
      throw new Error(`Thread not found: ${threadId}`);
    }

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
    const current = await this.store.getThread(threadId);
    if (!current) {
      throw new Error(`Thread not found: ${threadId}`);
    }

    const [project, approvals, events, remote] = await Promise.all([
      this.store.getProject(current.projectId),
      this.store.listApprovals(threadId),
      this.store.listEvents(threadId),
      this.appServer.readThread(threadId, true).catch(() => null)
    ]);

    if (remote) {
      await this.store.updateThread(threadId, {
        cwd: remote.thread.cwd,
        name: remote.thread.name,
        preview: remote.thread.preview || current.preview,
        status: toLocalThreadStatus(remote.thread.status, current.archived),
        updatedAt: isoFromUnixSeconds(remote.thread.updatedAt)
      });
    }

    const refreshed = await this.store.getThread(threadId);
    if (!refreshed) {
      throw new Error(`Thread not found after refresh: ${threadId}`);
    }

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
        const existing = await this.store.getThread(notification.params.thread.id);
        if (existing) {
          await this.store.updateThread(notification.params.thread.id, {
            cwd: notification.params.thread.cwd,
            name: notification.params.thread.name,
            preview: notification.params.thread.preview || existing.preview,
            status: toLocalThreadStatus(notification.params.thread.status, existing.archived),
            updatedAt: isoFromUnixSeconds(notification.params.thread.updatedAt)
          });
        }
        return;
      }

      case "thread/status/changed": {
        const current = await this.store.getThread(notification.params.threadId);
        if (!current) {
          return;
        }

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
        const current = await this.store.getThread(notification.params.threadId);
        if (!current) {
          return;
        }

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
        const current = await this.store.getThread(notification.params.threadId);
        if (!current) {
          return;
        }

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
        const current = await this.store.getThread(notification.params.threadId);
        if (!current) {
          return;
        }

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
        await this.handleItemEvent(notification.params.threadId, notification.params.turnId, notification.params.item, "item.started");
        return;
      }

      case "item/completed": {
        await this.handleItemCompleted(notification.params.threadId, notification.params.turnId, notification.params.item);
        return;
      }

      case "item/agentMessage/delta": {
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

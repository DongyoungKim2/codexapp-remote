import fs from "node:fs";
import path from "node:path";

import { and, asc, desc, eq, gt } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";

import type {
  ApprovalPrompt,
  ProjectKind,
  ApprovalScope,
  ApprovalStatus,
  AuditLog,
  ProjectTarget,
  ThreadEvent,
  ThreadOrigin,
  ThreadStatus,
  ThreadSummary,
  TurnStatus
} from "@codex-remote/shared";

import {
  approvalPromptsTable,
  projectsTable,
  threadAuditLogsTable,
  threadEventsTable,
  threadsTable
} from "../db/schema.js";
import { newId, nowIso, safeJsonParse } from "../lib/utils.js";

type Database = BetterSQLite3Database<typeof import("../db/schema.js")>;

type CreateThreadArgs = {
  id: string;
  projectId: string;
  cwd: string;
  name: string | null;
  preview: string;
  status: ThreadStatus;
  archived?: boolean;
  origin?: ThreadOrigin;
  createdAt: string;
  updatedAt: string;
};

type ThreadPatch = Partial<{
  projectId: string;
  cwd: string;
  name: string | null;
  preview: string;
  status: ThreadStatus;
  archived: boolean;
  origin: ThreadOrigin;
  activeTurnId: string | null;
  lastTurnId: string | null;
  lastTurnStatus: TurnStatus | null;
  lastMessageAt: string | null;
  lastEventSequence: number;
  updatedAt: string;
}>;

type ThreadEventInput = Omit<ThreadEvent, "sequence" | "createdAt"> & {
  title?: string | null;
  message?: string | null;
  data?: Record<string, unknown>;
};

export class Store {
  constructor(private readonly db: Database) {}

  async listProjects(): Promise<ProjectTarget[]> {
    const rows = this.db.select().from(projectsTable).orderBy(desc(projectsTable.updatedAt)).all();
    return rows.map(mapProject);
  }

  async getProject(projectId: string): Promise<ProjectTarget | null> {
    const row = this.db.select().from(projectsTable).where(eq(projectsTable.id, projectId)).get();
    return row ? mapProject(row) : null;
  }

  async getProjectByCwd(cwd: string): Promise<ProjectTarget | null> {
    const normalizedCwd = normalizeStoredPath(cwd);
    const rows = this.db.select().from(projectsTable).all();
    const match = rows.find((row) => normalizeStoredPath(row.repoPath) === normalizedCwd);
    return match ? mapProject(match) : null;
  }

  async createProject(input: {
    name: string;
    cwd: string;
    defaultBranch: string | null;
    kind?: ProjectKind;
  }): Promise<ProjectTarget> {
    const createdAt = nowIso();
    const normalizedCwd = normalizeStoredPath(input.cwd);
    const record = {
      id: newId("project"),
      name: input.name,
      kind: input.kind ?? "registered",
      repoPath: normalizedCwd,
      defaultBranch: input.defaultBranch,
      createdAt,
      updatedAt: createdAt,
      lastRunAt: null
    };

    this.db.insert(projectsTable).values(record).run();
    return mapProject(record);
  }

  async upsertProject(input: {
    name: string;
    cwd: string;
    defaultBranch: string | null;
    kind: ProjectKind;
  }): Promise<ProjectTarget> {
    const existing = await this.getProjectByCwd(input.cwd);
    if (!existing) {
      return this.createProject(input);
    }

    const nextKind: ProjectKind = existing.kind === "registered" ? "registered" : input.kind;
    const updatedAt = nowIso();
    this.db
      .update(projectsTable)
      .set({
        name: input.name,
        kind: nextKind,
        repoPath: normalizeStoredPath(input.cwd),
        defaultBranch: input.defaultBranch,
        updatedAt
      })
      .where(eq(projectsTable.id, existing.id))
      .run();

    const next = await this.getProject(existing.id);
    if (!next) {
      throw new Error(`Project not found after update: ${existing.id}`);
    }

    return next;
  }

  async touchProject(projectId: string): Promise<void> {
    const timestamp = nowIso();
    this.db
      .update(projectsTable)
      .set({ lastRunAt: timestamp, updatedAt: timestamp })
      .where(eq(projectsTable.id, projectId))
      .run();
  }

  async listThreads(projectId?: string): Promise<ThreadSummary[]> {
    const rows = this.db.select().from(threadsTable)
      .where(projectId
        ? and(eq(threadsTable.projectId, projectId), eq(threadsTable.archived, 0))
        : eq(threadsTable.archived, 0))
      .orderBy(desc(threadsTable.updatedAt))
      .all();

    const projects = await this.listProjects();
    const names = new Map(projects.map((project) => [project.id, project.name]));
    return rows.map((row) => mapThread(row, names.get(row.projectId) ?? null));
  }

  async getThread(threadId: string): Promise<ThreadSummary | null> {
    const row = this.db.select().from(threadsTable).where(eq(threadsTable.id, threadId)).get();
    if (!row) {
      return null;
    }

    const project = await this.getProject(row.projectId);
    return mapThread(row, project?.name ?? null);
  }

  async createThread(args: CreateThreadArgs): Promise<ThreadSummary> {
    const record = {
      id: args.id,
      projectId: args.projectId,
      cwd: normalizeStoredPath(args.cwd),
      name: args.name,
      preview: args.preview,
      status: args.status,
      archived: args.archived ? 1 : 0,
      activeTurnId: null,
      lastTurnId: null,
      lastTurnStatus: null,
      lastMessageAt: null,
      sourceTag: args.origin ?? "web",
      lastEventSequence: 0,
      createdAt: args.createdAt,
      updatedAt: args.updatedAt
    };

    this.db.insert(threadsTable).values(record).run();
    const project = await this.getProject(args.projectId);
    return mapThread(record, project?.name ?? null);
  }

  async upsertThread(args: CreateThreadArgs & {
    activeTurnId?: string | null;
    lastTurnId?: string | null;
    lastTurnStatus?: TurnStatus | null;
    lastMessageAt?: string | null;
    lastEventSequence?: number;
  }): Promise<ThreadSummary> {
    const current = this.db.select().from(threadsTable).where(eq(threadsTable.id, args.id)).get();
    if (!current) {
      return this.createThread(args);
    }

    return this.updateThread(args.id, {
      projectId: args.projectId,
      cwd: args.cwd,
      name: args.name,
      preview: args.preview,
      status: args.status,
      archived: args.archived ?? false,
      origin: current.sourceTag === "web" ? "web" : (args.origin ?? "existing"),
      activeTurnId: args.activeTurnId ?? current.activeTurnId,
      lastTurnId: args.lastTurnId ?? current.lastTurnId,
      lastTurnStatus: args.lastTurnStatus ?? current.lastTurnStatus as TurnStatus | null,
      lastMessageAt: args.lastMessageAt ?? current.lastMessageAt,
      lastEventSequence: args.lastEventSequence ?? current.lastEventSequence,
      updatedAt: args.updatedAt
    });
  }

  async updateThread(threadId: string, patch: ThreadPatch): Promise<ThreadSummary> {
    const current = this.db.select().from(threadsTable).where(eq(threadsTable.id, threadId)).get();
    if (!current) {
      throw new Error(`Thread not found: ${threadId}`);
    }

    this.db
      .update(threadsTable)
      .set({
        projectId: patch.projectId ?? current.projectId,
        cwd: "cwd" in patch ? normalizeStoredPath(patch.cwd ?? current.cwd) : current.cwd,
        name: "name" in patch ? patch.name ?? null : current.name,
        preview: "preview" in patch ? patch.preview ?? current.preview : current.preview,
        status: "status" in patch ? patch.status ?? current.status : current.status,
        archived: patch.archived === undefined ? current.archived : patch.archived ? 1 : 0,
        sourceTag: patch.origin ?? current.sourceTag,
        activeTurnId: "activeTurnId" in patch ? patch.activeTurnId ?? null : current.activeTurnId,
        lastTurnId: "lastTurnId" in patch ? patch.lastTurnId ?? null : current.lastTurnId,
        lastTurnStatus: "lastTurnStatus" in patch ? patch.lastTurnStatus ?? null : current.lastTurnStatus,
        lastMessageAt: "lastMessageAt" in patch ? patch.lastMessageAt ?? null : current.lastMessageAt,
        lastEventSequence: patch.lastEventSequence ?? current.lastEventSequence,
        updatedAt: patch.updatedAt ?? nowIso()
      })
      .where(eq(threadsTable.id, threadId))
      .run();

    const next = await this.getThread(threadId);
    if (!next) {
      throw new Error(`Thread not found after update: ${threadId}`);
    }

    return next;
  }

  async appendEvent(threadId: string, input: ThreadEventInput): Promise<ThreadEvent> {
    return this.db.transaction((tx) => {
      const threadRow = tx
        .select({ lastEventSequence: threadsTable.lastEventSequence })
        .from(threadsTable)
        .where(eq(threadsTable.id, threadId))
        .get();

      if (!threadRow) {
        throw new Error(`Thread not found for event append: ${threadId}`);
      }

      const sequence = threadRow.lastEventSequence + 1;
      const createdAt = nowIso();
      tx.insert(threadEventsTable).values({
        threadId,
        sequence,
        type: input.type,
        title: input.title ?? null,
        message: input.message ?? null,
        data: JSON.stringify(input.data ?? {}),
        createdAt
      }).run();

      tx
        .update(threadsTable)
        .set({
          lastEventSequence: sequence,
          updatedAt: createdAt
        })
        .where(eq(threadsTable.id, threadId))
        .run();

      return {
        threadId,
        sequence,
        type: input.type,
        title: input.title ?? null,
        message: input.message ?? null,
        createdAt,
        data: input.data ?? {}
      };
    });
  }

  async listEvents(threadId: string, afterSequence = 0): Promise<ThreadEvent[]> {
    const rows = this.db
      .select()
      .from(threadEventsTable)
      .where(and(eq(threadEventsTable.threadId, threadId), gt(threadEventsTable.sequence, afterSequence)))
      .orderBy(asc(threadEventsTable.sequence))
      .all();

    return rows.map((row) => ({
      id: row.id,
      threadId: row.threadId,
      sequence: row.sequence,
      type: row.type as ThreadEvent["type"],
      title: row.title,
      message: row.message,
      createdAt: row.createdAt,
      data: safeJsonParse<Record<string, unknown>>(row.data, {})
    }));
  }

  async createApproval(args: {
    id: string;
    threadId: string;
    turnId: string | null;
    itemId: string | null;
    approvalId: string | null;
    kind: ApprovalPrompt["kind"];
    requestMethod: string;
    reason: string | null;
    command: string | null;
    availableScopes: ApprovalScope[];
    rawParams: Record<string, unknown>;
  }): Promise<ApprovalPrompt> {
    const existing = this.db.select().from(approvalPromptsTable).where(eq(approvalPromptsTable.id, args.id)).get();
    if (existing) {
      return mapApproval(existing);
    }

    const createdAt = nowIso();
    const record = {
      id: args.id,
      threadId: args.threadId,
      turnId: args.turnId,
      itemId: args.itemId,
      approvalId: args.approvalId,
      kind: args.kind,
      requestMethod: args.requestMethod,
      status: "pending",
      reason: args.reason,
      command: args.command,
      scope: null,
      availableScopes: JSON.stringify(args.availableScopes),
      note: null,
      rawParams: JSON.stringify(args.rawParams),
      createdAt,
      resolvedAt: null
    } as const;

    this.db.insert(approvalPromptsTable).values(record).run();
    return mapApproval(record);
  }

  async getApproval(id: string): Promise<ApprovalPrompt | null> {
    const row = this.db.select().from(approvalPromptsTable).where(eq(approvalPromptsTable.id, id)).get();
    return row ? mapApproval(row) : null;
  }

  async getApprovalRawParams(id: string): Promise<Record<string, unknown>> {
    const row = this.db.select().from(approvalPromptsTable).where(eq(approvalPromptsTable.id, id)).get();
    if (!row) {
      throw new Error(`Approval prompt not found: ${id}`);
    }

    return safeJsonParse<Record<string, unknown>>(row.rawParams, {});
  }

  async listApprovals(threadId: string): Promise<ApprovalPrompt[]> {
    const rows = this.db
      .select()
      .from(approvalPromptsTable)
      .where(eq(approvalPromptsTable.threadId, threadId))
      .orderBy(desc(approvalPromptsTable.createdAt))
      .all();

    return rows.map(mapApproval);
  }

  async resolveApproval(args: {
    id: string;
    status: Exclude<ApprovalStatus, "pending">;
    scope: ApprovalScope | null;
    note?: string;
  }): Promise<ApprovalPrompt> {
    const current = this.db.select().from(approvalPromptsTable).where(eq(approvalPromptsTable.id, args.id)).get();
    if (!current) {
      throw new Error(`Approval prompt not found: ${args.id}`);
    }

    const resolvedAt = nowIso();
    this.db
      .update(approvalPromptsTable)
      .set({
        status: args.status,
        scope: args.scope,
        note: args.note ?? null,
        resolvedAt
      })
      .where(eq(approvalPromptsTable.id, args.id))
      .run();

    const next = await this.getApproval(args.id);
    if (!next) {
      throw new Error(`Approval prompt not found after update: ${args.id}`);
    }

    return next;
  }

  async addAuditLog(args: {
    threadId: string | null;
    actor: string;
    action: string;
    detail: string;
  }): Promise<AuditLog> {
    const record = {
      id: newId("audit"),
      threadId: args.threadId,
      actor: args.actor,
      action: args.action,
      detail: args.detail,
      createdAt: nowIso()
    };

    this.db.insert(threadAuditLogsTable).values(record).run();
    return record;
  }
}

function mapProject(row: typeof projectsTable.$inferSelect): ProjectTarget {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind as ProjectKind,
    cwd: row.repoPath,
    defaultBranch: row.defaultBranch,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastThreadAt: row.lastRunAt
  };
}

function mapThread(row: typeof threadsTable.$inferSelect, projectName: string | null): ThreadSummary {
  return {
    id: row.id,
    projectId: row.projectId,
    projectName,
    origin: row.sourceTag === "web" ? "web" : "existing",
    cwd: row.cwd,
    name: row.name,
    preview: row.preview,
    status: row.status as ThreadStatus,
    archived: Boolean(row.archived),
    activeTurnId: row.activeTurnId,
    lastTurnId: row.lastTurnId,
    lastTurnStatus: row.lastTurnStatus as TurnStatus | null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastMessageAt: row.lastMessageAt,
    lastEventSequence: row.lastEventSequence
  };
}

function mapApproval(row: typeof approvalPromptsTable.$inferSelect): ApprovalPrompt {
  return {
    id: row.id,
    threadId: row.threadId,
    turnId: row.turnId,
    itemId: row.itemId,
    kind: row.kind as ApprovalPrompt["kind"],
    requestMethod: row.requestMethod,
    status: row.status as ApprovalPrompt["status"],
    reason: row.reason,
    command: row.command,
    scope: row.scope as ApprovalScope | null,
    availableScopes: safeJsonParse<ApprovalScope[]>(row.availableScopes, ["once"]),
    note: row.note,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt
  };
}

function normalizeStoredPath(value: string): string {
  try {
    return fs.realpathSync(value);
  } catch {
    return path.resolve(value);
  }
}

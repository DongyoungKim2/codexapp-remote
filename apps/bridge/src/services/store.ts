import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";

import type {
  ApprovalRequest,
  ApprovalScope,
  ArtifactKind,
  AuditLog,
  PolicyProfile,
  Project,
  Run,
  RunArtifact,
  RunBackend,
  RunEvent,
  RunStatus
} from "@codex-remote/shared";

import { artifactsTable, auditLogsTable, approvalsTable, projectsTable, runEventsTable, runsTable } from "../db/schema.js";
import { newId, nowIso, safeJsonParse } from "../lib/utils.js";

type Database = BetterSQLite3Database<typeof import("../db/schema.js")>;

type CreateRunArgs = {
  id?: string;
  projectId: string;
  instruction: string;
  baseBranch: string | null;
  backend: RunBackend;
  policyProfile: PolicyProfile;
  worktreePath: string;
  checks: Run["checks"];
};

type RunPatch = Partial<{
  status: RunStatus;
  finalSummary: string | null;
  worktreePath: string | null;
  branchName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastEventSequence: number;
}>;

type EventInput = Omit<RunEvent, "sequence" | "createdAt"> & {
  title?: string | null;
  message?: string | null;
  data?: Record<string, unknown>;
};

export class Store {
  constructor(private readonly db: Database) {}

  async listProjects(): Promise<Project[]> {
    const rows = this.db.select().from(projectsTable).orderBy(desc(projectsTable.updatedAt)).all();
    return rows.map(mapProject);
  }

  async getProject(projectId: string): Promise<Project | null> {
    const row = this.db.select().from(projectsTable).where(eq(projectsTable.id, projectId)).get();
    return row ? mapProject(row) : null;
  }

  async createProject(input: { name: string; repoPath: string; defaultBranch: string | null }): Promise<Project> {
    const createdAt = nowIso();
    const record = {
      id: newId("project"),
      name: input.name,
      repoPath: input.repoPath,
      defaultBranch: input.defaultBranch,
      createdAt,
      updatedAt: createdAt,
      lastRunAt: null
    };

    this.db.insert(projectsTable).values(record).run();
    return mapProject(record);
  }

  async touchProject(projectId: string): Promise<void> {
    this.db
      .update(projectsTable)
      .set({ lastRunAt: nowIso(), updatedAt: nowIso() })
      .where(eq(projectsTable.id, projectId))
      .run();
  }

  async listRuns(projectId?: string): Promise<Run[]> {
    const query = this.db.select().from(runsTable);
    const rows = (projectId
      ? query.where(eq(runsTable.projectId, projectId))
      : query)
      .orderBy(desc(runsTable.createdAt))
      .all();
    return rows.map(mapRun);
  }

  async getRun(runId: string): Promise<Run | null> {
    const row = this.db.select().from(runsTable).where(eq(runsTable.id, runId)).get();
    return row ? mapRun(row) : null;
  }

  async createRun(args: CreateRunArgs): Promise<Run> {
    const createdAt = nowIso();
    const record = {
      id: args.id ?? newId("run"),
      projectId: args.projectId,
      instruction: args.instruction,
      baseBranch: args.baseBranch,
      branchName: null,
      backend: args.backend,
      policyProfile: args.policyProfile,
      status: "queued",
      worktreePath: args.worktreePath,
      finalSummary: null,
      checksBuild: args.checks.build ? 1 : 0,
      checksTest: args.checks.test ? 1 : 0,
      lastEventSequence: 0,
      createdAt,
      updatedAt: createdAt,
      startedAt: null,
      finishedAt: null
    } as const;

    this.db.insert(runsTable).values(record).run();
    return mapRun(record);
  }

  async updateRun(runId: string, patch: RunPatch): Promise<Run> {
    const current = await this.getRun(runId);
    if (!current) {
      throw new Error(`Run not found: ${runId}`);
    }

    this.db
      .update(runsTable)
      .set({
        status: patch.status ?? current.status,
        finalSummary: patch.finalSummary ?? current.finalSummary,
        worktreePath: patch.worktreePath ?? current.worktreePath,
        branchName: patch.branchName ?? current.branchName,
        startedAt: patch.startedAt ?? current.startedAt,
        finishedAt: patch.finishedAt ?? current.finishedAt,
        lastEventSequence: patch.lastEventSequence ?? current.lastEventSequence,
        updatedAt: nowIso()
      })
      .where(eq(runsTable.id, runId))
      .run();

    const next = await this.getRun(runId);
    if (!next) {
      throw new Error(`Run not found after update: ${runId}`);
    }

    return next;
  }

  async appendEvent(runId: string, input: EventInput): Promise<RunEvent> {
    const result = this.db.transaction((tx) => {
      const runRow = tx.select({ lastEventSequence: runsTable.lastEventSequence }).from(runsTable).where(eq(runsTable.id, runId)).get();
      if (!runRow) {
        throw new Error(`Run not found for event append: ${runId}`);
      }

      const sequence = runRow.lastEventSequence + 1;
      const createdAt = nowIso();
      tx.insert(runEventsTable).values({
        runId,
        sequence,
        type: input.type,
        title: input.title ?? null,
        message: input.message ?? null,
        data: JSON.stringify(input.data ?? {}),
        createdAt
      }).run();

      tx.update(runsTable).set({
        lastEventSequence: sequence,
        updatedAt: createdAt
      }).where(eq(runsTable.id, runId)).run();

      return {
        runId,
        sequence,
        type: input.type,
        title: input.title ?? null,
        message: input.message ?? null,
        createdAt,
        data: input.data ?? {}
      } satisfies RunEvent;
    });

    return result;
  }

  async listEvents(runId: string, afterSequence = 0): Promise<RunEvent[]> {
    const rows = this.db
      .select()
      .from(runEventsTable)
      .where(and(eq(runEventsTable.runId, runId), gt(runEventsTable.sequence, afterSequence)))
      .orderBy(asc(runEventsTable.sequence))
      .all();

    return rows.map((row) => ({
      id: row.id,
      runId: row.runId,
      sequence: row.sequence,
      type: row.type as RunEvent["type"],
      title: row.title,
      message: row.message,
      createdAt: row.createdAt,
      data: safeJsonParse<Record<string, unknown>>(row.data, {})
    }));
  }

  async createApproval(args: {
    runId: string;
    kind: ApprovalRequest["kind"];
    command: string;
  }): Promise<ApprovalRequest> {
    const createdAt = nowIso();
    const record = {
      id: newId("approval"),
      runId: args.runId,
      kind: args.kind,
      status: "pending",
      command: args.command,
      scope: null,
      note: null,
      createdAt,
      resolvedAt: null
    } as const;

    this.db.insert(approvalsTable).values(record).run();
    return mapApproval(record);
  }

  async listApprovals(runId: string): Promise<ApprovalRequest[]> {
    const rows = this.db.select().from(approvalsTable).where(eq(approvalsTable.runId, runId)).orderBy(desc(approvalsTable.createdAt)).all();
    return rows.map(mapApproval);
  }

  async resolveApproval(args: {
    requestId: string;
    approved: boolean;
    scope: ApprovalScope;
    note?: string;
  }): Promise<ApprovalRequest> {
    const row = this.db.select().from(approvalsTable).where(eq(approvalsTable.id, args.requestId)).get();
    if (!row) {
      throw new Error(`Approval request not found: ${args.requestId}`);
    }

    const resolvedAt = nowIso();
    this.db
      .update(approvalsTable)
      .set({
        status: args.approved ? "approved" : "rejected",
        scope: args.scope,
        note: args.note ?? null,
        resolvedAt
      })
      .where(eq(approvalsTable.id, args.requestId))
      .run();

    const next = this.db.select().from(approvalsTable).where(eq(approvalsTable.id, args.requestId)).get();
    if (!next) {
      throw new Error(`Approval request not found after update: ${args.requestId}`);
    }

    return mapApproval(next);
  }

  async upsertArtifact(runId: string, kind: ArtifactKind, content: string, metadata: Record<string, unknown> = {}): Promise<RunArtifact> {
    const current = this.db
      .select()
      .from(artifactsTable)
      .where(and(eq(artifactsTable.runId, runId), eq(artifactsTable.kind, kind)))
      .get();

    const timestamp = nowIso();
    const next = current
      ? {
          ...current,
          content,
          metadata: JSON.stringify(metadata),
          updatedAt: timestamp
        }
      : {
          id: newId("artifact"),
          runId,
          kind,
          content,
          metadata: JSON.stringify(metadata),
          createdAt: timestamp,
          updatedAt: timestamp
        };

    if (current) {
      this.db
        .update(artifactsTable)
        .set({
          content: next.content,
          metadata: next.metadata,
          updatedAt: next.updatedAt
        })
        .where(eq(artifactsTable.id, current.id))
        .run();
    } else {
      this.db.insert(artifactsTable).values(next).run();
    }

    return mapArtifact(next);
  }

  async getArtifact(runId: string, kind: ArtifactKind): Promise<RunArtifact | null> {
    const row = this.db.select().from(artifactsTable).where(and(eq(artifactsTable.runId, runId), eq(artifactsTable.kind, kind))).get();
    return row ? mapArtifact(row) : null;
  }

  async listArtifacts(runId: string): Promise<RunArtifact[]> {
    const rows = this.db.select().from(artifactsTable).where(eq(artifactsTable.runId, runId)).orderBy(asc(artifactsTable.kind)).all();
    return rows.map(mapArtifact);
  }

  async addAuditLog(input: Omit<AuditLog, "id" | "createdAt">): Promise<AuditLog> {
    const record: AuditLog = {
      id: newId("audit"),
      createdAt: nowIso(),
      ...input
    };
    this.db.insert(auditLogsTable).values(record).run();
    return record;
  }

  async listAuditLogs(runIds: string[]): Promise<AuditLog[]> {
    if (!runIds.length) {
      return [];
    }

    const rows = this.db.select().from(auditLogsTable).where(inArray(auditLogsTable.runId, runIds)).orderBy(desc(auditLogsTable.createdAt)).all();
    return rows.map((row) => ({
      id: row.id,
      runId: row.runId,
      actor: row.actor,
      action: row.action,
      detail: row.detail,
      createdAt: row.createdAt
    }));
  }
}

function mapProject(row: typeof projectsTable.$inferSelect): Project {
  return {
    id: row.id,
    name: row.name,
    repoPath: row.repoPath,
    defaultBranch: row.defaultBranch ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastRunAt: row.lastRunAt ?? null
  };
}

function mapRun(row: typeof runsTable.$inferSelect): Run {
  return {
    id: row.id,
    projectId: row.projectId,
    instruction: row.instruction,
    baseBranch: row.baseBranch ?? null,
    branchName: row.branchName ?? null,
    backend: row.backend as RunBackend,
    policyProfile: row.policyProfile as PolicyProfile,
    status: row.status as RunStatus,
    worktreePath: row.worktreePath ?? null,
    finalSummary: row.finalSummary ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    startedAt: row.startedAt ?? null,
    finishedAt: row.finishedAt ?? null,
    lastEventSequence: row.lastEventSequence,
    checks: {
      build: Boolean(row.checksBuild),
      test: Boolean(row.checksTest)
    }
  };
}

function mapApproval(row: typeof approvalsTable.$inferSelect): ApprovalRequest {
  return {
    id: row.id,
    runId: row.runId,
    kind: row.kind as ApprovalRequest["kind"],
    status: row.status as ApprovalRequest["status"],
    command: row.command,
    scope: (row.scope as ApprovalRequest["scope"]) ?? null,
    note: row.note ?? null,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt ?? null
  };
}

function mapArtifact(row: typeof artifactsTable.$inferSelect): RunArtifact {
  return {
    id: row.id,
    runId: row.runId,
    kind: row.kind as ArtifactKind,
    content: row.content,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    metadata: safeJsonParse<Record<string, unknown>>(row.metadata, {})
  };
}

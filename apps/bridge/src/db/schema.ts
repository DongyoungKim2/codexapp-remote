import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const projectsTable = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  repoPath: text("repo_path").notNull(),
  defaultBranch: text("default_branch"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  lastRunAt: text("last_run_at")
}, (table) => ({
  repoPathIndex: uniqueIndex("projects_repo_path_idx").on(table.repoPath)
}));

export const runsTable = sqliteTable("runs", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  instruction: text("instruction").notNull(),
  baseBranch: text("base_branch"),
  branchName: text("branch_name"),
  backend: text("backend").notNull(),
  policyProfile: text("policy_profile").notNull(),
  status: text("status").notNull(),
  worktreePath: text("worktree_path"),
  finalSummary: text("final_summary"),
  checksBuild: integer("checks_build").notNull().default(0),
  checksTest: integer("checks_test").notNull().default(0),
  lastEventSequence: integer("last_event_sequence").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  startedAt: text("started_at"),
  finishedAt: text("finished_at")
});

export const runEventsTable = sqliteTable("run_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  runId: text("run_id").notNull(),
  sequence: integer("sequence").notNull(),
  type: text("type").notNull(),
  title: text("title"),
  message: text("message"),
  data: text("data").notNull().default("{}"),
  createdAt: text("created_at").notNull()
}, (table) => ({
  runSequenceIndex: uniqueIndex("run_events_run_sequence_idx").on(table.runId, table.sequence)
}));

export const approvalsTable = sqliteTable("approvals", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull(),
  kind: text("kind").notNull(),
  status: text("status").notNull(),
  command: text("command").notNull(),
  scope: text("scope"),
  note: text("note"),
  createdAt: text("created_at").notNull(),
  resolvedAt: text("resolved_at")
});

export const artifactsTable = sqliteTable("artifacts", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull(),
  kind: text("kind").notNull(),
  content: text("content").notNull(),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
}, (table) => ({
  artifactByRunKind: uniqueIndex("artifacts_run_kind_idx").on(table.runId, table.kind)
}));

export const auditLogsTable = sqliteTable("audit_logs", {
  id: text("id").primaryKey(),
  runId: text("run_id"),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  detail: text("detail").notNull(),
  createdAt: text("created_at").notNull()
});


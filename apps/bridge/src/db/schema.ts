import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const projectsTable = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("registered"),
  repoPath: text("repo_path").notNull(),
  defaultBranch: text("default_branch"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  lastRunAt: text("last_run_at")
}, (table) => ({
  repoPathIndex: uniqueIndex("projects_repo_path_idx").on(table.repoPath)
}));

export const threadsTable = sqliteTable("threads", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  cwd: text("cwd").notNull(),
  name: text("name"),
  preview: text("preview").notNull(),
  status: text("status").notNull(),
  archived: integer("archived").notNull().default(0),
  activeTurnId: text("active_turn_id"),
  lastTurnId: text("last_turn_id"),
  lastTurnStatus: text("last_turn_status"),
  lastMessageAt: text("last_message_at"),
  sourceTag: text("source_tag").notNull().default("web"),
  lastEventSequence: integer("last_event_sequence").notNull().default(0),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const threadEventsTable = sqliteTable("thread_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  threadId: text("thread_id").notNull(),
  sequence: integer("sequence").notNull(),
  type: text("type").notNull(),
  title: text("title"),
  message: text("message"),
  data: text("data").notNull().default("{}"),
  createdAt: text("created_at").notNull()
}, (table) => ({
  threadSequenceIndex: uniqueIndex("thread_events_thread_sequence_idx").on(table.threadId, table.sequence)
}));

export const approvalPromptsTable = sqliteTable("approval_prompts", {
  id: text("id").primaryKey(),
  threadId: text("thread_id").notNull(),
  turnId: text("turn_id"),
  itemId: text("item_id"),
  approvalId: text("approval_id"),
  kind: text("kind").notNull(),
  requestMethod: text("request_method").notNull(),
  status: text("status").notNull(),
  reason: text("reason"),
  command: text("command"),
  scope: text("scope"),
  availableScopes: text("available_scopes").notNull().default("[]"),
  note: text("note"),
  rawParams: text("raw_params").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
  resolvedAt: text("resolved_at")
});

export const threadAuditLogsTable = sqliteTable("thread_audit_logs", {
  id: text("id").primaryKey(),
  threadId: text("thread_id"),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  detail: text("detail").notNull(),
  createdAt: text("created_at").notNull()
});

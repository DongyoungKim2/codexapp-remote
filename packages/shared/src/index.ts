import { z } from "zod";

export const approvalPolicySchema = z.enum([
  "untrusted",
  "on-failure",
  "on-request",
  "never"
]);

export type ApprovalPolicy = z.infer<typeof approvalPolicySchema>;

export const sandboxModeSchema = z.enum([
  "read-only",
  "workspace-write",
  "danger-full-access"
]);

export type SandboxMode = z.infer<typeof sandboxModeSchema>;

export const threadStatusSchema = z.enum([
  "idle",
  "active",
  "archived",
  "error",
  "unknown"
]);

export type ThreadStatus = z.infer<typeof threadStatusSchema>;

export const turnStatusSchema = z.enum([
  "in_progress",
  "completed",
  "interrupted",
  "failed",
  "unknown"
]);

export type TurnStatus = z.infer<typeof turnStatusSchema>;

export const messagePhaseSchema = z.enum([
  "analysis",
  "commentary",
  "final",
  "unknown"
]);

export type MessagePhase = z.infer<typeof messagePhaseSchema>;

export const connectionStatusSchema = z.enum([
  "connecting",
  "ready",
  "error",
  "stopped"
]);

export type ConnectionStatus = z.infer<typeof connectionStatusSchema>;

export const appServerTransportSchema = z.enum([
  "spawn-stdio",
  "websocket"
]);

export type AppServerTransport = z.infer<typeof appServerTransportSchema>;

export const projectKindSchema = z.enum([
  "registered",
  "discovered"
]);

export type ProjectKind = z.infer<typeof projectKindSchema>;

export const threadOriginSchema = z.enum([
  "web",
  "existing"
]);

export type ThreadOrigin = z.infer<typeof threadOriginSchema>;

export const threadEventTypeSchema = z.enum([
  "thread.created",
  "thread.updated",
  "thread.archived",
  "thread.status.changed",
  "turn.started",
  "turn.completed",
  "turn.interrupted",
  "turn.failed",
  "item.started",
  "item.completed",
  "message.delta",
  "plan.delta",
  "command.output.delta",
  "file.output.delta",
  "approval.requested",
  "approval.resolved",
  "thread.error"
]);

export type ThreadEventType = z.infer<typeof threadEventTypeSchema>;

export const projectTargetSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: projectKindSchema,
  cwd: z.string(),
  defaultBranch: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastThreadAt: z.string().nullable()
});

export type ProjectTarget = z.infer<typeof projectTargetSchema>;

const threadItemBaseSchema = z.object({
  id: z.string(),
  turnId: z.string()
});

export const userMessageItemSchema = threadItemBaseSchema.extend({
  type: z.literal("user_message"),
  text: z.string()
});

export const agentMessageItemSchema = threadItemBaseSchema.extend({
  type: z.literal("agent_message"),
  text: z.string(),
  phase: messagePhaseSchema,
  status: z.enum(["streaming", "completed"])
});

export const planItemSchema = threadItemBaseSchema.extend({
  type: z.literal("plan"),
  text: z.string()
});

export const commandExecutionItemSchema = threadItemBaseSchema.extend({
  type: z.literal("command_execution"),
  command: z.string(),
  cwd: z.string(),
  output: z.string().nullable(),
  status: z.enum(["in_progress", "completed", "failed", "interrupted"]),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().int().nullable()
});

export const fileChangeItemSchema = threadItemBaseSchema.extend({
  type: z.literal("file_change"),
  summary: z.string(),
  status: z.string()
});

export const reasoningItemSchema = threadItemBaseSchema.extend({
  type: z.literal("reasoning"),
  text: z.string()
});

export const unknownItemSchema = threadItemBaseSchema.extend({
  type: z.literal("unknown"),
  label: z.string(),
  content: z.string().nullable()
});

export const threadItemSchema = z.discriminatedUnion("type", [
  userMessageItemSchema,
  agentMessageItemSchema,
  planItemSchema,
  commandExecutionItemSchema,
  fileChangeItemSchema,
  reasoningItemSchema,
  unknownItemSchema
]);

export type ThreadItem = z.infer<typeof threadItemSchema>;

export const threadTurnSchema = z.object({
  id: z.string(),
  status: turnStatusSchema,
  error: z.string().nullable(),
  items: z.array(threadItemSchema)
});

export type ThreadTurn = z.infer<typeof threadTurnSchema>;

export const approvalKindSchema = z.enum([
  "command_execution",
  "file_change",
  "permissions"
]);

export type ApprovalKind = z.infer<typeof approvalKindSchema>;

export const approvalStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "cancelled"
]);

export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

export const approvalScopeSchema = z.enum([
  "once",
  "turn",
  "session"
]);

export type ApprovalScope = z.infer<typeof approvalScopeSchema>;

export const approvalPromptSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  turnId: z.string().nullable(),
  itemId: z.string().nullable(),
  kind: approvalKindSchema,
  status: approvalStatusSchema,
  requestMethod: z.string(),
  reason: z.string().nullable(),
  command: z.string().nullable(),
  scope: approvalScopeSchema.nullable(),
  availableScopes: z.array(approvalScopeSchema).default(["once"]),
  note: z.string().nullable(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable()
});

export type ApprovalPrompt = z.infer<typeof approvalPromptSchema>;

export const threadEventSchema = z.object({
  id: z.number().int().positive().optional(),
  threadId: z.string(),
  sequence: z.number().int().nonnegative(),
  type: threadEventTypeSchema,
  title: z.string().nullable().default(null),
  message: z.string().nullable().default(null),
  createdAt: z.string(),
  data: z.record(z.string(), z.unknown()).default({})
});

export type ThreadEvent = z.infer<typeof threadEventSchema>;

export const threadSummarySchema = z.object({
  id: z.string(),
  projectId: z.string(),
  projectName: z.string().nullable(),
  origin: threadOriginSchema,
  cwd: z.string(),
  name: z.string().nullable(),
  preview: z.string(),
  status: threadStatusSchema,
  archived: z.boolean(),
  activeTurnId: z.string().nullable(),
  lastTurnId: z.string().nullable(),
  lastTurnStatus: turnStatusSchema.nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastMessageAt: z.string().nullable(),
  lastEventSequence: z.number().int().nonnegative()
});

export type ThreadSummary = z.infer<typeof threadSummarySchema>;

export const appServerConnectionStateSchema = z.object({
  status: connectionStatusSchema,
  startedAt: z.string().nullable(),
  readyAt: z.string().nullable(),
  lastError: z.string().nullable(),
  transport: appServerTransportSchema,
  endpoint: z.string().nullable(),
  binaryPath: z.string(),
  pid: z.number().int().nullable()
});

export type AppServerConnectionState = z.infer<typeof appServerConnectionStateSchema>;

export const runtimeModelOptionSchema = z.object({
  slug: z.string(),
  displayName: z.string(),
  defaultReasoningEffort: z.string(),
  reasoningEfforts: z.array(z.string())
});

export type RuntimeModelOption = z.infer<typeof runtimeModelOptionSchema>;

export const runtimeOptionsSchema = z.object({
  defaultModel: z.string(),
  defaultReasoningEffort: z.string(),
  models: z.array(runtimeModelOptionSchema)
});

export type RuntimeOptions = z.infer<typeof runtimeOptionsSchema>;

export const threadDetailSchema = threadSummarySchema.extend({
  project: projectTargetSchema.nullable(),
  turns: z.array(threadTurnSchema),
  approvals: z.array(approvalPromptSchema),
  events: z.array(threadEventSchema),
  connection: appServerConnectionStateSchema
});

export type ThreadDetail = z.infer<typeof threadDetailSchema>;

export const createProjectInputSchema = z.object({
  name: z.string().min(1),
  cwd: z.string().min(1),
  defaultBranch: z.string().min(1).optional()
});

export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;

export const createThreadInputSchema = z.object({
  projectId: z.string().min(1),
  input: z.string().min(1),
  cwd: z.string().min(1).optional(),
  approvalPolicy: approvalPolicySchema.default("on-request"),
  sandboxMode: sandboxModeSchema.default("workspace-write")
});

export type CreateThreadInput = z.infer<typeof createThreadInputSchema>;

export const createThreadMessageInputSchema = z.object({
  input: z.string().min(1),
  model: z.string().min(1).optional(),
  reasoningEffort: z.string().min(1).optional(),
  approvalPolicy: approvalPolicySchema.optional(),
  sandboxMode: sandboxModeSchema.optional()
});

export type CreateThreadMessageInput = z.infer<typeof createThreadMessageInputSchema>;

export const approvalDecisionInputSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  scope: approvalScopeSchema.optional()
});

export type ApprovalDecisionInput = z.infer<typeof approvalDecisionInputSchema>;

export const auditLogSchema = z.object({
  id: z.string(),
  threadId: z.string().nullable(),
  actor: z.string(),
  action: z.string(),
  detail: z.string(),
  createdAt: z.string()
});

export type AuditLog = z.infer<typeof auditLogSchema>;

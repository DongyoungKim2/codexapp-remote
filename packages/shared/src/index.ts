import { z } from "zod";

export const runStatusSchema = z.enum([
  "queued",
  "running",
  "waiting_approval",
  "done",
  "failed",
  "stopped"
]);

export type RunStatus = z.infer<typeof runStatusSchema>;

export const runBackendSchema = z.enum(["responses_local"]);
export type RunBackend = z.infer<typeof runBackendSchema>;

export const policyProfileSchema = z.enum(["review", "operator"]);
export type PolicyProfile = z.infer<typeof policyProfileSchema>;

export const runEventTypeSchema = z.enum([
  "run.created",
  "run.started",
  "plan.updated",
  "command.started",
  "command.completed",
  "file.changed",
  "approval.requested",
  "approval.resolved",
  "run.completed",
  "run.failed",
  "run.stopped",
  "artifact.updated"
]);

export type RunEventType = z.infer<typeof runEventTypeSchema>;

export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  repoPath: z.string(),
  defaultBranch: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastRunAt: z.string().nullable()
});

export type Project = z.infer<typeof projectSchema>;

export const runChecksSchema = z.object({
  build: z.boolean().default(false),
  test: z.boolean().default(false)
});

export type RunChecks = z.infer<typeof runChecksSchema>;

export const runSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  instruction: z.string(),
  baseBranch: z.string().nullable(),
  branchName: z.string().nullable(),
  backend: runBackendSchema,
  policyProfile: policyProfileSchema,
  status: runStatusSchema,
  worktreePath: z.string().nullable(),
  finalSummary: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  lastEventSequence: z.number().int().nonnegative(),
  checks: runChecksSchema
});

export type Run = z.infer<typeof runSchema>;

export const runEventSchema = z.object({
  id: z.number().int().positive().optional(),
  runId: z.string(),
  sequence: z.number().int().nonnegative(),
  type: runEventTypeSchema,
  title: z.string().nullable().default(null),
  message: z.string().nullable().default(null),
  createdAt: z.string(),
  data: z.record(z.string(), z.unknown()).default({})
});

export type RunEvent = z.infer<typeof runEventSchema>;

export const approvalKindSchema = z.enum([
  "write_command",
  "network_command",
  "dangerous_command",
  "git_push"
]);

export type ApprovalKind = z.infer<typeof approvalKindSchema>;

export const approvalStatusSchema = z.enum([
  "pending",
  "approved",
  "rejected",
  "cancelled"
]);

export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

export const approvalScopeSchema = z.enum(["once", "run"]);
export type ApprovalScope = z.infer<typeof approvalScopeSchema>;

export const approvalRequestSchema = z.object({
  id: z.string(),
  runId: z.string(),
  kind: approvalKindSchema,
  status: approvalStatusSchema,
  command: z.string(),
  scope: approvalScopeSchema.nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable()
});

export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;

export const artifactKindSchema = z.enum([
  "summary",
  "diff",
  "status",
  "commands",
  "tests",
  "error"
]);

export type ArtifactKind = z.infer<typeof artifactKindSchema>;

export const runArtifactSchema = z.object({
  id: z.string(),
  runId: z.string(),
  kind: artifactKindSchema,
  content: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  metadata: z.record(z.string(), z.unknown()).default({})
});

export type RunArtifact = z.infer<typeof runArtifactSchema>;

export const createProjectInputSchema = z.object({
  name: z.string().min(1),
  repoPath: z.string().min(1),
  defaultBranch: z.string().min(1).optional()
});

export type CreateProjectInput = z.infer<typeof createProjectInputSchema>;

export const createRunInputSchema = z.object({
  projectId: z.string().min(1),
  instruction: z.string().min(1),
  baseBranch: z.string().min(1).optional(),
  policyProfile: policyProfileSchema.default("operator"),
  runChecks: runChecksSchema.default({ build: false, test: false }),
  backend: runBackendSchema.default("responses_local")
});

export type CreateRunInput = z.infer<typeof createRunInputSchema>;

export const runActionTypeSchema = z.enum([
  "approve_once",
  "approve_run",
  "reject",
  "stop",
  "retry",
  "commit"
]);

export type RunActionType = z.infer<typeof runActionTypeSchema>;

export const runActionInputSchema = z.object({
  type: runActionTypeSchema,
  requestId: z.string().optional(),
  scope: approvalScopeSchema.optional(),
  note: z.string().optional()
});

export type RunActionInput = z.infer<typeof runActionInputSchema>;

export const auditLogSchema = z.object({
  id: z.string(),
  runId: z.string().nullable(),
  actor: z.string(),
  action: z.string(),
  detail: z.string(),
  createdAt: z.string()
});

export type AuditLog = z.infer<typeof auditLogSchema>;

export type RuntimeRunContext = {
  project: Project;
  run: Run;
  worktreePath: string;
};

export type ApprovalResolution = {
  requestId: string;
  approved: boolean;
  scope: ApprovalScope;
  note?: string;
};

export interface RuntimeAdapter {
  readonly backend: RunBackend;
  startRun(context: RuntimeRunContext): Promise<void>;
  streamRun(runId: string): AsyncIterable<RunEvent>;
  resolveApproval(runId: string, resolution: ApprovalResolution): Promise<void>;
  stopRun(runId: string): Promise<void>;
  retryRun(context: RuntimeRunContext): Promise<void>;
  collectArtifacts(context: RuntimeRunContext): Promise<Partial<Record<ArtifactKind, string>>>;
}

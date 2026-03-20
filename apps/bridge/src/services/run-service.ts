import type {
  ApprovalResolution,
  CreateProjectInput,
  CreateRunInput,
  RunActionInput,
  RuntimeAdapter
} from "@codex-remote/shared";

import { newId } from "../lib/utils.js";
import { EventService } from "./event-service.js";
import { Store } from "./store.js";
import { WorktreeManager } from "./worktree-manager.js";

export class RunService {
  constructor(
    private readonly store: Store,
    private readonly events: EventService,
    private readonly worktrees: WorktreeManager,
    private readonly adapters: Map<string, RuntimeAdapter>
  ) {}

  async listProjects() {
    return this.store.listProjects();
  }

  async createProject(input: CreateProjectInput, actor = "operator") {
    this.worktrees.assertAllowedRepoPath(input.repoPath);
    await this.worktrees.assertGitRepo(input.repoPath);
    const defaultBranch = await this.worktrees.resolveDefaultBranch(input.repoPath, input.defaultBranch ?? null);
    const project = await this.store.createProject({
      name: input.name,
      repoPath: input.repoPath,
      defaultBranch
    });

    await this.store.addAuditLog({
      runId: null,
      actor,
      action: "project.create",
      detail: `Registered project ${project.name} (${project.repoPath})`
    });

    return project;
  }

  async listRuns(projectId?: string) {
    return this.store.listRuns(projectId);
  }

  async getRunDetail(runId: string) {
    const run = await this.store.getRun(runId);
    if (!run) {
      throw new Error(`Run not found: ${runId}`);
    }

    const [project, approvals, artifacts, events] = await Promise.all([
      this.store.getProject(run.projectId),
      this.store.listApprovals(runId),
      this.store.listArtifacts(runId),
      this.store.listEvents(runId)
    ]);

    return {
      run,
      project,
      approvals,
      artifacts,
      events
    };
  }

  async createRun(input: CreateRunInput, actor = "operator") {
    const project = await this.store.getProject(input.projectId);
    if (!project) {
      throw new Error(`Project not found: ${input.projectId}`);
    }

    const runId = newId("run");
    const { worktreePath, baseBranch } = await this.worktrees.createManagedWorktree(project, runId, input.baseBranch);
    const run = await this.store.createRun({
      id: runId,
      projectId: project.id,
      instruction: input.instruction,
      baseBranch,
      backend: input.backend,
      policyProfile: input.policyProfile,
      worktreePath,
      checks: input.runChecks
    });

    const nextRun = await this.store.getRun(run.id);
    if (!nextRun) {
      throw new Error(`Run not found after creation: ${run.id}`);
    }

    await this.store.touchProject(project.id);
    await this.events.publish(nextRun.id, "run.created", {
      title: "Run queued",
      message: `Instruction: ${nextRun.instruction}`
    });
    await this.store.addAuditLog({
      runId: nextRun.id,
      actor,
      action: "run.create",
      detail: `Created run ${nextRun.id}`
    });

    const adapter = this.adapters.get(nextRun.backend);
    if (!adapter) {
      throw new Error(`No runtime adapter registered for backend: ${nextRun.backend}`);
    }

    void adapter.startRun({
      project,
      run: nextRun,
      worktreePath
    });

    return nextRun;
  }

  async handleAction(runId: string, action: RunActionInput, actor = "operator") {
    const run = await this.store.getRun(runId);
    if (!run) {
      throw new Error(`Run not found: ${runId}`);
    }

    const adapter = this.adapters.get(run.backend);
    if (!adapter) {
      throw new Error(`No runtime adapter registered for backend: ${run.backend}`);
    }

    switch (action.type) {
      case "approve_once":
      case "approve_run":
      case "reject": {
        if (!action.requestId) {
          throw new Error("requestId is required for approval actions.");
        }

        const resolution: ApprovalResolution = {
          requestId: action.requestId,
          approved: action.type !== "reject",
          scope: action.type === "approve_run" ? "run" : "once",
          ...(action.note ? { note: action.note } : {})
        };

        await adapter.resolveApproval(runId, resolution);
        await this.store.addAuditLog({
          runId,
          actor,
          action: `run.${action.type}`,
          detail: `Resolved approval ${action.requestId}`
        });
        return this.getRunDetail(runId);
      }

      case "stop": {
        await adapter.stopRun(runId);
        await this.store.addAuditLog({
          runId,
          actor,
          action: "run.stop",
          detail: `Stopped run ${runId}`
        });
        return this.getRunDetail(runId);
      }

      case "retry": {
        await this.store.addAuditLog({
          runId,
          actor,
          action: "run.retry",
          detail: `Retry requested for run ${runId}`
        });
        const retriedRun = await this.createRun({
          projectId: run.projectId,
          instruction: run.instruction,
          baseBranch: run.baseBranch ?? undefined,
          policyProfile: run.policyProfile,
          runChecks: run.checks,
          backend: run.backend
        }, actor);

        return {
          retriedRunId: retriedRun.id
        };
      }

      case "commit": {
        if (!run.worktreePath) {
          throw new Error("Run does not have a worktree.");
        }

        const branchName = run.branchName ?? `codex/${run.id}`;
        await this.worktrees.createBranchAndCommit(run.worktreePath, branchName, action.note?.trim() || `codex: ${run.instruction}`);
        await this.store.updateRun(run.id, { branchName });
        await this.store.addAuditLog({
          runId,
          actor,
          action: "run.commit",
          detail: `Committed changes on ${branchName}`
        });

        return this.getRunDetail(runId);
      }

      default:
        throw new Error(`Unsupported action: ${(action as RunActionInput).type}`);
    }
  }

  async getArtifact(runId: string, kind: Parameters<Store["getArtifact"]>[1]) {
    return this.store.getArtifact(runId, kind);
  }
}

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import type { ApprovalResolution, RuntimeAdapter, RuntimeRunContext, RunEvent } from "@codex-remote/shared";
import { afterEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { loadConfig } from "../src/lib/config.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("bridge app", () => {
  it("creates projects, runs, approvals, retries, and artifacts through the API", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-remote-app-"));
    tempDirs.push(root);
    const repoPath = path.join(root, "repo");
    createGitRepo(repoPath);

    const config = loadConfig(root);
    config.stateDir = path.join(root, "state");
    config.databasePath = path.join(config.stateDir, "bridge.db");
    config.worktreeRoot = path.join(config.stateDir, "worktrees");
    config.repoAllowlist = [root];
    config.sessionToken = "";

    const { app, services } = await createApp({
      config,
      adapterFactory({ store, events }) {
        const adapter = new MockRuntimeAdapter(store, events);
        return new Map<string, RuntimeAdapter>([[adapter.backend, adapter]]);
      }
    });

    const createProjectResponse = await app.inject({
      method: "POST",
      url: "/api/projects",
      payload: {
        name: "demo",
        repoPath
      }
    });
    expect(createProjectResponse.statusCode).toBe(201);
    const projectId = createProjectResponse.json().project.id as string;

    const createRunResponse = await app.inject({
      method: "POST",
      url: "/api/runs",
      payload: {
        projectId,
        instruction: "Create a file after approval",
        policyProfile: "operator",
        runChecks: {
          build: false,
          test: true
        },
        backend: "responses_local"
      }
    });
    expect(createRunResponse.statusCode).toBe(201);
    const runId = createRunResponse.json().run.id as string;

    await waitFor(async () => {
      const detail = await services.runService.getRunDetail(runId);
      expect(detail.approvals.some((approval) => approval.status === "pending")).toBe(true);
    });

    const detailBeforeApproval = await services.runService.getRunDetail(runId);
    const requestId = detailBeforeApproval.approvals[0]?.id;
    expect(requestId).toBeTruthy();

    const approveResponse = await app.inject({
      method: "POST",
      url: `/api/runs/${runId}/actions`,
      payload: {
        type: "approve_once",
        requestId
      }
    });
    expect(approveResponse.statusCode).toBe(200);

    await waitFor(async () => {
      const detail = await services.runService.getRunDetail(runId);
      expect(detail.run.status).toBe("done");
      expect(detail.artifacts.some((artifact) => artifact.kind === "summary")).toBe(true);
    });

    const summaryResponse = await app.inject({
      method: "GET",
      url: `/api/runs/${runId}/artifacts/summary`
    });
    expect(summaryResponse.statusCode).toBe(200);
    expect(summaryResponse.json().artifact.content).toContain("Mock run complete");

    const retryResponse = await app.inject({
      method: "POST",
      url: `/api/runs/${runId}/actions`,
      payload: {
        type: "retry"
      }
    });
    expect(retryResponse.statusCode).toBe(200);
    expect(retryResponse.json().retriedRunId).not.toBe(runId);

    const stopRunResponse = await app.inject({
      method: "POST",
      url: "/api/runs",
      payload: {
        projectId,
        instruction: "Stop me",
        policyProfile: "operator",
        runChecks: {
          build: false,
          test: false
        },
        backend: "responses_local"
      }
    });
    const stoppableRunId = stopRunResponse.json().run.id as string;

    const stopResponse = await app.inject({
      method: "POST",
      url: `/api/runs/${stoppableRunId}/actions`,
      payload: {
        type: "stop"
      }
    });
    expect(stopResponse.statusCode).toBe(200);

    await waitFor(async () => {
      const detail = await services.runService.getRunDetail(stoppableRunId);
      expect(detail.run.status).toBe("stopped");
    });

    await app.close();
  });
});

class MockRuntimeAdapter implements RuntimeAdapter {
  readonly backend = "responses_local" as const;

  constructor(
    private readonly store: any,
    private readonly events: any
  ) {}

  async startRun(context: RuntimeRunContext): Promise<void> {
    await this.store.updateRun(context.run.id, {
      status: "waiting_approval",
      startedAt: new Date().toISOString()
    });
    await this.events.publish(context.run.id, "run.started", {
      title: "Mock run",
      message: "Mock adapter started."
    });
    const approval = await this.store.createApproval({
      runId: context.run.id,
      kind: "write_command",
      command: "touch demo.txt"
    });
    await this.events.publish(context.run.id, "approval.requested", {
      title: "write_command",
      message: "Mock approval requested.",
      data: {
        requestId: approval.id
      }
    });
  }

  streamRun(runId: string): AsyncIterable<RunEvent> {
    return this.events.stream(runId);
  }

  async resolveApproval(runId: string, resolution: ApprovalResolution): Promise<void> {
    await this.store.resolveApproval({
      requestId: resolution.requestId,
      approved: resolution.approved,
      scope: resolution.scope,
      ...(resolution.note ? { note: resolution.note } : {})
    });
    await this.events.publish(runId, "approval.resolved", {
      title: "write_command",
      message: resolution.approved ? "Approved" : "Rejected"
    });

    const run = await this.store.getRun(runId);
    if (!run?.worktreePath) {
      throw new Error("Missing worktree path");
    }

    if (!resolution.approved) {
      await this.store.updateRun(runId, {
        status: "failed",
        finishedAt: new Date().toISOString(),
        finalSummary: "Mock run rejected"
      });
      await this.events.publish(runId, "run.failed", {
        title: "Rejected",
        message: "Mock run rejected."
      });
      return;
    }

    fs.writeFileSync(path.join(run.worktreePath, "demo.txt"), "mock change\n");
    await this.events.publish(runId, "file.changed", {
      title: "demo.txt",
      message: "Mock adapter wrote a file."
    });
    await this.store.updateRun(runId, {
      status: "done",
      finishedAt: new Date().toISOString(),
      finalSummary: "Mock run complete"
    });
    await this.events.putArtifact(runId, "summary", "Mock run complete");
    await this.events.putArtifact(runId, "diff", "diff --git a/demo.txt b/demo.txt");
    await this.events.putArtifact(runId, "status", "?? demo.txt");
    await this.events.putArtifact(runId, "tests", "mock tests passed");
    await this.events.publish(runId, "run.completed", {
      title: "Done",
      message: "Mock run complete"
    });
  }

  async stopRun(runId: string): Promise<void> {
    await this.store.updateRun(runId, {
      status: "stopped",
      finishedAt: new Date().toISOString()
    });
    await this.events.publish(runId, "run.stopped", {
      title: "Stopped",
      message: "Mock run stopped"
    });
  }

  async retryRun(context: RuntimeRunContext): Promise<void> {
    await this.startRun(context);
  }

  async collectArtifacts(): Promise<Partial<Record<"summary" | "diff" | "status" | "commands" | "tests" | "error", string>>> {
    return {};
  }
}

function createGitRepo(repoPath: string) {
  fs.mkdirSync(repoPath, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "Codex Remote"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "codex@example.com"], { cwd: repoPath });
  fs.writeFileSync(path.join(repoPath, "README.md"), "# Demo\n");
  execFileSync("git", ["add", "README.md"], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoPath });
}

async function waitFor(assertion: () => Promise<void>, timeoutMs = 5000): Promise<void> {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    try {
      await assertion();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  await assertion();
}


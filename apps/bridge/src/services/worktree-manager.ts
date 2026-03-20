import fs from "node:fs";
import path from "node:path";

import type { Project } from "@codex-remote/shared";

import { runProcess } from "../lib/shell.js";

export class WorktreeManager {
  constructor(
    private readonly worktreeRoot: string,
    private readonly allowedRoots: string[]
  ) {}

  assertAllowedRepoPath(repoPath: string): void {
    const realPath = fs.realpathSync(repoPath);
    if (!this.allowedRoots.length) {
      return;
    }

    const allowed = this.allowedRoots.some((root) => realPath.startsWith(fs.realpathSync(root)));
    if (!allowed) {
      throw new Error(`Repository path is not allowlisted: ${repoPath}`);
    }
  }

  async assertGitRepo(repoPath: string): Promise<void> {
    const result = await runProcess("git", ["-C", repoPath, "rev-parse", "--show-toplevel"]);
    if (result.exitCode !== 0) {
      throw new Error(`Not a git repository: ${repoPath}`);
    }
  }

  async resolveDefaultBranch(repoPath: string, preferred?: string | null): Promise<string> {
    if (preferred) {
      return preferred;
    }

    const remoteHead = await runProcess("git", ["-C", repoPath, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
    if (remoteHead.exitCode === 0) {
      return remoteHead.stdout.trim().replace(/^origin\//, "");
    }

    const current = await runProcess("git", ["-C", repoPath, "branch", "--show-current"]);
    if (current.exitCode === 0 && current.stdout.trim()) {
      return current.stdout.trim();
    }

    return "main";
  }

  async createManagedWorktree(project: Project, runId: string, baseBranch?: string | null): Promise<{ worktreePath: string; baseBranch: string }> {
    this.assertAllowedRepoPath(project.repoPath);
    await this.assertGitRepo(project.repoPath);

    const resolvedBranch = await this.resolveDefaultBranch(project.repoPath, baseBranch ?? project.defaultBranch);
    const checkoutRef = await this.resolveCheckoutRef(project.repoPath, resolvedBranch);
    const worktreePath = buildWorktreePath(this.worktreeRoot, project.id, runId);

    fs.mkdirSync(path.dirname(worktreePath), { recursive: true });
    if (fs.existsSync(worktreePath)) {
      fs.rmSync(worktreePath, { recursive: true, force: true });
    }

    const result = await runProcess("git", ["-C", project.repoPath, "worktree", "add", "--detach", worktreePath, checkoutRef]);
    if (result.exitCode !== 0) {
      throw new Error(result.stderr || result.stdout || "Failed to create git worktree");
    }

    return {
      worktreePath,
      baseBranch: resolvedBranch
    };
  }

  async listChangedFiles(worktreePath: string): Promise<Map<string, string>> {
    const result = await runProcess("git", ["-C", worktreePath, "status", "--short"]);
    const map = new Map<string, string>();

    if (result.exitCode !== 0) {
      return map;
    }

    for (const line of result.stdout.split("\n")) {
      if (!line.trim()) {
        continue;
      }

      const status = line.slice(0, 2).trim() || "M";
      const filePath = line.slice(3).trim();
      map.set(filePath, status);
    }

    return map;
  }

  async createBranchAndCommit(worktreePath: string, branchName: string, message: string): Promise<void> {
    const branchResult = await runProcess("git", ["-C", worktreePath, "switch", "-c", branchName]);
    if (branchResult.exitCode !== 0 && !branchResult.stderr.includes("already exists")) {
      throw new Error(branchResult.stderr || branchResult.stdout || "Failed to create branch");
    }

    if (branchResult.exitCode !== 0) {
      const switchResult = await runProcess("git", ["-C", worktreePath, "switch", branchName]);
      if (switchResult.exitCode !== 0) {
        throw new Error(switchResult.stderr || switchResult.stdout || "Failed to switch branch");
      }
    }

    const addResult = await runProcess("git", ["-C", worktreePath, "add", "-A"]);
    if (addResult.exitCode !== 0) {
      throw new Error(addResult.stderr || addResult.stdout || "Failed to stage changes");
    }

    const commitResult = await runProcess("git", ["-C", worktreePath, "commit", "-m", message]);
    if (commitResult.exitCode !== 0) {
      throw new Error(commitResult.stderr || commitResult.stdout || "Failed to create commit");
    }
  }

  private async resolveCheckoutRef(repoPath: string, branch: string): Promise<string> {
    const local = await runProcess("git", ["-C", repoPath, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
    if (local.exitCode === 0) {
      return branch;
    }

    const remote = await runProcess("git", ["-C", repoPath, "show-ref", "--verify", "--quiet", `refs/remotes/origin/${branch}`]);
    if (remote.exitCode === 0) {
      return `origin/${branch}`;
    }

    const rev = await runProcess("git", ["-C", repoPath, "rev-parse", "--verify", branch]);
    if (rev.exitCode === 0) {
      return branch;
    }

    throw new Error(`Unable to resolve branch or revision: ${branch}`);
  }
}

export function buildWorktreePath(root: string, projectId: string, runId: string): string {
  return path.join(root, projectId, runId);
}


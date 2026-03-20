import fs from "node:fs";

import { runProcess } from "../lib/shell.js";

export class ProjectAccessService {
  constructor(private readonly allowedRoots: string[]) {}

  assertAllowedCwd(cwd: string): void {
    const realPath = fs.realpathSync(cwd);
    if (!this.allowedRoots.length) {
      return;
    }

    const allowed = this.allowedRoots.some((root) => realPath.startsWith(fs.realpathSync(root)));
    if (!allowed) {
      throw new Error(`Project path is not allowlisted: ${cwd}`);
    }
  }

  async assertGitRepo(cwd: string): Promise<void> {
    const result = await runProcess("git", ["-C", cwd, "rev-parse", "--show-toplevel"]);
    if (result.exitCode !== 0) {
      throw new Error(`Not a git repository: ${cwd}`);
    }
  }

  async resolveDefaultBranch(cwd: string, preferred?: string | null): Promise<string> {
    if (preferred) {
      return preferred;
    }

    const remoteHead = await runProcess("git", ["-C", cwd, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
    if (remoteHead.exitCode === 0) {
      return remoteHead.stdout.trim().replace(/^origin\//, "");
    }

    const current = await runProcess("git", ["-C", cwd, "branch", "--show-current"]);
    if (current.exitCode === 0 && current.stdout.trim()) {
      return current.stdout.trim();
    }

    return "main";
  }
}

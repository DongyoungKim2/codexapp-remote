import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { WorktreeManager, buildWorktreePath } from "../src/services/worktree-manager.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("WorktreeManager", () => {
  it("builds stable worktree paths", () => {
    expect(buildWorktreePath("/state/worktrees", "project_1", "run_1")).toBe(
      path.join("/state/worktrees", "project_1", "run_1")
    );
  });

  it("enforces repo allowlists", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-remote-"));
    tempDirs.push(root);
    const allowed = path.join(root, "allowed");
    const blocked = path.join(root, "blocked");
    fs.mkdirSync(allowed, { recursive: true });
    fs.mkdirSync(blocked, { recursive: true });

    const manager = new WorktreeManager(path.join(root, "state"), [allowed]);

    expect(() => manager.assertAllowedRepoPath(allowed)).not.toThrow();
    expect(() => manager.assertAllowedRepoPath(blocked)).toThrow(/allowlisted/i);
  });
});


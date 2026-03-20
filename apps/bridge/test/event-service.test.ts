import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createDatabase } from "../src/db/client.js";
import { EventBus } from "../src/services/event-bus.js";
import { EventService } from "../src/services/event-service.js";
import { Store } from "../src/services/store.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("EventService", () => {
  it("replays events in sequence order after a checkpoint", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-remote-events-"));
    tempDirs.push(root);
    const { db } = createDatabase(path.join(root, "bridge.db"));
    const store = new Store(db);
    const events = new EventService(store, new EventBus());

    const project = await store.createProject({
      name: "demo",
      repoPath: root,
      defaultBranch: "main"
    });
    const run = await store.createRun({
      id: "run_test",
      projectId: project.id,
      instruction: "demo",
      baseBranch: "main",
      backend: "responses_local",
      policyProfile: "operator",
      worktreePath: path.join(root, "worktree"),
      checks: {
        build: false,
        test: false
      }
    });

    await events.publish(run.id, "run.created", { message: "1" });
    await events.publish(run.id, "run.started", { message: "2" });
    await events.publish(run.id, "plan.updated", { message: "3" });

    const replay = await events.list(run.id, 1);
    expect(replay.map((event) => event.sequence)).toEqual([2, 3]);
    expect(replay.map((event) => event.message)).toEqual(["2", "3"]);
  });
});


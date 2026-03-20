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
  it("replays thread events in sequence order after a checkpoint", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "codex-remote-events-"));
    tempDirs.push(root);
    const { db } = createDatabase(path.join(root, "bridge.db"));
    const store = new Store(db);
    const events = new EventService(store, new EventBus());

    const project = await store.createProject({
      name: "demo",
      cwd: root,
      defaultBranch: "main"
    });
    const thread = await store.createThread({
      id: "thread_test",
      projectId: project.id,
      cwd: root,
      name: null,
      preview: "hello",
      status: "idle",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });

    await events.publish(thread.id, "thread.created", { message: "1" });
    await events.publish(thread.id, "turn.started", { message: "2" });
    await events.publish(thread.id, "message.delta", { message: "3" });

    const replay = await events.list(thread.id, 1);
    expect(replay.map((event) => event.sequence)).toEqual([2, 3]);
    expect(replay.map((event) => event.message)).toEqual(["2", "3"]);
  });
});

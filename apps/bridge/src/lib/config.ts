import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { ensureAbsolutePath } from "./utils.js";

const configSchema = z.object({
  host: z.string().default("0.0.0.0"),
  port: z.coerce.number().int().positive().default(8787),
  stateDir: z.string().default("./state"),
  sessionToken: z.string().default(""),
  repoAllowlist: z.array(z.string()).default([]),
  openAiModel: z.string().default("gpt-5.4"),
  openAiApiKey: z.string().optional()
});

export type AppConfig = z.infer<typeof configSchema> & {
  rootDir: string;
  databasePath: string;
  worktreeRoot: string;
};

export function loadConfig(rootDir = process.cwd()): AppConfig {
  const raw = configSchema.parse({
    host: process.env.CODEX_REMOTE_BRIDGE_HOST,
    port: process.env.CODEX_REMOTE_BRIDGE_PORT,
    stateDir: process.env.CODEX_REMOTE_STATE_DIR,
    sessionToken: process.env.CODEX_REMOTE_SESSION_TOKEN,
    repoAllowlist: (process.env.CODEX_REMOTE_REPO_ALLOWLIST ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
    openAiModel: process.env.CODEX_REMOTE_OPENAI_MODEL,
    openAiApiKey: process.env.OPENAI_API_KEY
  });

  const stateDir = ensureAbsolutePath(rootDir, raw.stateDir);
  const databasePath = path.join(stateDir, "bridge.db");
  const worktreeRoot = path.join(stateDir, "worktrees");
  const repoAllowlist = raw.repoAllowlist.map((value) => ensureAbsolutePath(rootDir, value));

  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(worktreeRoot, { recursive: true });

  return {
    ...raw,
    rootDir,
    stateDir,
    databasePath,
    worktreeRoot,
    repoAllowlist
  };
}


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
  appServerTransport: z.enum(["spawn-stdio", "websocket"]).default("spawn-stdio"),
  appServerUrl: z.string().nullable().default(null),
  codexBinaryPath: z.string().default("codex"),
  codexAppServerArgs: z.array(z.string()).default(["app-server"]),
  appClientName: z.string().default("codex-remote-web"),
  appClientTitle: z.string().default("Codex Remote Web"),
  appClientVersion: z.string().default("0.1.0")
});

export type AppConfig = z.infer<typeof configSchema> & {
  rootDir: string;
  databasePath: string;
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
    appServerTransport: process.env.CODEX_REMOTE_APP_SERVER_TRANSPORT,
    appServerUrl: process.env.CODEX_REMOTE_APP_SERVER_URL,
    codexBinaryPath: process.env.CODEX_REMOTE_CODEX_BINARY,
    codexAppServerArgs: (process.env.CODEX_REMOTE_APP_SERVER_ARGS ?? "app-server")
      .split(" ")
      .map((value) => value.trim())
      .filter(Boolean),
    appClientName: process.env.CODEX_REMOTE_CLIENT_NAME,
    appClientTitle: process.env.CODEX_REMOTE_CLIENT_TITLE,
    appClientVersion: process.env.CODEX_REMOTE_CLIENT_VERSION
  });

  const stateDir = ensureAbsolutePath(rootDir, raw.stateDir);
  const databasePath = path.join(stateDir, "bridge.db");
  const repoAllowlist = raw.repoAllowlist.map((value) => ensureAbsolutePath(rootDir, value));
  const codexBinaryPath = path.isAbsolute(raw.codexBinaryPath)
    ? raw.codexBinaryPath
    : raw.codexBinaryPath;
  const appServerUrl = raw.appServerUrl?.trim() ? raw.appServerUrl.trim() : null;

  if (raw.appServerTransport === "websocket") {
    if (!appServerUrl) {
      throw new Error("CODEX_REMOTE_APP_SERVER_URL is required when CODEX_REMOTE_APP_SERVER_TRANSPORT=websocket");
    }

    const protocol = new URL(appServerUrl).protocol;
    if (protocol !== "ws:" && protocol !== "wss:") {
      throw new Error("CODEX_REMOTE_APP_SERVER_URL must use ws:// or wss://");
    }
  }

  fs.mkdirSync(stateDir, { recursive: true });

  return {
    ...raw,
    rootDir,
    stateDir,
    databasePath,
    repoAllowlist,
    appServerUrl,
    codexBinaryPath
  };
}

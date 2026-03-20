import fs from "node:fs";
import path from "node:path";

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";

import {
  approvalPromptsTable,
  projectsTable,
  threadAuditLogsTable,
  threadEventsTable,
  threadsTable
} from "./schema.js";

export function createDatabase(databasePath: string) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const connection = new Database(databasePath);
  connection.pragma("journal_mode = WAL");
  connection.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'registered',
      repo_path TEXT NOT NULL UNIQUE,
      default_branch TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_run_at TEXT
    );

    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      cwd TEXT NOT NULL,
      name TEXT,
      preview TEXT NOT NULL,
      status TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0,
      active_turn_id TEXT,
      last_turn_id TEXT,
      last_turn_status TEXT,
      last_message_at TEXT,
      source_tag TEXT NOT NULL DEFAULT 'web',
      last_event_sequence INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS thread_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      type TEXT NOT NULL,
      title TEXT,
      message TEXT,
      data TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      UNIQUE(thread_id, sequence)
    );

    CREATE TABLE IF NOT EXISTS approval_prompts (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      turn_id TEXT,
      item_id TEXT,
      approval_id TEXT,
      kind TEXT NOT NULL,
      request_method TEXT NOT NULL,
      status TEXT NOT NULL,
      reason TEXT,
      command TEXT,
      scope TEXT,
      available_scopes TEXT NOT NULL DEFAULT '[]',
      note TEXT,
      raw_params TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS thread_audit_logs (
      id TEXT PRIMARY KEY,
      thread_id TEXT,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  ensureColumn(connection, "projects", "kind", "TEXT NOT NULL DEFAULT 'registered'");

  const db = drizzle(connection, {
    schema: {
      projectsTable,
      threadsTable,
      threadEventsTable,
      approvalPromptsTable,
      threadAuditLogsTable
    }
  });

  return { connection, db };
}

function ensureColumn(connection: Database.Database, tableName: string, columnName: string, definition: string) {
  const columns = connection.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  if (columns.some((column) => column.name === columnName)) {
    return;
  }

  connection.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
}

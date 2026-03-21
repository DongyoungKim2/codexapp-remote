"use client";

import type {
  AppServerConnectionState,
  ProjectTarget,
  ThreadSummary
} from "@codex-remote/shared";

import { useEffect, useRef, useState } from "react";

import { listThreads } from "../lib/api";
import { formatTimestamp } from "../lib/time";

type ProjectThreadsClientProps = {
  project: ProjectTarget;
  initialThreads: ThreadSummary[];
  initialConnection: AppServerConnectionState;
};

export function ProjectThreadsClient({
  project,
  initialThreads,
  initialConnection
}: ProjectThreadsClientProps) {
  const [threads, setThreads] = useState(initialThreads);
  const [connection, setConnection] = useState(initialConnection);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const refreshRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    setThreads(initialThreads);
    setConnection(initialConnection);
    setLastSyncedAt(new Date().toISOString());
  }, [initialThreads, initialConnection]);

  refreshRef.current = async () => {
    try {
      const payload = await listThreads(project.id);
      setThreads(payload.threads);
      setConnection(payload.connection);
      setLastSyncedAt(new Date().toISOString());
      setSyncError(null);
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : "Automatic sync failed");
    }
  };

  useEffect(() => {
    const interval = window.setInterval(() => {
      void refreshRef.current();
    }, 12000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshRef.current();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  const orderedThreads = [...threads].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));

  return (
    <div className="stack-lg">
      <section className="page-header">
        <div className="meta-row">
          <a className="button subtle" href="/">
            Projects
          </a>
          {project.kind === "registered" ? (
            <a className="button primary" href={`/threads/new?projectId=${project.id}`}>
              New thread
            </a>
          ) : null}
        </div>
        <div className="stack-xs">
          <p className="eyebrow">{project.kind === "registered" ? "Project" : "Imported workspace"}</p>
          <h1 className="page-title">{project.name}</h1>
          <p className="path-text">{project.cwd}</p>
          {lastSyncedAt ? <p className="muted-text">Updated {formatTimestamp(lastSyncedAt)}</p> : null}
        </div>
        <div className="meta-row">
          <span className={`pill connection ${connection.status}`}>{connection.status}</span>
          <span className="pill subtle-pill">{orderedThreads.length} threads</span>
        </div>
      </section>

      {connection.lastError ? <p className="inline-error">{connection.lastError}</p> : null}
      {syncError ? <p className="inline-error">{syncError}</p> : null}

      {orderedThreads.length ? (
        <section className="thread-list">
          {orderedThreads.map((thread) => (
            <a key={thread.id} className="thread-card minimal-thread-card" href={`/threads/${thread.id}`}>
              <div className="meta-row">
                <span className={`pill ${thread.status}`}>{thread.status}</span>
                <span className="muted-text">{formatTimestamp(thread.updatedAt)}</span>
              </div>
              <strong>{thread.name ?? thread.preview ?? "Untitled thread"}</strong>
              <p className="card-copy">{thread.preview || "Open the thread to continue the conversation."}</p>
              <div className="meta-row">
                <span>{thread.origin === "web" ? "Started here" : "Imported"}</span>
                <span>{thread.lastTurnStatus ?? "idle"}</span>
              </div>
            </a>
          ))}
        </section>
      ) : (
        <section className="section-card">
          <p className="empty-state">
            {project.kind === "registered"
              ? "No saved threads yet. Start the first thread from this project."
              : "No saved imported threads are available for this workspace right now."}
          </p>
        </section>
      )}
    </div>
  );
}

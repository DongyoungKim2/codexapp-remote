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
      <section className="page-header simple-header">
        {project.kind === "registered" ? (
          <div className="thread-list-header-actions">
            <a className="button primary wide-button" href={`/threads/new?projectId=${project.id}`}>
              New thread
            </a>
          </div>
        ) : null}
        <div className="stack-xs">
          <div className="project-header-title">
            <a className="button subtle circle-back" aria-label="Back to home" href="/">
              <span className="back-icon" aria-hidden="true">
                ←
              </span>
            </a>
            <div className="stack-xs">
              <h1 className="page-title">{project.name}</h1>
              <p className="muted-text">
                {orderedThreads.length} threads
                {lastSyncedAt ? ` · Updated ${formatTimestamp(lastSyncedAt)}` : ""}
              </p>
            </div>
          </div>
        </div>
      </section>

      {connection.lastError ? <p className="inline-error">{connection.lastError}</p> : null}
      {syncError ? <p className="inline-error">{syncError}</p> : null}

      {orderedThreads.length ? (
        <section className="thread-list">
          {orderedThreads.map((thread) => (
            <a key={thread.id} className="thread-card thread-row" href={`/threads/${thread.id}`}>
              <div className="meta-row thread-row-meta">
                <strong>{thread.name ?? thread.preview ?? "Untitled thread"}</strong>
                <span className="muted-text">{formatTimestamp(thread.updatedAt)}</span>
              </div>
              <p className="card-copy">{thread.preview || "Open the thread to continue the conversation."}</p>
            </a>
          ))}
        </section>
      ) : (
        <section className="section-card section-card-soft">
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

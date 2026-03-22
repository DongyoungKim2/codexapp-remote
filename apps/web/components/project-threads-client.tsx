"use client";

import type {
  ApprovalPolicy,
  AppServerConnectionState,
  ProjectTarget,
  SandboxMode,
  ThreadSummary
} from "@codex-remote/shared";

import { startTransition, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { createProject, createThread, listThreads } from "../lib/api";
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
  const router = useRouter();
  const [threads, setThreads] = useState(initialThreads);
  const [connection, setConnection] = useState(initialConnection);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isCreatingThread, setIsCreatingThread] = useState(false);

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

  const handleCreateThread = () => {
    if (isCreatingThread) {
      return;
    }

    setIsCreatingThread(true);
    setSyncError(null);

    startTransition(async () => {
      try {
        const activeProject = project.kind === "registered"
          ? project
          : await createProject({
              name: project.name,
              cwd: project.cwd,
              defaultBranch: project.defaultBranch ?? undefined
            });
        const thread = await createThread({
          projectId: activeProject.id,
          input: "Start a new chat in this project.",
          approvalPolicy: "on-request" satisfies ApprovalPolicy,
          sandboxMode: "workspace-write" satisfies SandboxMode
        });
        router.push(`/threads/${thread.id}`);
      } catch (error) {
        setSyncError(error instanceof Error ? error.message : "Failed to create thread");
        setIsCreatingThread(false);
      }
    });
  };

  return (
    <div className="stack-lg">
      <section className="page-header simple-header sticky-page-header">
        <div className="project-header-shell">
          <div className="project-header-title">
            <a className="button subtle circle-back" aria-label="Back to home" href="/">
              <span className="back-icon" aria-hidden="true">
                ←
              </span>
            </a>
            <div className="project-header-copy">
              <h1 className="page-title">{project.name}</h1>
              <p className="muted-text">
                {orderedThreads.length} threads
                {lastSyncedAt ? ` · Updated ${formatTimestamp(lastSyncedAt)}` : ""}
              </p>
              <button
                className="button subtle project-new-thread-button"
                type="button"
                disabled={isCreatingThread}
                onClick={handleCreateThread}
              >
                {isCreatingThread ? "Starting..." : "New thead"}
              </button>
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

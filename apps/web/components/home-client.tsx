"use client";

import type {
  AppServerConnectionState,
  ProjectTarget,
  ThreadSummary
} from "@codex-remote/shared";

import { startTransition, useEffect, useRef, useState } from "react";

import { ProjectForm } from "./project-form";
import { listProjects, listThreads } from "../lib/api";
import { formatTimestamp } from "../lib/time";

type HomeClientProps = {
  projects: ProjectTarget[];
  threads: ThreadSummary[];
  connection: AppServerConnectionState;
};

type FilterMode = "all" | "registered" | "discovered";

const FILTERS: Array<{
  id: FilterMode;
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "registered", label: "Registered" },
  { id: "discovered", label: "Discovered" }
];

export function HomeClient({ projects, threads, connection }: HomeClientProps) {
  const [projectList, setProjectList] = useState(projects);
  const [threadList, setThreadList] = useState(threads);
  const [connectionState, setConnectionState] = useState(connection);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  useEffect(() => {
    setProjectList(projects);
    setThreadList(threads);
    setConnectionState(connection);
  }, [projects, threads, connection]);

  useEffect(() => {
    setLastSyncedAt(new Date().toISOString());
  }, []);

  const refreshSnapshotsRef = useRef<(mode: "manual" | "background") => Promise<void>>(async () => {});

  refreshSnapshotsRef.current = async (mode: "manual" | "background") => {
    if (mode === "manual") {
      setSyncing(true);
      setSyncError(null);
    }

    try {
      const [nextProjects, nextThreadList] = await Promise.all([
        listProjects(),
        listThreads()
      ]);
      setProjectList(nextProjects);
      setThreadList(nextThreadList.threads);
      setConnectionState(nextThreadList.connection);
      setLastSyncedAt(new Date().toISOString());
      if (mode === "background") {
        setSyncError(null);
      }
    } catch (error) {
      if (mode === "manual") {
        setSyncError(error instanceof Error ? error.message : "Failed to sync threads");
      }
    } finally {
      if (mode === "manual") {
        setSyncing(false);
      }
    }
  };

  useEffect(() => {
    const interval = window.setInterval(() => {
      void refreshSnapshotsRef.current("background");
    }, 15000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshSnapshotsRef.current("background");
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  const projectMap = new Map(projectList.map((project) => [project.id, project]));
  const registeredProjects = projectList.filter((project) => project.kind === "registered");
  const discoveredProjects = projectList.filter((project) => project.kind === "discovered");
  const connectionTarget = connectionState.transport === "websocket"
    ? connectionState.endpoint ?? "Desktop websocket"
    : connectionState.binaryPath;
  const filteredThreads = threadList.filter((thread) => {
    if (filter === "all") {
      return true;
    }

    const project = projectMap.get(thread.projectId);
      return project?.kind === filter;
  });

  return (
    <div className="stack-lg">
      <section className="status-strip">
        <div className="status-copy">
          <p className="eyebrow">Connection</p>
          <strong>Codex app-server</strong>
          <span className="muted-text">{connectionTarget}</span>
        </div>
        <div className="stack-xs align-end">
          <div className="meta-row">
            <span className={`pill connection ${connectionState.status}`}>{connectionState.status}</span>
            <span className="pill subtle-pill">{connectionState.transport}</span>
            <span className="pill">{threadList.length} threads</span>
          </div>
          <div className="meta-row">
            <span className="muted-text">{lastSyncedAt ? `Synced ${formatTimestamp(lastSyncedAt)}` : "Waiting for first sync"}</span>
            <button
              className="button subtle"
              type="button"
              disabled={syncing}
              onClick={() => {
                startTransition(() => {
                  void refreshSnapshotsRef.current("manual");
                });
              }}
            >
              {syncing ? "Syncing..." : "Sync now"}
            </button>
          </div>
        </div>
      </section>

      {connectionState.lastError ? (
        <p className="inline-error">{connectionState.lastError}</p>
      ) : null}

      {syncError ? (
        <p className="inline-error">{syncError}</p>
      ) : null}

      <section className="cta-card">
        <div className="stack">
          <p className="eyebrow">Mobile client</p>
          <h2>Keep working on the same saved threads from your phone.</h2>
          <p className="muted-text">
            This web UI is a separate client that follows persisted Codex threads. Desktop changes show up here on sync, and web messages usually appear in the app after you reopen or refresh that thread there.
          </p>
        </div>
        <a className="button primary wide-button" href="/threads/new">
          New thread
        </a>
      </section>

      <section className="section-card stack">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Threads</p>
            <h2>Recent sessions</h2>
          </div>
          <span className="muted-text">{filteredThreads.length} shown</span>
        </div>

        <div className="chip-row" role="tablist" aria-label="Thread filters">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              className={filter === item.id ? "chip active" : "chip"}
              type="button"
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {filteredThreads.length ? (
          <div className="thread-list">
            {filteredThreads.map((thread) => {
              const project = projectMap.get(thread.projectId);
              return (
                <a key={thread.id} className="thread-card" href={`/threads/${thread.id}`}>
                  <div className="meta-row">
                    <span className={`pill ${thread.status}`}>{thread.status}</span>
                    <span className="pill">{thread.origin === "web" ? "Started here" : "Imported"}</span>
                    <span className="pill subtle-pill">{project?.kind ?? "discovered"}</span>
                  </div>
                  <strong>{thread.name ?? thread.preview ?? "Untitled thread"}</strong>
                  <p className="card-copy">{thread.preview || "Open this thread to see the latest exchange."}</p>
                  <div className="meta-row">
                    <span>{project?.name ?? "Unregistered workspace"}</span>
                    <span>{formatTimestamp(thread.updatedAt)}</span>
                  </div>
                  <p className="path-text">{thread.cwd}</p>
                </a>
              );
            })}
          </div>
        ) : (
          <p className="empty-state">No threads match this filter yet.</p>
        )}
      </section>

      <details className="section-card disclosure-card">
        <summary>
          <div>
            <p className="eyebrow">Projects</p>
            <h2>Workspaces</h2>
          </div>
          <span className="muted-text">{registeredProjects.length} registered</span>
        </summary>

        <div className="stack">
          <div className="stack">
            <strong>Registered</strong>
            {registeredProjects.length ? (
              <div className="project-list">
                {registeredProjects.map((project) => (
                  <div key={project.id} className="project-row">
                    <div className="stack-xs">
                      <strong>{project.name}</strong>
                      <span className="muted-text">{project.cwd}</span>
                    </div>
                    <a className="button subtle" href={`/threads/new?projectId=${project.id}`}>
                      Start
                    </a>
                  </div>
                ))}
              </div>
            ) : (
              <p className="empty-state">No registered workspaces yet.</p>
            )}
          </div>

          {discoveredProjects.length ? (
            <div className="stack">
              <strong>Discovered from existing threads</strong>
              <div className="project-list">
                {discoveredProjects.map((project) => (
                  <div key={project.id} className="project-row">
                    <div className="stack-xs">
                      <strong>{project.name}</strong>
                      <span className="muted-text">{project.cwd}</span>
                    </div>
                    <span className="pill subtle-pill">read & resume</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </details>

      <details className="section-card disclosure-card">
        <summary>
          <div>
            <p className="eyebrow">Register</p>
            <h2>Add a project</h2>
          </div>
          <span className="muted-text">Allow a new workspace</span>
        </summary>
        <div className="stack">
          <p className="muted-text">
            Register a repo when you want to start fresh web-owned threads from that path. Imported desktop threads remain available even when their workspace was only discovered from history.
          </p>
          <div className="divider" />
          <ProjectForm />
        </div>
      </details>

      <div className="sticky-footer-cta">
        <a className="button primary wide-button" href="/threads/new">
          New thread
        </a>
      </div>
    </div>
  );
}

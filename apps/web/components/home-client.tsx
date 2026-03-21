"use client";

import type {
  AppServerConnectionState,
  ProjectTarget,
  ThreadSummary
} from "@codex-remote/shared";

import { useEffect, useRef, useState } from "react";

import { ProjectForm } from "./project-form";
import { listProjects, listThreads } from "../lib/api";
import { formatTimestamp } from "../lib/time";

type HomeClientProps = {
  projects: ProjectTarget[];
  threads: ThreadSummary[];
  connection: AppServerConnectionState;
};

export function HomeClient({ projects, threads, connection }: HomeClientProps) {
  const [projectList, setProjectList] = useState(projects);
  const [threadList, setThreadList] = useState(threads);
  const [connectionState, setConnectionState] = useState(connection);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const refreshRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    setProjectList(projects);
    setThreadList(threads);
    setConnectionState(connection);
    setLastSyncedAt(new Date().toISOString());
  }, [projects, threads, connection]);

  refreshRef.current = async () => {
    try {
      const [nextProjects, nextThreadList] = await Promise.all([
        listProjects(),
        listThreads()
      ]);
      setProjectList(nextProjects);
      setThreadList(nextThreadList.threads);
      setConnectionState(nextThreadList.connection);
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

  const threadsByProject = new Map<string, ThreadSummary[]>();
  for (const thread of threadList) {
    const entries = threadsByProject.get(thread.projectId) ?? [];
    entries.push(thread);
    threadsByProject.set(thread.projectId, entries);
  }

  const orderedProjects = [...projectList].sort((left, right) => {
    const leftThreads = sortThreads(threadsByProject.get(left.id) ?? []);
    const rightThreads = sortThreads(threadsByProject.get(right.id) ?? []);
    const leftUpdatedAt = leftThreads[0]?.updatedAt ?? left.lastThreadAt ?? left.updatedAt;
    const rightUpdatedAt = rightThreads[0]?.updatedAt ?? right.lastThreadAt ?? right.updatedAt;
    return rightUpdatedAt.localeCompare(leftUpdatedAt);
  });

  return (
    <div className="stack-lg">
      <section className="page-header">
        <div className="stack-xs">
          <p className="eyebrow">Projects</p>
          <h1 className="page-title">Codex Remote</h1>
          <p className="muted-text">Open a project, pick a saved thread, and continue chatting.</p>
        </div>
        <div className="meta-row">
          <span className={`pill connection ${connectionState.status}`}>{connectionState.status}</span>
          {lastSyncedAt ? <span className="muted-text">Updated {formatTimestamp(lastSyncedAt)}</span> : null}
        </div>
      </section>

      {connectionState.lastError ? <p className="inline-error">{connectionState.lastError}</p> : null}
      {syncError ? <p className="inline-error">{syncError}</p> : null}

      <section className="project-grid">
        {orderedProjects.map((project) => {
          const projectThreads = sortThreads(threadsByProject.get(project.id) ?? []);
          const latestThread = projectThreads[0] ?? null;

          return (
            <a key={project.id} className="project-card" href={`/projects/${project.id}`}>
              <div className="meta-row">
                <strong>{project.name}</strong>
                <span className="pill subtle-pill">
                  {project.kind === "registered" ? "Project" : "Imported"}
                </span>
              </div>
              <p className="card-copy">
                {latestThread?.preview
                  ?? (project.kind === "registered"
                    ? "Open the project to start a new thread or continue an existing one."
                    : "Imported from saved desktop thread history.")}
              </p>
              <div className="meta-row">
                <span>{projectThreads.length} threads</span>
                <span>{formatTimestamp(latestThread?.updatedAt ?? project.lastThreadAt ?? project.updatedAt)}</span>
              </div>
              <p className="path-text">{project.cwd}</p>
            </a>
          );
        })}
      </section>

      {!orderedProjects.length ? (
        <section className="section-card">
          <p className="empty-state">No projects yet. Register a workspace below to start.</p>
        </section>
      ) : null}

      <details className="section-card disclosure-card">
        <summary>
          <div>
            <p className="eyebrow">Register</p>
            <h2>Add project</h2>
          </div>
          <span className="muted-text">New workspace</span>
        </summary>
        <div className="stack">
          <p className="muted-text">
            Registered workspaces can start fresh threads. Imported workspaces appear automatically when saved threads reference them.
          </p>
          <ProjectForm />
        </div>
      </details>
    </div>
  );
}

function sortThreads(threads: ThreadSummary[]): ThreadSummary[] {
  return [...threads].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

"use client";

import type {
  AppServerConnectionState,
  ProjectTarget,
  ThreadSummary
} from "@codex-remote/shared";

import { useEffect, useRef, useState } from "react";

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
      <section className="page-header simple-header sticky-page-header">
        <p className="eyebrow">Codex Remote</p>
        <h1 className="page-title brand-title">Projects</h1>
        <p className="hero-summary">Open a workspace and keep going.</p>
      </section>

      {connectionState.lastError ? <p className="inline-error">{connectionState.lastError}</p> : null}
      {syncError ? <p className="inline-error">{syncError}</p> : null}
      {!connectionState.lastError && !syncError && lastSyncedAt ? (
        <p className="muted-text minimal-note">Updated {formatTimestamp(lastSyncedAt)}</p>
      ) : null}

      <section className="stack-sm">
        {orderedProjects.map((project) => {
          const projectThreads = sortThreads(threadsByProject.get(project.id) ?? []);
          const latestThread = projectThreads[0] ?? null;

          return (
            <a key={project.id} className="project-row-link" href={`/projects/${project.id}`}>
              <div className="project-row-main">
                <div className="project-title-row">
                  <strong>
                    <span className="project-emoji" aria-hidden="true">{projectEmoji(project.name)}</span>
                    {project.name}
                  </strong>
                </div>
                <p className="card-copy">
                  {latestThread?.preview
                    ?? (project.kind === "registered"
                      ? "Start a new thread or reopen the latest session."
                      : "Imported from saved desktop thread history.")}
                </p>
              </div>
              <div className="project-row-meta">
                <span>{projectThreads.length} threads</span>
                <span>{formatTimestamp(latestThread?.updatedAt ?? project.lastThreadAt ?? project.updatedAt)}</span>
              </div>
            </a>
          );
        })}
      </section>

      {!orderedProjects.length ? (
        <section className="section-card section-card-soft">
          <p className="empty-state">No projects yet. Register a workspace below to start.</p>
        </section>
      ) : null}
    </div>
  );
}

function sortThreads(threads: ThreadSummary[]): ThreadSummary[] {
  return [...threads].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

function projectEmoji(name: string): string {
  const icons = ["💬", "📁", "🧠", "⚙️", "🚀", "📝", "🛠️", "📦"];
  const seed = [...name].reduce((total, char) => total + char.charCodeAt(0), 0);
  return icons[seed % icons.length] ?? "📁";
}

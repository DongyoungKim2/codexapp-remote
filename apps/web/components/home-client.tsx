"use client";

import type {
  AppServerConnectionState,
  ProjectTarget,
  ThreadSummary
} from "@codex-remote/shared";

import { useState } from "react";

import { ProjectForm } from "./project-form";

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
  const [filter, setFilter] = useState<FilterMode>("all");

  const projectMap = new Map(projects.map((project) => [project.id, project]));
  const registeredProjects = projects.filter((project) => project.kind === "registered");
  const discoveredProjects = projects.filter((project) => project.kind === "discovered");
  const filteredThreads = threads.filter((thread) => {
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
          <span className="muted-text">{connection.binaryPath}</span>
        </div>
        <div className="meta-row">
          <span className={`pill connection ${connection.status}`}>{connection.status}</span>
          <span className="pill">{threads.length} threads</span>
        </div>
      </section>

      {connection.lastError ? (
        <p className="inline-error">{connection.lastError}</p>
      ) : null}

      <section className="cta-card">
        <div className="stack">
          <p className="eyebrow">Remote control</p>
          <h2>Open any active Codex thread or start a new one.</h2>
          <p className="muted-text">
            Existing desktop sessions show up here too, and imported threads can continue chatting immediately.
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
                    <span className="pill">{thread.origin === "web" ? "Web" : "Existing"}</span>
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
            Register a repo when you want to start fresh web-owned threads from that path.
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

function formatTimestamp(value: string | null): string {
  if (!value) {
    return "No activity yet";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

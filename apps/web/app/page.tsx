import { ProjectForm } from "../components/project-form";
import { listProjects, listThreads } from "../lib/api";

export default async function HomePage() {
  const [projects, threadList] = await Promise.all([
    listProjects(),
    listThreads()
  ]);

  return (
    <div className="grid">
      <section className="card stack">
        <div>
          <p className="eyebrow">Connection</p>
          <h2>Codex app-server</h2>
        </div>
        <div className="meta">
          <span className={`pill connection ${threadList.connection.status}`}>{threadList.connection.status}</span>
          <span>{threadList.connection.binaryPath}</span>
        </div>
        {threadList.connection.lastError ? <p className="inline-error">{threadList.connection.lastError}</p> : null}
        <p className="empty">
          The bridge keeps a long-lived `codex app-server` process open and this web UI only lists threads created through it.
        </p>
      </section>

      <section className="card stack">
        <div>
          <p className="eyebrow">Projects</p>
          <h2>Allowed workspaces</h2>
        </div>
        {projects.length ? (
          <div className="list">
            {projects.map((project) => (
              <div key={project.id} className="list-item">
                <strong>{project.name}</strong>
                <div className="meta">
                  <span>{project.cwd}</span>
                  <span>{project.defaultBranch ?? "No default branch"}</span>
                </div>
                <a className="button-link" href={`/threads/new?projectId=${project.id}`}>
                  Start thread
                </a>
              </div>
            ))}
          </div>
        ) : (
          <p className="empty">No projects registered yet.</p>
        )}
      </section>

      <section className="card stack">
        <div>
          <p className="eyebrow">Register</p>
          <h2>Add a project</h2>
        </div>
        <ProjectForm />
      </section>

      <section className="card stack">
        <div>
          <p className="eyebrow">Threads</p>
          <h2>Recent web sessions</h2>
        </div>
        {threadList.threads.length ? (
          <div className="list">
            {threadList.threads.map((thread) => (
              <div key={thread.id} className="list-item">
                <div className="meta">
                  <span className={`pill ${thread.status}`}>{thread.status}</span>
                  <span>{thread.projectName ?? "Unknown project"}</span>
                </div>
                <strong>{thread.name ?? thread.preview ?? "Untitled thread"}</strong>
                <p className="empty">{thread.cwd}</p>
                <a className="button-link" href={`/threads/${thread.id}`}>
                  Open thread
                </a>
              </div>
            ))}
          </div>
        ) : (
          <p className="empty">No web-owned threads yet.</p>
        )}
      </section>
    </div>
  );
}

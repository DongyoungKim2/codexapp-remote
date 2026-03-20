import { ProjectForm } from "../components/project-form";
import { listProjects, listRuns } from "../lib/api";

export default async function HomePage() {
  const [projects, runs] = await Promise.all([listProjects(), listRuns()]);

  return (
    <div className="grid">
      <section className="card stack">
        <div>
          <p className="eyebrow">Projects</p>
          <h2>Allowed repositories</h2>
        </div>
        {projects.length ? (
          <div className="list">
            {projects.map((project) => (
              <div key={project.id} className="list-item">
                <strong>{project.name}</strong>
                <div className="meta">
                  <span>{project.repoPath}</span>
                  <span>{project.defaultBranch ?? "No default branch"}</span>
                </div>
                <a className="button-link" href={`/runs/new?projectId=${project.id}`}>
                  Start run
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
          <p className="eyebrow">Runs</p>
          <h2>Recent activity</h2>
        </div>
        {runs.length ? (
          <div className="list">
            {runs.slice(0, 10).map((run) => (
              <div key={run.id} className="list-item">
                <div className="meta">
                  <span className={`pill ${run.status}`}>{run.status}</span>
                  <span>{run.createdAt}</span>
                </div>
                <strong>{run.instruction}</strong>
                <a className="button-link" href={`/runs/${run.id}`}>
                  Open run
                </a>
              </div>
            ))}
          </div>
        ) : (
          <p className="empty">No runs yet.</p>
        )}
      </section>
    </div>
  );
}


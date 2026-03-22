import { ThreadForm } from "../../../components/thread-form";
import { listProjects } from "../../../lib/api";

type NewThreadPageProps = {
  searchParams: Promise<{ projectId?: string }>;
};

export default async function NewThreadPage({ searchParams }: NewThreadPageProps) {
  const [projects, params] = await Promise.all([
    listProjects(),
    searchParams
  ]);
  const registeredProjects = projects.filter((project) => project.kind === "registered");

  return (
    <section className="stack-lg">
      <div className="page-header">
        <a className="button subtle" href={params.projectId ? `/projects/${params.projectId}` : "/"}>
          Back
        </a>
        <div className="stack-xs">
          <p className="eyebrow">New thread</p>
          <h1 className="page-title">Start conversation</h1>
          <p className="muted-text">
            Create a new saved thread from a registered workspace.
          </p>
        </div>
      </div>
      {registeredProjects.length ? (
        <section className="section-card section-card-soft">
          <ThreadForm
            projects={registeredProjects}
            {...(params.projectId ? { initialProjectId: params.projectId } : {})}
          />
        </section>
      ) : (
        <section className="section-card section-card-soft">
          <p className="empty-state">Register a workspace from the home screen before starting a fresh thread.</p>
        </section>
      )}
    </section>
  );
}

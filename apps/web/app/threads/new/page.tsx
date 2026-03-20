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
    <section className="section-card stack-lg">
      <div className="stack">
        <p className="eyebrow">Start</p>
        <h1 className="page-title">Create a new thread</h1>
        <p className="muted-text">
          New web-owned threads can start only from registered workspaces. Existing discovered workspaces still appear on the home screen for read and resume.
        </p>
      </div>
      {registeredProjects.length ? (
        <ThreadForm
          projects={registeredProjects}
          {...(params.projectId ? { initialProjectId: params.projectId } : {})}
        />
      ) : (
        <p className="empty-state">Register a workspace from the home screen before starting a fresh thread.</p>
      )}
    </section>
  );
}

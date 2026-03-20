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

  return (
    <section className="card stack">
      <div>
        <p className="eyebrow">Start</p>
        <h2>Create a web-owned thread</h2>
        <p className="empty">
          This starts a fresh thread on the Mac mini&apos;s local Codex runtime, then opens the live chat view so you can watch deltas and approvals in real time.
        </p>
      </div>
      <ThreadForm
        projects={projects}
        {...(params.projectId ? { initialProjectId: params.projectId } : {})}
      />
    </section>
  );
}

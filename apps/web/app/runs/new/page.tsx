import { RunForm } from "../../../components/run-form";
import { listProjects } from "../../../lib/api";

export default async function NewRunPage() {
  const projects = await listProjects();

  return (
    <section className="card stack">
      <div>
        <p className="eyebrow">Task</p>
        <h2>Create a run</h2>
        <p className="empty">
          Start a new operator run, pick the policy profile, and optionally ask the model to run build or test checks before it finishes.
        </p>
      </div>
      <RunForm projects={projects} />
    </section>
  );
}


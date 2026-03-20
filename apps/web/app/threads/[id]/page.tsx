import { notFound } from "next/navigation";

import { LiveThreadClient } from "../../../components/live-thread-client";
import { getThreadDetail } from "../../../lib/api";

type ThreadPageProps = {
  params: Promise<{ id: string }>;
};

export default async function ThreadPage({ params }: ThreadPageProps) {
  const { id } = await params;

  try {
    const thread = await getThreadDetail(id);

    return (
      <div className="stack">
        <section className="card stack">
          <p className="eyebrow">Project</p>
          <h2>{thread.project?.name ?? "Unknown project"}</h2>
          <div className="meta">
            <span>{thread.project?.cwd ?? thread.cwd}</span>
            <span>{thread.project?.defaultBranch ?? "No default branch"}</span>
          </div>
        </section>
        <LiveThreadClient initialThread={thread} />
      </div>
    );
  } catch {
    notFound();
  }
}

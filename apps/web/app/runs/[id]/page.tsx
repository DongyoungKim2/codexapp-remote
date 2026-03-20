import { notFound } from "next/navigation";

import { LiveRunClient } from "../../../components/live-run-client";
import { getRunDetail } from "../../../lib/api";

type RunPageProps = {
  params: Promise<{ id: string }>;
};

export default async function RunPage({ params }: RunPageProps) {
  const { id } = await params;

  try {
    const detail = await getRunDetail(id);

    return (
      <div className="stack">
        <section className="card stack">
          <p className="eyebrow">Run</p>
          <h2>{detail.project?.name ?? "Unknown project"}</h2>
          <div className="meta">
            <span>{detail.project?.repoPath ?? "Missing project"}</span>
            <span>{detail.run.baseBranch ?? "No base branch"}</span>
          </div>
        </section>
        <LiveRunClient
          initialRun={detail.run}
          initialApprovals={detail.approvals}
          initialArtifacts={detail.artifacts}
          initialEvents={detail.events}
        />
      </div>
    );
  } catch {
    notFound();
  }
}


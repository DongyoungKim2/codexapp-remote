import { notFound } from "next/navigation";

import { getRunDetail } from "../../../../lib/api";

type ReviewPageProps = {
  params: Promise<{ id: string }>;
};

export default async function ReviewPage({ params }: ReviewPageProps) {
  const { id } = await params;

  try {
    const detail = await getRunDetail(id);
    const summary = detail.artifacts.find((artifact) => artifact.kind === "summary");
    const diff = detail.artifacts.find((artifact) => artifact.kind === "diff");
    const status = detail.artifacts.find((artifact) => artifact.kind === "status");
    const tests = detail.artifacts.find((artifact) => artifact.kind === "tests");

    return (
      <div className="grid">
        <section className="card stack">
          <div className="meta">
            <span className={`pill ${detail.run.status}`}>{detail.run.status}</span>
            {detail.run.branchName ? <span className="pill">{detail.run.branchName}</span> : null}
          </div>
          <h2>Summary</h2>
          <div className="artifact">
            <pre>{summary?.content || detail.run.finalSummary || "No summary yet."}</pre>
          </div>
        </section>

        <section className="card stack">
          <h2>Git status</h2>
          <div className="artifact">
            <pre>{status?.content || "No git status artifact yet."}</pre>
          </div>
        </section>

        <section className="card stack">
          <h2>Unified diff</h2>
          <div className="artifact">
            <pre>{diff?.content || "No diff yet."}</pre>
          </div>
        </section>

        <section className="card stack">
          <h2>Checks and test output</h2>
          <div className="artifact">
            <pre>{tests?.content || "No build or test output captured yet."}</pre>
          </div>
        </section>
      </div>
    );
  } catch {
    notFound();
  }
}


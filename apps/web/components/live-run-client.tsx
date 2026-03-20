"use client";

import type { ApprovalRequest, Run, RunArtifact, RunEvent } from "@codex-remote/shared";

import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { eventStreamUrl, sendRunAction } from "../lib/api";

type LiveRunClientProps = {
  initialRun: Run;
  initialApprovals: ApprovalRequest[];
  initialArtifacts: RunArtifact[];
  initialEvents: RunEvent[];
};

export function LiveRunClient({
  initialRun,
  initialApprovals,
  initialArtifacts,
  initialEvents
}: LiveRunClientProps) {
  const router = useRouter();
  const [run, setRun] = useState(initialRun);
  const [approvals, setApprovals] = useState(initialApprovals);
  const [artifacts, setArtifacts] = useState(initialArtifacts);
  const [events, setEvents] = useState(initialEvents);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const pendingApproval = approvals.find((approval) => approval.status === "pending");

  useEffect(() => {
    setRun(initialRun);
    setApprovals(initialApprovals);
    setArtifacts(initialArtifacts);
  }, [initialApprovals, initialArtifacts, initialRun]);

  useEffect(() => {
    const source = new EventSource(eventStreamUrl(run.id));
    source.onmessage = (messageEvent) => {
      const parsed = JSON.parse(messageEvent.data) as RunEvent;
      setEvents((current) => {
        if (current.some((event) => event.sequence === parsed.sequence)) {
          return current;
        }
        return [...current, parsed];
      });

      if (parsed.type === "artifact.updated" || parsed.type === "approval.requested" || parsed.type === "approval.resolved" || parsed.type.startsWith("run.")) {
        router.refresh();
      }
    };
    source.onerror = () => {
      setError("Live stream disconnected. Refresh to reconnect.");
      source.close();
    };

    return () => {
      source.close();
    };
  }, [router, run.id]);

  async function performAction(type: "approve_once" | "approve_run" | "reject" | "stop" | "retry" | "commit", requestId?: string) {
    setPendingAction(type);
    setError(null);

    startTransition(async () => {
      try {
        const payload = await sendRunAction(run.id, {
          type,
          requestId,
          note: type === "commit" ? `codex: ${run.instruction}` : undefined
        });

        if (type === "retry" && payload && typeof payload === "object" && "retriedRunId" in payload) {
          router.push(`/runs/${String((payload as { retriedRunId: string }).retriedRunId)}`);
          return;
        }

        router.refresh();
      } catch (actionError) {
        setError(actionError instanceof Error ? actionError.message : "Action failed");
      } finally {
        setPendingAction(null);
      }
    });
  }

  return (
    <div className="grid">
      <section className="card stack">
        <div className="meta">
          <span className={`pill ${run.status}`}>{run.status}</span>
          <span className="pill">{run.backend}</span>
          <span className="pill">{run.policyProfile}</span>
        </div>
        <div>
          <h2>{run.instruction}</h2>
          <p className="empty">{run.worktreePath ?? "Worktree pending"}</p>
        </div>
        <div className="actions">
          <button className="button subtle" type="button" onClick={() => performAction("retry")} disabled={pendingAction !== null}>
            Retry
          </button>
          <button className="button danger" type="button" onClick={() => performAction("stop")} disabled={pendingAction !== null || run.status === "done" || run.status === "failed" || run.status === "stopped"}>
            Stop
          </button>
          <button className="button primary" type="button" onClick={() => performAction("commit")} disabled={pendingAction !== null || run.status !== "done"}>
            Commit to branch
          </button>
          <a className="button-link" href={`/runs/${run.id}/review`}>
            Open review
          </a>
        </div>

        {pendingApproval ? (
          <div className="list-item">
            <strong>Approval required</strong>
            <p>{pendingApproval.command}</p>
            <div className="actions">
              <button className="button primary" type="button" onClick={() => performAction("approve_once", pendingApproval.id)} disabled={pendingAction !== null}>
                Approve once
              </button>
              <button className="button subtle" type="button" onClick={() => performAction("approve_run", pendingApproval.id)} disabled={pendingAction !== null}>
                Approve for run
              </button>
              <button className="button danger" type="button" onClick={() => performAction("reject", pendingApproval.id)} disabled={pendingAction !== null}>
                Reject
              </button>
            </div>
          </div>
        ) : null}

        {error ? <p className="inline-error">{error}</p> : null}

        <div className="stack">
          <h3>Artifacts</h3>
          {artifacts.length ? (
            <div className="list">
              {artifacts.map((artifact) => (
                <div key={artifact.id} className="list-item">
                  <strong>{artifact.kind}</strong>
                  <span className="meta">{artifact.updatedAt}</span>
                  <p>{artifact.content.slice(0, 180) || "No content yet."}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="empty">Artifacts will appear as the run progresses.</p>
          )}
        </div>
      </section>

      <section className="card stack">
        <h2>Live events</h2>
        <ul className="event-log">
          {events.map((event) => (
            <li key={event.sequence} className="event">
              <strong>{event.type}</strong>
              <span className="meta">
                <span>{event.createdAt}</span>
                <span>#{event.sequence}</span>
              </span>
              {event.title ? <p>{event.title}</p> : null}
              {event.message ? <p>{event.message}</p> : null}
              {event.data.command ? <code>{String(event.data.command)}</code> : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

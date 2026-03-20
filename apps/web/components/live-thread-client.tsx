"use client";

import type {
  ApprovalPrompt,
  ApprovalScope,
  ThreadDetail,
  ThreadEvent,
  ThreadItem,
  ThreadTurn
} from "@codex-remote/shared";
import {
  approvalPromptSchema,
  threadItemSchema
} from "@codex-remote/shared";

import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import {
  archiveThread,
  eventStreamUrl,
  interruptThread,
  resolveApproval,
  sendThreadMessage
} from "../lib/api";

type LiveThreadClientProps = {
  initialThread: ThreadDetail;
};

export function LiveThreadClient({ initialThread }: LiveThreadClientProps) {
  const router = useRouter();
  const [thread, setThread] = useState(initialThread);
  const [composer, setComposer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [approvalScopes, setApprovalScopes] = useState<Record<string, ApprovalScope>>({});

  useEffect(() => {
    setThread(initialThread);
  }, [initialThread]);

  useEffect(() => {
    const source = new EventSource(eventStreamUrl(thread.id));
    source.onmessage = (messageEvent) => {
      const parsed = JSON.parse(messageEvent.data) as ThreadEvent;
      setThread((current) => applyEvent(current, parsed));
    };
    source.onerror = () => {
      setError("Live stream disconnected. Refresh to reconnect.");
      source.close();
    };

    return () => {
      source.close();
    };
  }, [thread.id]);

  const pendingApprovals = thread.approvals.filter((approval) => approval.status === "pending");

  async function submitMessage() {
    if (!composer.trim()) {
      return;
    }

    setPendingAction("message");
    setError(null);

    startTransition(async () => {
      try {
        const next = await sendThreadMessage(thread.id, {
          input: composer.trim()
        });
        setThread(next);
        setComposer("");
      } catch (submitError) {
        setError(submitError instanceof Error ? submitError.message : "Failed to send message");
      } finally {
        setPendingAction(null);
      }
    });
  }

  async function performInterrupt() {
    setPendingAction("interrupt");
    setError(null);

    startTransition(async () => {
      try {
        const next = await interruptThread(thread.id);
        setThread(next);
      } catch (actionError) {
        setError(actionError instanceof Error ? actionError.message : "Failed to interrupt thread");
      } finally {
        setPendingAction(null);
      }
    });
  }

  async function performArchive() {
    setPendingAction("archive");
    setError(null);

    startTransition(async () => {
      try {
        const next = await archiveThread(thread.id);
        setThread(next);
        router.refresh();
      } catch (actionError) {
        setError(actionError instanceof Error ? actionError.message : "Failed to archive thread");
      } finally {
        setPendingAction(null);
      }
    });
  }

  async function performApproval(approval: ApprovalPrompt, decision: "approve" | "reject") {
    setPendingAction(approval.id);
    setError(null);

    startTransition(async () => {
      try {
        const next = await resolveApproval(thread.id, approval.id, {
          decision,
          scope: decision === "approve" ? (approvalScopes[approval.id] ?? approval.availableScopes[0]) : undefined
        });
        setThread(next);
      } catch (actionError) {
        setError(actionError instanceof Error ? actionError.message : "Failed to resolve approval");
      } finally {
        setPendingAction(null);
      }
    });
  }

  return (
    <div className="stack">
      <section className="card stack">
        <div className="meta">
          <span className={`pill ${thread.status}`}>{thread.status}</span>
          <span className={`pill connection ${thread.connection.status}`}>{thread.connection.status}</span>
          <span className="pill">{thread.project?.name ?? "Unknown project"}</span>
        </div>

        <div>
          <p className="eyebrow">Workspace</p>
          <h2>{thread.name ?? thread.preview ?? "New thread"}</h2>
          <p className="empty">{thread.cwd}</p>
        </div>

        <div className="actions">
          <button
            className="button subtle"
            type="button"
            onClick={performInterrupt}
            disabled={pendingAction !== null || !thread.activeTurnId}
          >
            Interrupt
          </button>
          <button
            className="button subtle"
            type="button"
            onClick={performArchive}
            disabled={pendingAction !== null || thread.archived}
          >
            Archive
          </button>
        </div>

        {error ? <p className="inline-error">{error}</p> : null}
      </section>

      {pendingApprovals.length ? (
        <section className="card stack">
          <div>
            <p className="eyebrow">Approvals</p>
            <h2>Action required</h2>
          </div>
          <div className="list">
            {pendingApprovals.map((approval) => (
              <div key={approval.id} className="list-item">
                <strong>{approval.command ?? approval.reason ?? "Approval required"}</strong>
                <p className="empty">{approval.reason ?? approval.requestMethod}</p>
                <div className="field">
                  <label htmlFor={`approval-scope-${approval.id}`}>Scope</label>
                  <select
                    id={`approval-scope-${approval.id}`}
                    value={approvalScopes[approval.id] ?? approval.availableScopes[0]}
                    onChange={(event) => {
                      setApprovalScopes((current) => ({
                        ...current,
                        [approval.id]: event.target.value as ApprovalScope
                      }));
                    }}
                  >
                    {approval.availableScopes.map((scope) => (
                      <option key={scope} value={scope}>
                        {scope}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="actions">
                  <button
                    className="button primary"
                    type="button"
                    onClick={() => performApproval(approval, "approve")}
                    disabled={pendingAction !== null}
                  >
                    Approve
                  </button>
                  <button
                    className="button danger"
                    type="button"
                    onClick={() => performApproval(approval, "reject")}
                    disabled={pendingAction !== null}
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="card stack">
        <div>
          <p className="eyebrow">Conversation</p>
          <h2>Thread</h2>
        </div>

        <div className="thread-stack">
          {thread.turns.length ? (
            thread.turns.map((turn) => (
              <article key={turn.id} className="turn-card">
                <div className="meta">
                  <span className={`pill ${turn.status}`}>{turn.status}</span>
                  <span>{turn.id}</span>
                </div>
                <div className="stack">
                  {turn.items.map((item) => (
                    <ThreadItemView key={item.id} item={item} />
                  ))}
                </div>
              </article>
            ))
          ) : (
            <p className="empty">The thread will populate as soon as Codex starts responding.</p>
          )}
        </div>

        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void submitMessage();
          }}
        >
          <div className="field">
            <label htmlFor="follow-up">Follow-up message</label>
            <textarea
              id="follow-up"
              value={composer}
              onChange={(event) => setComposer(event.target.value)}
              placeholder="Ask a follow-up, steer the agent, or request a summary."
            />
          </div>
          <button className="button primary" type="submit" disabled={pendingAction !== null || !composer.trim()}>
            Send
          </button>
        </form>
      </section>

      <section className="card stack">
        <details className="debug-panel">
          <summary>Debug stream</summary>
          <ul className="event-log">
            {thread.events.map((event) => (
              <li key={event.sequence} className="event">
                <strong>{event.type}</strong>
                <span className="meta">
                  <span>{event.createdAt}</span>
                  <span>#{event.sequence}</span>
                </span>
                {event.title ? <p>{event.title}</p> : null}
                {event.message ? <p>{event.message}</p> : null}
                <pre>{JSON.stringify(event.data, null, 2)}</pre>
              </li>
            ))}
          </ul>
        </details>
      </section>
    </div>
  );
}

function ThreadItemView({ item }: { item: ThreadItem }) {
  switch (item.type) {
    case "user_message":
      return (
        <div className="thread-item user">
          <span className="thread-label">You</span>
          <p>{item.text}</p>
        </div>
      );

    case "agent_message":
      return (
        <div className="thread-item agent">
          <span className="thread-label">Codex</span>
          <p>{item.text || "Streaming..."}</p>
        </div>
      );

    case "plan":
      return (
        <div className="thread-item plan">
          <span className="thread-label">Plan</span>
          <pre>{item.text}</pre>
        </div>
      );

    case "command_execution":
      return (
        <div className="thread-item tool">
          <span className="thread-label">Command</span>
          <code>{item.command || "shell command"}</code>
          {item.output ? <pre>{item.output}</pre> : null}
        </div>
      );

    case "file_change":
      return (
        <div className="thread-item tool">
          <span className="thread-label">File change</span>
          <pre>{item.summary || "Files updated."}</pre>
        </div>
      );

    case "reasoning":
      return (
        <div className="thread-item subtle">
          <span className="thread-label">Reasoning</span>
          <pre>{item.text}</pre>
        </div>
      );

    case "unknown":
      return (
        <div className="thread-item subtle">
          <span className="thread-label">{item.label}</span>
          <pre>{item.content ?? "No additional payload."}</pre>
        </div>
      );

    default:
      return null;
  }
}

function applyEvent(current: ThreadDetail, event: ThreadEvent): ThreadDetail {
  if (current.events.some((entry) => entry.sequence === event.sequence)) {
    return current;
  }

  const next: ThreadDetail = {
    ...current,
    events: [...current.events, event]
  };

  switch (event.type) {
    case "thread.status.changed": {
      const status = event.data.status;
      if (typeof status === "string") {
        next.status = status as ThreadDetail["status"];
      }
      return next;
    }

    case "thread.archived":
      next.archived = true;
      next.status = "archived";
      return next;

    case "turn.started": {
      const turnId = asString(event.data.turnId);
      if (!turnId) {
        return next;
      }
      next.activeTurnId = turnId;
      upsertTurn(next.turns, {
        id: turnId,
        status: "in_progress",
        error: null,
        items: []
      });
      return next;
    }

    case "turn.completed":
    case "turn.interrupted":
    case "turn.failed": {
      const turnId = asString(event.data.turnId);
      if (!turnId) {
        return next;
      }
      const turn = findOrCreateTurn(next.turns, turnId);
      turn.status = event.type === "turn.completed"
        ? "completed"
        : event.type === "turn.interrupted"
          ? "interrupted"
          : "failed";
      next.activeTurnId = null;
      next.lastTurnId = turnId;
      next.lastTurnStatus = turn.status;
      next.status = turn.status === "failed" ? "error" : "idle";
      return next;
    }

    case "item.started":
    case "item.completed": {
      const itemResult = threadItemSchema.safeParse(event.data.item);
      const turnId = asString(event.data.turnId);
      if (!itemResult.success || !turnId) {
        return next;
      }
      const turn = findOrCreateTurn(next.turns, turnId);
      replaceItem(turn, itemResult.data);
      return next;
    }

    case "message.delta": {
      const turnId = asString(event.data.turnId);
      const itemId = asString(event.data.itemId);
      const delta = asString(event.data.delta) ?? "";
      if (!turnId || !itemId) {
        return next;
      }
      const turn = findOrCreateTurn(next.turns, turnId);
      const existing = turn.items.find((item) => item.id === itemId);
      if (existing && existing.type === "agent_message") {
        existing.text += delta;
        existing.status = "streaming";
        return next;
      }
      turn.items.push({
        type: "agent_message",
        id: itemId,
        turnId,
        text: delta,
        phase: "commentary",
        status: "streaming"
      });
      return next;
    }

    case "plan.delta": {
      const turnId = asString(event.data.turnId);
      const itemId = asString(event.data.itemId);
      const delta = asString(event.data.delta) ?? "";
      if (!turnId || !itemId) {
        return next;
      }
      const turn = findOrCreateTurn(next.turns, turnId);
      const existing = turn.items.find((item) => item.id === itemId);
      if (existing && existing.type === "plan") {
        existing.text += delta;
        return next;
      }
      turn.items.push({
        type: "plan",
        id: itemId,
        turnId,
        text: delta
      });
      return next;
    }

    case "command.output.delta": {
      const turnId = asString(event.data.turnId);
      const itemId = asString(event.data.itemId);
      const delta = asString(event.data.delta) ?? "";
      if (!turnId || !itemId) {
        return next;
      }
      const turn = findOrCreateTurn(next.turns, turnId);
      const existing = turn.items.find((item) => item.id === itemId);
      if (existing && existing.type === "command_execution") {
        existing.output = `${existing.output ?? ""}${delta}`;
        return next;
      }
      turn.items.push({
        type: "command_execution",
        id: itemId,
        turnId,
        command: "",
        cwd: "",
        output: delta,
        status: "in_progress",
        exitCode: null,
        durationMs: null
      });
      return next;
    }

    case "file.output.delta": {
      const turnId = asString(event.data.turnId);
      const itemId = asString(event.data.itemId);
      const delta = asString(event.data.delta) ?? "";
      if (!turnId || !itemId) {
        return next;
      }
      const turn = findOrCreateTurn(next.turns, turnId);
      const existing = turn.items.find((item) => item.id === itemId);
      if (existing && existing.type === "file_change") {
        existing.summary += delta;
        return next;
      }
      turn.items.push({
        type: "file_change",
        id: itemId,
        turnId,
        summary: delta,
        status: "streaming"
      });
      return next;
    }

    case "approval.requested": {
      const approvalResult = approvalPromptSchema.safeParse(event.data.approval);
      if (!approvalResult.success) {
        return next;
      }
      if (next.approvals.some((approval) => approval.id === approvalResult.data.id)) {
        return next;
      }
      next.approvals = [approvalResult.data, ...next.approvals];
      return next;
    }

    case "approval.resolved": {
      const approvalId = asString(event.data.approvalId);
      if (!approvalId) {
        return next;
      }
      next.approvals = next.approvals.map((approval) => approval.id === approvalId
        ? {
            ...approval,
            status: typeof event.data.status === "string" ? event.data.status as ApprovalPrompt["status"] : approval.status,
            scope: typeof event.data.scope === "string" ? event.data.scope as ApprovalScope : approval.scope
          }
        : approval);
      return next;
    }

    default:
      return next;
  }
}

function findOrCreateTurn(turns: ThreadTurn[], turnId: string): ThreadTurn {
  const existing = turns.find((turn) => turn.id === turnId);
  if (existing) {
    return existing;
  }

  const created: ThreadTurn = {
    id: turnId,
    status: "in_progress",
    error: null,
    items: []
  };
  turns.push(created);
  return created;
}

function upsertTurn(turns: ThreadTurn[], turn: ThreadTurn) {
  const index = turns.findIndex((entry) => entry.id === turn.id);
  if (index === -1) {
    turns.push(turn);
    return;
  }
  turns[index] = turn;
}

function replaceItem(turn: ThreadTurn, item: ThreadItem) {
  const index = turn.items.findIndex((entry) => entry.id === item.id);
  if (index === -1) {
    turn.items.push(item);
    return;
  }
  turn.items[index] = item;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

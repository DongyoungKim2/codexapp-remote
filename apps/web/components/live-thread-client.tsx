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

import { startTransition, useEffect, useRef, useState } from "react";

import {
  archiveThread,
  eventStreamUrl,
  getThreadDetail,
  interruptThread,
  resolveApproval,
  sendThreadMessage
} from "../lib/api";
import { formatTimestamp } from "../lib/time";

const EVENT_TYPES = [
  "thread.created",
  "thread.updated",
  "thread.archived",
  "thread.status.changed",
  "turn.started",
  "turn.completed",
  "turn.interrupted",
  "turn.failed",
  "item.started",
  "item.completed",
  "message.delta",
  "plan.delta",
  "command.output.delta",
  "file.output.delta",
  "approval.requested",
  "approval.resolved",
  "thread.error"
] as const;

type LiveThreadClientProps = {
  initialThread: ThreadDetail;
};

export function LiveThreadClient({ initialThread }: LiveThreadClientProps) {
  const [thread, setThread] = useState(initialThread);
  const [composer, setComposer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [approvalScopes, setApprovalScopes] = useState<Record<string, ApprovalScope>>({});
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  useEffect(() => {
    setThread(initialThread);
    setError(null);
  }, [initialThread]);

  useEffect(() => {
    setLastSyncedAt(new Date().toISOString());
  }, []);

  const refreshSnapshotRef = useRef<(mode: "manual" | "background") => Promise<void>>(async () => {});

  refreshSnapshotRef.current = async (mode: "manual" | "background") => {
    if (mode === "manual") {
      setSyncing(true);
      setError(null);
    }

    try {
      const next = await getThreadDetail(thread.id);
      setThread(next);
      setLastSyncedAt(new Date().toISOString());
      if (mode === "background") {
        setError((current) => current?.startsWith("Live stream") ? null : current);
      }
    } catch (refreshError) {
      if (mode === "manual") {
        setError(refreshError instanceof Error ? refreshError.message : "Failed to refresh thread");
      }
    } finally {
      if (mode === "manual") {
        setSyncing(false);
      }
    }
  };

  useEffect(() => {
    const source = new EventSource(eventStreamUrl(thread.id));
    const listeners = EVENT_TYPES.map((eventType) => {
      const listener = (messageEvent: MessageEvent<string>) => {
        const parsed = JSON.parse(messageEvent.data) as ThreadEvent;
        setThread((current) => applyEvent(current, parsed));
        setLastSyncedAt(new Date().toISOString());
      };
      source.addEventListener(eventType, listener as EventListener);
      return {
        eventType,
        listener
      };
    });

    source.onopen = () => {
      setError((current) => current?.startsWith("Live stream") ? null : current);
    };

    source.onerror = () => {
      setError("Live stream reconnecting. Pull a fresh snapshot if the desktop app changed this thread elsewhere.");
    };

    return () => {
      for (const entry of listeners) {
        source.removeEventListener(entry.eventType, entry.listener as EventListener);
      }
      source.close();
    };
  }, [thread.id]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      void refreshSnapshotRef.current("background");
    }, 12000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshSnapshotRef.current("background");
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  const pendingApprovals = thread.approvals.filter((approval) => approval.status === "pending");
  const composerDisabled = pendingAction !== null || syncing || thread.archived || thread.connection.status !== "ready";

  async function submitMessage() {
    if (!composer.trim() || composerDisabled) {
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
        setLastSyncedAt(new Date().toISOString());
        setComposer("");
      } catch (submitError) {
        setError(submitError instanceof Error ? submitError.message : "Failed to send message");
      } finally {
        setPendingAction(null);
      }
    });
  }

  async function performInterrupt() {
    if (!thread.activeTurnId) {
      return;
    }

    setPendingAction("interrupt");
    setError(null);

    startTransition(async () => {
      try {
        const next = await interruptThread(thread.id);
        setThread(next);
        setLastSyncedAt(new Date().toISOString());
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
        setLastSyncedAt(new Date().toISOString());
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
        setLastSyncedAt(new Date().toISOString());
      } catch (actionError) {
        setError(actionError instanceof Error ? actionError.message : "Failed to resolve approval");
      } finally {
        setPendingAction(null);
      }
    });
  }

  return (
    <div className="thread-screen">
      <header className="thread-header">
        <a className="button subtle" href="/">
          Back
        </a>
        <div className="thread-header-copy">
          <p className="eyebrow">Thread</p>
          <h1>{thread.name ?? thread.preview ?? "Untitled thread"}</h1>
          <p className="muted-text">{thread.project?.name ?? "Discovered workspace"}</p>
        </div>
        <div className="header-actions">
          <button
            className="button subtle"
            type="button"
            onClick={() => {
              startTransition(() => {
                void refreshSnapshotRef.current("manual");
              });
            }}
            disabled={pendingAction !== null || syncing}
          >
            {syncing ? "Syncing..." : "Sync"}
          </button>
          <button
            className="button subtle"
            type="button"
            onClick={performInterrupt}
            disabled={pendingAction !== null || syncing || !thread.activeTurnId}
          >
            Interrupt
          </button>
          <button
            className="button subtle"
            type="button"
            onClick={performArchive}
            disabled={pendingAction !== null || syncing || thread.archived}
          >
            Archive
          </button>
        </div>
      </header>

      <section className="section-card stack">
        <div className="meta-row">
          <span className={`pill ${thread.status}`}>{thread.status}</span>
          <span className={`pill connection ${thread.connection.status}`}>{thread.connection.status}</span>
          <span className="pill subtle-pill">{thread.connection.transport}</span>
          <span className="pill">{thread.origin === "web" ? "Web" : "Existing"}</span>
          <span className="pill subtle-pill">{thread.project?.kind ?? "discovered"}</span>
        </div>
        <p className="path-text">{thread.cwd}</p>
        <div className="meta-row">
          <span>{thread.project?.defaultBranch ?? "No default branch"}</span>
          <span>{formatTimestamp(thread.updatedAt)}</span>
        </div>
        <p className="muted-text">
          {lastSyncedAt ? `Snapshot synced ${formatTimestamp(lastSyncedAt)}` : "Waiting for first sync"}.
          {" "}
          This page follows the saved thread state; the desktop app may need a reopen or refresh before it shows web-only updates.
        </p>
        {error ? <p className="inline-error">{error}</p> : null}
      </section>

      {pendingApprovals.length ? (
        <section className="section-card stack">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Approvals</p>
              <h2>Action required</h2>
            </div>
            <span className="muted-text">{pendingApprovals.length} pending</span>
          </div>
          <div className="approval-stack">
            {pendingApprovals.map((approval) => (
              <ApprovalCard
                key={`pending-${approval.id}`}
                approval={approval}
                pendingAction={pendingAction}
                selectedScope={approvalScopes[approval.id] ?? approval.availableScopes[0] ?? "once"}
                onScopeChange={(scope) => {
                  setApprovalScopes((current) => ({
                    ...current,
                    [approval.id]: scope
                  }));
                }}
                onDecision={performApproval}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="timeline">
        {thread.turns.length ? (
          thread.turns.map((turn) => {
            const turnApprovals = pendingApprovals.filter((approval) => approval.turnId === turn.id);
            return (
              <article key={turn.id} className="turn-section">
                <div className="turn-meta">
                  <span className={`pill ${turn.status}`}>{turn.status}</span>
                  <span className="muted-text">{turn.id}</span>
                </div>
                <div className="turn-items">
                  {turn.items.map((item) => (
                    <ThreadItemView key={item.id} item={item} />
                  ))}
                </div>
                {turnApprovals.length ? (
                  <div className="approval-stack">
                    {turnApprovals.map((approval) => (
                      <ApprovalCard
                        key={approval.id}
                        approval={approval}
                        pendingAction={pendingAction}
                        selectedScope={approvalScopes[approval.id] ?? approval.availableScopes[0] ?? "once"}
                        onScopeChange={(scope) => {
                          setApprovalScopes((current) => ({
                            ...current,
                            [approval.id]: scope
                          }));
                        }}
                        onDecision={performApproval}
                      />
                    ))}
                  </div>
                ) : null}
              </article>
            );
          })
        ) : (
          <section className="section-card">
            <p className="empty-state">No turns are loaded yet. Pull a snapshot if this thread was active in the desktop app.</p>
          </section>
        )}
      </section>

      <details className="section-card disclosure-card">
        <summary>
          <div>
            <p className="eyebrow">Debug</p>
            <h2>Raw event stream</h2>
          </div>
          <span className="muted-text">{thread.events.length} events</span>
        </summary>
        <ul className="event-log">
          {thread.events.map((event) => (
            <li key={event.sequence} className="event">
              <strong>{event.type}</strong>
              <span className="meta-row">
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

      <form
        className="composer-bar"
        onSubmit={(event) => {
          event.preventDefault();
          void submitMessage();
        }}
      >
        <label className="composer-field" htmlFor="follow-up">
          <span className="composer-label">Follow-up</span>
          <textarea
            id="follow-up"
            value={composer}
            onChange={(event) => setComposer(event.target.value)}
            placeholder={thread.archived ? "Archived threads cannot accept new messages." : "Continue the conversation or steer the agent."}
            disabled={composerDisabled}
          />
        </label>
        <button className="button primary composer-send" type="submit" disabled={composerDisabled || !composer.trim()}>
          {pendingAction === "message" ? "Sending..." : "Send"}
        </button>
      </form>
    </div>
  );
}

function ApprovalCard(props: {
  approval: ApprovalPrompt;
  pendingAction: string | null;
  selectedScope: ApprovalScope;
  onScopeChange: (scope: ApprovalScope) => void;
  onDecision: (approval: ApprovalPrompt, decision: "approve" | "reject") => void;
}) {
  const { approval, pendingAction, selectedScope, onScopeChange, onDecision } = props;

  return (
    <div className="approval-card">
      <div className="stack-xs">
        <strong>{approval.command ?? approval.reason ?? "Approval required"}</strong>
        <p className="card-copy">{approval.reason ?? approval.requestMethod}</p>
      </div>
      <div className="field">
        <label htmlFor={`approval-scope-${approval.id}`}>Scope</label>
        <select
          id={`approval-scope-${approval.id}`}
          value={selectedScope}
          onChange={(event) => onScopeChange(event.target.value as ApprovalScope)}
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
          onClick={() => onDecision(approval, "approve")}
          disabled={pendingAction !== null}
        >
          Approve
        </button>
        <button
          className="button danger"
          type="button"
          onClick={() => onDecision(approval, "reject")}
          disabled={pendingAction !== null}
        >
          Reject
        </button>
      </div>
    </div>
  );
}

function ThreadItemView({ item }: { item: ThreadItem }) {
  switch (item.type) {
    case "user_message":
      return (
        <div className="thread-bubble user">
          <span className="thread-label">You</span>
          <p>{item.text}</p>
        </div>
      );

    case "agent_message":
      return (
        <div className="thread-bubble agent">
          <span className="thread-label">Codex</span>
          <p>{item.text || "Streaming..."}</p>
        </div>
      );

    case "plan":
      return (
        <div className="thread-bubble plan">
          <span className="thread-label">Plan</span>
          <pre>{item.text}</pre>
        </div>
      );

    case "command_execution":
      return (
        <div className="thread-bubble tool">
          <span className="thread-label">Command</span>
          <code>{item.command || "shell command"}</code>
          {item.output ? <pre>{item.output}</pre> : null}
        </div>
      );

    case "file_change":
      return (
        <div className="thread-bubble tool">
          <span className="thread-label">File change</span>
          <pre>{item.summary || "Files updated."}</pre>
        </div>
      );

    case "reasoning":
      return (
        <div className="thread-bubble subtle">
          <span className="thread-label">Reasoning</span>
          <pre>{item.text}</pre>
        </div>
      );

    case "unknown":
      return (
        <div className="thread-bubble subtle">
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

    case "thread.updated": {
      if (typeof event.data.name === "string") {
        next.name = event.data.name;
      }
      if (event.title === "Thread restored") {
        next.archived = false;
        next.status = "idle";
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
      next.status = "active";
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

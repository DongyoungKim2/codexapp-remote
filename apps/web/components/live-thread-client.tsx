"use client";

import type {
  ApprovalPrompt,
  ApprovalScope,
  RuntimeOptions,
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
  runtimeOptions: RuntimeOptions;
};

export function LiveThreadClient({ initialThread, runtimeOptions }: LiveThreadClientProps) {
  const [thread, setThread] = useState(initialThread);
  const [composer, setComposer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [approvalScopes, setApprovalScopes] = useState<Record<string, ApprovalScope>>({});
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [planMode, setPlanMode] = useState(false);
  const [model, setModel] = useState(runtimeOptions.defaultModel);
  const [reasoningEffort, setReasoningEffort] = useState(runtimeOptions.defaultReasoningEffort);
  const bottomAnchorRef = useRef<HTMLDivElement | null>(null);
  const selectedModel = runtimeOptions.models.find((option) => option.slug === model) ?? runtimeOptions.models[0]!;
  const reasoningOptions = selectedModel.reasoningEfforts;

  useEffect(() => {
    setThread(initialThread);
    setError(null);
  }, [initialThread]);

  useEffect(() => {
    const nextModel = runtimeOptions.models.some((option) => option.slug === model)
      ? model
      : runtimeOptions.defaultModel;
    setModel(nextModel);

    const nextReasoningOptions = runtimeOptions.models.find((option) => option.slug === nextModel)?.reasoningEfforts
      ?? [];
    const fallbackReasoning = runtimeOptions.models.find((option) => option.slug === nextModel)?.defaultReasoningEffort
      ?? runtimeOptions.defaultReasoningEffort;
    setReasoningEffort((current) => nextReasoningOptions.includes(current) ? current : fallbackReasoning);
  }, [runtimeOptions, model]);

  useEffect(() => {
    setLastSyncedAt(new Date().toISOString());
  }, []);

  const refreshSnapshotRef = useRef<() => Promise<void>>(async () => {});

  refreshSnapshotRef.current = async () => {
    try {
      const next = await getThreadDetail(thread.id);
      setThread(next);
      setLastSyncedAt(new Date().toISOString());
      setError((current) => current?.startsWith("Live stream") ? null : current);
    } catch {
      // Keep the most recent snapshot on screen if background refresh fails.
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
      setError("Live stream reconnecting. Automatic snapshot sync is still running.");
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
      void refreshSnapshotRef.current();
    }, 12000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void refreshSnapshotRef.current();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      bottomAnchorRef.current?.scrollIntoView({
        block: "end"
      });
    });

    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [thread]);

  const pendingApprovals = thread.approvals.filter((approval) => approval.status === "pending");
  const knownTurnIds = new Set(thread.turns.map((turn) => turn.id));
  const looseApprovals = pendingApprovals.filter((approval) => !approval.turnId || !knownTurnIds.has(approval.turnId));
  const timelineEntries = buildTimelineEntries(thread.turns, pendingApprovals);
  const composerDisabled = pendingAction !== null || thread.archived || thread.connection.status !== "ready";
  const hasActiveTurn = Boolean(thread.activeTurnId);

  async function submitMessage() {
    if (!composer.trim() || composerDisabled) {
      return;
    }

    setPendingAction("message");
    setError(null);

    startTransition(async () => {
      try {
        const next = await sendThreadMessage(thread.id, {
          input: buildComposerInput(composer.trim(), planMode),
          model,
          reasoningEffort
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
        <div className="thread-header-title">
          <a
            className="button subtle circle-back"
            aria-label="Back to project"
            href={thread.project ? `/projects/${thread.project.id}` : "/"}
          >
            <span className="back-icon" aria-hidden="true">
              ←
            </span>
          </a>
          <div className="thread-header-copy">
            <h1>{thread.name ?? thread.preview ?? "Untitled thread"}</h1>
            <p className="muted-text">{thread.project?.name ?? "Discovered workspace"}</p>
          </div>
        </div>
        <div className="header-actions">
          {thread.activeTurnId ? (
            <button
              className="button subtle"
              type="button"
              onClick={performInterrupt}
              disabled={pendingAction !== null || !thread.activeTurnId}
            >
              Stop
            </button>
          ) : null}
        </div>
      </header>

      {error ? <p className="inline-error">{error}</p> : null}
      {pendingApprovals.length ? <p className="muted-text minimal-note">{pendingApprovals.length} approvals waiting</p> : null}
      {lastSyncedAt ? <p className="muted-text minimal-note">Updated {formatTimestamp(lastSyncedAt)}</p> : null}

      <section className="timeline">
        {timelineEntries.length || looseApprovals.length ? (
          <>
            {timelineEntries.map((entry) => {
              if (entry.kind === "item") {
                return <ThreadItemView key={entry.key} item={entry.item} />;
              }

              if (entry.kind === "status") {
                return (
                  <div key={entry.key} className="timeline-status">
                    <span className={`pill ${entry.status}`}>{entry.status}</span>
                    {entry.error ? <span className="muted-text">{entry.error}</span> : null}
                  </div>
                );
              }

              return (
                <ApprovalCard
                  key={entry.key}
                  approval={entry.approval}
                  pendingAction={pendingAction}
                  selectedScope={approvalScopes[entry.approval.id] ?? entry.approval.availableScopes[0] ?? "once"}
                  onScopeChange={(scope) => {
                    setApprovalScopes((current) => ({
                      ...current,
                      [entry.approval.id]: scope
                    }));
                  }}
                  onDecision={performApproval}
                />
              );
            })}
            {looseApprovals.map((approval) => (
              <ApprovalCard
                key={`loose-${approval.id}`}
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
          </>
        ) : (
          <section className="section-card section-card-soft">
            <p className="empty-state">No saved messages are loaded for this thread yet.</p>
          </section>
        )}
        <div ref={bottomAnchorRef} className="timeline-bottom" />
      </section>

      <form
        className="composer-bar"
        onSubmit={(event) => {
          event.preventDefault();
          if (hasActiveTurn) {
            void performInterrupt();
            return;
          }

          void submitMessage();
        }}
      >
        <label className="composer-field" htmlFor="follow-up">
          <textarea
            id="follow-up"
            value={composer}
            onChange={(event) => setComposer(event.target.value)}
            placeholder={thread.archived ? "Archived threads cannot accept new messages." : "Message Codex"}
            disabled={composerDisabled}
          />
        </label>
        <div className="composer-controls">
          <button
            className={`button subtle mode-button ${planMode ? "is-active" : ""}`}
            type="button"
            onClick={() => setPlanMode((current) => !current)}
            aria-pressed={planMode}
          >
            Plan
          </button>
          <select
            className="composer-select"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            disabled={composerDisabled}
            aria-label="Model"
          >
            {runtimeOptions.models.map((option) => (
              <option key={option.slug} value={option.slug}>
                {option.displayName}
              </option>
            ))}
          </select>
          <select
            className="composer-select"
            value={reasoningEffort}
            onChange={(event) => setReasoningEffort(event.target.value)}
            disabled={composerDisabled}
            aria-label="Reasoning"
          >
            {reasoningOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <button
            className={`button primary composer-send ${hasActiveTurn ? "danger" : ""}`}
            type="submit"
            disabled={hasActiveTurn ? composerDisabled : composerDisabled || !composer.trim()}
            aria-label={
              pendingAction === "interrupt"
                ? "Stopping response"
                : pendingAction === "message"
                  ? "Sending message"
                  : hasActiveTurn
                    ? "Stop response"
                    : "Send message"
            }
            title={hasActiveTurn ? "Stop" : "Send"}
          >
            {hasActiveTurn ? (
              <span className={`composer-stop-icon ${pendingAction === "interrupt" ? "is-busy" : ""}`} aria-hidden="true" />
            ) : (
              <span className={`composer-send-icon ${pendingAction === "message" ? "is-busy" : ""}`} aria-hidden="true">
                ↑
              </span>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}

function buildComposerInput(input: string, planMode: boolean): string {
  if (!planMode) {
    return input;
  }

  return `Plan mode: first produce a concise step-by-step plan for this request, call out assumptions, and wait for confirmation before making major changes.\n\n${input}`;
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

type TimelineEntry =
  | {
      kind: "item";
      key: string;
      item: ThreadItem;
    }
  | {
      kind: "status";
      key: string;
      status: ThreadTurn["status"];
      error: string | null;
    }
  | {
      kind: "approval";
      key: string;
      approval: ApprovalPrompt;
    };

function buildTimelineEntries(turns: ThreadTurn[], approvals: ApprovalPrompt[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];

  for (const turn of turns) {
    for (const item of turn.items) {
      entries.push({
        kind: "item",
        key: item.id,
        item
      });
    }

    const turnApprovals = approvals.filter((approval) => approval.turnId === turn.id);
    for (const approval of turnApprovals) {
      entries.push({
        kind: "approval",
        key: approval.id,
        approval
      });
    }

    if (turn.status !== "completed" || turn.error) {
      entries.push({
        kind: "status",
        key: `status-${turn.id}`,
        status: turn.status,
        error: turn.error
      });
    }
  }

  return entries;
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

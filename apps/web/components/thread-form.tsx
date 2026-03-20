"use client";

import type { ApprovalPolicy, ProjectTarget, SandboxMode } from "@codex-remote/shared";

import { startTransition, useState } from "react";
import { useRouter } from "next/navigation";

import { createThread } from "../lib/api";

type ThreadFormProps = {
  projects: ProjectTarget[];
  initialProjectId?: string;
};

export function ThreadForm({ projects, initialProjectId }: ThreadFormProps) {
  const router = useRouter();
  const [projectId, setProjectId] = useState(initialProjectId ?? projects[0]?.id ?? "");
  const [input, setInput] = useState("");
  const [approvalPolicy, setApprovalPolicy] = useState<ApprovalPolicy>("on-request");
  const [sandboxMode, setSandboxMode] = useState<SandboxMode>("workspace-write");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="stack-lg"
      onSubmit={(event) => {
        event.preventDefault();
        setPending(true);
        setError(null);

        startTransition(async () => {
          try {
            const thread = await createThread({
              projectId,
              input,
              approvalPolicy,
              sandboxMode
            });
            router.push(`/threads/${thread.id}`);
          } catch (submitError) {
            setError(submitError instanceof Error ? submitError.message : "Failed to start thread");
            setPending(false);
          }
        });
      }}
    >
      <div className="field">
        <label htmlFor="project-id">Project</label>
        <select id="project-id" value={projectId} onChange={(event) => setProjectId(event.target.value)} required>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </div>

      <div className="field">
        <label htmlFor="thread-input">First message</label>
        <textarea
          id="thread-input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ask Codex to inspect the repo, continue a task, or explain what it sees."
          required
        />
      </div>

      <details className="advanced-panel">
        <summary>Advanced</summary>
        <div className="stack">
          <div className="field">
            <label htmlFor="approval-policy">Approval policy</label>
            <select id="approval-policy" value={approvalPolicy} onChange={(event) => setApprovalPolicy(event.target.value as ApprovalPolicy)}>
              <option value="on-request">On request</option>
              <option value="on-failure">On failure</option>
              <option value="untrusted">Untrusted</option>
              <option value="never">Never</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="sandbox-mode">Sandbox mode</label>
            <select id="sandbox-mode" value={sandboxMode} onChange={(event) => setSandboxMode(event.target.value as SandboxMode)}>
              <option value="workspace-write">Workspace write</option>
              <option value="read-only">Read only</option>
              <option value="danger-full-access">Danger full access</option>
            </select>
          </div>
        </div>
      </details>

      {error ? <p className="inline-error">{error}</p> : null}

      <button className="button primary wide-button" type="submit" disabled={pending || !projects.length}>
        {pending ? "Starting..." : "Start thread"}
      </button>
    </form>
  );
}

"use client";

import type { Project } from "@codex-remote/shared";

import { startTransition, useState } from "react";
import { useRouter } from "next/navigation";

import { createRun } from "../lib/api";

type RunFormProps = {
  projects: Project[];
};

export function RunForm({ projects }: RunFormProps) {
  const router = useRouter();
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [instruction, setInstruction] = useState("");
  const [baseBranch, setBaseBranch] = useState("");
  const [policyProfile, setPolicyProfile] = useState<"review" | "operator">("operator");
  const [build, setBuild] = useState(false);
  const [test, setTest] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        setPending(true);
        setError(null);

        startTransition(async () => {
          try {
            const run = await createRun({
              projectId,
              instruction,
              baseBranch: baseBranch || undefined,
              policyProfile,
              runChecks: {
                build,
                test
              },
              backend: "responses_local"
            });
            router.push(`/runs/${run.id}`);
          } catch (submitError) {
            setError(submitError instanceof Error ? submitError.message : "Failed to create run");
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
        <label htmlFor="instruction">Instruction</label>
        <textarea
          id="instruction"
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          placeholder="Fix the failing parser tests and summarize the diff."
          required
        />
      </div>

      <div className="field">
        <label htmlFor="base-branch">Base branch</label>
        <input id="base-branch" value={baseBranch} onChange={(event) => setBaseBranch(event.target.value)} placeholder="main" />
      </div>

      <div className="field">
        <label htmlFor="policy-profile">Policy profile</label>
        <select id="policy-profile" value={policyProfile} onChange={(event) => setPolicyProfile(event.target.value as "review" | "operator")}>
          <option value="operator">Operator</option>
          <option value="review">Read/Review</option>
        </select>
      </div>

      <div className="actions">
        <label className="pill">
          <input type="checkbox" checked={build} onChange={(event) => setBuild(event.target.checked)} />
          Run build
        </label>
        <label className="pill">
          <input type="checkbox" checked={test} onChange={(event) => setTest(event.target.checked)} />
          Run tests
        </label>
      </div>

      {error ? <p className="inline-error">{error}</p> : null}

      <button className="button primary" type="submit" disabled={pending || !projects.length}>
        {pending ? "Submitting..." : "Run agent"}
      </button>
    </form>
  );
}


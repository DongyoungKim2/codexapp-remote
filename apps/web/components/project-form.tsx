"use client";

import { startTransition, useState } from "react";
import { useRouter } from "next/navigation";

import { createProject } from "../lib/api";

export function ProjectForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [cwd, setCwd] = useState("");
  const [defaultBranch, setDefaultBranch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        setPending(true);
        setError(null);

        startTransition(async () => {
          try {
            await createProject({
              name,
              cwd,
              defaultBranch: defaultBranch || undefined
            });
            setName("");
            setCwd("");
            setDefaultBranch("");
            router.refresh();
          } catch (submitError) {
            setError(submitError instanceof Error ? submitError.message : "Failed to register project");
          } finally {
            setPending(false);
          }
        });
      }}
    >
      <div className="field">
        <label htmlFor="project-name">Project name</label>
        <input id="project-name" value={name} onChange={(event) => setName(event.target.value)} required />
      </div>

      <div className="field">
        <label htmlFor="project-cwd">Working directory</label>
        <input
          id="project-cwd"
          value={cwd}
          onChange={(event) => setCwd(event.target.value)}
          placeholder="/Users/you/Projects/my-repo"
          required
        />
      </div>

      <div className="field">
        <label htmlFor="default-branch">Default branch</label>
        <input id="default-branch" value={defaultBranch} onChange={(event) => setDefaultBranch(event.target.value)} placeholder="main" />
      </div>

      {error ? <p className="inline-error">{error}</p> : null}

      <button className="button primary" type="submit" disabled={pending}>
        {pending ? "Registering..." : "Register project"}
      </button>
    </form>
  );
}

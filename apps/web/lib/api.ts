import type {
  ArtifactKind,
  ApprovalRequest,
  CreateProjectInput,
  CreateRunInput,
  Project,
  Run,
  RunActionInput,
  RunArtifact,
  RunEvent
} from "@codex-remote/shared";

const BRIDGE_URL = process.env.NEXT_PUBLIC_BRIDGE_URL ?? "http://localhost:8787";
const BRIDGE_TOKEN = process.env.NEXT_PUBLIC_BRIDGE_TOKEN ?? "";

async function request<T>(pathname: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  if (BRIDGE_TOKEN) {
    headers.set("x-codex-token", BRIDGE_TOKEN);
  }

  const response = await fetch(`${BRIDGE_URL}${pathname}`, {
    ...init,
    headers,
    cache: "no-store"
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(String(payload.error ?? response.statusText));
  }

  return response.json() as Promise<T>;
}

export async function listProjects(): Promise<Project[]> {
  const payload = await request<{ projects: Project[] }>("/api/projects");
  return payload.projects;
}

export async function createProject(input: CreateProjectInput): Promise<Project> {
  const payload = await request<{ project: Project }>("/api/projects", {
    method: "POST",
    body: JSON.stringify(input)
  });
  return payload.project;
}

export async function listRuns(projectId?: string): Promise<Run[]> {
  const suffix = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  const payload = await request<{ runs: Run[] }>(`/api/runs${suffix}`);
  return payload.runs;
}

export async function createRun(input: CreateRunInput): Promise<Run> {
  const payload = await request<{ run: Run }>("/api/runs", {
    method: "POST",
    body: JSON.stringify(input)
  });
  return payload.run;
}

export async function getRunDetail(runId: string): Promise<{
  run: Run;
  project: Project | null;
  approvals: ApprovalRequest[];
  artifacts: RunArtifact[];
  events: RunEvent[];
}> {
  return request(`/api/runs/${runId}`);
}

export async function sendRunAction(runId: string, input: RunActionInput): Promise<unknown> {
  return request(`/api/runs/${runId}/actions`, {
    method: "POST",
    body: JSON.stringify(input)
  });
}

export async function getArtifact(runId: string, kind: ArtifactKind): Promise<RunArtifact> {
  const payload = await request<{ artifact: RunArtifact }>(`/api/runs/${runId}/artifacts/${kind}`);
  return payload.artifact;
}

export function eventStreamUrl(runId: string): string {
  const url = new URL(`${BRIDGE_URL}/api/runs/${runId}/events`);
  if (BRIDGE_TOKEN) {
    url.searchParams.set("token", BRIDGE_TOKEN);
  }
  return url.toString();
}


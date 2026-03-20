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

const DEFAULT_BRIDGE_URL = "http://localhost:8787";

async function request<T>(pathname: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  const token = resolveServerToken();
  if (token) {
    headers.set("x-codex-token", token);
  }

  const response = await fetch(resolveRequestUrl(pathname), {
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
  const base = resolvePublicBridgeBase();
  const pathname = `/api/runs/${runId}/events`;

  if (!base) {
    const token = resolvePublicToken();
    return token ? `${pathname}?token=${encodeURIComponent(token)}` : pathname;
  }

  const url = new URL(pathname, ensureTrailingSlash(base));
  const token = resolvePublicToken();
  if (token) {
    url.searchParams.set("token", token);
  }
  return url.toString();
}

function resolveRequestUrl(pathname: string): string {
  const base = typeof window === "undefined" ? resolveServerBridgeBase() : resolvePublicBridgeBase();
  if (!base) {
    return pathname;
  }

  return new URL(pathname, ensureTrailingSlash(base)).toString();
}

function resolveServerBridgeBase(): string {
  return process.env.BRIDGE_INTERNAL_URL
    ?? process.env.NEXT_PUBLIC_BRIDGE_URL
    ?? DEFAULT_BRIDGE_URL;
}

function resolvePublicBridgeBase(): string {
  return process.env.NEXT_PUBLIC_BRIDGE_URL ?? "";
}

function resolveServerToken(): string {
  if (typeof window !== "undefined") {
    return resolvePublicToken();
  }

  return process.env.BRIDGE_AUTH_TOKEN
    ?? process.env.NEXT_PUBLIC_BRIDGE_TOKEN
    ?? "";
}

function resolvePublicToken(): string {
  return process.env.NEXT_PUBLIC_BRIDGE_TOKEN ?? "";
}

function ensureTrailingSlash(base: string): string {
  return base.endsWith("/") ? base : `${base}/`;
}

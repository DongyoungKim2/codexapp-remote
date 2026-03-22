import type {
  AppServerConnectionState,
  ApprovalDecisionInput,
  CreateProjectInput,
  CreateThreadInput,
  CreateThreadMessageInput,
  ProjectTarget,
  RuntimeOptions,
  ThreadDetail,
  ThreadEvent,
  ThreadSummary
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

export async function listProjects(): Promise<ProjectTarget[]> {
  const payload = await request<{ projects: ProjectTarget[] }>("/api/projects");
  return payload.projects;
}

export async function createProject(input: CreateProjectInput): Promise<ProjectTarget> {
  const payload = await request<{ project: ProjectTarget }>("/api/projects", {
    method: "POST",
    body: JSON.stringify(input)
  });
  return payload.project;
}

export async function listThreads(projectId?: string): Promise<{
  threads: ThreadSummary[];
  connection: AppServerConnectionState;
}> {
  const suffix = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  return request(`/api/threads${suffix}`);
}

export async function createThread(input: CreateThreadInput): Promise<ThreadDetail> {
  const payload = await request<{ thread: ThreadDetail }>("/api/threads", {
    method: "POST",
    body: JSON.stringify(input)
  });
  return payload.thread;
}

export async function getThreadDetail(threadId: string): Promise<ThreadDetail> {
  const payload = await request<{ thread: ThreadDetail }>(`/api/threads/${threadId}`);
  return payload.thread;
}

export async function getRuntimeOptions(): Promise<RuntimeOptions> {
  return request<RuntimeOptions>("/api/runtime-options");
}

export async function sendThreadMessage(threadId: string, input: CreateThreadMessageInput): Promise<ThreadDetail> {
  const payload = await request<{ thread: ThreadDetail }>(`/api/threads/${threadId}/messages`, {
    method: "POST",
    body: JSON.stringify(input)
  });
  return payload.thread;
}

export async function interruptThread(threadId: string): Promise<ThreadDetail> {
  const payload = await request<{ thread: ThreadDetail }>(`/api/threads/${threadId}/interrupt`, {
    method: "POST",
    body: JSON.stringify({})
  });
  return payload.thread;
}

export async function resolveApproval(
  threadId: string,
  approvalId: string,
  input: ApprovalDecisionInput
): Promise<ThreadDetail> {
  const payload = await request<{ thread: ThreadDetail }>(`/api/threads/${threadId}/approvals/${approvalId}`, {
    method: "POST",
    body: JSON.stringify(input)
  });
  return payload.thread;
}

export async function archiveThread(threadId: string): Promise<ThreadDetail> {
  const payload = await request<{ thread: ThreadDetail }>(`/api/threads/${threadId}/archive`, {
    method: "POST",
    body: JSON.stringify({})
  });
  return payload.thread;
}

export function eventStreamUrl(threadId: string): string {
  const base = resolvePublicBridgeBase();
  const pathname = `/api/threads/${threadId}/events`;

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

export type LiveThreadEvent = ThreadEvent;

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

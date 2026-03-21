import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import readline from "node:readline";

import type { AppServerConnectionState, ApprovalDecisionInput, ApprovalScope } from "@codex-remote/shared";

import type { AppConfig } from "../lib/config.js";
import type {
  AppServerInitializeParams,
  AppServerInitializeResponse,
  AppServerNotification,
  AppServerServerRequest,
  AppServerThreadListParams,
  AppServerThreadListResponse,
  AppServerThreadReadResponse,
  AppServerThreadResumeParams,
  AppServerThreadResumeResponse,
  AppServerThreadStartParams,
  AppServerThreadStartResponse,
  AppServerTurnInterruptParams,
  AppServerTurnSteerParams,
  AppServerTurnSteerResponse,
  AppServerTurnStartParams,
  AppServerTurnStartResponse,
  RequestId
} from "../lib/app-server-protocol.js";
import { normalizeRequestId } from "../lib/app-server-protocol.js";
import { nowIso } from "../lib/utils.js";

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

export type AppServerEvent =
  | {
      type: "notification";
      notification: AppServerNotification;
    }
  | {
      type: "server_request";
      request: AppServerServerRequest;
    }
  | {
      type: "connection";
      connection: AppServerConnectionState;
    };

export type AppServerListener = (event: AppServerEvent) => void;

type SpawnProcess = typeof spawn;

export interface AppServerBridge {
  subscribe(listener: AppServerListener): () => void;
  getConnectionState(): AppServerConnectionState;
  startThread(params: AppServerThreadStartParams): Promise<AppServerThreadStartResponse>;
  resumeThread(params: AppServerThreadResumeParams): Promise<AppServerThreadResumeResponse>;
  readThread(threadId: string, includeTurns: boolean): Promise<AppServerThreadReadResponse>;
  listThreads(params?: AppServerThreadListParams): Promise<AppServerThreadListResponse>;
  startTurn(params: AppServerTurnStartParams): Promise<AppServerTurnStartResponse>;
  steerTurn(params: AppServerTurnSteerParams): Promise<AppServerTurnSteerResponse>;
  interruptTurn(params: AppServerTurnInterruptParams): Promise<void>;
  archiveThread(threadId: string): Promise<void>;
  resolveApproval(
    request: {
      id: string;
      method: string;
      rawParams: Record<string, unknown>;
    },
    input: ApprovalDecisionInput
  ): Promise<void>;
}

export class AppServerClient implements AppServerBridge {
  private child: ChildProcessWithoutNullStreams | null = null;
  private socket: WebSocket | null = null;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly listeners = new Set<AppServerListener>();
  private connection: AppServerConnectionState;
  private nextRequestId = 1;
  private startPromise: Promise<void> | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly spawnProcess: SpawnProcess = spawn
  ) {
    this.connection = {
      status: "stopped",
      startedAt: null,
      readyAt: null,
      lastError: null,
      transport: config.appServerTransport,
      endpoint: config.appServerTransport === "websocket" ? config.appServerUrl : null,
      binaryPath: config.codexBinaryPath,
      pid: null
    };
  }

  subscribe(listener: AppServerListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getConnectionState(): AppServerConnectionState {
    return this.connection;
  }

  async startThread(params: AppServerThreadStartParams): Promise<AppServerThreadStartResponse> {
    return this.sendRequest<AppServerThreadStartResponse>("thread/start", params);
  }

  async resumeThread(params: AppServerThreadResumeParams): Promise<AppServerThreadResumeResponse> {
    return this.sendRequest<AppServerThreadResumeResponse>("thread/resume", params);
  }

  async readThread(threadId: string, includeTurns: boolean): Promise<AppServerThreadReadResponse> {
    return this.sendRequest<AppServerThreadReadResponse>("thread/read", {
      threadId,
      includeTurns
    });
  }

  async listThreads(params: AppServerThreadListParams = {}): Promise<AppServerThreadListResponse> {
    return this.sendRequest<AppServerThreadListResponse>("thread/list", {
      limit: params.limit ?? 100,
      archived: params.archived ?? false,
      cursor: params.cursor ?? null
    });
  }

  async startTurn(params: AppServerTurnStartParams): Promise<AppServerTurnStartResponse> {
    return this.sendRequest<AppServerTurnStartResponse>("turn/start", params);
  }

  async steerTurn(params: AppServerTurnSteerParams): Promise<AppServerTurnSteerResponse> {
    return this.sendRequest<AppServerTurnSteerResponse>("turn/steer", params);
  }

  async interruptTurn(params: AppServerTurnInterruptParams): Promise<void> {
    await this.sendRequest<Record<string, never>>("turn/interrupt", params);
  }

  async archiveThread(threadId: string): Promise<void> {
    await this.sendRequest<Record<string, never>>("thread/archive", {
      threadId
    });
  }

  async resolveApproval(
    request: {
      id: string;
      method: string;
      rawParams: Record<string, unknown>;
    },
    input: ApprovalDecisionInput
  ): Promise<void> {
    const requestId = normalizeStoredRequestId(request.id);
    const rawParams = request.rawParams;

    switch (request.method) {
      case "item/commandExecution/requestApproval":
      case "item/fileChange/requestApproval": {
        const decision = mapCommandLikeDecision(input.decision, input.scope);
        await this.sendResponse(requestId, { decision });
        return;
      }

      case "item/permissions/requestApproval": {
        const permissions = input.decision === "approve"
          ? ((rawParams.permissions as Record<string, unknown> | undefined) ?? {})
          : {};
        const scope = input.scope === "session" ? "session" : "turn";
        await this.sendResponse(requestId, { permissions, scope });
        return;
      }

      default:
        throw new Error(`Unsupported approval request method: ${request.method}`);
    }
  }

  private async sendRequest<T>(method: string, params: unknown): Promise<T> {
    await this.ensureReady();
    const requestId = this.nextRequestId++;
    return this.sendRequestInternal<T>(requestId, method, params);
  }

  private async ensureReady(): Promise<void> {
    if (this.isTransportReady()) {
      return;
    }

    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.start();
    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  private async start(): Promise<void> {
    this.updateConnection({
      status: "connecting",
      startedAt: nowIso(),
      readyAt: null,
      lastError: null,
      transport: this.config.appServerTransport,
      endpoint: this.config.appServerTransport === "websocket" ? this.config.appServerUrl : null,
      pid: null
    });

    if (this.config.appServerTransport === "websocket") {
      await this.startWebSocketTransport();
      return;
    }

    await this.startSpawnTransport();
  }

  private async startSpawnTransport(): Promise<void> {
    const child = this.spawnProcess(this.config.codexBinaryPath, this.config.codexAppServerArgs, {
      cwd: this.config.rootDir,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"]
    });

    this.child = child;
    this.attachLineReaders(child);

    child.on("error", (error) => {
      if (this.child !== child) {
        return;
      }

      this.failAllPending(error instanceof Error ? error : new Error(String(error)));
      this.updateConnection({
        status: "error",
        lastError: error instanceof Error ? error.message : String(error),
        pid: null
      });
      this.child = null;
    });

    child.on("exit", (code, signal) => {
      if (this.child !== child) {
        return;
      }

      const detail = signal ? `signal ${signal}` : `code ${code ?? 1}`;
      this.failAllPending(new Error(`codex app-server exited with ${detail}`));
      this.updateConnection({
        status: "error",
        lastError: `codex app-server exited with ${detail}`,
        pid: null
      });
      this.child = null;
    });

    await this.initializeConnection();

    this.updateConnection({
      status: "ready",
      readyAt: nowIso(),
      lastError: null,
      pid: child.pid ?? null
    });
  }

  private async startWebSocketTransport(): Promise<void> {
    const WebSocketCtor = globalThis.WebSocket;
    if (!WebSocketCtor) {
      throw new Error("Global WebSocket is unavailable in this Node runtime");
    }
    if (!this.config.appServerUrl) {
      throw new Error("CODEX_REMOTE_APP_SERVER_URL is required for websocket transport");
    }

    const socket = new WebSocketCtor(this.config.appServerUrl);
    this.socket = socket;
    this.attachSocketListeners(socket);
    await this.waitForSocketOpen(socket);
    await this.initializeConnection();

    this.updateConnection({
      status: "ready",
      readyAt: nowIso(),
      lastError: null,
      pid: null
    });
  }

  private async initializeConnection(): Promise<void> {
    const params: AppServerInitializeParams = {
      clientInfo: {
        name: this.config.appClientName,
        title: this.config.appClientTitle,
        version: this.config.appClientVersion
      },
      capabilities: {
        experimentalApi: true
      }
    };

    await this.sendRequestInternal<AppServerInitializeResponse>(this.nextRequestId++, "initialize", params);
  }

  private async sendRequestInternal<T>(id: RequestId, method: string, params: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const requestId = normalizeRequestId(id);
      this.pending.set(requestId, {
        resolve: (value) => resolve(value as T),
        reject
      });

      void this.sendJsonMessage({ method, id, params }).catch((error) => {
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  private async sendResponse(id: RequestId, result: unknown): Promise<void> {
    await this.sendJsonMessage({ id, result });
  }

  private attachLineReaders(child: ChildProcessWithoutNullStreams): void {
    const stdout = readline.createInterface({ input: child.stdout });
    const stderr = readline.createInterface({ input: child.stderr });

    stdout.on("line", (line) => {
      this.handleLine(line);
    });

    stderr.on("line", (line) => {
      this.handleLine(line);
    });
  }

  private attachSocketListeners(socket: WebSocket): void {
    socket.addEventListener("message", (event) => {
      this.handleSocketMessage(event.data);
    });

    socket.addEventListener("close", (event) => {
      if (this.socket !== socket) {
        return;
      }

      const detail = formatSocketClose(event);
      this.failAllPending(new Error(`codex app-server websocket closed (${detail})`));
      this.updateConnection({
        status: "error",
        lastError: `codex app-server websocket closed (${detail})`,
        pid: null
      });
      this.socket = null;
    });
  }

  private async waitForSocketOpen(socket: WebSocket): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const handleOpen = () => {
        cleanup();
        resolve();
      };

      const handleError = () => {
        cleanup();
        reject(new Error(`Failed to connect to codex app-server websocket at ${this.config.appServerUrl}`));
      };

      const handleClose = (event: CloseEvent) => {
        cleanup();
        reject(new Error(`codex app-server websocket closed before ready (${formatSocketClose(event)})`));
      };

      const cleanup = () => {
        socket.removeEventListener("open", handleOpen);
        socket.removeEventListener("error", handleError);
        socket.removeEventListener("close", handleClose);
      };

      socket.addEventListener("open", handleOpen);
      socket.addEventListener("error", handleError);
      socket.addEventListener("close", handleClose);
    });
  }

  private handleSocketMessage(data: unknown): void {
    if (typeof data === "string") {
      this.handleIncomingText(data);
      return;
    }

    if (data instanceof ArrayBuffer) {
      this.handleIncomingText(Buffer.from(data).toString("utf8"));
      return;
    }

    if (ArrayBuffer.isView(data)) {
      this.handleIncomingText(Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("utf8"));
      return;
    }

    if (typeof Blob !== "undefined" && data instanceof Blob) {
      void data.text().then((text) => {
        this.handleIncomingText(text);
      });
    }
  }

  private handleIncomingText(text: string): void {
    for (const line of text.split(/\r?\n/)) {
      if (line) {
        this.handleLine(line);
      }
    }
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }

    if (!parsed || typeof parsed !== "object") {
      return;
    }

    const payload = parsed as {
      id?: RequestId;
      method?: string;
      result?: unknown;
      error?: { message?: string };
      params?: unknown;
    };

    if (payload.method && payload.id !== undefined) {
      this.emit({
        type: "server_request",
        request: payload as AppServerServerRequest
      });
      return;
    }

    if (payload.method) {
      this.emit({
        type: "notification",
        notification: payload as AppServerNotification
      });
      return;
    }

    if (payload.id === undefined) {
      return;
    }

    const pending = this.pending.get(normalizeRequestId(payload.id));
    if (!pending) {
      return;
    }

    this.pending.delete(normalizeRequestId(payload.id));
    if (payload.error) {
      pending.reject(new Error(payload.error.message ?? "codex app-server request failed"));
      return;
    }

    pending.resolve(payload.result);
  }

  private failAllPending(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.reject(error);
    }
    this.pending.clear();
  }

  private isTransportReady(): boolean {
    if (this.connection.status !== "ready") {
      return false;
    }

    if (this.config.appServerTransport === "websocket") {
      return this.socket?.readyState === WebSocket.OPEN;
    }

    return this.child !== null;
  }

  private async sendJsonMessage(payload: Record<string, unknown>): Promise<void> {
    const message = JSON.stringify(payload);

    if (this.config.appServerTransport === "websocket") {
      const socket = this.socket;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        throw new Error("codex app-server websocket is not connected");
      }

      socket.send(message);
      return;
    }

    const child = this.child;
    if (!child) {
      throw new Error("codex app-server is not running");
    }

    await new Promise<void>((resolve, reject) => {
      child.stdin.write(`${message}\n`, (error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });
  }

  private emit(event: AppServerEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private updateConnection(patch: Partial<AppServerConnectionState>): void {
    this.connection = {
      ...this.connection,
      ...patch
    };
    this.emit({
      type: "connection",
      connection: this.connection
    });
  }
}

function mapCommandLikeDecision(
  decision: ApprovalDecisionInput["decision"],
  scope: ApprovalScope | undefined
): "accept" | "acceptForSession" | "decline" {
  if (decision === "reject") {
    return "decline";
  }

  return scope === "session" ? "acceptForSession" : "accept";
}

function normalizeStoredRequestId(value: string): RequestId {
  const asNumber = Number(value);
  if (Number.isInteger(asNumber) && String(asNumber) === value) {
    return asNumber;
  }

  return value;
}

function formatSocketClose(event: CloseEvent): string {
  const reason = event.reason ? `: ${event.reason}` : "";
  return `code ${event.code}${reason}`;
}

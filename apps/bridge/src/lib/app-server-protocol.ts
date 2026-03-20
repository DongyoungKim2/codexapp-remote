export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue | undefined };

export type RequestId = number | string;

export type AppServerApprovalPolicy =
  | "untrusted"
  | "on-failure"
  | "on-request"
  | "never"
  | {
      granular: {
        sandbox_approval: boolean;
        rules: boolean;
        skill_approval: boolean;
        request_permissions: boolean;
        mcp_elicitations: boolean;
      };
    };

export type AppServerSandboxMode =
  | "read-only"
  | "workspace-write"
  | "danger-full-access";

export type AppServerReadOnlyAccess =
  | {
      type: "restricted";
      includePlatformDefaults: boolean;
      readableRoots: string[];
    }
  | {
      type: "fullAccess";
    };

export type AppServerSandboxPolicy =
  | {
      type: "dangerFullAccess";
    }
  | {
      type: "readOnly";
      access: AppServerReadOnlyAccess;
      networkAccess: boolean;
    }
  | {
      type: "workspaceWrite";
      writableRoots: string[];
      readOnlyAccess: AppServerReadOnlyAccess;
      networkAccess: boolean;
      excludeTmpdirEnvVar: boolean;
      excludeSlashTmp: boolean;
    }
  | {
      type: "externalSandbox";
      networkAccess: "restricted" | "enabled";
    };

export type AppServerClientInfo = {
  name: string;
  title: string | null;
  version: string;
};

export type AppServerInitializeParams = {
  clientInfo: AppServerClientInfo;
  capabilities: {
    experimentalApi: boolean;
    optOutNotificationMethods?: string[] | null;
  } | null;
};

export type AppServerInitializeResponse = {
  userAgent: string;
  platformFamily: string;
  platformOs: string;
};

export type AppServerThreadStatus =
  | { type: "notLoaded" }
  | { type: "idle" }
  | { type: "systemError" }
  | { type: "active"; activeFlags: string[] };

export type AppServerTurnStatus =
  | "completed"
  | "interrupted"
  | "failed"
  | "inProgress";

export type AppServerUserInput =
  | {
      type: "text";
      text: string;
      text_elements: Array<Record<string, JsonValue>>;
    }
  | {
      type: "image";
      url: string;
    }
  | {
      type: "localImage";
      path: string;
    }
  | {
      type: "skill";
      name: string;
      path: string;
    }
  | {
      type: "mention";
      name: string;
      path: string;
    };

export type AppServerThreadItem =
  | {
      type: "userMessage";
      id: string;
      content: AppServerUserInput[];
    }
  | {
      type: "agentMessage";
      id: string;
      text: string;
      phase: string | null;
    }
  | {
      type: "plan";
      id: string;
      text: string;
    }
  | {
      type: "reasoning";
      id: string;
      summary: string[];
      content: string[];
    }
  | {
      type: "commandExecution";
      id: string;
      command: string;
      cwd: string;
      processId: string | null;
      status: string;
      aggregatedOutput: string | null;
      exitCode: number | null;
      durationMs: number | null;
    }
  | {
      type: "fileChange";
      id: string;
      changes: Array<{
        filePath?: string | null;
        changeType?: string | null;
        status?: string | null;
      }>;
      status: string;
    }
  | {
      type: string;
      id: string;
      [key: string]: unknown;
    };

export type AppServerTurn = {
  id: string;
  items: AppServerThreadItem[];
  status: AppServerTurnStatus;
  error: {
    message?: string | null;
  } | null;
};

export type AppServerThread = {
  id: string;
  preview: string;
  ephemeral: boolean;
  modelProvider: string;
  createdAt: number;
  updatedAt: number;
  status: AppServerThreadStatus;
  path: string | null;
  cwd: string;
  cliVersion: string;
  source: unknown;
  agentNickname: string | null;
  agentRole: string | null;
  gitInfo: {
    sha?: string | null;
    branch?: string | null;
    originUrl?: string | null;
  } | null;
  name: string | null;
  turns: AppServerTurn[];
};

export type AppServerThreadStartParams = {
  cwd?: string | null;
  approvalPolicy?: AppServerApprovalPolicy | null;
  approvalsReviewer?: string | null;
  sandbox?: AppServerSandboxMode | null;
  config?: Record<string, JsonValue> | null;
  serviceName?: string | null;
  baseInstructions?: string | null;
  developerInstructions?: string | null;
  personality?: string | null;
  ephemeral?: boolean | null;
  experimentalRawEvents: boolean;
  persistExtendedHistory: boolean;
};

export type AppServerThreadStartResponse = {
  thread: AppServerThread;
  model: string;
  modelProvider: string;
  serviceTier: string | null;
  cwd: string;
  approvalPolicy: AppServerApprovalPolicy;
  approvalsReviewer: string;
  sandbox: AppServerSandboxPolicy;
  reasoningEffort: string | null;
};

export type AppServerThreadResumeParams = {
  threadId: string;
  cwd?: string | null;
  approvalPolicy?: AppServerApprovalPolicy | null;
  approvalsReviewer?: string | null;
  sandbox?: AppServerSandboxMode | null;
  config?: Record<string, JsonValue> | null;
  baseInstructions?: string | null;
  developerInstructions?: string | null;
  personality?: string | null;
  persistExtendedHistory: boolean;
};

export type AppServerThreadResumeResponse = AppServerThreadStartResponse;

export type AppServerThreadReadResponse = {
  thread: AppServerThread;
};

export type AppServerThreadListParams = {
  limit?: number;
  archived?: boolean;
  cursor?: string | null;
};

export type AppServerThreadListResponse = {
  data: AppServerThread[];
  nextCursor: string | null;
};

export type AppServerTurnStartParams = {
  threadId: string;
  input: AppServerUserInput[];
  cwd?: string | null;
  approvalPolicy?: AppServerApprovalPolicy | null;
  approvalsReviewer?: string | null;
  sandboxPolicy?: AppServerSandboxPolicy | null;
};

export type AppServerTurnStartResponse = {
  turn: AppServerTurn;
};

export type AppServerTurnSteerParams = {
  threadId: string;
  input: AppServerUserInput[];
  expectedTurnId: string;
};

export type AppServerTurnSteerResponse = {
  turnId: string;
};

export type AppServerTurnInterruptParams = {
  threadId: string;
  turnId: string;
};

export type AppServerThreadStartedNotification = {
  thread: AppServerThread;
};

export type AppServerThreadStatusChangedNotification = {
  threadId: string;
  status: AppServerThreadStatus;
};

export type AppServerTurnStartedNotification = {
  threadId: string;
  turn: AppServerTurn;
};

export type AppServerTurnCompletedNotification = {
  threadId: string;
  turn: AppServerTurn;
};

export type AppServerItemStartedNotification = {
  item: AppServerThreadItem;
  threadId: string;
  turnId: string;
};

export type AppServerItemCompletedNotification = AppServerItemStartedNotification;

export type AppServerAgentMessageDeltaNotification = {
  threadId: string;
  turnId: string;
  itemId: string;
  delta: string;
};

export type AppServerPlanDeltaNotification = {
  threadId: string;
  turnId: string;
  itemId: string;
  delta: string;
};

export type AppServerCommandOutputDeltaNotification = {
  threadId: string;
  turnId: string;
  itemId: string;
  delta: string;
};

export type AppServerFileOutputDeltaNotification = {
  threadId: string;
  turnId: string;
  itemId: string;
  delta: string;
};

export type AppServerServerRequestResolvedNotification = {
  threadId: string;
  requestId: RequestId;
};

export type AppServerNotification =
  | {
      method: "thread/started";
      params: AppServerThreadStartedNotification;
    }
  | {
      method: "thread/status/changed";
      params: AppServerThreadStatusChangedNotification;
    }
  | {
      method: "thread/archived";
      params: { threadId: string };
    }
  | {
      method: "thread/unarchived";
      params: { threadId: string };
    }
  | {
      method: "thread/name/updated";
      params: { threadId: string; name: string | null };
    }
  | {
      method: "turn/started";
      params: AppServerTurnStartedNotification;
    }
  | {
      method: "turn/completed";
      params: AppServerTurnCompletedNotification;
    }
  | {
      method: "item/started";
      params: AppServerItemStartedNotification;
    }
  | {
      method: "item/completed";
      params: AppServerItemCompletedNotification;
    }
  | {
      method: "item/agentMessage/delta";
      params: AppServerAgentMessageDeltaNotification;
    }
  | {
      method: "item/plan/delta";
      params: AppServerPlanDeltaNotification;
    }
  | {
      method: "item/commandExecution/outputDelta";
      params: AppServerCommandOutputDeltaNotification;
    }
  | {
      method: "item/fileChange/outputDelta";
      params: AppServerFileOutputDeltaNotification;
    }
  | {
      method: "serverRequest/resolved";
      params: AppServerServerRequestResolvedNotification;
    }
  | {
      method: "error";
      params: {
        threadId?: string | null;
        message?: string | null;
      };
    };

export type AppServerCommandExecutionRequestApprovalParams = {
  threadId: string;
  turnId: string;
  itemId: string;
  approvalId?: string | null;
  reason?: string | null;
  command?: string | null;
  cwd?: string | null;
  additionalPermissions?: {
    network: unknown;
    fileSystem: unknown;
    macos: unknown;
  } | null;
  availableDecisions?: unknown[] | null;
};

export type AppServerFileChangeRequestApprovalParams = {
  threadId: string;
  turnId: string;
  itemId: string;
  reason?: string | null;
  grantRoot?: string | null;
};

export type AppServerPermissionsRequestApprovalParams = {
  threadId: string;
  turnId: string;
  itemId: string;
  reason: string | null;
  permissions: {
    network: unknown;
    fileSystem: unknown;
    macos: unknown;
  };
};

export type AppServerServerRequest =
  | {
      method: "item/commandExecution/requestApproval";
      id: RequestId;
      params: AppServerCommandExecutionRequestApprovalParams;
    }
  | {
      method: "item/fileChange/requestApproval";
      id: RequestId;
      params: AppServerFileChangeRequestApprovalParams;
    }
  | {
      method: "item/permissions/requestApproval";
      id: RequestId;
      params: AppServerPermissionsRequestApprovalParams;
    }
  | {
      method: string;
      id: RequestId;
      params: Record<string, unknown>;
    };

export function buildTextInput(text: string): AppServerUserInput {
  return {
    type: "text",
    text,
    text_elements: []
  };
}

export function buildSandboxPolicy(
  cwd: string,
  mode: AppServerSandboxMode
): AppServerSandboxPolicy {
  switch (mode) {
    case "danger-full-access":
      return { type: "dangerFullAccess" };
    case "read-only":
      return {
        type: "readOnly",
        access: { type: "fullAccess" },
        networkAccess: false
      };
    case "workspace-write":
    default:
      return {
        type: "workspaceWrite",
        writableRoots: [cwd],
        readOnlyAccess: { type: "fullAccess" },
        networkAccess: false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false
      };
  }
}

export function normalizeRequestId(id: RequestId): string {
  return String(id);
}

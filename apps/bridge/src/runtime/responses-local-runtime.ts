import OpenAI from "openai";
import type {
  ApprovalKind,
  ApprovalResolution,
  ArtifactKind,
  RuntimeAdapter,
  RuntimeRunContext,
  RunEvent
} from "@codex-remote/shared";

import type { AppConfig } from "../lib/config.js";
import { runProcess, spawnShellCommand } from "../lib/shell.js";
import { toPreview } from "../lib/utils.js";
import { EventService } from "../services/event-service.js";
import { PolicyService } from "../services/policy.js";
import { Store } from "../services/store.js";
import { WorktreeManager } from "../services/worktree-manager.js";

type PendingApproval = {
  requestId: string;
  kind: ApprovalKind;
  resolve: (result: { approved: boolean; scope: "once" | "run"; note?: string }) => void;
};

type RunController = {
  abortController: AbortController;
  currentChild: ReturnType<typeof spawnShellCommand> | null;
  stopped: boolean;
  grantedKinds: Set<ApprovalKind>;
  pendingApproval: PendingApproval | null;
};

export class ResponsesLocalRuntimeAdapter implements RuntimeAdapter {
  readonly backend = "responses_local" as const;

  private readonly client: OpenAI | null;
  private readonly controllers = new Map<string, RunController>();

  constructor(
    private readonly config: AppConfig,
    private readonly store: Store,
    private readonly events: EventService,
    private readonly policy: PolicyService,
    private readonly worktrees: WorktreeManager
  ) {
    this.client = config.openAiApiKey ? new OpenAI({ apiKey: config.openAiApiKey }) : null;
  }

  async startRun(context: RuntimeRunContext): Promise<void> {
    const controller: RunController = {
      abortController: new AbortController(),
      currentChild: null,
      stopped: false,
      grantedKinds: new Set<ApprovalKind>(),
      pendingApproval: null
    };

    this.controllers.set(context.run.id, controller);

    await this.store.updateRun(context.run.id, {
      status: "running",
      startedAt: context.run.startedAt ?? new Date().toISOString()
    });
    await this.events.publish(context.run.id, "run.started", {
      title: "Run started",
      message: "The bridge started the run in a managed worktree."
    });

    try {
      if (!this.client) {
        throw new Error("OPENAI_API_KEY is not set, so the responses_local runtime cannot start.");
      }

      const baseInstruction = buildModelInstruction(context);
      const initialResponse = await this.client.responses.create({
        model: this.config.openAiModel,
        instructions: baseInstruction,
        input: context.run.instruction,
        tools: [
          {
            type: "shell",
            environment: {
              type: "local"
            }
          }
        ]
      } as never);

      await this.loopResponses(context, initialResponse, controller);

      const artifacts = await this.collectArtifacts(context);
      for (const [kind, content] of Object.entries(artifacts) as [ArtifactKind, string][]) {
        if (content.trim()) {
          await this.events.putArtifact(context.run.id, kind, content);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Run failed";

      if (controller.stopped || message === "Run stopped") {
        await this.store.updateRun(context.run.id, {
          status: "stopped",
          finishedAt: new Date().toISOString()
        });
        await this.events.publish(context.run.id, "run.stopped", {
          title: "Run stopped",
          message: "The operator stopped this run."
        });
      } else {
        await this.store.updateRun(context.run.id, {
          status: "failed",
          finishedAt: new Date().toISOString(),
          finalSummary: message
        });
        await this.events.putArtifact(context.run.id, "error", message);
        await this.events.publish(context.run.id, "run.failed", {
          title: "Run failed",
          message,
          data: {
            error: message
          }
        });
      }
    } finally {
      this.controllers.delete(context.run.id);
    }
  }

  streamRun(runId: string): AsyncIterable<RunEvent> {
    return this.events.stream(runId);
  }

  async resolveApproval(runId: string, resolution: ApprovalResolution): Promise<void> {
    const controller = this.controllers.get(runId);
    if (!controller?.pendingApproval || controller.pendingApproval.requestId !== resolution.requestId) {
      throw new Error(`Run ${runId} does not have a matching pending approval.`);
    }

    const approval = await this.store.resolveApproval({
      requestId: resolution.requestId,
      approved: resolution.approved,
      scope: resolution.scope,
      ...(resolution.note ? { note: resolution.note } : {})
    });

    if (resolution.approved && resolution.scope === "run") {
      controller.grantedKinds.add(controller.pendingApproval.kind);
    }

    await this.events.publish(runId, "approval.resolved", {
      title: approval.kind,
      message: resolution.approved ? "Approval granted." : "Approval rejected.",
      data: {
        requestId: approval.id,
        scope: resolution.scope,
        approved: resolution.approved,
        note: resolution.note ?? null
      }
    });

    await this.store.updateRun(runId, { status: "running" });

    const pending = controller.pendingApproval;
    controller.pendingApproval = null;
    pending.resolve({
      approved: resolution.approved,
      scope: resolution.scope,
      ...(resolution.note ? { note: resolution.note } : {})
    });
  }

  async stopRun(runId: string): Promise<void> {
    const controller = this.controllers.get(runId);
    if (!controller) {
      await this.store.updateRun(runId, {
        status: "stopped",
        finishedAt: new Date().toISOString()
      });
      return;
    }

    controller.stopped = true;
    controller.abortController.abort();
    controller.currentChild?.kill("SIGTERM");

    if (controller.pendingApproval) {
      controller.pendingApproval.resolve({
        approved: false,
        scope: "once",
        note: "Run stopped"
      });
      controller.pendingApproval = null;
    }
  }

  async retryRun(context: RuntimeRunContext): Promise<void> {
    await this.startRun(context);
  }

  async collectArtifacts(context: RuntimeRunContext): Promise<Partial<Record<ArtifactKind, string>>> {
    const run = await this.store.getRun(context.run.id);
    const events = await this.store.listEvents(context.run.id);
    const statusResult = await runProcess("git", ["-C", context.worktreePath, "status", "--short"]);
    const diffResult = await runProcess("git", ["-C", context.worktreePath, "diff", "--no-ext-diff"]);

    const commandLines = events
      .filter((event) => event.type === "command.completed")
      .map((event) => {
        const command = String(event.data.command ?? "");
        const exitCode = Number(event.data.exitCode ?? 1);
        return `$ ${command}\n(exit ${exitCode})`;
      })
      .join("\n\n");

    const testLines = events
      .filter((event) => event.type === "command.completed")
      .filter((event) => {
        const command = String(event.data.command ?? "");
        return /\b(test|vitest|jest|pytest|cargo test|pnpm test|npm test)\b/i.test(command)
          || /\b(build|pnpm build|npm run build|cargo build)\b/i.test(command);
      })
      .map((event) => {
        const command = String(event.data.command ?? "");
        const output = String(event.data.output ?? "");
        return `$ ${command}\n${output}`;
      })
      .join("\n\n");

    return {
      summary: run?.finalSummary ?? "",
      status: statusResult.stdout.trim(),
      diff: diffResult.stdout.trim(),
      commands: commandLines,
      tests: testLines
    };
  }

  private async loopResponses(context: RuntimeRunContext, response: any, controller: RunController): Promise<void> {
    let currentResponse = response;
    let lastPlanMessage = "";

    while (true) {
      if (controller.stopped) {
        throw new Error("Run stopped");
      }

      const planText = extractResponseText(currentResponse);
      if (planText && planText !== lastPlanMessage) {
        lastPlanMessage = planText;
        await this.events.publish(context.run.id, "plan.updated", {
          title: "Model update",
          message: planText
        });
      }

      const shellCalls = Array.isArray(currentResponse.output)
        ? currentResponse.output.filter((item: any) => item?.type === "shell_call")
        : [];

      if (!shellCalls.length) {
        const summary = planText || currentResponse.output_text || "Run completed.";
        await this.store.updateRun(context.run.id, {
          status: "done",
          finalSummary: summary,
          finishedAt: new Date().toISOString()
        });
        await this.events.putArtifact(context.run.id, "summary", summary);
        await this.events.publish(context.run.id, "run.completed", {
          title: "Run completed",
          message: summary
        });
        return;
      }

      const outputs: any[] = [];

      for (const shellCall of shellCalls) {
        if (controller.stopped) {
          throw new Error("Run stopped");
        }

        const command = extractShellCommand(shellCall);
        const callId = String(shellCall.call_id ?? shellCall.id);
        const assessment = this.policy.classify(command, context.run.policyProfile, context.worktreePath);

        await this.events.publish(context.run.id, "command.started", {
          title: command,
          message: "Shell command proposed by the model.",
          data: {
            command,
            callId
          }
        });

        if (assessment.blockedReason) {
          await this.events.publish(context.run.id, "command.completed", {
            title: command,
            message: assessment.blockedReason,
            data: {
              command,
              callId,
              exitCode: 1,
              output: assessment.blockedReason
            }
          });
          outputs.push({
            type: "shell_call_output",
            call_id: callId,
            output: assessment.blockedReason,
            exit_code: 1
          });
          continue;
        }

        const approval = await this.requireApprovalIfNeeded(context, controller, command, assessment.requiresApproval);
        if (!approval) {
          const message = "Command rejected by operator.";
          outputs.push({
            type: "shell_call_output",
            call_id: callId,
            output: message,
            exit_code: 1
          });
          await this.events.publish(context.run.id, "command.completed", {
            title: command,
            message,
            data: {
              command,
              callId,
              exitCode: 1,
              output: message
            }
          });
          continue;
        }

        const before = await this.worktrees.listChangedFiles(context.worktreePath);
        const result = await this.executeShellCommand(command, context.worktreePath, controller);
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();

        await this.events.publish(context.run.id, "command.completed", {
          title: command,
          message: result.exitCode === 0 ? "Command completed." : "Command failed.",
          data: {
            command,
            callId,
            exitCode: result.exitCode,
            durationMs: result.durationMs,
            output: toPreview(output, 1200)
          }
        });

        const after = await this.worktrees.listChangedFiles(context.worktreePath);
        for (const [filePath, status] of after.entries()) {
          if (before.get(filePath) !== status) {
            await this.events.publish(context.run.id, "file.changed", {
              title: filePath,
              message: `Detected file change: ${status}`,
              data: {
                filePath,
                status,
                command
              }
            });
          }
        }

        outputs.push({
          type: "shell_call_output",
          call_id: callId,
          output,
          exit_code: result.exitCode
        });
      }

      currentResponse = await this.client!.responses.create({
        model: this.config.openAiModel,
        previous_response_id: currentResponse.id,
        input: outputs
      } as never);
    }
  }

  private async requireApprovalIfNeeded(
    context: RuntimeRunContext,
    controller: RunController,
    command: string,
    kinds: ApprovalKind[]
  ): Promise<boolean> {
    const missing = kinds.filter((kind) => !controller.grantedKinds.has(kind));
    if (!missing.length) {
      return true;
    }

    const kind = priorityApprovalKind(missing);
    const request = await this.store.createApproval({
      runId: context.run.id,
      kind,
      command
    });

    await this.store.updateRun(context.run.id, { status: "waiting_approval" });
    await this.events.publish(context.run.id, "approval.requested", {
      title: kind,
      message: `Approval required for: ${command}`,
      data: {
        requestId: request.id,
        kind,
        command
      }
    });

    const resolution = await new Promise<{ approved: boolean; scope: "once" | "run"; note?: string }>((resolve) => {
      controller.pendingApproval = {
        requestId: request.id,
        kind,
        resolve
      };
    });

    return resolution.approved;
  }

  private async executeShellCommand(
    command: string,
    cwd: string,
    controller: RunController
  ): Promise<{ stdout: string; stderr: string; exitCode: number; durationMs: number }> {
    const child = spawnShellCommand(command, {
      cwd,
      env: {
        ...process.env,
        CODEX_REMOTE_WORKTREE: cwd
      },
      signal: controller.abortController.signal
    });

    controller.currentChild = child;
    const startedAt = Date.now();

    return new Promise((resolve, reject) => {
      let stdout = "";
      let stderr = "";

      child.stdout?.on("data", (chunk) => {
        stdout += chunk.toString();
      });

      child.stderr?.on("data", (chunk) => {
        stderr += chunk.toString();
      });

      child.on("error", (error) => {
        controller.currentChild = null;
        reject(error);
      });

      child.on("close", (exitCode) => {
        controller.currentChild = null;
        resolve({
          stdout,
          stderr,
          exitCode: exitCode ?? 1,
          durationMs: Date.now() - startedAt
        });
      });
    });
  }
}

function buildModelInstruction(context: RuntimeRunContext): string {
  const checks = [
    context.run.checks.build ? "build" : null,
    context.run.checks.test ? "test" : null
  ].filter(Boolean);

  return [
    "You are operating in a local Mac shell environment through a remote control bridge.",
    `Stay inside this git worktree: ${context.worktreePath}.`,
    "Use non-interactive shell commands only.",
    "Do not run git commit, git push, or create pull requests.",
    "Explain your intent briefly before major command batches so the bridge can surface progress.",
    checks.length
      ? `Before finishing, run the requested checks if they make sense for the repo: ${checks.join(", ")}.`
      : "No explicit build or test check was requested.",
    "End with a concise summary of changed files, key commands, and remaining risks."
  ].join(" ");
}

function extractResponseText(response: any): string {
  if (typeof response?.output_text === "string" && response.output_text.trim()) {
    return response.output_text.trim();
  }

  const parts: string[] = [];
  if (Array.isArray(response?.output)) {
    for (const item of response.output) {
      if (item?.type === "message" && Array.isArray(item.content)) {
        for (const content of item.content) {
          if (content?.type === "output_text" && typeof content.text === "string") {
            parts.push(content.text);
          }
        }
      }

      if (item?.summary && Array.isArray(item.summary)) {
        for (const summaryItem of item.summary) {
          if (typeof summaryItem?.text === "string") {
            parts.push(summaryItem.text);
          }
        }
      }
    }
  }

  return parts.join("\n").trim();
}

function extractShellCommand(shellCall: any): string {
  if (typeof shellCall?.command === "string") {
    return shellCall.command;
  }
  if (typeof shellCall?.input === "string") {
    return shellCall.input;
  }
  if (typeof shellCall?.arguments === "string") {
    return shellCall.arguments;
  }
  return "";
}

function priorityApprovalKind(kinds: ApprovalKind[]): ApprovalKind {
  if (kinds.includes("dangerous_command")) {
    return "dangerous_command";
  }
  if (kinds.includes("network_command")) {
    return "network_command";
  }
  if (kinds.includes("git_push")) {
    return "git_push";
  }
  return "write_command";
}

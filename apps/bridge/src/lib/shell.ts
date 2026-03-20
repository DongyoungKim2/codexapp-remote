import { spawn } from "node:child_process";

export type CommandResult = {
  stdout: string;
  stderr: string;
  exitCode: number;
  signal: NodeJS.Signals | null;
  durationMs: number;
};

type RunCommandOptions = {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
};

export async function runProcess(
  file: string,
  args: string[],
  options: RunCommandOptions = {}
): Promise<CommandResult> {
  const startedAt = Date.now();

  return new Promise<CommandResult>((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env,
      signal: options.signal,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      reject(error);
    });

    child.on("close", (exitCode, signal) => {
      resolve({
        stdout,
        stderr,
        exitCode: exitCode ?? 1,
        signal,
        durationMs: Date.now() - startedAt
      });
    });
  });
}

export function spawnShellCommand(
  command: string,
  options: RunCommandOptions = {}
): ReturnType<typeof spawn> {
  return spawn("/bin/zsh", ["-lc", command], {
    cwd: options.cwd,
    env: options.env,
    signal: options.signal,
    stdio: ["ignore", "pipe", "pipe"]
  });
}


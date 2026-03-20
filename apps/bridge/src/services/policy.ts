import path from "node:path";

import type { ApprovalKind, PolicyProfile } from "@codex-remote/shared";

const DANGEROUS_PATTERNS = [
  /\bsudo\b/i,
  /\brm\s+-rf\s+\/(?![A-Za-z0-9._-])/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bdiskutil\s+erase/i,
  /\bchmod\s+-R\s+777\s+\//i,
  /\bchown\s+-R\s+\//i
];

const NETWORK_PATTERNS = [
  /\bcurl\b/i,
  /\bwget\b/i,
  /\bscp\b/i,
  /\bssh\b/i,
  /\bgit\s+clone\b/i,
  /\bnpm\s+install\b/i,
  /\bpnpm\s+add\b/i,
  /\byarn\s+add\b/i,
  /\bpip\s+install\b/i,
  /\bbrew\s+install\b/i
];

const WRITE_PATTERNS = [
  /\bapply_patch\b/i,
  /\btee\b/i,
  /\btouch\b/i,
  /\bmkdir\b/i,
  /\bcp\b/i,
  /\bmv\b/i,
  /\brm\b/i,
  /\bcat\s+>|\bcat\s+>>/i,
  /\bsed\s+-i\b/i,
  /\bperl\s+-i\b/i,
  />{1,2}/,
  /\bgit\s+add\b/i,
  /\bgit\s+checkout\b/i,
  /\bgit\s+switch\b/i
];

const BLOCKED_PATTERNS = [
  /\bgit\s+commit\b/i,
  /\bgit\s+push\b/i,
  /\bgh\s+pr\b/i
];

type CommandAssessment = {
  requiresApproval: ApprovalKind[];
  blockedReason: string | null;
  pathEscape: boolean;
};

export class PolicyService {
  classify(command: string, profile: PolicyProfile, worktreePath: string): CommandAssessment {
    const normalized = command.trim();
    const pathEscape = containsPathEscape(normalized, worktreePath);

    if (BLOCKED_PATTERNS.some((pattern) => pattern.test(normalized))) {
      return {
        requiresApproval: [],
        blockedReason: "The bridge blocks commit, push, and PR commands. Use explicit action endpoints instead.",
        pathEscape
      };
    }

    const required = new Set<ApprovalKind>();

    if (pathEscape) {
      required.add("dangerous_command");
    }

    if (DANGEROUS_PATTERNS.some((pattern) => pattern.test(normalized))) {
      required.add("dangerous_command");
    }

    if (NETWORK_PATTERNS.some((pattern) => pattern.test(normalized))) {
      required.add("network_command");
    }

    if (/\bgit\s+push\b/i.test(normalized)) {
      required.add("git_push");
    }

    if (WRITE_PATTERNS.some((pattern) => pattern.test(normalized)) && profile === "review") {
      required.add("write_command");
    }

    return {
      requiresApproval: Array.from(required),
      blockedReason: null,
      pathEscape
    };
  }
}

export function containsPathEscape(command: string, worktreePath: string): boolean {
  const tokens = command.match(/(?:~\/|\/)[^\s'"]+/g) ?? [];
  if (!tokens.length) {
    return false;
  }

  const normalizedWorktree = path.resolve(worktreePath);

  return tokens.some((token) => {
    if (token.startsWith("~/")) {
      return true;
    }

    const normalized = path.resolve(token);
    return !normalized.startsWith(normalizedWorktree);
  });
}


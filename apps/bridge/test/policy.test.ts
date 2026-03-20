import { describe, expect, it } from "vitest";

import { PolicyService, containsPathEscape } from "../src/services/policy.js";

describe("PolicyService", () => {
  const service = new PolicyService();
  const worktreePath = "/tmp/codex/worktree";

  it("requires approval for write commands in review mode", () => {
    const result = service.classify("touch README.md", "review", worktreePath);
    expect(result.requiresApproval).toContain("write_command");
  });

  it("allows basic write commands in operator mode", () => {
    const result = service.classify("touch README.md", "operator", worktreePath);
    expect(result.requiresApproval).not.toContain("write_command");
  });

  it("flags network and dangerous commands", () => {
    const network = service.classify("curl https://example.com", "operator", worktreePath);
    const dangerous = service.classify("sudo rm -rf /", "operator", worktreePath);

    expect(network.requiresApproval).toContain("network_command");
    expect(dangerous.requiresApproval).toContain("dangerous_command");
  });

  it("blocks explicit commit and push commands", () => {
    const result = service.classify("git commit -m 'ship it'", "operator", worktreePath);
    expect(result.blockedReason).toMatch(/blocks commit/i);
  });

  it("detects absolute path escapes outside the managed worktree", () => {
    expect(containsPathEscape("cat /tmp/codex/worktree/src/index.ts", worktreePath)).toBe(false);
    expect(containsPathEscape("cat /Users/someone/.ssh/config", worktreePath)).toBe(true);
  });
});


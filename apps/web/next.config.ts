import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@codex-remote/shared"],
  experimental: {
    externalDir: true
  }
};

export default nextConfig;


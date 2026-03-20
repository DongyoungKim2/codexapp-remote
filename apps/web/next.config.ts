import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@codex-remote/shared"],
  experimental: {
    externalDir: true
  }
};

export default nextConfig;

import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["better-sqlite3", "fluent-ffmpeg"],
  outputFileTracingRoot: path.resolve(process.cwd()),
};

export default nextConfig;

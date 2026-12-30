import type { NextConfig } from "next";

const apiOrigin = process.env.MYSTERY_ATLAS_API_ORIGIN ?? "http://127.0.0.1:8010";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  devIndicators: false,
  experimental: {
    turbopackPluginRuntimeStrategy: "workerThreads",
    proxyClientMaxBodySize: "10gb",
    proxyTimeout: 300_000,
  },
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${apiOrigin}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;

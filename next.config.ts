import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Chat file uploads go through a server action (sendFile); documents may be up to 15 MB.
    serverActions: { bodySizeLimit: '16mb' },
  },
};

export default nextConfig;

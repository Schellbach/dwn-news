import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@dwn-news/core', '@dwn-news/protocols'],
  // The Enbox stack is browser-first; everything DWN-related runs client-side.
  reactStrictMode: true,
};

export default nextConfig;

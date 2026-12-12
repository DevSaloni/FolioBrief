import type { NextConfig } from 'next';

function getAllowedDevOrigins(): string[] {
  const origins = new Set<string>(['localhost', '127.0.0.1', '*.run.app']);
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      origins.add(new URL(appUrl).hostname);
    } catch {
      // Ignore invalid APP_URL
    }
  }
  return Array.from(origins);
}

const nextConfig: NextConfig = {
  devIndicators: false,
  allowedDevOrigins: getAllowedDevOrigins(),
  async rewrites() {
    // When NEXT_PUBLIC_API_URL is unset (same-origin local dev or single-origin proxy),
    // forward /api/* requests to the separate Express backend service.
    if (process.env.NEXT_PUBLIC_API_URL) {
      return [];
    }
    const backendUrl = (process.env.BACKEND_INTERNAL_URL || 'http://127.0.0.1:4000').replace(
      /\/+$/,
      ''
    );
    return [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;

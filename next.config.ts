import type { NextConfig } from 'next';

// HTML, API responses and the PWA manifest must never be served from a stale
// cache (Chrome iOS kept showing the pre-Milestones page after a deploy).
// Hashed /_next/static assets keep their immutable caching.
const NO_STORE = [
  { key: 'Cache-Control', value: 'no-cache, no-store, max-age=0, must-revalidate' },
  { key: 'Pragma', value: 'no-cache' },
  { key: 'Expires', value: '0' },
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      { source: '/', headers: NO_STORE },
      { source: '/api/:path*', headers: NO_STORE },
      { source: '/manifest.webmanifest', headers: NO_STORE },
    ];
  },
};
export default nextConfig;

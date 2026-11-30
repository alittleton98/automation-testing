import type { NextConfig } from 'next';
import path from 'node:path';

const root = path.join(import.meta.dirname, '../../');
const nextConfig: NextConfig = {
  // A self-contained server for the production image and for systemd. See infra/.
  output: 'standalone',
  outputFileTracingRoot: root,
  turbopack: { root },
  poweredByHeader: false,
};
export default nextConfig;

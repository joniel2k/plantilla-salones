import type { NextConfig } from 'next';
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';

const nextConfig: NextConfig = {};

export default nextConfig;

// Gives `next dev` the same bindings (D1, R2, Email) as the deployed Worker, backed by local storage.
initOpenNextCloudflareForDev();

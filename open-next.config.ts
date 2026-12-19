import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// Pages here are dynamic (agenda data), so no incremental cache is configured.
export default defineCloudflareConfig({});

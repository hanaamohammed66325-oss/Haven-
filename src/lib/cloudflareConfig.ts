/** An empty URL leaves both Cloudflare adapters dormant in local builds. */
export const CLOUDFLARE_API_URL = (process.env.NEXT_PUBLIC_CLOUDFLARE_API_URL ?? "").replace(/\/$/, "");
export const NOTES_CLOUD_SYNC_ENABLED = process.env.NEXT_PUBLIC_NOTES_CLOUD_SYNC_ENABLED === "true";

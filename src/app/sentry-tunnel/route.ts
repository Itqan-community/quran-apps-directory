// Sentry envelope tunnel: the browser SDK (instrumentation-client.ts) posts
// envelopes here instead of directly to ingest.sentry.io, so ad-blockers/
// protection can't drop them. withSentryConfig's `tunnelRoute` points the
// client at this path; the proxy matcher already excludes `sentry-tunnel`.
// Only envelopes whose DSN matches the server SDK's SENTRY_DSN are accepted.
export { POST } from "@sentry/nextjs/tunnel";
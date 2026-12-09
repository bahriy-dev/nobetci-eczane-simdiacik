/**
 * Next.js calls register() once when a server instance starts. Only the Node.js production
 * server (Railway) runs the background prefetch; builds, tests and the edge runtime do not.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  const { startPrefetchScheduler } = await import("./lib/prefetch");
  startPrefetchScheduler();
}

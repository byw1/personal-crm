/**
 * Runs once when the server starts, before any request. The work is in
 * instrumentation-node.ts; the `NEXT_RUNTIME` check must stay inline in this
 * form so the bundler drops that import from the edge build.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./instrumentation-node');
  }
}

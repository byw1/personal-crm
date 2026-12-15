/**
 * Runs once when the server starts, before any request.
 *
 * With no APP_SECRET set, generate one and keep it in the database, so
 * there is nothing to configure.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  if (!process.env.APP_SECRET) {
    try {
      const { ensureAppSecret } = await import('@crm/db');
      process.env.APP_SECRET = ensureAppSecret();
    } catch (err) {
      console.error('[crm] could not initialize APP_SECRET from the database:', err);
    }
  }
}

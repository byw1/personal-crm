import { getDb } from '@crm/db';
import { setWebAccess, webAccessOn } from '../platform/web-access';
import { enableTailscaleFunnel, enableTailscaleServe, tailscaleInfo } from './access';

/**
 * Turn the internet address for Claude on and off (Settings → Claude). Both
 * return what went wrong, or null.
 */
export async function turnOnWebAccess(): Promise<string | null> {
  const ts = await tailscaleInfo();
  if (!ts.running) {
    return ts.installed
      ? 'Tailscale isn’t connected. Open it and sign in, then try again.'
      : 'This needs Tailscale on the computer that runs the CRM.';
  }
  if (!ts.marksInternet) {
    return 'Update Tailscale first (1.74 or newer). Older versions can’t keep the rest of your CRM off the internet.';
  }
  const error = await enableTailscaleFunnel();
  if (error) return error;
  setWebAccess(getDb(), true);
  return null;
}

export async function turnOffWebAccess(): Promise<string | null> {
  const ts = await tailscaleInfo();
  if (!ts.funnel && !webAccessOn(getDb())) return null;
  // The app stops answering at once, whatever Tailscale says next.
  setWebAccess(getDb(), false);
  return ts.funnel ? enableTailscaleServe() : null;
}

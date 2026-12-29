# Google Contacts

The CRM can read your Google Contacts every hour, so new people and new numbers
arrive by themselves. It never changes anything in Google, and removing someone
there doesn't delete them here.

## The short way, on a Mac

If you use the CRM's Mac app, let your Mac do it: **System Settings → Internet
Accounts → Google**, with Contacts switched on. Then turn on Contacts in the Mac
app under **Contacts & Calendar**.

## Connect directly (about 10 minutes, once)

Your CRM runs on your own machine, so Google has to know it as your own app. It's
free. **Settings → Google Contacts** has the links and the exact address to paste:

1. Make a project in Google Cloud and turn on the **People API**.
2. Set up the sign-in page as **External**, then press **Publish app**. Left in
   Testing, Google ends the sign-in every 7 days.
3. Make a client of the type **Web application** with the redirect address shown.
4. Paste the client ID and secret, and press **Connect Google**. Google warns that
   it hasn't checked the app; that's expected, since the app is yours. Choose
   **Advanced**, continue, and tick the box for contacts.

Google only sends you back to an https address or to `localhost`. From another
device, use your Tailscale address (**Settings → Access**).

## What comes in

- **Who to sync**: everyone, or only people with one of your Google labels.
- **When someone isn't here yet**: ask on Suggestions (the default), add them, or
  leave them out.
- **Fill in missing details**: adds what you don't have. It never replaces what
  you wrote. When only the name matches, it always asks.

## When it stops

- **"Google ended the sign-in"**: press Connect again. If it's weekly, publish the
  app (step 2).
- **"The People API isn't turned on"**: do step 1 again, in the same project the
  client is in.
- **Google shows `redirect_uri_mismatch`**: the address in step 3 isn't exactly the
  one the settings page shows. It changes if you open the CRM at another address.

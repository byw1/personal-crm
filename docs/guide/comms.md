# Comms

[Comms](https://github.com/shifulaboratories/comms) is a shared inbox for an
iMessage number. Connect it and the CRM and Comms stay in step. Nothing needs
changing in Comms: it installs the CRM as an app by URL.

## Connect (about a minute)

1. In the CRM, open **Settings → Comms** and copy the address in step 1
   (`http://localhost:3100/api/comms` when both run on the same Mac).
2. In Comms, open **Settings → Admin → Apps → Install an app by URL** and
   paste it.
3. Comms shows a **signing secret** once (it starts with `cps_`). Paste it into
   step 2 on the CRM's Comms page and click **Connect**.
4. In Comms, click **Test connection** on the app. The CRM's Comms page now
   says "Connected".

If Comms runs on another machine, turn on Tailscale (**Settings → Access**)
and use the https address it gives, followed by `/api/comms`. Comms only
accepts https addresses, or `localhost`.

## What syncs

- **Closed conversations become touches.** When a conversation is closed in
  Comms, it's logged on that person as a text touch, with a link back to the
  conversation, so their check-in resets. Internal notes stay in Comms.
- **New people are added.** Someone who isn't in the CRM yet is added and
  tagged _Comms_. Emails and numbers Comms knows that you don't are added to
  people you have. Nothing is overwritten or deleted.
- **Names and companies flow back.** Every 15 minutes Comms picks up name and
  company changes you make in the CRM, for people it already knows.
- **A card next to every conversation.** Comms' sidebar shows the person's
  circle, when you were last in touch, when a check-in is due, and what to
  bring up next time. Comms' AI drafts can read it too.
- **Open in Comms.** A person linked to Comms has an _Open in Comms_ link on
  their page.

Each of these has a switch on the app's settings in Comms (add new people,
log conversations, update names, show the card).

## If it stops working

- **"Signature didn't match"** in Comms: the secret changed. Rotate it in
  Comms (or reinstall the app) and paste the new one on the CRM's Comms page.
- **"isn't connected yet"**: paste the secret on the CRM's Comms page.
- The CRM's Comms page shows when Comms last called and the last error.

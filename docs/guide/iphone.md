# Your iPhone

The CRM runs on your Mac. On your phone you can use the **iPhone app** (fast,
works offline, with widgets and Siri) or open the CRM in Safari. Either way,
set up Tailscale first (below) so it works away from home.

## The iPhone app

1. Install **Personal CRM** on the iPhone (from TestFlight while it's in
   testing).
2. On the Mac, open the CRM and go to **Settings → iPhone**. Click **Pair an
   iPhone**.
3. In the app, tap **Scan code** and point the camera at the QR code. Done.

The app keeps a copy of your people on the phone, so it opens instantly and
works on a plane. Anything you do offline (logging a call, ticking a
reminder, adding someone) is saved on the phone and sent when the CRM is
reachable again, never twice.

- **Today**: who's due, today's reminders, birthdays. Swipe right on someone
  for Called or Texted, left to snooze. Touch and hold for more.
- **Widgets**: touch and hold the Home Screen, tap **Edit → Add Widget →
  Personal CRM**. The medium and large widgets have a tick next to each
  person: tap it when you've been in touch. The Lock Screen widget shows how
  many people are due.
- **Share sheet**: share a contact card, a LinkedIn profile or a web page to
  **Personal CRM** to add the person.
- **Siri**: ask "When did I last talk to Sarah in Personal CRM?", "Ask
  Personal CRM" (then "What's Tom's kid's name?"), "Who's due in Personal
  CRM?" or "Tell me about Ana in Personal CRM". Answers come from the phone's
  copy, so they're instant and work offline. The same actions are in the
  Shortcuts app.

Signing out (in the app's Settings, or **Sign out** next to the phone on
**Settings → iPhone**) removes the copy from the phone.

## At home: the Wi-Fi address

On the same Wi-Fi as the Mac, scan the QR code in the Mac app (**Phone &
devices**) or in the CRM under **Settings → Access**. The address looks like
`http://crm.local:3100`. That's enough to try it, but it only works at home,
and plain http means no passkeys and no notifications.

## Anywhere: Tailscale (recommended)

[Tailscale](https://tailscale.com) makes a private network between your own
devices. The CRM gets a private https address that works wherever your phone
has signal, and nothing is opened to the internet. It's free for personal
use.

1. Install Tailscale on the Mac and sign in.
2. Install Tailscale on the iPhone (App Store) and sign in **with the same
   account**. Leave it switched on.
3. In the [Tailscale admin console](https://login.tailscale.com/admin/dns),
   under **DNS**, turn on **MagicDNS** and **HTTPS Certificates**.
4. In the CRM, go to **Settings → Access** and press **Turn on https with
   Tailscale** (the Mac app's welcome and its Phone & devices screen have the
   same button).
5. Scan the new QR code. The address looks like
   `https://your-mac.your-tailnet.ts.net`.

Use this address from now on, on the phone and your laptop. It's the one
where passkeys (Face ID sign-in), notifications and the Home Screen app work.

## Add it to the Home Screen

In Safari, open the https address, tap **Share**, then **Add to Home
Screen**. It opens full screen with its own icon, like an app. The first time
you sign in, it offers to save a passkey so after that it's just Face ID.

To get reminders and the morning digest as notifications, open
**Settings → Notifications** from the Home Screen app and turn them on (iOS
only allows notifications for Home Screen web apps).

## Shortcuts: Siri and the share sheet (without the app)

If you use Safari instead of the iPhone app, two shortcuts let you add people and log touches without opening the CRM.
Each is a single **Get Contents of URL** action that sends what you said to
the CRM with a key.

### Make a key

In the CRM, open **Import & export → Capture from anywhere → iPhone
Shortcuts** and press **Make a key**. Copy it straight away; it's shown once.
(Lost it? Make a new one there; the old one stops working.)

In the steps below, `https://your-crm` is your Tailscale address.

### "Log touch" (for Siri)

1. In the Shortcuts app, tap **+** and name it **Log touch**.
2. Add **Ask for Input** (Text), prompt "Who?".
3. Add **Choose from Menu** with the items Call, Text, Meet, Video and Email.
   Under each, add a **Text** action holding the lowercase word (`call`,
   `text`, `meet`, `video`, `email`).
4. Add **Ask for Input** (Text), prompt "Anything to note?" (optional).
5. Add **Get Contents of URL**:
   - URL: `https://your-crm/api/capture/touch`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer ` followed by your key
   - Request Body: **JSON**, with `who` = the first input, `kind` = the
     menu result, `note` = the second input.
6. Add **Get Dictionary Value** for `message`, then **Show Notification**.

Now "Hey Siri, log touch" asks who and how, and the CRM logs it. "Who" can be
a name, nickname, email or phone number; if two people match, the
notification names them so you can be more specific.

### "Add person" (from the share sheet)

1. New shortcut named **Add to CRM**. In its settings (ⓘ), turn on **Show in
   Share Sheet** and accept Text, URLs and Safari web pages.
2. Optionally add **Ask for Input**, "Any note?".
3. Add **Get Contents of URL**: URL `https://your-crm/api/capture/person`,
   Method POST, the same Authorization header, Request Body JSON with
   `text` = **Shortcut Input** (and `note` = the input from step 2).
4. Add **Get Dictionary Value** for `message`, then **Show Notification**.

On a LinkedIn profile, or with an email signature selected, tap Share →
**Add to CRM**: it adds the person, or tells you they're already in.

### "Meeting notes" (from Granola, Zoom or Zapier)

Send a meeting's notes or transcript to `https://your-crm/api/capture/transcript`
(POST, the same Authorization header, JSON with `text` and optionally
`title`, `start` and `attendees`). It waits on Today under "How did it go?"
until you tap **Sort notes**, check who gets what, and save. Details in
[docs/debrief.md](../debrief.md).

### No key at all

A shortcut with one **Open URLs** action,
`https://your-crm/capture?text=` followed by the text, opens the capture page
in Safari with the text filled in. Slower, but nothing to set up.

## On a laptop

The same Tailscale address works on any laptop signed in to Tailscale. On the
Mac itself, `http://localhost:3100` always works.

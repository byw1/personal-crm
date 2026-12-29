# Changelog

What changed in each version, in words for the people using it. Add a line
under "Unreleased" with every change someone would notice. The Release workflow
gives those lines a version number and shows them in Settings → Updates.

## Unreleased

- Android: share a contact, a profile or a web page straight to the CRM from the
  Share menu.
- A shorter menu that you arrange: pin the sections you use, drag them into
  order in Settings → Menu, and find the rest under More. The first three are
  the tabs on your phone. Settings pages are grouped by subject.
- Smart lists with and/or rules, like “in Austin or Dallas, and not texted in 60
  days”. Build one from Smart lists or People, with a live count. Your custom
  fields work too, like “Diet is Vegan”.
- Half-written notes, touches, debriefs, follow-ups and edits are kept on your
  device until you save them, even if the tab closes. Today lists the unfinished
  ones. Signing out clears them.
- `g` then `y` opens Waiting on you. It used to share `g w` with Network, so it
  never opened.
- Move from another CRM or any spreadsheet: choose a CSV or Excel file, say what
  each column is, and review everyone before it's saved. Columns can fill your
  custom fields or make new ones. A file of past calls, meetings and notes works
  too.
- Import WhatsApp chats: your past conversations and calls land on each person's
  timeline, and importing a newer export only adds what's new.
- Google Contacts can stay in sync by itself, every hour (Settings → Google
  Contacts). It only reads from Google.
- Contacts added from an address book now pick up details added to their card
  later.
- Importing people whose names aren't in Latin letters no longer offers to merge
  them into someone else.
- Settings → Region & display: pick your country and dates, times and the first
  day of the week follow it.
- Phone numbers are formatted for any country, and a number saved the way you
  dial it at home ("06 12 34 56 78") matches texts and calls from its
  international form ("+33 6 12 34 56 78").
- Text size and spacing, set per device.
- Claude can now do nearly everything in the CRM: plan your week, draft texts,
  close open loops, sort a debrief, tidy duplicates and change many people at
  once. It can't send anything; you still tap Send.
- Connect Claude in one click in Settings → Claude, with no key to paste. Works
  with Claude Desktop and Claude Code, and with Claude on the web and your phone
  if you turn that on.
- ✨ buttons open your own Claude with the question filled in. The AI features
  that needed a paid Anthropic API key are gone, and so is the key: Settings →
  Claude offers to delete a saved one.
- Safer packages: every package with a known security hole is updated, including
  the ones that read incoming email. GitHub now checks for new ones every week.
- Backups that prove themselves: once a week the newest backup is restored to a
  scratch copy and checked, and you're told if it doesn't work. Test one any time
  in Settings → Backups.
- A second backup folder, so every backup lives in two places.
- Encrypt this CRM: lock the database and its backups with a recovery key, so a
  copied folder or a lost drive can't be read. Off until you turn it on. Turn it
  off before going back to a version older than 0.2.0.
- Custom fields: keep any detail you like about people (diet, shirt size, kids'
  school) as text, a number, a date, a link, a list to pick from or yes/no. Add
  them on anyone's page; manage them in Settings → Fields. They're in exports,
  the API and Claude's tools too.
- Today opens about ten times faster with a big address book, and long pages
  (circle suggestions, circles, email, gifts and dates, duplicates) are a
  fraction of their old size.
- Starring, moving or deleting many people at once, and exporting a spreadsheet, are
  about ten times faster with a big address book. Imports and the first email sync
  take about half as long.
- Email sync, backups and nightly jobs run in the background on their own, so
  they no longer hold up your taps. Settings → Status shows how they're doing.
- Sort circles for me names the first 40 people in each circle and moves the
  rest with one tick.
- ⌘K searches everything: call and meeting notes, reminders, email subjects and
  things to bring up, as well as people, companies and notes. A new Search page
  shows every match. Try a name and a topic together, like "sarah pricing".
- Search knows nicknames ("Bob" finds Robert), forgives typos ("micheal") and
  finds phone numbers however they're written.
- Names in ⌘K appear as you type, with no wait for the server, and work offline.
- Change your password in Settings → Sign-in. Forgot it? The sign-in page takes
  a recovery code: from the ten you can save ahead of time, by email, or from
  the Mac app's menu (Reset Password…).
- A security log of sign-ins, wrong passwords, key use and exports, and an alert
  asking "Was this you?" when a new device signs in.
- API keys can expire, 90 days by default, with a reminder a week before and a
  Renew button. Keys you already have keep working and never expire.
- Make someone private to hide them from every key: the API, Claude, webhooks,
  the browser extension, the iOS Shortcut and Comms.

## 0.1.1 (2026-12-25)

- Security: pages no longer send any of their contents to a browser that isn't
  signed in. Update if other people can reach your CRM's address.

## 0.1.0 (2026-12-23)

- Versions: Settings → Updates lists every version with what changed, and moves
  to any of them in one click. Going back to an older version keeps your people,
  notes and history.
- Today, circles, the weekly review, reminders and birthdays, quick capture,
  smart lists and ⌘K search.
- Import from Apple Contacts, Google and LinkedIn; export everything.
- The Mac app with nightly backups and one-click restore, the iPhone app, and
  the browser extension.
- Messages, calls, email and calendar logging, working with Comms, and an API
  and MCP server for Claude and other tools.

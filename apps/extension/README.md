# Browser extension

A Chrome (and Arc, Brave, Edge) extension for the CRM. On a LinkedIn profile,
GitHub or X profile, or any page, it shows whether you already know the
person, adds them in one click, links the page to someone you have, logs a
touch ("Messaged", "Called"…) or saves a note. `Alt+Shift+C` opens it.

Plain JavaScript, no build step. It talks only to the CRM address you give it,
with an API key from Settings → Integrations, through the public API
(`/api/v1`, docs/api.md). It asks for permission to reach that one address
when you connect, and reads a page only when you click its icon
(`activeTab`).

## Install

Settings → Integrations → Download the extension, unzip, then
chrome://extensions → Developer mode → Load unpacked.

## Changing it

Edit the files here, then run `node scripts/extension-bundle.mjs` so the
download in the app matches (a test fails if you forget).

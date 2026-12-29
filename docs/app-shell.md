# App shell: palette, shortcuts, undo, smart lists

How to plug a new screen or action into the shell. Everything below lives in
`apps/web/src/components/` unless noted.

## A new section (Today, Reminders…)

Add one entry to `NAV_ITEMS` in `nav-items.ts`, with the `group` it sits under
in the More menu. That also gives it a "Go to" command in the palette and its
`g …` shortcut (a test fails if two sections share one). Draw its icon in
`brand/icons.tsx`.

The menu shows the sections pinned in **Settings → Menu**, in that order
(`lib/menu.ts`, stored in `app_settings` under `nav.menu`). A computer shows as
many as fit, a phone the first three as tabs; the rest are under More. New
sections start under More, so adding one never crowds anyone's menu. To pin one
for new installs, add it to `DEFAULT_MENU`.

A new settings page is one entry in the group it fits in
`app/(app)/settings/settings-tabs.tsx`.

## Commands (⌘K palette and keyboard shortcuts)

A `Command` (`commands/types.ts`) has a title, optional group, keywords and
shortcut, and either an `href` or a `run(ctx)` function.

- **Everywhere:** append to `GLOBAL_COMMANDS` in `commands/global-commands.ts`.
- **From a client component:** `useRegisterCommands('my-feature', [...])`
  registers while the component is mounted.
- **From a server page:** render `<PageCommands id="…" commands={[...]} />`.
  Its commands are serializable: `href`, a bound server `action` (an
  `UndoResult` it returns shows as a toast), `then` to navigate afterwards,
  or `focus`, a CSS selector to focus or open (a `<details>`, a button, or a
  section whose first text box gets focus). `recent` adds the page to the
  palette's Recent list.

Shortcut strings: `mod+k`, `g p`, `?`, `e` (see `lib/shortcuts.ts`). Plain-key
shortcuts never fire while typing in a field; set `whileTyping` only for
`mod+` shortcuts. Later registrations win on the same id, so a page can
override a global. `?` lists everything registered.

Taken: `mod+k` palette, `/` search, `?` help, `mod+z` undo, `j`/`k` list rows,
`c` new person, the `g …` ones in `nav-items.ts`. On a person page:
`l` log a touch, `n` note, `t` talk about next time, `e` edit, `s` star.
On a company page: `e`, `n`.

Rows you can step through with `j`/`k` carry `data-nav-item`; the page's own
search box carries `data-page-search` so `/` focuses it.

## Deleting: undo, not "Are you sure?"

Delete at once and offer Undo. A server action returns an `UndoResult`
(`lib/undo.ts`) built with `rememberUndo(fn, pathsToRefresh)` from
`server/undo.ts`; the page calls it through `<UndoButton>` (in
`shell/toast.tsx`), which shows the toast. ⌘Z also undoes the latest.
Tokens live in the server process for ten minutes.

- People, companies, notes and touches go to the trash (`deleted_at`) via
  `server/model/trash.ts`; `/trash` restores or purges them.
- Small rows on a person page are deleted outright; `server/model/detail-rows.ts`
  keeps a snapshot so Undo puts back the same row.
- The only irreversible steps (Delete forever, Empty trash) use
  `<TwoStepButton>`: tap once to arm, again to do it.

## Smart lists

A smart list is a saved `/people` query string (`server/model/smart-lists.ts`,
stored in `app_settings` under `smart_lists`). `lib/people-query.ts` is the
one list of query keys; a new People filter just needs a key there and a
condition in `pagePeople` (`server/people.ts`, with `filterFromQuery` reading
it from the address), and then it can be saved in lists too.

And/or rules are the `rules` key: groups of rules, joined one way inside a
group and the other way between them (`lib/people-rules.ts`). To add a field,
give it an entry in `RULE_FIELDS`, words in `describeRule`, and a yes/no
question in SQL in `server/model/people-rules.ts`. Custom
fields are all one rule field, `custom`, with `fieldId:value` as its value;
`customOps` says how each kind compares. "Not" is always the exact
opposite, so someone with no city counts as not in Austin.

## Unsaved drafts

What someone types is kept in `localStorage` until it's saved (`lib/drafts.ts`,
`components/drafts.tsx`), for 30 days at most.

- A form with an action: put `<FormDraft id="kind:id" label="…" state={state} />`
  inside it, and `data-discard-draft` on its Cancel. It covers named text boxes,
  dates and menus, not tick boxes or people pickers.
- A text box in React state: `useTextDraft(...)`; render its `banner`, call
  `clear()` after saving.
- If code fills a box in itself, dispatch an `input` event on it so the draft
  hears.
- A draft remembers what each field said before the edit. If the record has
  changed since, the form offers the draft instead of filling it in.
- Today lists drafts from other pages. Pressing Sign out clears them all; a
  session that runs out doesn't.

## Phone and install

`app/manifest.ts`, `app/icons/[name]` (icons drawn from `BRAND.name`) and
`public/sw.js` make the app installable. The service worker never caches
pages, only `/_next/static` and icons, and shows `public/offline.html` when
the server can't be reached. Browsers only register it over HTTPS or on
localhost, so on the Mac mini it needs the HTTPS access set up for remote use.

## First-run help: tour, sample people, tips

- **Tour** (`components/onboarding.tsx`, `Tour`): runs on Today when the URL
  has `?tour=1` (the welcome card, Help and the ⌘K "Take the tour" command
  link there), never by itself. Each step points at an element marked
  `data-tour="…"` (`today`, `due`, `quick-capture`, `palette`); a step whose
  element isn't visible shows its card in the middle. Moving or renaming one
  of those elements: keep the attribute.
- **Sample people** (`server/model/sample.ts`): people with
  `source = 'sample'`, plus the companies and tags they needed, listed in the
  `sample.workspace` setting. Removing deletes them for good and leaves
  anything else alone. Load and remove from Today's welcome card, Help, or
  Import & export → Sample people.
- **Welcome card** on Today: shown to a new install (no people, or only
  sample people) until dismissed (`onboarding.welcome_dismissed_at`).
- **Empty states teach**: use `<Tip tip="…">` from `components/ui.tsx` to say
  what goes there and the quickest way to add it.
- **Help page** (`/help`, `g h`): keep `components/help-shortcuts.tsx` in step
  when adding a shortcut.

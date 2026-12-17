# AI assist

Optional help from Claude, off by default. Turn it on in **Settings → AI** and
paste your own Anthropic API key (from platform.claude.com). Nothing is sent
anywhere until then.

| Feature              | Where                | What Claude gets                                                                            |
| -------------------- | -------------------- | ------------------------------------------------------------------------------------------- |
| Quick capture        | Today screen         | The line you typed, today's date, names of @mentioned people                                |
| Catch me up          | Person page          | That person's record and their latest 40 notes and touches                                  |
| Talk about next time | Person page          | Same as above                                                                               |
| Check-in text        | Person page          | Same as above, plus the tone and topic you pick                                             |
| Ask                  | People → ✨ Ask, ⌘K  | Your question, and the names of your circles, tags, top cities, companies and job titles    |
| Search by meaning    | People → meaning     | Your question; then the text of up to 40 matching notes and touch logs, with names          |
| Open loops           | Today, nightly       | Notes and touch logs written in the last two weeks, with the first name they're about       |
| ⌘K commands          | ⌘K, "Ask Claude"     | The command you typed, and the names of your circles, companies, cities, tags and lists     |
| Scan cards, badges   | Scan, Event mode     | The photo you took or picked (it shows whatever is printed on it)                           |
| Follow-up drafts     | Follow-ups           | Same as Check-in text                                                                       |
| Debriefs and notes   | Debrief (`/debrief`) | What you said or pasted, today's date, the meeting title, names of people known to be there |

Phone numbers, emails and addresses from your CRM are never sent. A photo you
scan is sent as is, so whatever is printed on the card goes with it.

## Rules

- **The gate:** every call goes through `completerFor(feature)` in
  `apps/web/src/server/ai/runtime.ts`, which refuses unless AI is on, a key is
  saved and that feature is switched on. Features never import the SDK.
- **The key** is in `app_settings` key `ai`, encrypted with AES-256-GCM keyed
  from `APP_SECRET`. Changing `APP_SECRET` makes it unreadable: paste it again.
- **Quick capture** shows the rule-based reading at once, then Claude's after a
  pause. If Claude fails (offline, bad key), the rules' reading stays and saves.
  The client sends Claude's kind/company/follow-up back to `saveCapture`, which
  checks them.
- **Ask** never lets Claude pick people: Claude turns the question into a
  filter (`askToFilter`) and `runAsk` matches it in SQLite, so every result is
  someone really in the CRM.
- **Debriefs** (`server/ai/debrief.ts`, see [debrief.md](debrief.md)) only
  draft: names are matched to people here locally, and you review before
  anything saves. Without AI the built-in rules draft instead.
- **Nothing saves on its own.** Suggested talking points have an Add button;
  drafted texts are copied or opened in Messages by you.
- Model is picked in Settings (Opus 5.5 default; Sonnet 5.5, Haiku 5.5). Opus
  and Sonnet requests opt into Anthropic's server-side refusal fallback.
- **Open loops, ⌘K commands, search by meaning** live in `server/ai/smart.ts`.
  Claude's loops are kept only for entries it was shown; its ⌘K reading must
  name circles, tags, companies and cities the CRM has, and shows a preview
  you confirm; reranked search results are always real notes.
- Tests use a fake `Complete` (`apps/web/test/ai.test.ts`); CI never calls out.

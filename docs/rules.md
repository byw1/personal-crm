# Rules

"When something happens, if …, then …", on the Rules page (`/rules`, `g r`).
Code: `apps/web/src/server/platform/rules.ts`; UI `components/rules-editor.tsx`.

- Triggers are the event types in docs/api.md. Conditions: has / doesn't
  have a tag, in a circle / no circle, company includes, touch kind, text
  includes (note, touch or reminder), the new tag is, added by (source
  prefix: `capture`, `import`, `manual`, `apple-contacts`). Which conditions
  fit which trigger is `CONDITIONS_FOR`.
- Actions: add or remove a tag, set circle, add a reminder in N days, add a
  talking point, star, set cadence, notify (goes through the notifications
  outbox, so quiet hours apply). `{first}` and `{name}` fill in the person.
- Rules run in the background a few seconds after the change, each rule's
  actions in one transaction. Failures are kept on the rule (`lastError`).
- Loops: a rule's own changes are events one level deeper (`events.depth`);
  nothing runs past depth 3.
- Templates (`RULE_TEMPLATES`) are one tap to turn on.
- e2e specs share a database: a spec that makes a rule must delete it.
